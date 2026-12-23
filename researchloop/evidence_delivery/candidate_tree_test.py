"""Create a standalone tree-test draft from the saved candidate IA forest."""
from base64 import urlsafe_b64encode
from uuid import UUID, uuid4

from researchloop.analysis import naming
from researchloop.cards.labels import validate_label
from researchloop.evidence_delivery import candidates, intents, selection
from researchloop.evidence_delivery.models import Selection
from researchloop.interaction.errors import Problem
from researchloop.studies import services as studies
from researchloop.studies.models import PublishedVersion, Study
from researchloop.trees.services import validate_v2


SCOPE = "candidate-tree-test:"


def _fresh_id():
    # The tree-v2 validator admits at most 24 URL-safe characters.
    return urlsafe_b64encode(uuid4().bytes).decode("ascii").rstrip("=")


def _copy_definition(topology):
    if not isinstance(topology, dict) or not all(key in topology for key in candidates.TOPOLOGY_FIELDS):
        raise Problem("INVALID_TOPOLOGY", 422)
    editable = candidates._editable(topology)
    content = {**editable, "instructionText": "", "tasks": []}
    candidates._validate_topology(editable, topology.get("sourceResourceIds", ()))
    if not content["occurrences"]:
        raise Problem("INVALID_TOPOLOGY", 422, field_errors=[{
            "path": "/occurrences", "code": "INVALID_TOPOLOGY", "message": "Add a placement to the IA before copying it",
        }])
    source_ids = {row["resourceId"] for row in content["resources"]} | {
        row["occurrenceId"] for row in content["occurrences"]
    }

    def remap(rows, key):
        mapping = {}
        for row in rows:
            fresh = _fresh_id()
            while fresh in source_ids:
                fresh = _fresh_id()
            source_ids.add(fresh)
            mapping[row[key]] = fresh
        return mapping

    resource_ids = remap(content["resources"], "resourceId")
    occurrence_ids = remap(content["occurrences"], "occurrenceId")
    content["resources"] = [
        {**row, "resourceId": resource_ids[row["resourceId"]]} for row in content["resources"]
    ]
    copied = []
    for row in content["occurrences"]:
        node = {**row, "occurrenceId": occurrence_ids[row["occurrenceId"]]}
        if row.get("parentOccurrenceId") is not None:
            node["parentOccurrenceId"] = occurrence_ids[row["parentOccurrenceId"]]
        if row["kind"] == "resource":
            node["resourceId"] = resource_ids[row["resourceId"]]
        copied.append(node)
    content["occurrences"] = copied
    return validate_v2(content)


def _check_request(candidate_id, data):
    if str(UUID(candidate_id)) != candidate_id or set(data) != {"title", "revision"}:
        raise Problem("INVALID_REQUEST", 422)
    revision, title = data["revision"], data["title"]
    if type(revision) is not int or not 1 <= revision <= (1 << 63) - 1:
        raise Problem("INVALID_REQUEST", 422)
    if not isinstance(title, str) or not 1 <= len(title) <= 120:
        raise Problem("INVALID_DEFINITION", 422)
    validate_label(title)


def create(user, candidate_id, data, key, *, resources=None):
    _check_request(candidate_id, data)
    # Same candidate/gate/transaction as normal Step 5 edits. The workspace
    # lock orders this write against membership changes and study-limit checks.
    with candidates._owned_candidate(user, candidate_id, resources) as candidate:
        selected = candidate.selection
        try:
            workspace_id = studies.lock_creation_workspace(user, selected.workspace_id)
        except Problem as error:
            if error.code == "NOT_FOUND":
                raise Problem("FORBIDDEN", 403) from error
            raise
        public = naming.authorized_source(user, str(selected.study_id), str(selected.version_id))
        if public.workspace_id != workspace_id or public.method != "card-sort":
            raise Problem("NOT_FOUND", 404)
        selection.current(user, selected, hydrate=False)
        scope = SCOPE + candidate_id
        prior, fingerprint = intents.check(user.pk, scope, key, data)
        if prior:
            destination = studies.get_study(user, prior.acknowledgement["studyId"])
            if destination.workspace_id != workspace_id or destination.method != "tree-test-v2":
                raise Problem("NOT_FOUND", 404)
            return prior.acknowledgement
        if candidate.revision != data["revision"]:
            raise Problem("REVISION_CONFLICT", 409, revision=candidate.revision)
        content = _copy_definition(candidate.topology)
        origin = {
            "studyId": str(public.study_id),
            "candidateIaId": candidate_id,
            "title": Study.objects.values_list("title", flat=True).get(pk=public.study_id),
            "revision": candidate.revision,
            "sourceVersionId": str(public.version_id),
            "sourceAnalysisId": str(selected.analysis_id),
        }
        destination = studies.create_locked(
            user, workspace_id, {"method": "tree-test-v2", "title": data["title"]},
            initial_content=content, source_ia=origin,
        )
        response = {"studyId": str(destination.pk)}
        # Bind the receipt to the source candidate so the existing erasure
        # owner removes it without touching the standalone destination draft.
        intents.remember(user.pk, scope, key, fingerprint, candidate, response)
        return response


def visible_origin(user, destination, origin):
    """Do not extend destination-workspace access to the original IA binding."""
    selected = Selection.objects.filter(
        candidate__id=origin["candidateIaId"], actor_id=user.pk,
        workspace_id=destination.workspace_id, study_id=origin["studyId"],
        version_id=origin["sourceVersionId"], analysis_id=origin["sourceAnalysisId"],
    ).first()
    if selected is None or not PublishedVersion.objects.filter(
        pk=selected.version_id, study_id=selected.study_id,
        study__workspace_id=destination.workspace_id, study__method="card-sort",
    ).exclude(state="revoked").exclude(study__state__in=("deleted", "revoked")).exists():
        return None
    try:
        selection.current(user, selected, hydrate=False)
    except Problem:
        # No source proof means no origin metadata; the new draft is independent.
        return None
    return origin
