import json
from django.http import JsonResponse
from researchloop.evidence_delivery import display_names
from researchloop.interaction.errors import Problem


def response(request, study_id, resources):
    source = display_names.binding(request.GET)
    if request.method == 'GET':
        return JsonResponse(display_names.access(request.user, study_id, source, resources=resources))
    if request.method != 'PATCH':
        raise Problem('METHOD_NOT_ALLOWED', 405)
    key = request.headers.get('Idempotency-Key', '')
    revision = request.headers.get('If-Match', '')
    if int(request.META.get('CONTENT_LENGTH') or 0) > 262144:
        raise Problem('INVALID_REQUEST', 422)
    if (not 16 <= len(key) <= 128 or len(request.body) > 262144 or
            not revision.isascii() or not revision.isdigit() or len(revision) > 12):
        raise Problem('INVALID_REQUEST', 422)
    data = json.loads(request.body)
    if not isinstance(data, dict):
        raise Problem('INVALID_REQUEST', 422)
    return JsonResponse(display_names.access(request.user, study_id, source,
        data=data, expected=int(revision), key=key, resources=resources))
