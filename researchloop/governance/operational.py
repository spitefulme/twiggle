"""Private bounded operator admission, never imported by public request input.

The journal reader is intentionally separate from the process-local write grant.
No flag enables web admission. Backup qualification is a distinct signed owner
receipt: this consumer does not pretend that hashing a dump validates a restore.
"""
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
import hashlib
import hmac
import json
import os
from pathlib import Path
import stat
from uuid import UUID

from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.serializers.json import DjangoJSONEncoder
from django.db import connection, transaction
from django.utils import timezone

from researchloop.governance import authority
from researchloop.governance.gate import delivery_gate, maintenance_gate
from researchloop.governance.models import ErasureCase, Ledger
from researchloop.identity.services import lock_administrator
from researchloop.studies.models import Study

_GRANT = ContextVar('u5_private_operator_grant', default=None)
FIELDS = {'format','runId','workspace','administrator','credentialRef','runtime',
          'database','targets','protected','backup','confirmation'}
CONFIRMATION = 'PERMANENTLY ERASE EXACT TEN STUDIES; RETAIN OPAQUE AUDIT TOMBSTONES'


def digest(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':'),
        cls=DjangoJSONEncoder).encode()).hexdigest()


def admission_held():
    return type(_GRANT.get()) is _Admission


@dataclass(frozen=True)
class _Admission:
    manifest: dict
    digest: str

    def __reduce__(self):
        raise TypeError('Private operator admission is not serializable')


def _deny():
    raise authority.Unavailable()


def private_bytes(path, limit=8*1024*1024):
    p=Path(path)
    if not p.is_absolute(): _deny()
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or s.st_mode&0o077 or s.st_size>limit:
            _deny()
        return f.read(limit+1)


def database_identity():
    with connection.cursor() as c:
        c.execute("SELECT current_database(), (SELECT oid::text FROM pg_database WHERE datname=current_database()), current_user, host(inet_server_addr()), inet_server_port()")
        name,oid,user,host,port=c.fetchone()
    return {'name':name,'oid':oid,'user':user,'host':host,'port':port}


def runtime_identity():
    # Deployment identity is read-only metadata, never a write enable switch.
    image=getattr(settings,'U5_RUNTIME_IMAGE',None)
    if not isinstance(image,str) or len(image.removeprefix('sha256:'))!=64: _deny()
    root=Path(settings.BASE_DIR)
    files={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(root.rglob('*')) if p.is_file() and not p.is_symlink()
        and '__pycache__' not in p.parts and p.suffix not in {'.pyc','.pyo'}
        and not any(part in {'.git','node_modules'} for part in p.relative_to(root).parts)}
    return {'image':image,'source':digest(files)}


def scope_hash(study_id):
    """Hash actual FK/UUID ownership closure; emit no participant contents.

    This is a preservation/approval check only, NEVER deletion selection. Owner
    dispatch below retains sole erasure authority. The finite full inventory is
    refused above 200000 rows rather than silently truncating a scope proof.
    """
    study=Study.objects.get(pk=study_id)
    models=[m for m in apps.get_models() if m._meta.app_label not in {'auth','contenttypes','sessions','admin'}]
    rows={m._meta.label:list(m.objects.order_by(m._meta.pk.name).values()) for m in models}
    if sum(map(len,rows.values()))>200000: _deny()
    selected={'studies.Study':{study.pk},'studies.StudyDraft':{study.draft.pk}}
    refs={str(study.pk),str(study.draft.pk)}
    changed=True
    while changed:
        changed=False
        for m in models:
            changed=_expand_model_scope(m,rows,selected,refs) or changed
    scope={m._meta.label:[r for r in rows[m._meta.label] if r[m._meta.pk.attname] in selected.get(m._meta.label,set())] for m in models}
    return digest({k:v for k,v in scope.items() if v})


def _scope_row_matches(m,label,row,selected,refs):
    related=any(f.is_relation and f.related_model and row.get(f.attname) in selected.get(f.related_model._meta.label,set()) for f in m._meta.fields if f.name not in {'workspace','researcher'})
    refmatch=any(str(v) in refs for k,v in row.items() if k in {'definition_id','study_id','version_id','frozen_revision_id','job_id','cohort_id','analysis_id','response_id','reference','object_id','subject'})
    payloadmatch=label in {'studies.MutationReceipt','evidence_delivery.Receipt'} and any(x in json.dumps(row,cls=DjangoJSONEncoder) for x in refs)
    return related or refmatch or payloadmatch


def _expand_model_scope(m,rows,selected,refs):
    label=m._meta.label
    if label in {'identity.Workspace','identity.Membership','governance.Ledger','governance.Suppression','analysis.WorkerHeartbeat','governance.ErasureCase','governance.ErasureCommand','governance.ErasureAttempt'}:
        return False
    known=selected.setdefault(label,set())
    changed=False
    for row in rows[label]:
        pk=row[m._meta.pk.attname]
        if pk in known: continue
        if _scope_row_matches(m,label,row,selected,refs):
            known.add(pk)
            if isinstance(pk,UUID): refs.add(str(pk))
            changed=True
    return changed


def assert_admission(user,workspace,study,revision):
    grant=_GRANT.get()
    if type(grant) is not _Admission: _deny()
    m=grant.manifest
    if (workspace!=m['workspace'] or user.pk!=m['administrator'] or
        not any(t['id']==str(study) and t['revision']==revision for t in m['targets'])): _deny()


def assert_publication(workspace,entries):
    grant=_GRANT.get()
    if type(grant) is not _Admission or workspace!=grant.manifest['workspace']: _deny()
    previous=authority.read(workspace,initialize=True)
    if not previous.head and not entries: return
    if len(entries)!=len(previous.entries)+1 or tuple(entries[:-1])!=previous.entries: _deny()
    fact=entries[-1]
    if (set(fact)!= {'sequence','id','kind','subject','study','sessions','versions','actor','run'}
        or fact['run']!=grant.digest or fact['kind']!='study' or fact['subject']!=fact['study']
        or fact['actor']!=str(grant.manifest['administrator'])
        or fact['sequence']!=len(entries)
        or fact['study'] not in {t['id'] for t in grant.manifest['targets']}): _deny()


def assert_preimage(study,journal):
    grant=_GRANT.get()
    if type(grant) is not _Admission: _deny()
    if any(f['study']==str(study.pk) for f in journal.entries): return
    expected=next(t for t in grant.manifest['targets'] if t['id']==str(study.pk))
    if scope_hash(study.pk)!=expected['scopeHash']: _deny()


def assert_source(workspace,study_id,subjects=()):
    """Narrow source fence independent of mutable study rows and DB rollback."""
    ledger=Ledger.objects.filter(workspace_id=workspace).first()
    if ledger is not None:
        authority.assert_current(ledger)
    if not authority.operational(): return
    if ledger is None: _deny()
    journal=authority.read(workspace)
    refs=set(map(str,subjects))
    if any(f['study']==str(study_id) or refs.intersection(f['sessions']) for f in journal.entries):
        from researchloop.interaction.errors import Problem
        raise Problem('SOURCE_REVOKED',403)


def _validate(manifest,reviewed,*,resume=False):
    m=_validate_manifest_header(manifest,reviewed)
    _validate_scope_items(m)
    _validate_backup(m)
    user=_validate_administrator(m)
    _validate_current_scope(m,reviewed,resume)
    return user


def _validate_manifest_header(manifest,reviewed):
    if not isinstance(manifest,dict) or set(manifest)!=FIELDS or digest(manifest)!=reviewed: _deny()
    m=manifest
    if m['format']!='twiggle-operational-study-erasure-v1' or m['confirmation']!=CONFIRMATION: _deny()
    UUID(m['runId'])
    if type(m['workspace']) is not int or type(m['administrator']) is not int: _deny()
    if m['runtime']!=runtime_identity() or m['database']!=database_identity(): _deny()
    return m


def _validate_scope_item(item):
    if set(item)!= {'id','revision','scopeHash'}: _deny()
    if str(UUID(item['id']))!=item['id'] or type(item['revision']) is not int or item['revision']<1: _deny()
    if len(item['scopeHash'])!=64: _deny()


def _validate_scope_items(m):
    ids=[]
    for field,count in [('targets',10),('protected',6)]:
        items=m[field]
        if not isinstance(items,list) or len(items)!=count: _deny()
        for item in items:
            _validate_scope_item(item)
            ids.append(item['id'])
    if len(set(ids))!=16: _deny()


def _validate_backup(m):
    # A backup receipt is independently qualified and signed by its owner.
    # It must cover this exact database AND all 16 before-image scope hashes.
    backup=m['backup']
    if set(backup)!= {'path','sha256','validationRef'}: _deny()
    if hashlib.sha256(private_bytes(backup['path'],512*1024*1024)).hexdigest()!=backup['sha256']: _deny()
    receipt=json.loads(private_bytes(backup['validationRef']))
    value=receipt['value']
    if not hmac.compare_digest(authority.seal(value),receipt['signature']): _deny()
    expected={item['id']:item['scopeHash'] for item in m['targets']+m['protected']}
    if set(value)!= {'kind','database','sha256','scopeHashes','validatedAt','restoreVerified'}: _deny()
    if value['kind']!='u5-qualified-backup-v1' or value['restoreVerified'] is not True or value['sha256']!=backup['sha256'] or value['database']!=m['database'] or value['scopeHashes']!=expected: _deny()
    from django.utils.dateparse import parse_datetime
    when=parse_datetime(value['validatedAt'])
    if when is None or timezone.is_naive(when) or not 0<=(timezone.now()-when).total_seconds()<=3600: _deny()


def _validate_administrator(m):
    user=get_user_model().objects.get(pk=m['administrator'])
    # check_password without a setter cannot upgrade or modify the stored hash.
    from django.contrib.auth.hashers import check_password
    secret=private_bytes(m['credentialRef'],4096).decode().strip()
    if not check_password(secret,user.password,setter=None): _deny()
    lock_administrator(user,m['workspace'])
    return user


def _validate_current_scope(m,reviewed,resume):
    known=[]
    if authority.configured():
        known=list(authority.read(m['workspace'],initialize=True).entries)
    allowed={t['id'] for t in m['targets']}
    if any(f.get('run')==reviewed and f['study'] not in allowed for f in known): _deny()
    for field in ['protected','targets']:
        for item in m[field]:
            _validate_current_item(item,field,m,known,reviewed,resume)


def _validate_current_item(item,field,m,known,reviewed,resume):
    admitted=[f for f in known if f['study']==item['id']]
    if admitted:
        if field=='protected' or not resume or any(f.get('run')!=reviewed for f in admitted): _deny()
        return
    study=Study.objects.select_for_update().filter(pk=item['id'],workspace_id=m['workspace']).first()
    if study is None or study.state=='deleted' or study.draft.revision!=item['revision'] or scope_hash(item['id'])!=item['scopeHash']: _deny()


@contextmanager
def admitted(manifest,reviewed,*,resume=False):
    """Private command-only grant. Caller holds maintenance and delivery gates."""
    if not authority.operational() or getattr(settings,'U1_ALLOW_SYNTHETIC',False): _deny()
    user=_validate(manifest,reviewed,resume=resume)
    token=_GRANT.set(_Admission(manifest,reviewed))
    try: yield user
    finally: _GRANT.reset(token)


def run(manifest,reviewed,*,apply=False,max_steps=40):
    """Dry-run by default; bounded resume through actual U2/U3/U4 owner ports."""
    from researchloop.governance import coordinator
    if type(max_steps) is not int or not 1<=max_steps<=64: _deny()
    workspace=manifest.get('workspace')
    # Serialize operators; coordinator owns short delivery gates and owner leases.
    with maintenance_gate(workspace,exclusive=True):
        with delivery_gate(workspace,True),transaction.atomic():
            with admitted(manifest,reviewed,resume=True) as user:
                if not apply: return {'dryRun':True,'targetCount':10,'protectedCount':6}
                _initialize_journal(workspace,coordinator)
        # Retain maintenance exclusion, but run_one uses its own shared lease:
        # a distinct namespace operator gate avoids self-deadlocking. Owner work
        # is dispatched below only after exiting this exclusive setup section.
    with _operator_gate(workspace):
        # A crash after the SECOND (or later) durable append can leave an
        # earlier case first in the allowlist. Reconcile the authenticated one-
        # append successor through the existing coordinator before replaying
        # those earlier cases; never reset heads or workspace generations.
        coordinator._replay_unprojected_append(workspace)
        with delivery_gate(workspace,True),transaction.atomic():
            user=_validated_operator_user(manifest,reviewed)
        token=_GRANT.set(_Admission(manifest,reviewed))
        try:
            for item in manifest['targets']:
                coordinator.admit_study(user,workspace,item['id'],revision=item['revision'])
        finally: _GRANT.reset(token)
        steps=0
        while steps<max_steps and coordinator.run_one(workspace): steps+=1
        for item in manifest['protected']:
            if scope_hash(item['id'])!=item['scopeHash']: _deny()
        cases=ErasureCase.objects.filter(workspace_id=workspace,study_id__in=[x['id'] for x in manifest['targets']],kind='study')
        complete=cases.count()==10 and not cases.exclude(status='completed').exists()
        return {'dryRun':False,'complete':complete,'ownerSteps':steps,'targetCount':10,'protectedCount':6,'opaqueTombstonesRetained':True}


def _initialize_journal(workspace,coordinator):
    ledger=coordinator.ledger_for_update(workspace)
    journal=authority.read(workspace,initialize=True)
    if not journal.head:
        if ledger.u5_head or ledger.u5_epoch or ledger.u5_quarantined: _deny()
        coordinator.project(ledger,authority.publish(workspace,0,()))
    elif not journal.entries and not ledger.u5_head:
        coordinator.project(ledger,journal)


def _validated_operator_user(manifest,reviewed):
    """Return the admitted actor after the grant context has finalized."""
    with admitted(manifest,reviewed,resume=True) as user:
        return user


@contextmanager
def _operator_gate(workspace):
    from researchloop.governance.gate import _gate
    with _gate(17107,workspace,True,500): yield
