import {element} from '../u1/api.mjs';
import {namingPageControls,validateNamingEvidence,validateNamingPage} from './naming-evidence.mjs';

// The existing u4 checked-exchange shape, kept local: u1.api's acknowledgement
// whitelist does not accept this endpoint. No router or shared transport changes.
export async function nameExchange(path,{method='GET',data,key,revision,selector,signal}={}) {
  const csrf=document.cookie.split('; ').find(p=>p.startsWith('csrftoken='))?.slice(10)??document.querySelector('[name=csrfmiddlewaretoken]')?.value??'';
  const headers={Accept:'application/json'};
  
if(method!=='GET'){
Object.assign(headers,{'Content-Type':'application/json','X-CSRFToken':csrf,'Idempotency-Key':key});
}

  
if(revision!==undefined){
headers['If-Match']=String(revision);
}

  
if(selector){
headers['Evidence-Selection']=selector;
}

  const timeout=AbortSignal.timeout(10000);
  const response=await fetch('/api/v1'+path,{method,headers,credentials:'same-origin',cache:'no-store',body:data===undefined?undefined:JSON.stringify(data),signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if(!response.ok){
    const body=await response.json().catch(()=>null);
    throw Object.assign(new Error(body?.title??'Request failed'),{problem:{...body,status:response.status??body?.status}});
  }
  const result=await response.json();

  return {result,selector:response.headers.get('Evidence-Selection')};
}
export const localNamingDenial=error=>error.problem?.status===409&&error.problem?.code==='NAMING_PROOF_STALE';
const identityKeys=['studyId','versionId','jobId','cohortId','analysisId'];
const denied=e=>[401,403,404,410].includes(e.problem?.status)||['COHORT_STALE','GOVERNANCE_UNAVAILABLE','SUPPRESSED','ANALYSIS_FENCED','ANALYSIS_ERASURE_PENDING'].includes(e.problem?.code);
const sameSet=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===new Set(a).size&&b.length===new Set(b).size&&a.length===b.length&&a.every(x=>b.includes(x));
const requireValue=condition=>{
if(!condition){
throw new Error('Unrecognized source response');
}
};

// Default string order is UTF-16 code units; explicit so ranking never becomes locale-dependent.
function utf16Order(a,b){
if(a<b){
return -1;
}
if(a>b){
return 1;
}
return 0;
}

// Canonical exact card-set identity. JSON avoids delimiter collisions; duplicates are not a set.
export function cardSetKey(cardIds){
  const sorted=[...cardIds].sort(utf16Order);
  return sorted.every((id,i)=>i===0||id!==sorted[i-1])?JSON.stringify(sorted):null;
}

// One pass over complete rows: exact DIRECT card set -> verbatim label -> distinct response IDs.
// Deliberately literal: no normalized variants, semantic families, aliases or nested descendants.
export function directNameIndex(rows){
  const index=new Map();
  for(const row of rows){
for(const group of row.groups){

if(group.owner!=='participant'){
continue;
}

    const key=cardSetKey(Object.keys(row.membership).filter(card=>row.membership[card]===group.groupId));

if(!index.has(key)){
index.set(key,new Map());
}

    const labels=index.get(key);

if(!labels.has(group.label)){
labels.set(group.label,{label:group.label,responses:new Set(),originals:[]});
}

    const entry=labels.get(group.label);entry.responses.add(row.responseId);
    entry.originals.push({responseId:row.responseId,groupId:group.groupId,parentGroupId:group.parentGroupId??null,label:group.label});
  }
}

  return index;
}

// First-seen label order, as exactNameChoices has always returned.
export function indexedNameChoices(index,cardIds){
  const key=cardSetKey(cardIds),labels=key===null?undefined:index.get(key);
  return labels?[...labels.values()].map(({label,responses,originals})=>({label,count:responses.size,originals})):[];
}

export function exactNameChoices(rows,cardIds) {
  return indexedNameChoices(directNameIndex(rows),cardIds);
}

// Descending distinct-response count, then deterministic UTF-16 lexical tie break.
export function rankNameChoices(choices){
  return [...choices].sort((a,b)=>b.count-a.count||utf16Order(a.label,b.label));
}

const EVIDENCE_CONCURRENCY=4;
// Resolves with the request, or rejects as soon as the hydration is aborted even if transport ignores the signal.
function untilAborted(promise,signal){
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(new Error('Evidence hydration cancelled'));

if(signal.aborted){
stop();
}

    signal.addEventListener('abort',stop,{once:true});
    promise.then(value=>{signal.removeEventListener('abort',stop);resolve(value);},error=>{signal.removeEventListener('abort',stop);reject(error);});
  });
}


function validEvidencePage(page,e,reply,scope,selector,total,ids){return page.versionId===scope.versionId&&page.cohortManifest?.cohortId===scope.cohortId&&e?.analysisId===scope.analysisId&&e.status==='included'&&typeof reply.selector==='string'&&reply.selector.length>0&&(!selector||selector===reply.selector)&&Number.isSafeInteger(e.detailCount)&&e.detailCount===ids.length&&(total===null||total===e.detailCount)&&Array.isArray(e.details);}
function originalEvidenceRow(detail,row,scope,source){
requireValue(detail.responseId===row.responseId&&detail.evidenceId===row.evidenceId&&detail.versionId===scope.versionId&&detail.frozenRevisionId===source.frozenRevisionId&&detail.annotationRevision===source.annotationRevision&&Array.isArray(detail.rawState?.groups)&&detail.rawState.membership&&typeof detail.rawState.membership==='object');
const groups=detail.rawState.groups;requireValue(groups.every(g=>typeof g.groupId==='string'&&typeof g.label==='string'&&['participant','fixed'].includes(g.owner))&&new Set(groups.map(g=>g.groupId)).size===groups.length);
requireValue(Object.values(detail.rawState.membership).every(id=>id===null||groups.some(g=>g.groupId===id)));
return {responseId:row.responseId,groups,membership:detail.rawState.membership};
}

/** One immutable captured source per controller. Mount root before open/load.
 * isCurrent must bind job/cohort/analysis/metric/evidence/annotation/source generation.
 * Recreate on source changes, dispose before unmount. No global name/evidence cache.
 */
export function analysisNames({scope:givenScope,result:givenResult,isCurrent,reauthorize,onNames=()=>{},onEvidence=()=>{},exchange=nameExchange,evidenceExchange=exchange,aggregateEvidence=false}) {
  const scope=structuredClone(givenScope),source=structuredClone(givenResult);
  requireValue(identityKeys.every(k=>typeof scope[k]==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scope[k])));
  requireValue(typeof isCurrent==='function'&&typeof reauthorize==='function');
  requireValue(source.studyId===scope.studyId&&source.versionId===scope.versionId&&source.analysisId===scope.analysisId&&source.cohort?.cohortId===scope.cohortId);
  const branches=new Map(source.dendrogram.nodes.filter(n=>typeof n.leftNodeId==='string'&&typeof n.rightNodeId==='string'&&Array.isArray(n.memberCardIds)).map(n=>[n.nodeId,n]));
  const query=new URLSearchParams(Object.fromEntries(identityKeys.slice(1).map(k=>[k,scope[k]])));
  const base='/studies/'+scope.studyId,path=base+'/analysis-display-names?'+query;
  const namingPath=base+'/analysis-naming-evidence?';
  const namingQuery=()=>new URLSearchParams({versionId:scope.versionId,jobId:scope.jobId,cohortId:scope.cohortId});
  const uid='analysis-name-'+crypto.randomUUID();
  const root=element('div','',{class:'analysis-names'}),dialog=element('dialog','',{class:'analysis-names-dialog',id:uid,'aria-labelledby':uid+'-title','aria-describedby':uid+'-help'});
  const title=element('h2','Name this group',{id:uid+'-title'}),close=element('button','×',{type:'button',class:'secondary','aria-label':'Close group name picker'}),header=element('div','',{class:'analysis-names-header'});
  header.append(title,close);
  const help=element('p','Saved display names are shared with authorized researchers. Original responses and analysis stay unchanged.',{id:uid+'-help',class:'analysis-names-secondary'});
  const input=element('input','',{type:'text',id:uid+'-input',autocomplete:'off'}),label=element('label','Choose or type a name',{for:input.id});
  const options=element('fieldset','',{class:'analysis-names-options'}),originals=element('details','',{class:'analysis-names-originals'}),summary=element('summary','View original names'),originalList=element('div','');originals.append(summary,originalList);
  const status=element('p','Names not yet loaded.',{role:'status','aria-live':'polite',class:'analysis-names-secondary'}),evidenceStatus=element('p','Original names not yet loaded.',{class:'analysis-names-secondary'});
  const saveButton=element('button','Save name',{type:'button',class:'primary'}),retryButton=element('button','Retry',{type:'button',class:'secondary'}),actions=element('div','',{class:'analysis-names-actions'});actions.append(saveButton,retryButton);
  dialog.append(header,help,label,input,options,originals,evidenceStatus,status,actions);root.append(dialog);
  let disposed=false,blocked=false,generation=0,readGeneration=0,evidenceGeneration=0,busy=false,revision=null,names={},index=null,activeNode=null,opener=null,pending=null,verifyIntent=null,retryKind=null;
  let evidence='idle',hydration=null,hydrationAbort=null,editorPager=null,editorPage=null;const branchCache=new Map();
  const current=()=>!disposed&&!blocked&&root.isConnected&&isCurrent();
  const caption=id=>current()&&Object.hasOwn(names,id)?names[id]:'Name group';
  function sync(){input.disabled=busy||!!pending||blocked;saveButton.disabled=busy||!!pending||!!verifyIntent||revision===null||blocked;retryButton.hidden=!retryKind;retryButton.disabled=busy||blocked;options.disabled=busy||!!pending||blocked;}
  function publishEvidence(state){
if(evidence===state){
return;
}
evidence=state;onEvidence(state);}
  function dropEvidence(){resetEditorPages();hydrationAbort?.abort();hydrationAbort=null;hydration=null;index=null;branchCache.clear();}
  function clear(){names={};dropEvidence();revision=null;pending=null;verifyIntent=null;retryKind=null;input.value='';options.replaceChildren();originalList.replaceChildren();onNames({});publishEvidence('idle');sync();}
  function fail(error,kind){
if(!current()){
return;

}
if(denied(error)){blocked=true;generation++;clear();status.textContent='Names unavailable. Reload the authorized result.';
if(dialog.open){
dialog.close();
}
return;}retryKind=kind;
if(pending){retryKind='intent';}else if(verifyIntent){retryKind='verify';}
if(kind!=='evidence'||!pending&&!verifyIntent){status.textContent=kind==='intent'?'Outcome unknown. Retry the exact original save.':'Names unavailable. Retry to check the current source.';}
sync();}
  async function checked(target,request={},transport=exchange){const epoch=generation;await reauthorize();
if(!current()||epoch!==generation){
throw new Error('Source changed');
}
const reply=await transport(target,request);await reauthorize();
if(!current()||epoch!==generation){
throw new Error('Source changed');
}
return reply;}
  function validateSnapshot(value){requireValue(value&&identityKeys.every(k=>value[k]===scope[k])&&Number.isSafeInteger(value.revision)&&value.revision>=0&&value.names&&typeof value.names==='object'&&!Array.isArray(value.names));requireValue(Object.entries(value.names).every(([id,name])=>branches.has(id)&&typeof name==='string'));return value;}
  async function readCurrent(minimum=0){const ticket=++readGeneration;const {result}=await checked(path);validateSnapshot(result);requireValue(result.revision>=minimum);
if(ticket!==readGeneration||!current()){
return false;
}
requireValue(revision===null||result.revision>=revision);revision=result.revision;names=structuredClone(result.names);onNames(structuredClone(names));return true;}
  async function load(){
if(!current()||busy||pending||verifyIntent){
return;
}
status.textContent='Loading saved names…';sync();try{
if(await readCurrent()){retryKind=null;status.textContent='Current saved names loaded.';}}catch(e){fail(e,'metadata');}sync();}
  function choices(id){
    if(aggregateEvidence){return current()&&index!==null&&branches.has(id)?structuredClone(index.get(id).entries):null;}
    return current()&&index!==null&&branches.has(id)?indexedNameChoices(index,branches.get(id).memberCardIds):null;}
  // Ranked public view for the Tree; null until the complete validated cohort is indexed.
  function branchNames(id){
    if(aggregateEvidence){return current()&&index!==null&&branches.has(id)?structuredClone(index.get(id)):null;}
    const list=choices(id);

if(list===null){
return null;
}


if(!branchCache.has(id)){
branchCache.set(id,{entries:rankNameChoices(list).map(({label,count})=>({label,count})),respondents:new Set(list.flatMap(entry=>entry.originals.map(original=>original.responseId))).size});
}

    return structuredClone(branchCache.get(id));
  }
  function resetEditorPages(){editorPager?.dispose();editorPager?.root.remove();editorPager=null;editorPage=null;}
  function initEditorPages(){
    if(!aggregateEvidence||editorPager||!dialog.open){return;}
    const summary=index?.get(activeNode);
    if(!summary||summary.entries.length>=summary.totalNames){return;}
    const id=activeNode;
    editorPager=namingPageControls(summary,(offset,signal)=>loadNamePage(id,offset,signal),items=>{editorPage=items;renderChoices();});
    options.after(editorPager.root);
  }
  function renderChoices(){
    initEditorPages();
    options.replaceChildren(element('legend','Observed original names · responses'));originalList.replaceChildren();const list=editorPage??choices(activeNode);
if(list===null){
return;
}
for(const entry of list){const row=element('label','',{class:'analysis-names-option'}),radio=element('input','',{type:'radio',name:uid+'-choice',value:entry.label}),name=element('span',entry.label),count=element('span',String(entry.count),{class:'analysis-names-count'});radio.checked=input.value===entry.label;radio.onchange=()=>{
if(!busy&&!pending&&radio.checked){input.value=entry.label;}};row.append(radio,name,count);options.append(row);const original=element('p',entry.label+' — '+entry.count+' distinct '+(entry.count===1?'response':'responses'));originalList.append(original);}
    
if(!list.length&&!editorPager){
originalList.append(element('p','No participant original name matches this exact direct card set.'));
}

    originalList.append(element('p','Verbatim names are separate. Each response is counted once per label; totals may overlap. Researcher-fixed groups are not votes.'));
  }
  // Selection pages are read sequentially (the selector binds every page); returns null when superseded.
  async function selectionRows(ticket,signal,ids){
    const collected=new Map(),seenEvidence=new Set();let offset=0,selector=null,total=null;const visited=new Set();
    do {requireValue(!visited.has(offset));visited.add(offset);
      const pageQuery=new URLSearchParams({versionId:scope.versionId,jobId:scope.jobId,status:'included'});
if(offset){
pageQuery.set('detailOffset',String(offset));
}

      const reply=await untilAborted(checked(base+'/results?'+pageQuery,{selector:'request',signal},evidenceExchange),signal),page=reply.result,e=page.evidenceSelection;
      
if(ticket!==evidenceGeneration||!current()){
return null;
}

      requireValue(validEvidencePage(page,e,reply,scope,selector,total,ids));
      selector=reply.selector;total=e.detailCount;
      collectEvidenceDetails(e,collected,seenEvidence,ids);
      requireValue(validEvidenceOffset(e,offset,total));offset=e.nextOffset;
    }while(offset!==null);
    requireValue(sameSet([...collected.keys()],ids));
    return [...collected.values()];
  }
  // Raw owner details with bounded concurrency; identity is rechecked after every await.
  async function ownerRows(ticket,signal,list){
    const complete=new Array(list.length);let next=0;
    const detailQuery=new URLSearchParams({versionId:scope.versionId,cohortId:scope.cohortId});
    async function worker(){
      while(next<list.length){
        requireValue(!signal.aborted);
        const position=next++,row=list[position];
        const {result:detail}=await untilAborted(checked(base+'/analysis-evidence/'+encodeURIComponent(row.evidenceId)+'?'+detailQuery,{signal},evidenceExchange),signal);
        requireValue(ticket===evidenceGeneration&&current()&&!signal.aborted);
        complete[position]=originalEvidenceRow(detail,row,scope,source);
      }
    }
    await Promise.all(Array.from({length:Math.min(EVIDENCE_CONCURRENCY,list.length)},worker));
    return complete;
  }
  // Whole immutable cohort, once per controller. Only a complete validated cohort publishes counts.
  async function hydrate(ticket,signal){
    evidenceStatus.textContent='Loading all included original names…';renderChoices();publishEvidence('loading');
    try{
      const ids=source.cohort.includedResponseIds;requireValue(sameSet(ids,source.dendrogram.includedResponseIds)&&ids.length===source.counts.included);
      const selected=await selectionRows(ticket,signal,ids);
      
if(selected===null){
return;
}

      const complete=await ownerRows(ticket,signal,selected);
      
if(!current()||ticket!==evidenceGeneration){
return;
}

      index=directNameIndex(complete);hydrationAbort=null;
      
if(retryKind==='evidence'){
retryKind=null;
}

      evidenceStatus.textContent='Exact direct card-set matches · '+ids.length+' analysis responses. Original labels, not coding.';renderChoices();publishEvidence('ready');
    }catch(e){
      
if(ticket!==evidenceGeneration){
return;
}

      dropEvidence();renderChoices();evidenceStatus.textContent='Original names unavailable; no counts shown.';
      
if(current()){
publishEvidence('failed');
}

      fail(e,'evidence');
    }
    sync();
  }
  async function captionScopeStillCurrent(signal){
    try{
      const {result}=await checked(path,{signal});
      requireValue(!signal.aborted);
      validateSnapshot(result);
      requireValue(revision===null||result.revision>=revision);
      return true;
    }catch{
      // Verification only: never replace a draft or alter an unknown save intent.
      if(!signal.aborted){fail({problem:{code:'COHORT_STALE'}},null);}
      return false;
    }
  }
  async function hydrateAggregate(ticket,signal){
    publishEvidence('loading');evidenceStatus.textContent='Loading original names…';
    try{
      const {result:value}=await untilAborted(checked(namingPath+namingQuery(),{signal},evidenceExchange),signal);
      if(!current()||signal.aborted||ticket!==evidenceGeneration){return;}
      const validated=validateNamingEvidence(value,scope,source,branches);
      index=validated;hydrationAbort=null;
      if(retryKind==='evidence'){retryKind=null;}
      evidenceStatus.textContent='Exact direct card-set matches · '+source.counts.included+' analysis responses. Original labels, not coding.';
      renderChoices();publishEvidence('ready');
    }catch(error){
      if(!current()||ticket!==evidenceGeneration){return;}
      if(localNamingDenial(error)&&!await captionScopeStillCurrent(signal)){return;}
      if(!current()||signal.aborted||ticket!==evidenceGeneration){return;}
      dropEvidence();renderChoices();evidenceStatus.textContent='Original names unavailable; no counts shown.';
      publishEvidence('failed');fail(error,'evidence');
    }
    sync();
  }
  async function loadNamePage(id,offset,signal){
    const summary=index?.get(id),ticket=evidenceGeneration;
    requireValue(current()&&summary&&Number.isSafeInteger(offset)&&offset>=summary.entries.length&&offset<summary.totalNames);
    const params=namingQuery();params.set('branchId',id);params.set('offset',String(offset));
    try{
      const {result:value}=await untilAborted(checked(namingPath+params,{signal},evidenceExchange),signal);
      requireValue(current()&&!signal.aborted&&ticket===evidenceGeneration&&index?.get(id)===summary);
      return validateNamingPage(value,scope,source,id,summary,offset);
    }catch(error){
      if(!signal.aborted&&localNamingDenial(error)&&await captionScopeStillCurrent(signal)&&current()&&!signal.aborted&&ticket===evidenceGeneration){
        dropEvidence();renderChoices();publishEvidence('failed');fail(error,'evidence');
      }
      throw error;
    }
  }
  function loadEvidence(){
    
if(!current()){
return Promise.resolve();
}

    
if(index!==null){
renderChoices();return Promise.resolve();
}

    
if(!hydration){
const ticket=++evidenceGeneration,abort=new AbortController();hydrationAbort=abort;
const run=aggregateEvidence?hydrateAggregate(ticket,abort.signal):hydrate(ticket,abort.signal);hydration=run;
run.then(()=>{
if(hydration===run){
hydration=null;
}
});
}

    return hydration;
  }
  async function verify(){
if(!verifyIntent){
return;
}
const intent=verifyIntent;
if(await readCurrent(intent.minimum)){verifyIntent=null;retryKind=null;status.textContent=names[intent.data.nodeId]===intent.data.displayName?'Saved. Current shared name confirmed.':'The shared name changed in another edit. Current name loaded; your text is retained.';}}
  async function recoverRevisionConflict(){pending=null;verifyIntent=null;retryKind=null;try{await readCurrent();status.textContent='Save conflict. Your unsaved name is retained. Review the current name before saving again.';}catch(readError){fail(readError,'metadata');}}
  async function send(){const intent=pending;
if(!intent){
return;
}
try{const {result:ack}=await checked(intent.path,intent.request);validateSnapshot(ack);requireValue(ack.names[intent.request.data.nodeId]===intent.request.data.displayName&&ack.revision>intent.request.revision);pending=null;verifyIntent={data:intent.request.data,minimum:ack.revision};await verify();}catch(e){
if(!current()){
return;

}
if(e.problem?.code==='REVISION_CONFLICT'){await recoverRevisionConflict();}else 
if(isClientFailure(e)){pending=null;fail(e,null);
if(!blocked){
status.textContent=e.problem.title??'Name not saved. Check your text and try again.';
}
}else {
fail(e,verifyIntent?'verify':'intent');
}
}}
  async function save(id=activeNode){
if(!current()||busy||pending||verifyIntent||revision===null||!branches.has(id)){
return;
}
busy=true;pending={path,request:{method:'PATCH',revision,key:crypto.randomUUID(),data:{nodeId:id,displayName:input.value}}};status.textContent='Saving name…';sync();try{await send();}finally{busy=false;sync();}}
  async function retry(){
if(!current()||busy||!retryKind){
return;

}
if(retryKind==='metadata'){
return load();

}
if(retryKind==='evidence'){
return loadEvidence();
}
busy=true;sync();try{
if(pending){
await send();
}
else 
if(verifyIntent){
await verify();
}
}catch(e){fail(e,'verify');}finally{busy=false;sync();}}
  async function open(id,trigger){
    
if(!current()||busy||!branches.has(id)||(id!==activeNode&&(pending||verifyIntent))){
return false;
}

    const sameNode=activeNode===id;
    if(!sameNode){resetEditorPages();}
    activeNode=id;opener=trigger??document.activeElement;
    opener?.setAttribute('aria-controls',uid);opener?.setAttribute('aria-haspopup','dialog');
    
if(!sameNode){
input.value=Object.hasOwn(names,id)?names[id]:'';
}

    const initialText=input.value;
    
if(!dialog.open){
dialog.showModal();
}

    
if(pending||verifyIntent){sync();return true;}
    await load();
if(!current()){
return false;
}

    
if(!sameNode&&input.value===initialText){
input.value=Object.hasOwn(names,id)?names[id]:input.value;
}

    await loadEvidence();
if(current()&&dialog.open){
input.focus();
}
return current();
  }
  close.onclick=()=>dialog.close();dialog.addEventListener('close',()=>{
if(!dialog.open){resetEditorPages();}
if(opener?.isConnected){
opener.focus({preventScroll:true});
}
});saveButton.onclick=()=>save();retryButton.onclick=retry;
  input.oninput=()=>{for(const row of options.children){
for(const radio of row.children)
{
if(radio.tagName==='INPUT'){
radio.checked=false;
}

}

}
};
  function dispose(){
if(disposed){
return;
}
disposed=true;generation++;readGeneration++;evidenceGeneration++;clear();
if(dialog.open){
dialog.close();
}
root.remove();}
  sync();return {root,dialog,input,status,load,loadEvidence,loadNamePage,open,save,retry,caption,choices,branchNames,evidenceState:()=>evidence,dispose,analysisCount:source.counts.included};
}

function collectEvidenceDetails(e,collected,seenEvidence,ids){
 for(const row of e.details){requireValue(ids.includes(row.responseId)&&!collected.has(row.responseId)&&typeof row.evidenceId==='string'&&!seenEvidence.has(row.evidenceId)&&row.statuses?.includes('included'));collected.set(row.responseId,row);seenEvidence.add(row.evidenceId);}
}
function isClientFailure(error){return error.problem?.status>=400&&error.problem.status<500;}

function validEvidenceOffset(e,offset,total){return e.nextOffset===null||(Number.isSafeInteger(e.nextOffset)&&e.nextOffset>offset&&e.nextOffset<total);}