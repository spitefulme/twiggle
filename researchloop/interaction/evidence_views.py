import json
from contextlib import ExitStack
from uuid import UUID

from django.core.exceptions import RequestDataTooBig
from django.http import JsonResponse

from researchloop.analysis.naming import JSON_OPTIONS
from researchloop.evidence_delivery import candidates, downloads, handoff, jobs
from researchloop.identity.services import authorize
from researchloop.interaction.errors import Problem


def handles(parts):
    return parts[0] in {"exports", "downloads", "candidate-ias"} or (
        len(parts) == 3 and parts[0] == "studies" and parts[2] in {"exports", "analysis-display-names", "analysis-naming-evidence"}
    )


def response(request, parts):
    if parts[0] == "downloads":
        if len(parts) == 2 and request.method == "GET":
            return downloads.response(parts[1])
        raise Problem("DOWNLOAD_FORBIDDEN", 403)
    authorize(request.user)
    with ExitStack() as resources:
        return handoff.protect(_owned_response(request, parts, resources), resources)


def _owned_response(request, parts, resources):
    if parts == ["candidate-ias", "source"]:
        if request.method != "GET":
            raise Problem("METHOD_NOT_ALLOWED", 405)
        keys = ("studyId", "versionId", "jobId", "cohortId")
        if set(request.GET) != set(keys) or any(len(request.GET.getlist(key)) != 1 for key in keys):
            raise Problem("INVALID_REQUEST", 422)
        source = {key: request.GET[key] for key in keys}
        try:
            canonical = all(len(value) == 36 and str(UUID(value)) == value for value in source.values())
        except ValueError:
            canonical = False
        if not canonical or "Evidence-Selection" in request.headers:
            raise Problem("INVALID_REQUEST", 422)
        return JsonResponse(candidates.source_metadata(request.user, source, resources=resources),
                            headers={"Cache-Control": "no-store"})
    if len(parts) == 3 and parts[0] == "candidate-ias" and parts[2] == "suggestions":
        if request.method != "GET":
            raise Problem("METHOD_NOT_ALLOWED", 405)
        if (set(request.GET) != {"cardId"} or "Evidence-Selection" in request.headers
                or str(UUID(parts[1])) != parts[1]):
            raise Problem("INVALID_REQUEST", 422)
        result = candidates.suggestions(request.user, parts[1], request.GET.getlist("cardId"), resources=resources)
        return JsonResponse(result, headers={"Cache-Control": "no-store"}, json_dumps_params=JSON_OPTIONS)
    if len(parts) == 3 and parts[0] == "studies" and parts[2] == "analysis-naming-evidence":
        from researchloop.analysis import naming
        if request.method != 'GET':
            raise Problem('METHOD_NOT_ALLOWED', 405)
        source, page = naming.binding(request.GET)
        return JsonResponse(naming.read(request.user, parts[1], source, page, resources=resources),
                            json_dumps_params=naming.JSON_OPTIONS)
    if len(parts) == 3 and parts[0] == "studies" and parts[2] == "analysis-display-names":
        from researchloop.interaction.display_name_views import response as names_response
        return names_response(request, parts[1], resources)
    if len(parts) == 3 and parts[0] == "candidate-ias" and parts[2] == "tree-test":
        return _candidate_tree_test(request, parts[1], resources)
    if request.method == "GET":
        if len(parts) == 2 and parts[0] == "exports":
            return JsonResponse(
                jobs.status(request.user, parts[1], resources=resources)
            )
        if len(parts) == 2 and parts[0] == "candidate-ias":
            return JsonResponse(
                candidates.access(request.user, parts[1], resources=resources)
            )
        raise Problem("NOT_FOUND", 404)
    key = request.headers.get("Idempotency-Key", "")
    if not 16 <= len(key) <= 128 or len(request.body) > 262144:
        raise Problem("INVALID_REQUEST", 422)
    data = json.loads(request.body or b"{}")
    if not isinstance(data, dict):
        raise Problem("INVALID_REQUEST", 422)
    if request.method == "POST" and parts[0] == "studies":
        return JsonResponse(
            jobs.admit(
                request.user,
                parts[1],
                data,
                request.headers.get("Evidence-Selection"),
                key,
                resources=resources,
            ),
            status=202,
        )
    if parts == ["candidate-ias"] and request.method == "POST":
        return JsonResponse(
            candidates.create(request.user, data, key, resources=resources), status=201
        )
    if len(parts) == 2 and parts[0] == "candidate-ias" and request.method == "PATCH":
        revision = request.headers.get("If-Match", "")
        if not revision.isascii() or not revision.isdigit() or len(revision) > 12:
            raise Problem("INVALID_REQUEST", 422)
        return JsonResponse(
            candidates.access(
                request.user,
                parts[1],
                data=data,
                expected=int(revision),
                key=key,
                resources=resources,
            )
        )
    raise Problem("NOT_FOUND", 404)


def _candidate_tree_test(request, candidate_id, resources):
    from researchloop.evidence_delivery.candidate_tree_test import create

    if request.method != "POST":
        raise Problem("METHOD_NOT_ALLOWED", 405)
    key = request.headers.get("Idempotency-Key", "")
    if not 16 <= len(key) <= 128 or "\x00" in key:
        raise Problem("INVALID_REQUEST", 422)
    try:
        body = request.body
    except RequestDataTooBig as error:
        raise Problem("INVALID_REQUEST", 422) from error
    if len(body) > 262144:
        raise Problem("INVALID_REQUEST", 422)
    data = json.loads(body)
    if not isinstance(data, dict):
        raise Problem("INVALID_REQUEST", 422)
    return JsonResponse(create(request.user, candidate_id, data, key, resources=resources), status=201)