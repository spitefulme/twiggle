"""Minimal original-label aggregates for one authorized immutable card analysis.

No selections, captures, caption changes or individual-inspection audit calls.
The delivery owner revalidates every captured raw digest in a batched projection;
only that qualified projection may restore omitted original wording/ownership.
"""
import json
import re
import uuid
from collections import defaultdict
from django.db import transaction
from researchloop.analysis import delivery, ports
from researchloop.cards.topology import CARD_LIMIT
from researchloop.evidence_delivery import handoff
from researchloop.interaction.errors import Problem
from researchloop.studies.services import get_study

SOURCE_KEYS = {'versionId', 'jobId', 'cohortId'}
PAGE_KEYS = {'branchId', 'offset'}
NODE_ID = re.compile(r'merge:[1-9]\d{0,2}', re.ASCII)
OFFSET = re.compile(r'0|[1-9]\d{0,3}', re.ASCII)
JSON_OPTIONS = {'ensure_ascii': False, 'separators': (',', ':')}
INLINE_BYTES = 12 * 1024
PAGE_BYTES = 64 * 1024
INLINE_NAMES = 8
PAGE_NAMES = 16


def binding(query):
    keys = set(query)
    if keys not in (SOURCE_KEYS, SOURCE_KEYS | PAGE_KEYS) or any(len(query.getlist(k)) != 1 for k in keys):
        raise Problem('INVALID_REQUEST', 422)
    source = {key: str(uuid.UUID(query[key])) for key in SOURCE_KEYS}
    if keys == SOURCE_KEYS:
        return source, None
    branch_id, offset = query['branchId'], query['offset']
    if not NODE_ID.fullmatch(branch_id) or not OFFSET.fullmatch(offset):
        raise Problem('INVALID_REQUEST', 422)
    return source, (branch_id, int(offset))


def _index_direct_names(row, wanted, index):
    direct = defaultdict(list)
    for card, group_id in row['membership'].items():
        direct[group_id].append(card)
    for group in row['groups']:
        if group.get('owner') not in {'participant', 'fixed'}:
            raise Problem('COHORT_STALE', 409)
        if group['owner'] == 'participant':
            cards = frozenset(direct[group['groupId']])
            if cards in wanted:
                index[cards][group['label']].add(row['responseId'])


def aggregate(rows, nodes):
    """Exact DIRECT card sets, literal labels, per-label response dedup/union."""
    branches = [node for node in nodes if node.get('leftNodeId') is not None and node.get('rightNodeId') is not None]
    wanted = {frozenset(node['memberCardIds']) for node in branches}
    index = defaultdict(lambda: defaultdict(set))
    for row in rows:
        _index_direct_names(row, wanted, index)
    result = []
    for node in branches:
        labels = index.get(frozenset(node['memberCardIds']), {})
        names = [{'label': label, 'count': len(responses)} for label, responses in labels.items()]
        # Python code-point ordering differs from ECMAScript for astral text.
        names.sort(key=lambda item: (-item['count'], item['label'].encode('utf-16-be', 'surrogatepass')))
        covered = set().union(*labels.values()) if labels else set()
        result.append({'branchId': node['nodeId'], 'names': names,
                       'matchedResponseCount': len(covered)})
    return result


def _prefix(names, budget):
    result = []
    for name in names:
        budget -= len(json.dumps(name, **JSON_OPTIONS).encode('utf-8')) + 1
        if budget < 0:
            break
        result.append(name)
    return result


def _summary(branches):
    # A card analysis has at most CARD_LIMIT-1 internal merge IDs, each a short
    # ASCII merge:N. Exact counters/IDs plus <=12 KiB of leading names per
    # branch cannot fill the existing 2 MiB envelope (even for long graphemes).
    return [{'branchId': branch['branchId'], 'matchedResponseCount': branch['matchedResponseCount'],
             'distinctNameCount': len(branch['names']),
             'names': _prefix(branch['names'][:INLINE_NAMES], INLINE_BYTES)} for branch in branches]


def _detail(branches, offset):
    if not branches or offset >= len(branches[0]['names']):
        raise Problem('INVALID_REQUEST', 422)
    branch = branches[0]
    names = branch['names']
    page = _prefix(names[offset:offset + PAGE_NAMES], PAGE_BYTES)
    # A single accepted name can exceed the soft page target, but must fit:
    # its ASCII JSON form was a subset of an accepted participant snapshot
    # (<= 2 MiB - 262144 - 16384). UTF-8 JSON is no larger on admissible text.
    # The unchanged HTTP delivery gate still checks actual encoded bytes.
    if not page:
        page = [names[offset]]
    end = offset + len(page)
    return {'branchId': branch['branchId'], 'matchedResponseCount': branch['matchedResponseCount'],
            'distinctNameCount': len(names), 'offset': offset, 'nextOffset': end if end < len(names) else None,
            'names': page}


def _projection(rows, payload, page):
    nodes = (payload.get('dendrogram') or {}).get('nodes', [])
    if page is not None:
        branch_id, offset = page
        return _detail(aggregate(rows, [node for node in nodes if node['nodeId'] == branch_id]), offset)
    branches = aggregate(rows, nodes)
    if len(branches) >= CARD_LIMIT or any(not NODE_ID.fullmatch(branch['branchId']) for branch in branches):
        raise Problem('COHORT_STALE', 409)
    return {'branches': _summary(branches)}


def authorized_source(user, study_id, version_id):
    """Lock and authorize a source that may deliver original participant labels."""
    study = get_study(user, study_id, True)
    if study.state == 'revoked':
        raise Problem('SOURCE_REVOKED', 403)
    return ports.authorized_version(user, study_id, version_id, lock=True, reject_revoked=True)


def verified_rows(proof):
    """Validate the naming-only projection inside the caller's delivery gate."""
    cohort, payload = proof.result.cohort, proof.result.payload
    if (proof.public.method != 'card-sort' or
            cohort.frozen_revision_id != proof.public.frozen_revision_id):
        raise Problem('COHORT_STALE', 409)
    rows = proof.selected('included')
    ids = cohort.included_response_ids
    if (len(ids) != len(set(ids)) or {row['responseId'] for row in rows} != set(ids) or
            len(rows) != cohort.counts['included'] or payload['counts'] != cohort.counts or
            payload['cohort']['includedResponseIds'] != ids):
        raise Problem('COHORT_STALE', 409)
    if not all(row['namingFactMatches'] for row in proof.rows):
        raise Problem('NAMING_PROOF_STALE', 409)
    return rows


def inline_leaders(rows, nodes):
    """First exact participant name visible in the bounded analysis summary, by branch."""
    return {branch['branchId']: branch['names'][0]['label']
            for branch in _summary(aggregate(rows, nodes)) if branch['names']}


def _group_overlaps(row, groups, card_ids):
    overlaps = defaultdict(int)
    for card_id in card_ids:
        group_id = row['membership'].get(card_id)
        # The owner validated this forest as part of the submitted snapshot.
        while group_id is not None:
            overlaps[group_id] += 1
            group_id = groups[group_id].get('parentGroupId')
    return overlaps


def suggestions(rows, card_ids):
    """Rank IA names from verified eligible rows, not exact Results branches."""
    best_overlap, usage = {}, defaultdict(int)
    for row in rows:
        if row['status'] != 'submitted' or row['structuralStatus'] != 'valid' or 'excluded' in row['statuses']:
            raise Problem('COHORT_STALE', 409)
        groups = {group['groupId']: group for group in row['groups']}
        overlaps = _group_overlaps(row, groups, card_ids)
        observed = set()
        for group_id, overlap in overlaps.items():
            group = groups[group_id]
            if group.get('owner') not in {'participant', 'fixed'}:
                raise Problem('COHORT_STALE', 409)
            if group['owner'] == 'participant':
                label = group['label']
                best_overlap[label] = max(best_overlap.get(label, 0), overlap)
                observed.add(label)
        for label in observed:
            usage[label] += 1
    return sorted(usage, key=lambda label: (-best_overlap[label], -usage[label], label.encode('utf-16-be')))


def read(user, study_id, source, page=None, *, resources=None):
    public = ports.authorized_version(user, study_id, source['versionId'])
    with handoff.scope(public.workspace_id, resources), transaction.atomic():
        authorized_source(user, study_id, source['versionId'])
        proof = delivery.from_result(user, study_id, source['versionId'],
                                     job_id=source['jobId'], naming=True)
        cohort, payload = proof.result.cohort, proof.result.payload
        if str(cohort.pk) != source['cohortId']:
            raise Problem('COHORT_STALE', 409)
        rows = verified_rows(proof)
        return {'studyId': str(study_id), **source, 'analysisId': str(proof.result.pk),
                'frozenRevisionId': str(cohort.frozen_revision_id),
                'evidenceRevision': cohort.evidence_revision,
                'annotationRevision': cohort.annotation_revision,
                'metric': cohort.snapshot['metric'], 'cohortFingerprint': cohort.fingerprint,
                'denominator': len(rows),
                **_projection(rows, payload, page)}