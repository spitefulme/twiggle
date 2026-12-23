"""Caption owner cleanup inside existing admitted erasure transactions.

No global orphan sweep: callers supply an owned whole study or exact affected
cohort IDs before removing their attribution. All actors' historical ACKs go too.
"""
from django.db.models import Q
from researchloop.evidence_delivery.models import AnalysisDisplayNames, Receipt

SCOPE_PREFIX = 'analysis-display-names:'


def _erase(rows, acknowledged_scope):
    ids = list(rows.values_list('pk', flat=True))
    receipts = Receipt.objects.filter(
        Q(object_id__in=ids) |
        (Q(scope__startswith=SCOPE_PREFIX) & acknowledged_scope)
    )
    # Also catches a scoped restored ACK whose caption row has already gone.
    count = receipts.delete()[0]
    names = rows.delete()[0]
    return {'displayNames': names, 'displayNameReceipts': count}


def erase_cohorts(workspace_id, cohort_ids):
    cohort_ids = [str(value) for value in cohort_ids]
    return _erase(
        AnalysisDisplayNames.objects.filter(workspace_id=workspace_id, cohort_id__in=cohort_ids),
        Q(acknowledgement__cohortId__in=cohort_ids),
    )


def erase_study(workspace_id, study_id):
    return _erase(
        AnalysisDisplayNames.objects.filter(workspace_id=workspace_id, study_id=study_id),
        Q(acknowledgement__studyId=str(study_id)),
    )
