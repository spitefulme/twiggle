"""Durable, shared captions for exact source-bound analytical binary branches.

This store never changes source results, participant labels, candidates or exports.
"""
import uuid
from django.db import connection, transaction
from researchloop.analysis import delivery, ports
from researchloop.cards.labels import validate_label
from researchloop.evidence_delivery import handoff, intents
from researchloop.evidence_delivery.models import AnalysisDisplayNames
from researchloop.interaction.errors import Problem
from researchloop.studies.services import get_study

SOURCE_KEYS = {'versionId', 'jobId', 'cohortId', 'analysisId'}


def binding(query):
    if set(query) != SOURCE_KEYS or any(len(query.getlist(k)) != 1 for k in SOURCE_KEYS):
        raise Problem('INVALID_REQUEST', 422)
    return {key: str(uuid.UUID(query[key])) for key in SOURCE_KEYS}


def serialize(study_id, source, row):
    return {'studyId': str(study_id), **source,
            'revision': row.revision if row else 0,
            'names': row.names if row else {}}


def access(user, study_id, source, *, data=None, expected=None, key=None, resources=None):
    public = ports.authorized_version(user, study_id, source['versionId'])
    with handoff.scope(public.workspace_id, resources), transaction.atomic():
        # Same study lock as lifecycle revocation; validate AFTER acquiring it.
        study = get_study(user, study_id, True)
        if study.state == 'revoked':
            raise Problem('SOURCE_REVOKED', 403)
        # Reopening the study does not un-revoke an older published version.
        # The owning port checks that exact version under the lifecycle lock.
        ports.authorized_version(user, study_id, source['versionId'],
                                 lock=True, reject_revoked=True)
        proof = delivery.from_result(user, study_id, source['versionId'], job_id=source['jobId'])
        if (str(proof.result.pk) != source['analysisId'] or
                str(proof.result.cohort_id) != source['cohortId'] or
                proof.public.method != 'card-sort'):
            raise Problem('COHORT_STALE', 409)
        # Serialize even first creation. Unique job constraint backs up this lock;
        # no GET creates rows. Scope is shared, never actor-specific.
        with connection.cursor() as cursor:
            cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                           ['analysis-display-names:' + source['jobId']])
        row = AnalysisDisplayNames.objects.filter(job_id=source['jobId']).first()
        if row and (row.workspace_id != public.workspace_id or
                    str(row.study_id) != str(study.pk) or
                    str(row.version_id) != source['versionId'] or
                    str(row.cohort_id) != source['cohortId'] or
                    str(row.analysis_id) != source['analysisId']):
            raise Problem('COHORT_STALE', 409)
        if data is None:
            return serialize(study.pk, source, row)
        if set(data) != {'nodeId', 'displayName'}:
            raise Problem('INVALID_REQUEST', 422)
        node_id = data['nodeId']
        if not isinstance(node_id, str):
            raise Problem('INVALID_BRANCH', 422)
        nodes = proof.result.payload.get('dendrogram', {}).get('nodes', [])
        branch = next((n for n in nodes if n['nodeId'] == node_id), None)
        if not branch or branch.get('leftNodeId') is None or branch.get('rightNodeId') is None:
            raise Problem('INVALID_BRANCH', 422)
        validate_label(data['displayName'])
        scope = 'analysis-display-names:' + source['jobId']
        prior, intent = intents.check(user.pk, scope, key, [source, expected, data])
        if prior:
            return prior.acknowledgement
        revision = row.revision if row else 0
        if expected != revision:
            raise Problem('REVISION_CONFLICT', 409, revision=revision)
        if row is None:
            row = AnalysisDisplayNames(workspace_id=public.workspace_id, study_id=study.pk,
                version_id=source['versionId'], job_id=source['jobId'],
                cohort_id=source['cohortId'], analysis_id=source['analysisId'])
        row.names = {**row.names, node_id: data['displayName']}
        row.revision = revision + 1
        row.save()
        answer = serialize(study.pk, source, row)
        intents.remember(user.pk, scope, key, intent, row, answer)
        return answer
