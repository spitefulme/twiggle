import copy
import json
from contextlib import contextmanager

from django.db import transaction

from researchloop.analysis import delivery, naming, ports
from researchloop.evidence_delivery import handoff, intents, selection
from researchloop.evidence_delivery.models import Candidate, Receipt
from researchloop.interaction.errors import Problem
from researchloop.interaction.thin_bounds import identifier
from researchloop.trees.services import validate_v2


CREATE_SCOPE = "candidate-create"
SOURCE_FIELDS = {"sourceVersionId", "sourceAnalysisId"}
TOPOLOGY_FIELDS = ("resources", "occurrences")
MAX_EDIT_BYTES = 262144
MAX_SUGGESTION_CARD_IDS = 500  # Same maximum as the editable resource table.


def _editable(topology):
    return {field: topology[field] for field in TOPOLOGY_FIELDS}


def serialize(candidate):
    answer = {
        "candidateIaId": str(candidate.pk),
        "revision": candidate.revision,
        "sourceVersionId": str(candidate.selection.version_id),
        "sourceAnalysisId": str(candidate.selection.analysis_id),
        "editableTopology": _editable(candidate.topology),
    }
    if "startingLevel" in candidate.topology:
        answer["startingLevel"] = candidate.topology["startingLevel"]
    return answer


def latest_id(selected):
    """Find the last creation receipt for this actor's exact source, regardless of filter."""
    return _latest_id(
        selected.actor_id, selected.workspace_id, selected.study_id,
        selected.version_id, selected.analysis_id, selected.cohort_id,
        selected.generation, selected.contributor_ids,
    )


def _latest_id(actor_id, workspace_id, study_id, version_id, analysis_id, cohort_id,
               generation, contributors):
    matches = Candidate.objects.filter(
        selection__actor_id=actor_id,
        selection__workspace_id=workspace_id,
        selection__study_id=study_id,
        selection__version_id=version_id,
        selection__analysis_id=analysis_id,
        selection__cohort_id=cohort_id,
        selection__generation=generation,
        selection__contributor_ids=contributors,
        selection__revoked=False,
    ).values("pk")
    candidate_id = (
        Receipt.objects.filter(actor_id=actor_id, scope=CREATE_SCOPE, object_id__in=matches)
        .order_by("-pk")
        .values_list("object_id", flat=True)
        .first()
    )
    return str(candidate_id) if candidate_id is not None else None


def source_metadata(user, source, *, resources=None):
    study_id, version_id = source["studyId"], source["versionId"]
    public = ports.authorized_version(user, study_id, version_id)
    with handoff.scope(public.workspace_id, resources), transaction.atomic():
        authorized = naming.authorized_source(user, study_id, version_id)
        if authorized.workspace_id != public.workspace_id or authorized.method != "card-sort":
            raise Problem("NOT_FOUND", 404)
        result_id, generation, contributors = delivery.card_source_stamp(
            authorized, source["jobId"], source["cohortId"]
        )
        latest = _latest_id(user.pk, authorized.workspace_id, study_id, version_id,
                            result_id, source["cohortId"], generation, contributors)
        return {**source, "analysisId": str(result_id), "latestCandidateIaId": latest}


def _check_starting_level(depth):
    if type(depth) is not int or depth < 1:
        raise Problem("INVALID_STARTING_LEVEL", 422)


def _frontier(linkage, depth):
    if not linkage:
        raise Problem("INVALID_STARTING_LEVEL", 422)
    nodes = {row["nodeId"]: row for row in linkage["nodes"]}
    pending = [(linkage["rootNodeId"], 0)]
    frontier = []
    reached_depth = False
    seen = set()
    while pending:
        node_id, level = pending.pop()
        if node_id in seen or node_id not in nodes:
            raise Problem("INVALID_TOPOLOGY", 422)
        seen.add(node_id)
        node = nodes[node_id]
        left, right = node["leftNodeId"], node["rightNodeId"]
        leaf = left is None and right is None
        if level == depth or leaf:
            frontier.append((leaf, node))
            reached_depth |= level == depth
        else:
            # Stack traversal preserves the source's left-before-right order.
            pending.extend(((right, level + 1), (left, level + 1)))
    if not reached_depth:
        raise Problem("INVALID_STARTING_LEVEL", 422)
    return frontier


def _level_occurrences(frontier, labels, nodes):
    occurrences = []

    def place(card_id, parent, order):
        occurrences.append({
            "occurrenceId": f"candidate-card-{len(occurrences)}",
            "kind": "resource",
            "resourceId": card_id,
            "parentOccurrenceId": parent,
            "order": order,
        })

    def place_members(node, parent, order=0):
        for card_id in node["memberCardIds"]:
            place(card_id, parent, order)
            order += 1
        return order

    def populate(node, parent, depth):
        # Only preserve real, directly named subgroups. Unnamed joins are
        # research evidence, not extra levels of site navigation.
        children = [nodes[node[key]] for key in ("leftNodeId", "rightNodeId")]
        if depth >= 7 or not any(child["nodeId"] in labels for child in children):
            place_members(node, parent)
            return
        order = 0
        for child in children:
            label = labels.get(child["nodeId"])
            if not label:
                order = place_members(child, parent, order)
                continue
            subgroup = f"subgroup-{len(occurrences)}"
            occurrences.append({"occurrenceId": subgroup, "kind": "heading",
                                "displayLabel": label, "parentOccurrenceId": parent,
                                "order": order})
            populate(child, subgroup, depth + 1)
            order += 1

    for index, (leaf, node) in enumerate(frontier):
        members = node["memberCardIds"]
        if leaf:
            card_id, = members
            place(card_id, None, index)
        else:
            group = f"candidate-cluster-{index + 1}"
            occurrences.append({
                "occurrenceId": group,
                "kind": "heading",
                "displayLabel": labels.get(node["nodeId"], f"Group {index + 1}"),
                "parentOccurrenceId": None,
                "order": index,
            })
            populate(node, group, 1)
    return occurrences


def _starting_labels(proof, frontier):
    try:
        rows = naming.verified_rows(proof)
    except Problem as error:
        # Common source/erasure failures still reject the draft. Only a stale
        # naming projection can safely fall back, without exposing any wording.
        if error.code != "NAMING_PROOF_STALE":
            raise
        return {}
    return naming.inline_leaders(rows, [node for leaf, node in frontier if not leaf])


def _starting_topology(proof, starting_level=None):
    source = proof.public.content
    if starting_level is not None:
        _check_starting_level(starting_level)
        if proof.public.method != "card-sort":
            raise Problem("INVALID_STARTING_LEVEL", 422)
    if proof.public.method == "tree-test-v2":
        return {
            "resources": copy.deepcopy(source["resources"]),
            "occurrences": copy.deepcopy(source["occurrences"]),
        }
    cards = source["cards"]
    resources = [{"resourceId": row["cardId"], "label": row["label"]} for row in cards]
    linkage = proof.result.payload.get("dendrogram")
    if starting_level is not None:
        frontier = _frontier(linkage, starting_level)
        nodes = {node["nodeId"]: node for node in linkage["nodes"]}
        branches = [(False, node) for node in nodes.values() if node["leftNodeId"] is not None]
        occurrences = _level_occurrences(frontier, _starting_labels(proof, branches), nodes)
        topology = {"resources": resources, "occurrences": occurrences}
        original_ids = {row["resourceId"] for row in resources}
        _validate_topology(topology, original_ids)
        if sum(row["kind"] == "resource" for row in occurrences) != len(original_ids):
            raise Problem("INVALID_TOPOLOGY", 422)
        # Reject before persistence if the initial draft cannot fit a full PATCH.
        encoded = json.dumps({"editableTopology": topology}, **naming.JSON_OPTIONS).encode("utf-8")
        if len(encoded) > MAX_EDIT_BYTES:
            raise Problem("LIMIT_EXCEEDED", 422)
        return topology
    return _legacy_topology(cards, resources, linkage)


def _legacy_topology(cards, resources, linkage):
    branches = []
    if linkage:
        nodes = {row["nodeId"]: row for row in linkage["nodes"]}
        root = nodes[linkage["rootNodeId"]]
        branches = [
            nodes[node_id]["memberCardIds"]
            for node_id in (root["leftNodeId"], root["rightNodeId"])
            if node_id is not None
        ]
    occurrences = []
    if branches:
        # Copy the two exact top-level branches of the completed linkage,
        # rather than re-cluster or copy arbitrary full-depth merge trees.
        for index, members in enumerate(branches):
            group = f"candidate-cluster-{index + 1}"
            occurrences.append(
                {
                    "occurrenceId": group,
                    "kind": "heading",
                    "displayLabel": f"Cluster {index + 1}",
                    "parentOccurrenceId": None,
                    "order": index,
                }
            )
            for position, card_id in enumerate(members):
                occurrences.append(
                    {
                        "occurrenceId": f"candidate-card-{len(occurrences)}",
                        "kind": "resource",
                        "resourceId": card_id,
                        "parentOccurrenceId": group,
                        "order": position,
                    }
                )
    else:
        occurrences = [
            {
                "occurrenceId": f"candidate-card-{index + 1}",
                "kind": "resource",
                "resourceId": row["cardId"],
                "parentOccurrenceId": None,
                "order": index,
            }
            for index, row in enumerate(cards)
        ]
    return {"resources": resources, "occurrences": occurrences}


def create(user, data, key, *, resources=None):
    if set(data) not in (SOURCE_FIELDS, SOURCE_FIELDS | {"startingLevel"}):
        raise Problem("INVALID_REQUEST", 422)
    starting_level = data.get("startingLevel")
    if "startingLevel" in data:
        _check_starting_level(starting_level)
    version_id, result_id = data["sourceVersionId"], data["sourceAnalysisId"]
    study_id = delivery.source_study(version_id, result_id)
    public = ports.authorized_version(user, study_id, version_id)
    with handoff.scope(public.workspace_id, resources), transaction.atomic():
        if starting_level is not None:
            if public.method != "card-sort":
                raise Problem("INVALID_STARTING_LEVEL", 422)
            naming.authorized_source(user, study_id, version_id)
        proof = delivery.from_result(user, study_id, version_id, result_id=result_id,
                                     naming=starting_level is not None)
        existing, intent = intents.check(user.pk, CREATE_SCOPE, key, data)
        if existing:
            return existing.acknowledgement
        topology = _starting_topology(proof, starting_level)
        if starting_level is not None:
            # Keep server-only provenance in the existing JSON column, not in the PATCH schema.
            topology["startingLevel"] = starting_level
            topology["sourceResourceIds"] = [row["resourceId"] for row in topology["resources"]]
        selected = selection.capture(user, proof)
        candidate = Candidate.objects.create(selection=selected, topology=topology)
        answer = serialize(candidate)
        intents.remember(user.pk, CREATE_SCOPE, key, intent, candidate, answer)
        return answer


def _apply_operations(topology, actions):
    amended = copy.deepcopy(topology)
    resources = {row["resourceId"]: row for row in amended["resources"]}
    placements = {row["occurrenceId"]: row for row in amended["occurrences"]}
    for action in actions:
        if not isinstance(action, dict):
            raise Problem("INVALID_REQUEST", 422)
        if action.get("type") == "renameResource" and set(action) == {
            "type",
            "resourceId",
            "label",
        }:
            resource = resources.get(identifier(action["resourceId"]))
            if resource is None:
                raise Problem("INVALID_TOPOLOGY", 422)
            resource["label"] = action["label"]
        elif action.get("type") == "moveOccurrence" and set(action) == {
            "type",
            "occurrenceId",
            "parentOccurrenceId",
            "position",
        }:
            node = placements.get(identifier(action["occurrenceId"]))
            parent = action["parentOccurrenceId"]
            if node is None or (
                parent is not None and identifier(parent) not in placements
            ):
                raise Problem("INVALID_TOPOLOGY", 422)
            old_parent = node.get("parentOccurrenceId")
            destination = _siblings(placements, parent, without=node)
            position = action["position"]
            if type(position) is not int or not 0 <= position <= len(destination):
                raise Problem("INVALID_ORDER", 422)
            if old_parent != parent:
                for index, child in enumerate(
                    _siblings(placements, old_parent, without=node)
                ):
                    child["order"] = index
            node["parentOccurrenceId"] = parent
            destination.insert(position, node)
            for index, child in enumerate(destination):
                child["order"] = index
        else:
            raise Problem("INVALID_REQUEST", 422)
    return amended


def _siblings(placements, parent, *, without):
    return sorted(
        (
            row
            for row in placements.values()
            if row is not without and row.get("parentOccurrenceId") == parent
        ),
        key=lambda row: row["order"],
    )


def _valid_edit(data):
    if set(data) == {"operations"}:
        actions = data["operations"]
        return isinstance(actions, list) and 1 <= len(actions) <= 32
    return (
        set(data) == {"editableTopology"}
        and isinstance(data["editableTopology"], dict)
        and set(data["editableTopology"]) == set(TOPOLOGY_FIELDS)
    )


def _validate_topology(topology, original_ids=()):
    validate_v2({**topology, "instructionText": "", "tasks": []})
    placed = {row["resourceId"] for row in topology["occurrences"] if row["kind"] == "resource"}
    if not placed.issuperset(original_ids):
        raise Problem("INVALID_TOPOLOGY", 422)


@contextmanager
def _owned_candidate(user, candidate_id, resources):
    candidate = (
        Candidate.objects.select_related("selection")
        .filter(pk=candidate_id, selection__actor_id=user.pk)
        .first()
    )
    if candidate is None:
        raise Problem("NOT_FOUND", 404)
    with (
        handoff.scope(candidate.selection.workspace_id, resources),
        transaction.atomic(),
    ):
        candidate = (
            Candidate.objects.select_for_update(of=("self",))
            .select_related("selection")
            .filter(
                pk=candidate_id,
                selection__actor_id=user.pk,
                selection__workspace_id=candidate.selection.workspace_id,
            )
            .first()
        )
        if candidate is None:
            raise Problem("NOT_FOUND", 404)
        yield candidate


def suggestions(user, candidate_id, card_ids, *, resources=None):
    if not 1 <= len(card_ids) <= MAX_SUGGESTION_CARD_IDS:
        raise Problem("INVALID_REQUEST", 422)
    requested = {identifier(card_id) for card_id in card_ids}
    with _owned_candidate(user, candidate_id, resources) as candidate:
        selected = candidate.selection
        public = naming.authorized_source(user, str(selected.study_id), str(selected.version_id))
        if public.workspace_id != selected.workspace_id:
            raise Problem("COHORT_STALE", 409)
        if public.method != "card-sort":
            raise Problem("NOT_FOUND", 404)

        proof = selection.current(user, selected, naming=True)
        rows = naming.verified_rows(proof)
        source_ids = {card["cardId"] for card in proof.public.content["cards"]}
        result_ids = proof.result.payload.get("cardIds")
        if not isinstance(result_ids, list) or len(result_ids) != len(source_ids) or set(result_ids) != source_ids:
            raise Problem("COHORT_STALE", 409)

        placed = {row["resourceId"] for row in candidate.topology["occurrences"] if row["kind"] == "resource"}
        if not requested <= placed:
            raise Problem("INVALID_REQUEST", 422)
        return {"suggestions": naming.suggestions(rows, requested & source_ids)}


def access(user, candidate_id, *, data=None, expected=None, key=None, resources=None):
    with _owned_candidate(user, candidate_id, resources) as candidate:
        selection.current(user, candidate.selection, hydrate=False)
        if "startingLevel" in candidate.topology:
            naming.authorized_source(user, str(candidate.selection.study_id),
                                     str(candidate.selection.version_id))
        if data is None:
            return serialize(candidate)
        if not _valid_edit(data):
            raise Problem("INVALID_REQUEST", 422)
        scope = "candidate-edit:" + candidate_id
        existing, intent = intents.check(user.pk, scope, key, [expected, data])
        if existing:
            return existing.acknowledgement
        if candidate.revision != expected:
            raise Problem("REVISION_CONFLICT", 409, revision=candidate.revision)
        topology = (
            _apply_operations(_editable(candidate.topology), data["operations"])
            if "operations" in data
            else data["editableTopology"]
        )
        _validate_topology(topology, candidate.topology.get("sourceResourceIds", ()))
        candidate.topology = {**candidate.topology, **topology}
        candidate.revision += 1
        candidate.save(update_fields=["topology", "revision"])
        answer = serialize(candidate)
        intents.remember(user.pk, scope, key, intent, candidate, answer)
        return answer
