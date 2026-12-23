import copy
import hashlib
import hmac
import secrets
import uuid
from datetime import timedelta

from django.db import transaction
from django.conf import settings
from django.utils import timezone

from researchloop.cards import services as cards
from researchloop.cards import ports as card_ports
from researchloop.governance.services import record_audit
from researchloop.identity.models import Workspace
from researchloop.identity.services import authorize
from researchloop.interaction.errors import Problem
from researchloop.studies.models import (
    PreviewSnapshot,
    PublishedVersion,
    Study,
    StudyDraft,
)
from researchloop.trees import services as trees
from researchloop.trees import ports as tree_ports
from researchloop.trees.transport import TREE_DEFINITION_BYTES, full_rehearsal_size

VERSION_LIMIT = 10


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def recruitment_token(study_id):
    return hmac.new(
        settings.SECRET_KEY.encode(),
        ("recruitment:" + str(study_id)).encode(),
        hashlib.sha256,
    ).hexdigest()


def version_recruitment_token(study_id, version_id):
    return hmac.new(
        settings.SECRET_KEY.encode(),
        f"version-recruitment:{study_id}:{version_id}".encode(),
        hashlib.sha256,
    ).hexdigest()


def recruitment_study(capability, version_id=None, *, lock=False):
    studies = Study.objects.select_for_update() if lock else Study.objects
    if version_id is None:
        return studies.filter(recruitment_digest=digest(capability)).first()
    study_id = PublishedVersion.objects.filter(pk=version_id).values_list("study_id", flat=True).first()
    if study_id is None or not hmac.compare_digest(
        version_recruitment_token(study_id, version_id).encode("ascii"),
        capability.encode("utf-8"),
    ):
        return None
    return studies.filter(pk=study_id).first()


def get_study(user, study_id, lock=False):
    query = Study.objects.select_for_update() if lock else Study.objects
    study = query.filter(pk=study_id).exclude(state="deleted").first()
    if study is None:
        raise Problem("NOT_FOUND", 404)
    authorize(user, study.workspace_id)
    from researchloop.governance.operational import assert_source
    assert_source(study.workspace_id, study.pk)
    return study


def draft_data(study, *, author=None):
    draft = study.draft
    data = {
        "studyId": str(study.pk),
        "draftId": str(draft.pk),
        "method": study.method,
        "title": study.title,
        "revision": draft.revision,
        "content": draft.content,
        "lifecycleState": study.state,
        "currentVersionId": str(study.current_version_id)
        if study.current_version_id
        else None,
        "versions": [
            {
                "versionId": str(v.pk),
                "versionNumber": v.number,
                "frozenRevisionId": str(v.frozen_revision),
                "state": v.state,
            }
            for v in study.versions.order_by("number")
        ],
    }
    if author is not None and draft.source_ia is not None:
        from researchloop.evidence_delivery.candidate_tree_test import visible_origin

        origin = visible_origin(author, study, draft.source_ia)
        if origin is not None:
            data["sourceIa"] = origin
    return data


def _uuid_or_none(value):
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError, AttributeError):
        return None


def listing_summaries(workspace_id, studies):
    """Read-only current-version aggregates for the Studies listing.

    Constant query count regardless of study count; never creates governance
    rows. Completed means a submitted Response for the exact current version,
    excluding suppressed/erased sessions. While an analysis erasure barrier or
    an unavailable ledger is in force the count is unknown (None), never zero.
    """
    from django.db.models import Count

    from researchloop.cards.models import CardSortRevision
    from researchloop.governance.models import Ledger, Suppression
    from researchloop.participation.models import Response

    summaries = {study.pk: None for study in studies}
    current = {
        study.current_version_id: study
        for study in studies
        if study.current_version_id and study.workspace_id == workspace_id
    }
    if not current:
        return summaries
    versions = list(
        PublishedVersion.objects.filter(
            pk__in=current, study__workspace_id=workspace_id
        ).values_list("pk", "study_id", "frozen_revision")
    )
    ledger = Ledger.objects.filter(workspace_id=workspace_id).first()
    counts = None
    if ledger is None or (ledger.available and not ledger.analysis_barrier):
        erased = set()
        if ledger is not None:
            erased = {
                parsed
                for parsed in map(
                    _uuid_or_none,
                    Suppression.objects.filter(ledger=ledger).values_list("subject", flat=True),
                )
                if parsed is not None
            }
        rows = (
            Response.objects.filter(version_id__in=[pk for pk, _, _ in versions])
            .exclude(session_id__in=erased)
            .values("version_id")
            .annotate(total=Count("pk"))
            .order_by()
        )
        counts = {row["version_id"]: row["total"] for row in rows}
    card_sort = {
        frozen: pk
        for pk, study_id, frozen in versions
        if current[pk].pk == study_id and current[pk].method == "card-sort"
    }
    cards = {
        card_sort[pk]: len(content.get("cards", []))
        for pk, content in CardSortRevision.objects.filter(
            pk__in=card_sort, frozen=True
        ).values_list("pk", "content")
        if isinstance(content, dict) and isinstance(content.get("cards", []), list)
    }
    for pk, study_id, _ in versions:
        study = current[pk]
        if study.pk != study_id:
            continue
        summaries[study.pk] = {
            "versionId": str(pk),
            "completedCount": None if counts is None else counts.get(pk, 0),
            "cardCount": cards.get(pk),
        }
    return summaries


def lock_creation_workspace(user, workspace_id=None):
    membership = authorize(user, workspace_id)
    Workspace.objects.select_for_update().get(pk=membership.workspace_id)
    return authorize(user, membership.workspace_id).workspace_id


@transaction.atomic
def create(user, data):
    workspace_id = lock_creation_workspace(user)
    study = create_locked(user, workspace_id, data)
    return draft_data(study)


def create_locked(user, workspace_id, data, *, initial_content=None, source_ia=None):
    """Create with the normal defaults while the caller holds the workspace lock."""
    if Study.objects.filter(workspace_id=workspace_id).count() >= 100:
        raise Problem("LIMIT_EXCEEDED", 409)
    if (
        set(data) != {"method", "title"}
        or data["method"] not in {"card-sort", "tree-test", "tree-test-v2"}
        or not isinstance(data["title"], str)
        or not 1 <= len(data["title"]) <= 120
    ):
        raise Problem("INVALID_DEFINITION")
    if data["method"] == "tree-test-v2" and initial_content is not None:
        # A copied tree must fit both before and after its first item save.
        if (full_rehearsal_size(initial_content) > TREE_DEFINITION_BYTES
                or full_rehearsal_size(trees.normalize_item_write(initial_content)) > TREE_DEFINITION_BYTES):
            raise Problem("LIMIT_EXCEEDED")
    study = Study.objects.create(
        workspace_id=workspace_id,
        method=data["method"],
        title=data["title"],
        recruitment_digest=digest(secrets.token_urlsafe(32)),
    )
    study.recruitment_digest = digest(recruitment_token(study.pk))
    study.save(update_fields=["recruitment_digest"])
    draft = StudyDraft.objects.create(study=study, source_ia=source_ia)
    draft.method_revision = create_definition_revision(
        study, draft, {} if initial_content is None else initial_content,
    )
    draft.save(update_fields=["method_revision"])
    record_audit(user.pk, "study-created", study.pk)
    return study


def validator(study):
    return {
        "card-sort": cards.validate,
        "tree-test": trees.validate,
        "tree-test-v2": trees.validate_item_tree,
    }[study.method]


def create_definition_revision(study, draft, content):
    if study.method == "tree-test-v2":
        return tree_ports.create_revision(
            draft.pk, draft.revision, content, method_format=study.method
        )
    return definition_port(study).create_revision(draft.pk, draft.revision, content)


def definition_port(study):
    return card_ports if study.method == "card-sort" else tree_ports


def check_revision(draft, expected):
    if type(expected) is not int or draft.revision != expected:
        raise Problem("STALE_REVISION", 409, revision=draft.revision)


def publication_context(study):
    return {
        "expectedCurrentVersionId": str(study.current_version_id)
        if study.current_version_id else None,
        "expectedState": study.state,
    }


def check_publication_context(study, context):
    if context and context != publication_context(study):
        raise Problem("STALE_PUBLICATION", 409)


def publication_summary(study, content):
    if study.method == "card-sort":
        return {"mode": content.get("mode"), "cardCount": len(content.get("cards", []))}
    return {"taskCount": len(content.get("tasks", []))}


@transaction.atomic
def publication(user, study_id):
    study = get_study(user, study_id, True)
    draft = study.draft
    content = draft.content
    port = definition_port(study)
    try:
        port.validate_draft(port.DraftReference(draft.pk, draft.method_revision, draft.revision))
        ready = True
    except Problem as error:
        if error.status != 422:
            raise
        ready = False
    token = recruitment_token(study.pk)
    if not hmac.compare_digest(study.recruitment_digest, digest(token)):
        raise Problem("RECRUITMENT_LINK_UNAVAILABLE", 409)
    versions = []
    for version in study.versions.order_by("-number"):
        frozen = port.read_frozen(version.frozen_revision, draft.pk)
        versions.append({
            "versionId": str(version.pk),
            "versionNumber": version.number,
            "state": version.state,
            "publishedAt": version.published_at.isoformat(),
            "writeDeadline": version.write_deadline.isoformat() if version.write_deadline else None,
            "recruitmentLink": f"/recruit/{version_recruitment_token(study.pk, version.pk)}/versions/{version.pk}",
            "summary": publication_summary(study, frozen),
        })
    return {
        "studyId": str(study.pk),
        "revision": draft.revision,
        **publication_context(study),
        "draftReady": ready,
        "draftSummary": publication_summary(study, content),
        "instructionsReady": bool(content.get("instructionText", "").strip()),
        "nextVersionNumber": len(versions) + 1 if len(versions) < VERSION_LIMIT else None,
        "versions": versions,
    }


def _tree_draft_write(before, data):
    if set(data) == {"itemChanges"}:
        content = trees.patch_item_v2(before, data["itemChanges"])
    elif set(data) == {"changes"}:
        content = trees.patch_v2(before, data["changes"])
    elif set(data) == {"content"}:
        content = trees.normalize_item_write(data["content"])
    else:
        raise Problem("INVALID_DEFINITION")
    size = full_rehearsal_size(content)
    # Compare like for like, including when conversion alone crosses the cap.
    if size > TREE_DEFINITION_BYTES and size > full_rehearsal_size(trees.normalize_item_write(before)):
        raise Problem("LIMIT_EXCEEDED")
    return content


def _draft_write_content(study, draft, data):
    if study.method == "tree-test-v2":
        return _tree_draft_write(draft.content, data)
    if set(data) != {"content"} or not isinstance(data["content"], dict):
        raise Problem("INVALID_DEFINITION")
    content = data["content"]
    validator(study)(content)
    return content


@transaction.atomic
def save(user, study_id, data, expected):
    study = get_study(user, study_id, True)
    draft = study.draft
    check_revision(draft, expected)
    content = _draft_write_content(study, draft, data)
    draft.revision += 1
    draft.method_revision = create_definition_revision(study, draft, content)
    draft.save(update_fields=["method_revision", "revision"])
    record_audit(user.pk, "draft-saved", draft.pk)
    return draft_data(study)


@transaction.atomic
def preview(user, study_id, data, expected):
    study = get_study(user, study_id, True)
    draft = study.draft
    check_revision(draft, expected)
    if data != {"draftId": str(draft.pk)}:
        raise Problem("INVALID_DEFINITION")
    if study.method == "tree-test-v2":
        trees.validate_item_tree(draft.content, publishing=True)
    else:
        validator(study)(draft.content)
    snapshot = PreviewSnapshot.objects.create(
        draft=draft,
        revision=draft.revision,
        content=copy.deepcopy(draft.content),
        researcher=user,
        expires_at=timezone.now() + timedelta(hours=1),
    )
    record_audit(user.pk, "preview-created", snapshot.pk)
    return {
        "previewId": str(snapshot.pk),
        "draftId": str(draft.pk),
        "expiresAt": snapshot.expires_at.isoformat(),
    }


@transaction.atomic
def publish(user, study_id, data, expected, key=None):
    study = get_study(user, study_id, True)
    draft = study.draft
    check_revision(draft, expected)
    context = {k: v for k, v in data.items() if k != "draftId"}
    if data.get("draftId") != str(draft.pk) or context.keys() not in (
        set(), publication_context(study).keys()
    ):
        raise Problem("INVALID_DEFINITION")
    check_publication_context(study, context)
    port = definition_port(study)
    reference = port.DraftReference(draft.pk, draft.method_revision, draft.revision)
    port.validate_draft(reference)
    number = study.versions.count() + 1
    if number > VERSION_LIMIT:
        raise Problem("LIMIT_EXCEEDED", 409)
    if study.current_version_id:
        previous = PublishedVersion.objects.select_for_update().get(
            pk=study.current_version_id
        )
        drain(previous)
    frozen = port.freeze_for_publish(reference, key or secrets.token_urlsafe(24))
    version = PublishedVersion.objects.create(
        study=study, number=number, frozen_revision=frozen["frozenRevisionId"]
    )
    token = recruitment_token(study.pk)
    study.current_version = version
    study.state = "open"
    study.save(update_fields=["current_version", "state"])
    record_audit(user.pk, "version-published", version.pk)
    return {
        "versionId": str(version.pk),
        "versionNumber": number,
        "frozenRevisionId": str(version.frozen_revision),
        "publishedAt": version.published_at.isoformat(),
        "recruitmentLink": "/recruit/" + token,
    }


def drain(version):
    if version.state == "revoked":
        return
    deadline = timezone.now() + timedelta(hours=24)
    version.state = "draining"
    version.write_deadline = (
        min(version.write_deadline, deadline) if version.write_deadline else deadline
    )
    version.save(update_fields=["state", "write_deadline"])


@transaction.atomic
def lifecycle(user, study_id, data):
    study = get_study(user, study_id, True)
    context = {k: v for k, v in data.items() if k != "action"}
    if data.get("action") not in {"close", "revoke"} or context.keys() not in (
        set(), publication_context(study).keys()
    ):
        raise Problem("UNSUPPORTED_LIFECYCLE")
    check_publication_context(study, context)
    for version in study.versions.select_for_update().order_by("number"):
        if data["action"] == "revoke":
            version.state = "revoked"
            version.save(update_fields=["state"])
        else:
            drain(version)
    study.state = "revoked" if data["action"] == "revoke" else "closed"
    study.save(update_fields=["state"])
    record_audit(user.pk, study.state, study.pk)
    return {
        "studyId": str(study.pk),
        "state": study.state,
        "revision": study.draft.revision,
        "closeAt": timezone.now().isoformat() if study.state == "closed" else None,
        "revokeAt": timezone.now().isoformat() if study.state == "revoked" else None,
    }
