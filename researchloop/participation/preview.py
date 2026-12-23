"""Stateless researcher rehearsal. No model writes, receipts, recruitment or analysis.

Only authorization and compact draft resolution read the database. Signed state lives in the
researcher's frame memory and is never a participant capability or evidence.
"""
import copy
import json
from types import SimpleNamespace
from uuid import uuid4

from django.core import signing
from django.http import JsonResponse

from researchloop.cards.services import validate as validate_cards
from researchloop.interaction.errors import Problem
from researchloop.participation import sort_operations, tree_state
from researchloop.participation.projections import initial_state, card_view, participant_view
from researchloop.participation.sort_state import complete as sort_complete
from researchloop.studies import services as studies
from researchloop.trees.services import patch_item_v2, validate_item_tree, validate as validate_tree, apply as apply_tree, complete as tree_complete
from researchloop.trees.transport import TREE_DEFINITION_BYTES, TREE_REHEARSAL_BYTES, read_tree_body

SALT = 'twiggle.researcher-rehearsal.v1'
MAX_AGE = 3600


class _UTF8PacketJSON:
    # Legacy packets contain ASCII JSON. UTF-8 also accepts them, and avoids
    # escape expansion of a large compact delta before base64 encoding.
    def dumps(self, data):
        return json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

    def loads(self, data):
        return json.loads(data.decode('utf-8'))


def _reply(state, content):
    method = state['method']
    if method == 'card-sort':
        view = card_view(state['working'], content, state['undoId'])
    elif method == 'tree-test-v2':
        view = tree_state.projection(state['working'], content)
    else:
        session = SimpleNamespace(state=state['working'], version=SimpleNamespace(content=content, study=SimpleNamespace(method=method)))
        view = participant_view(session)
    return {
        'previewMode': True, 'packet': signing.dumps(
            state, salt=SALT, compress=True,
            serializer=_UTF8PacketJSON if 'draftRevision' in state else signing.JSONSerializer),
        'sessionId': state['id'], 'method': method, 'studyTitle': state['title'],
        'revision': state['revision'], 'status': state['status'],
        'participantView': view,
    }


def _advance(state, content, action, data):
    if state['status'] != 'active':
        raise Problem('TERMINAL_SESSION', 409)
    method = state['method']
    if action == 'submit':
        if not isinstance(data, dict) or set(data) != {'expectedRevision'} or data['expectedRevision'] != state['revision']:
            raise Problem('REVISION_CONFLICT', 409)
        valid = sort_complete(state['working'], content) if method == 'card-sort' else tree_complete(state['working'], content)
        if not valid:
            raise Problem('INCOMPLETE_RESPONSE')
        state['status'] = 'submitted'
        return
    if action != 'operate' or not isinstance(data, dict) or set(data) != {'sequence','operationKind','payload'} or not isinstance(data['payload'], dict):
        raise Problem('INVALID_OPERATION')
    if type(data['sequence']) is not int or data['sequence'] != state['revision'] + 1:
        raise Problem('REVISION_CONFLICT', 409)
    if method == 'card-sort':
        if data['operationKind'] == 'undo':
            if data['payload'] != {'operationId':state['undoId']} or not state['undoId']:
                raise Problem('INVALID_OPERATION')
            state['working'] = state['undo']; state['undo'] = None; state['undoId'] = None
        else:
            prior = copy.deepcopy(state['working'])
            operation_id = str(uuid4())
            state['working'], _ = sort_operations.apply(state['working'], content, data, operation_id)
            state['undo'], state['undoId'] = prior, operation_id
    else:
        reducer = tree_state.apply if method == 'tree-test-v2' else apply_tree
        state['working'] = reducer(state['working'], content, data)
    state['revision'] += 1


def _compact_content(study, reference):
    draft = study.draft
    studies.check_revision(draft, reference['draftRevision'])
    return validate_item_tree(patch_item_v2(draft.content, reference['itemChanges']), publishing=True)


def response(request, study_id):
    if request.method != 'POST':
        raise Problem('METHOD_NOT_ALLOWED', 405)
    # Every action rechecks current membership; signed packets grant no access.
    study = studies.get_study(request.user, study_id)
    if study.method == 'tree-test-v2':
        body = read_tree_body(request, TREE_REHEARSAL_BYTES)
    else:
        body = request.body
        if len(body) > 262144:
            raise Problem('INVALID_REQUEST')
    data = json.loads(body)
    if not isinstance(data, dict):
        raise Problem('INVALID_REQUEST')
    if data.get('action') == 'start':
        if len(body) > TREE_DEFINITION_BYTES:
            raise Problem('INVALID_REQUEST')
        if set(data) == {'action', 'draftRevision', 'itemChanges'} and study.method == 'tree-test-v2':
            reference = {'draftRevision': data['draftRevision'], 'itemChanges': data['itemChanges']}
            content = _compact_content(study, reference)
        elif set(data) == {'action','content'}:
            content = data['content']
            if study.method == 'card-sort': validate_cards(content)
            elif study.method == 'tree-test-v2': validate_item_tree(content, publishing=True)
            elif study.method == 'tree-test': validate_tree(content)
            else: raise Problem('INVALID_METHOD')
            reference = {'content': content}
        else:
            raise Problem('INVALID_REQUEST')
        version = SimpleNamespace(content=content, study=study)
        state = {'actor':str(request.user.pk), 'study':str(study.pk), 'method':study.method,
                 'title':study.title, **reference, 'working':initial_state(version),
                 'revision':0, 'status':'active', 'id':'preview-'+str(uuid4()),
                 'undo':None, 'undoId':None}
    else:
        if set(data) != {'action','packet','data'} or not isinstance(data['packet'], str):
            raise Problem('INVALID_REQUEST')
        try:
            state = signing.loads(data['packet'], salt=SALT, max_age=MAX_AGE, serializer=_UTF8PacketJSON)
        except signing.BadSignature:
            raise Problem('PREVIEW_EXPIRED_OR_INVALID') from None
        if (state['actor'],state['study'],state['method']) != (str(request.user.pk),str(study.pk),study.method):
            raise Problem('INVALID_PREVIEW')
        content = _compact_content(study, state) if 'draftRevision' in state else state['content']
        _advance(state, content, data['action'], data['data'])
    result = JsonResponse(_reply(state, content))
    result['Cache-Control'] = 'no-store'
    return result
