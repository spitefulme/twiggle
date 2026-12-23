"""Scoped JSON envelopes for the larger tree-test V2 destinations."""

import json

from researchloop.interaction.errors import Problem

TREE_DEFINITION_BYTES = 4 * 1024 * 1024
# Rehearsal traversals return a signed, compressed packet as base64.
TREE_REHEARSAL_BYTES = 2 * TREE_DEFINITION_BYTES


def full_rehearsal_size(content):
    """UTF-8 byte size of the rollback editor's JSON.stringify start request."""
    payload = {"action": "start", "content": content}
    return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def read_tree_body(request, limit):
    """Read at most one byte beyond the endpoint limit, even without a length."""
    if int(request.META.get("CONTENT_LENGTH") or 0) > limit:
        raise Problem("INVALID_REQUEST")
    body = request.read(limit + 1)
    if len(body) > limit:
        raise Problem("INVALID_REQUEST")
    return body