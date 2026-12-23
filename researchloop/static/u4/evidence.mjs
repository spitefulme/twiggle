import { element } from '../u1/api.mjs';
import { iaPreview } from './ia-preview.mjs';
import { candidateEditor, iaEditor } from './candidate.mjs';
import { iaTreeTestAction } from './ia-tree-test.mjs';
import {resultsLocation,resultsURL,resultsMayLeave,resultsLifecycle} from './results-navigation.mjs';

const selectionHeader = 'Evidence-Selection';
const statuses = [['', 'All statuses'], ['started', 'Started'], ['partial', 'Partial'],
  ['submitted', 'Submitted'], ['invalid', 'Invalid'], ['excluded', 'Excluded'], ['included', 'Included']];
const denied = error => [401, 403, 404, 410].includes(error.problem?.status) ||
  ['COHORT_STALE', 'GOVERNANCE_UNAVAILABLE', 'SUPPRESSED', 'ANALYSIS_FENCED',
    'ANALYSIS_ERASURE_PENDING'].includes(error.problem?.code);
const id = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);

export async function protectedEvidenceAvailable({requireResponse=false}={}) {
  try {
    const response = await fetch('/health/ready', {
      cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(2500),
    });
    if (!response.ok && requireResponse) throw new Error('Evidence readiness unavailable');
    return response.ok && (await response.json()).u4GuardedSyncWorker === true;
  } catch (error) {
    if (requireResponse) throw error;
    return false;
  }
}

async function exchange(path, { method = 'GET', data, key, revision, selector } = {}) {
  const csrf = document.cookie.split('; ').find(part => part.startsWith('csrftoken='))?.slice(10) ??
    document.querySelector('[name=csrfmiddlewaretoken]')?.value ?? '';
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') Object.assign(headers, {
    'Content-Type': 'application/json', 'X-CSRFToken': csrf, 'Idempotency-Key': key,
  });
  if (revision !== undefined) headers['If-Match'] = String(revision);
  if (selector) headers[selectionHeader] = selector;
  const response = await fetch('/api/v1' + path, {
    method, headers, credentials: 'same-origin', cache: 'no-store',
    body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.title ?? 'Request failed'), { problem:result });
  return { result, selector: response.headers.get(selectionHeader) };
}

async function authorizedExchange(reauthorize,current,path,request){
  await reauthorize();
  if(!current())throw new Error('Result view changed');
  const reply=await exchange(path,request);
  await reauthorize();
  if(!current())throw new Error('Result view changed');
  return reply;
}
function matchesCandidate(result,candidateId,versionId,analysisId,newerThan=null){
  return result?.candidateIaId===candidateId&&result.sourceVersionId===versionId&&result.sourceAnalysisId===analysisId&&
    Number.isSafeInteger(result.revision)&&(newerThan===null||result.revision>newerThan)&&
    Array.isArray(result.editableTopology?.resources)&&Array.isArray(result.editableTopology?.occurrences);
}
function candidateSuggestions(checked,candidateId,original){
  return async cardIds=>{
    const query=new URLSearchParams();
    for(const card of new Set(cardIds))if(!original||original.has(card))query.append('cardId',card);
    if(!query.size)return [];
    const {result}=await checked('/candidate-ias/'+encodeURIComponent(candidateId)+'/suggestions?'+query);
    if(!Array.isArray(result?.suggestions)||!result.suggestions.every(text=>typeof text==='string'))throw new Error('Could not load group names');
    return result.suggestions;
  };
}

// A source link identifies an already-saved IA, not the current analysis job.
// The authenticated candidate GET rechecks access, and its version/analysis
// must match the source link before anything is painted.
export function exactCandidateWorkspace({versionId,isCurrent,reauthorize,studyTitle,treeTest}){
  installEvidenceStyles(true);
  const root=element('section','',{class:'u2-results tree-presentation'});
  const host=element('section','',{class:'ia-launch'});
  const notice=element('p','',{class:'u4-result-notice',role:'status'});
  const holder=element('div');
  const workspace=element('section','',{class:'ia-workspace','aria-label':'Draft information architecture',open:''});
  const current=()=>root.isConnected&&isCurrent();
  const checked=(path,request)=>authorizedExchange(reauthorize,current,path,request);
  const sourceAnalysis=new URLSearchParams(window.location.search).get('sourceAnalysis');
  async function restore(newerThan=null){
    const route=resultsLocation(versionId);
    if(!id(sourceAnalysis)||!route.candidate||route.view!=='overview'||route.task)throw new Error('Invalid source IA link');
    const {result}=await checked('/candidate-ias/'+encodeURIComponent(route.candidate));
    if(!matchesCandidate(result,route.candidate,versionId,sourceAnalysis,newerThan))throw new Error('Unexpected candidate identity or revision');
    if(!current())return;
    const editor=iaEditor(result,{checked,denied,current,onBack:treeTest.back,
      loadSuggestions:candidateSuggestions(checked,route.candidate),treeTest:{action:iaTreeTestAction,studyTitle,actor:treeTest.actor,
        openTree:treeTest.open,review:restore}});
    workspace.replaceChildren(editor);host.dataset.iaScreen='editor';
    if(host.checkVisibility?.())editor.querySelector('h1')?.focus({preventScroll:true});
  }
  holder.append(workspace);host.append(notice,holder);root.append(host);
  queueMicrotask(()=>restore().catch(error=>{if(current())notice.textContent='No candidate delivered. '+error.message;}));
  return root;
}

const formatHelp={
  json:'JSON contains the analysis summary, selected per-card records and original group dictionaries.',
  csv:'CSV uses technical kind and payloadJson records, including encoded result and group chunks; it is not a flat spreadsheet.',
  svg:'SVG is a metadata evidence document, not Tree or Matrix chart artwork.',
};
function formatExplanation(value,tree){
  if(tree&&value==='json'){return 'JSON contains the analysis summary and selected original task attempt records and routes.';}
  if(tree&&value==='csv'){return 'CSV uses technical kind and payloadJson records with encoded result chunks; it is not a flat spreadsheet.';}
  return formatHelp[value];
}
function formatControls(onChange){
  const name='export-format-'+crypto.randomUUID(),field=element('fieldset','',{'aria-label':'Export format',class:'u4-export-formats'}),radios=[];
  field.append(element('legend','Format'));
  for(const value of ['json','csv','svg']){
    const label=element('label','',{class:'u4-export-format'}),radio=element('input','',{type:'radio',name,value});
    radio.checked=value==='json';radio.defaultChecked=radio.checked;
    radio.onchange=()=>{if(radio.checked){onChange(value);}};
    label.append(radio,element('span',value.toUpperCase()));field.append(label);radios.push(radio);
  }
  return {field,radios};
}
function unconfirmedExport(job,downloads){
  if(!job||['failed','revoked'].includes(job.status??job.state)){return false;}
  return !downloads.querySelector('a[download]');
}
function ensureStylesheet(name, href) {
  if (!document.getElementById(name)) {
    document.head.append(element('link', '', {id: name, rel: 'stylesheet', href}));
  }
}

function installEvidenceStyles(analysis) {
  ensureStylesheet('u4-evidence-style', '/static/u4/evidence.css');
  if (!analysis) return;
  for (const sheet of ['ia-shell', 'ia-preview', 'ia-editor']) {
    ensureStylesheet(sheet + '-style', '/static/u4/' + sheet + '.css');
  }
}

function matchingDendrogramNode(dendrogram, cardIds) {
  return dendrogram?.nodes.find(node =>
    cardIds.size === node.memberCardIds.length && node.memberCardIds.every(id => cardIds.has(id)));
}

function draftActionLabel(pending, analysis) {
  if (pending?.kind === 'candidate') return 'Retry exact candidate creation';
  return analysis ? 'Create draft IA' : 'Create draft information architecture';
}

export function evidencePanel({ studyId, versionId, jobId, cohortId, isCurrent, reauthorize, draftHost, overview, analysis, studyTitle, treeTest, labelFor, labelsFor, startingSplit = [] }) {
  installEvidenceStyles(analysis);
  const root = element('section', '', {
    class: draftHost ? 'u4-evidence u4-evidence--card' : 'u4-evidence', 'aria-label': 'Evidence delivery',
  });
  const filter = element('select', '', { 'aria-label': 'Evidence status' });
  for (const [value, label] of statuses) filter.append(element('option', label, { value }));
  const field = element('label', 'Response records'); field.append(filter);
  const cohort = element('p', 'Published cohort · ' + cohortId, { class: 'u4-evidence-context' });
  const analysisContext=element('p','Captured result',{class:'u4-export-context'});
  const count = element('p', 'Choose filters to inspect the exact captured cohort.', { role: 'status' });
  const operation = element('p', '', { role: 'status' });
  const candidateNotice=element('p','',{role:'status',class:'u4-result-notice'});
  const detail = element('div', '', { class: 'u4-detail' });
  const draft = element('div', '');
  const downloads = element('div', '');
  let selectedFormat='json';
  const {field:formatField,radios}=formatControls(changeFormat);
  const formatDescription=element('p',formatExplanation('json',!!overview),{class:'u4-export-help'});
  const toolbox = element('div', '', { class: 'u4-evidence-controls' });
  const inspector = element('div', '', { class: 'u4-evidence-inspector' });
  let generation = 0, selection = null, busy = false, pending = null, exportGeneration = 0, lastJob = null;
  let draftKey = null, rememberedCandidate = null, openedCandidate = null, candidateGeneration = 0;
  let showView = () => {};
  let initialPreparationStarted=false,selectionDirty=false,opener=null;
  const dialogId='export-'+crypto.randomUUID(),dialog=element('dialog','',{id:dialogId+'-dialog',class:'u4-export-dialog','aria-labelledby':dialogId,'data-testid':'export-dialog'}),title=element('h2','Export results',{id:dialogId}),moreOptions=element('details','',{class:'u4-export-options'});
  const close=element('button','×',{type:'button',class:'secondary u4-export-close','aria-label':'Close export'}),header=element('div','',{class:'u4-export-header'});header.append(title,close);
  close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{if(opener?.isConnected){opener.focus({preventScroll:true});}});
  dialog.addEventListener('click',event=>{if(event.target!==dialog){return;}const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom){dialog.close();}});
  const current = () => root.isConnected && isCurrent();
  function button(label, handler, className = 'secondary',context='export') {
    const b = element('button', label, { type: 'button', class: className });
    b.onclick = async () => {
      try { await handler(); } catch (error) {
        if (!current()) return;
        if (denied(error)) {
          selection = null; pending = null; generation++; exportGeneration++; lastJob = null;
          detail.replaceChildren(); draft.replaceChildren(); downloads.replaceChildren(); check.hidden = true;
          count.textContent = 'Evidence is no longer available for this selection.';
        }
        const notice=context==='candidate'?candidateNotice:operation;
        notice.textContent = pending
          ? 'Outcome unknown. Retry the exact original action.'
          : (error.problem?.title ?? 'Action could not be completed. Reload the authorized result and try again.');
        sync();
      }
    };
    return b;
  }
  function changeFormat(value){
    if(busy||pending||unconfirmedExport(lastJob,downloads)){for(const radio of radios){radio.checked=radio.value===selectedFormat;}return;}
    selectedFormat=value;formatDescription.textContent=formatExplanation(value,!!overview);
    if(lastJob){lastJob=null;downloads.replaceChildren();check.hidden=true;operation.textContent='';}
    sync();
  }
  function sync() {
    const waiting=pending!==null,jobPending=unconfirmedExport(lastJob,downloads),locked=busy||waiting||jobPending;
    filter.disabled=locked;formatField.disabled=locked;for(const radio of radios){radio.disabled=locked;}
    apply.disabled=locked;
    create.disabled=busy||(analysis ? !analysis.dendrogram?.rootNodeId : !selection)||draft.childElementCount>0||(waiting&&pending.kind!=='candidate');
    const failedJob=(lastJob?.status??lastJob?.state)==='failed';
    queue.disabled=busy||!selection||(!!lastJob&&!failedJob)||(waiting&&pending.kind!=='export');
    queue.hidden=!!downloads.querySelector('a[download]');check.disabled=busy||waiting;
    preparationRetry.hidden=!!selection||!initialPreparationStarted||selectionDirty||busy||waiting;
    reopen.hidden=!rememberedCandidate||draft.childElementCount>0;reopen.disabled=busy||waiting;
    create.textContent = draftActionLabel(pending, analysis);
    queue.textContent='Download';
    if(pending?.kind==='export'){
      queue.textContent='Retry exact export';
    }else if(failedJob){
      queue.textContent='Retry failed export';
    }
  }
  async function prepareSelection(){
    if(busy||pending||unconfirmedExport(lastJob,downloads)){return;}
    initialPreparationStarted=true;busy=true;sync();
    try{await load();}finally{busy=false;sync();}
  }
  async function openExport(trigger){
    if(!current()){return;}
    opener=trigger??document.activeElement;opener?.setAttribute('aria-controls',dialog.id);opener?.setAttribute('aria-haspopup','dialog');if(!dialog.open){dialog.showModal();}
    if(!selection&&!initialPreparationStarted&&!selectionDirty){await apply.onclick();}
  }
  root.openExport=openExport;
  root.closeExport=()=>{if(dialog.open){dialog.close();}};
  async function checked(path, request) {
    return authorizedExchange(reauthorize,current,path,request);
  }
  function exactPlacements(row, cards) {
    const groups = new Map((row.groups ?? []).map(group => [group.groupId, group]));
    const table = element('table', '', { class: 'u4-placement-table' });
    table.append(element('caption', 'Original card placements'));
    const thead = element('thead', ''), headers = element('tr', ''), body = element('tbody', '');
    for (const column of ['Card', 'Original group path']) headers.append(element('th', column, { scope: 'col' }));
    thead.append(headers); table.append(thead, body);
    for (const card of cards) {
      const path = [], seen = new Set();
      let groupId = row.membership?.[card.cardId];
      while (groupId && !seen.has(groupId)) {
        seen.add(groupId);
        const group = groups.get(groupId);
        path.unshift(group?.label ?? groupId);
        groupId = group?.parentGroupId;
      }
      const entry = element('tr', '');
      entry.append(element('th', card.label, { scope: 'row' }), element('td', path.join(' › ') || 'Unsorted'));
      body.append(entry);
    }
    return table;
  }
  function displayRows(evidence, cards, append) {
    if (!append) detail.replaceChildren();
    if (!evidence.details.length && !append) detail.append(element('p', 'No records match this filter.'));
    for (const row of evidence.details) {
      const entry = element('details', '', { class: 'u4-detail-row' });
      const title = row.responseId ?? row.evidenceId ?? row.attemptId;
      entry.append(element('summary', (row.statuses ?? []).join(' · ') + ' — ' + title));
      if (Array.isArray(row.route)) {
        const list = element('ol', '', { 'aria-label': 'Exact recorded route' });
        for (const part of row.route) list.append(element('li', part || 'Root'));
        entry.append(element('p', [row.taskId, row.terminalCategory, row.directness].filter(Boolean).join(' · ')));
        entry.append(row.route.length ? list : element('p', 'No route recorded.'));
      } else {
        entry.append(element('p', 'Structure: ' + (row.structuralStatus ?? 'Unknown')));
        const groups = element('ul', '', { 'aria-label': 'Original group labels' });
        for (const group of row.groups ?? []) groups.append(element('li', group.label));
        if (groups.childElementCount) entry.append(groups);
        entry.append(exactPlacements(row, cards));
      }
      detail.append(entry);
    }
    detail.querySelector('[data-u4-more]')?.remove();
    if (evidence.nextOffset !== null) {
      const more = button('Load more matching records', () => load(evidence.nextOffset));
      more.dataset.u4More = ''; detail.append(more);
    }
  }
  async function load(offset = 0) {
    const desired = filter.value, request = ++generation;
    if (!offset) {
      selection = null; detail.replaceChildren(); downloads.replaceChildren(); lastJob = null; exportGeneration++; check.hidden = true;
      operation.textContent = '';
    }
    count.textContent = 'Checking authorized evidence…'; sync();
    const query = new URLSearchParams({ versionId });
    if (jobId) query.set('jobId', jobId);
    if (desired) query.set('status', desired);
    if (offset) query.set('detailOffset', String(offset));
    const { result, selector } = await checked('/studies/' + studyId + '/results?' + query, { selector: 'request' });
    if (!current() || request !== generation) return;
    const evidence = result.evidenceSelection;
    if (!id(selector) || !id(evidence?.analysisId) || result.versionId !== versionId ||
      result.cohortManifest?.cohortId !== cohortId || (evidence.status ?? '') !== desired ||
      !Array.isArray(evidence.details) || !Number.isSafeInteger(evidence.detailCount) ||
      (offset && selection?.selector !== selector)) throw new Error('Unrecognized evidence selection');
    selection = { selector, analysisId: evidence.analysisId };selectionDirty=false;
    if(Number.isSafeInteger(result.counts?.included)){analysisContext.textContent=result.counts.included+' analysis responses';}
    count.textContent = evidence.detailCount + (evidence.detailCount === 1 ? ' matching record' : ' matching records') +
      '';
    displayRows(evidence, result.cards ?? [], offset > 0); sync();
  }
  async function mutate(kind, path, request) {
    pending ??= { kind, path, request: { ...request, key: crypto.randomUUID() } };
    const intent = pending;
    if (intent.kind !== kind) return;
    busy = true; sync();
    try {
      const { result } = await checked(intent.path, intent.request);
      if (kind === 'export' ? !id(result.jobId) || result.versionId !== versionId || result.cohortId !== cohortId || result.format !== intent.request.data.format :
        !id(result.candidateIaId) || result.sourceVersionId !== versionId ||
        result.sourceAnalysisId !== intent.request.data.sourceAnalysisId ||
        (intent.request.data.startingLevel !== undefined && result.startingLevel !== intent.request.data.startingLevel) ||
        !Number.isSafeInteger(result.revision) || !result.editableTopology)
        throw new Error('Unrecognized acknowledgement');
      pending = null;
      return result;
    } catch (error) {
      if (error.problem?.status >= 400 && error.problem.status < 500) pending = null;
      throw error;
    } finally { busy = false; sync(); }
  }
  async function poll(job) {
    busy=true;sync();
    try{
    const request = ++exportGeneration, limit = performance.now() + 62000;
    lastJob = job;
    check.hidden = false;
    downloads.replaceChildren();
    while (current() && request === exportGeneration) {
      lastJob=job;
      operation.textContent = 'Export job · ' + (job.status ?? job.state) + ' · ' + job.format.toUpperCase();
      if (['failed', 'revoked'].includes(job.status ?? job.state)) return;
      if (/^[a-f0-9]{64}$/.test(job.downloadCapability ?? '') && (job.status ?? job.state) === 'completed') {
        const link = element('a', 'Download', {
          href: '/api/v1/downloads/' + job.downloadCapability, download: '',
          rel: 'noreferrer', referrerpolicy: 'no-referrer', class: 'primary','aria-label':'Download '+job.format.toUpperCase(),
        });
        downloads.append(link);
        return;
      }
      if (performance.now() >= limit) {
        operation.textContent = 'Export status not confirmed. Check this same job again.';
        return;
      }
      try {
        ({ result: job } = await checked('/exports/' + lastJob.jobId));
        if (!current() || request !== exportGeneration) return;
        if (job.jobId !== lastJob.jobId || job.versionId !== versionId || job.cohortId !== cohortId ||
          job.format !== lastJob.format) throw new Error('Unexpected export response');
      } catch (error) {
        if (!current() || request !== exportGeneration) return;
        if (denied(error)) throw error;
        operation.textContent = 'Export status unavailable. Check this same job again.';
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 750));
    }
    }finally{busy=false;sync();}
  }
  const apply = button('Apply filters', prepareSelection);
  const preparationRetry=button('Retry preparation',prepareSelection);preparationRetry.hidden=true;
  const queue = button('Download', async () => {
    const job = await mutate('export', '/studies/' + studyId + '/exports', {
      method: 'POST', selector: selection.selector, data: { versionId, cohortId, format: selectedFormat },
    });
    if (job) await poll(job);
  },'primary');
  const previewHost = element('div', '', {class:'ia-preview-host'});
  const workspace = element('section','',{class:'ia-workspace','aria-label':'Draft information architecture'});
  const cancelPreview = (focus = true) => {
    previewHost.replaceChildren();
    draftHost?.classList.remove('ia-choosing');
    if(draftHost)delete draftHost.dataset.iaScreen;
    if (focus) {resultsURL({ia:null,candidate:null});create.focus();}
  };
  root.cancelPreview = () => cancelPreview(false);
  // IA discovery never prepares an export selection. Legacy candidates use
  // their already-selected source; card-sort IA uses its captured analysis.
  async function sourceId() {
    if (id(analysis?.analysisId)) return analysis.analysisId;
    if (analysis) return (await readSource()).analysisId;
    if (!selection) throw new Error('No selected analysis');
    return selection.analysisId;
  }
  async function readSource() {
    const query = new URLSearchParams({ studyId, versionId, jobId, cohortId });
    const {result,selector} = await checked('/candidate-ias/source?'+query);
    if (selector || !id(result?.analysisId) || result.studyId!==studyId || result.versionId!==versionId ||
        result.jobId!==jobId || result.cohortId!==cohortId ||
        (analysis.analysisId && result.analysisId!==analysis.analysisId) ||
        (result.latestCandidateIaId!==null && !id(result.latestCandidateIaId))) throw new Error('Analysis changed');
    return result;
  }
  async function createDraft(level) {
    if (busy || !current() || (pending && pending.kind!=='candidate')) return;
    busy=true;sync();candidateNotice.textContent='';
    try {
      const sourceAnalysisId=pending?.request.data.sourceAnalysisId ?? await sourceId();
      if (!current()) return;
      const result=await mutate('candidate','/candidate-ias',{method:'POST',data:{
        sourceVersionId:versionId,sourceAnalysisId,...(level===undefined?{}:{startingLevel:level}),
      }});
      if (!result || !current()) return;
      rememberedCandidate=result.candidateIaId;
      if (draftKey) try {sessionStorage.setItem(draftKey, rememberedCandidate);} catch { /* optional */ }
      openCandidate(result);
    } finally { busy=false;sync(); }
  }
  const create = button('Create draft information architecture', async () => {
    if (!analysis || pending) return createDraft(pending?.request.data.startingLevel);
    candidateNotice.textContent='';
    const preview=iaPreview(analysis,{labelFor,
      onCancel:()=>{if (!busy) cancelPreview();},
      onCreate:async level=>{
        if (busy || pending || !current() || !preview.isConnected) return;
        preview.inert=true;
        try { await createDraft(level); }
        catch(error) {
          if (!current()) return;
          cancelPreview();
          candidateNotice.textContent=pending?'Creation not confirmed. Retry the exact request.':
            (error.problem?.title ?? 'Could not create this draft. Check the study and try again.');
        } finally { preview.inert=false; }
      },
    });
    previewHost.replaceChildren(preview);draftHost.classList.add('ia-choosing');
    draftHost.dataset.iaScreen='preview';
    if(new URL(window.location.href).searchParams.get('ia')!=='preview')resultsURL({ia:'preview',candidate:null});
    preview.querySelector('button[aria-pressed=true],button')?.focus({preventScroll:true});
    previewHost.scrollIntoView?.({block:'nearest'});
  }, 'primary','candidate');
  const reopen = button(analysis?'Open draft IA':'Reopen saved candidate', async () => {
    if(!resultsMayLeave())return;
    busy=true;sync();candidateNotice.textContent='';
    try {await restoreCandidate(rememberedCandidate, true);} finally {busy=false;sync();}
  },'secondary','candidate');
  function closeWorkspace(){
    if(draftHost)delete draftHost.dataset.iaScreen;
    draft.replaceChildren();openedCandidate=null;sync();
  }
  function onBack(){
    if(!resultsMayLeave())return;
    closeWorkspace();resultsURL({candidate:null,ia:null,sourceAnalysis:null},{replace:true});
    (reopen.hidden?create:reopen).focus();
  }
  workspace.oncancel=event=>{event.preventDefault();onBack();};
  function suggestionLoader(candidateId) {
    const tree=analysis.dendrogram;
    return candidateSuggestions(checked,candidateId,new Set(tree?.nodes.find(node=>node.nodeId===tree.rootNodeId)?.memberCardIds));
  }
  function openCandidate(result, navigate = true) {
    cancelPreview(false);
    const suggestionsFor=(occurrenceId,topology=result.editableTopology)=>{
      if(!analysis||!labelsFor)return [];
      const subtree=new Set([occurrenceId]),ids=new Set();
      for(const parent of subtree)for(const row of topology.occurrences){
        if(row.parentOccurrenceId!==parent)continue;
        if(row.kind==='resource')ids.add(row.resourceId);else subtree.add(row.occurrenceId);
      }
      const node=matchingDendrogramNode(analysis.dendrogram,ids);
      return node?labelsFor(node):[];
    };
    const options={checked,denied,current,onBack,title:studyTitle,suggestionsFor};
    if(analysis){
      options.loadSuggestions=suggestionLoader(result.candidateIaId);
      if(treeTest)options.treeTest={action:iaTreeTestAction,studyTitle,actor:treeTest.actor,
        openTree:treeTest.open,
        review:revision=>restoreCandidate(result.candidateIaId,false,revision)};
    }
    const editor=analysis?iaEditor(result,options):candidateEditor(result,options);
    openedCandidate=result.candidateIaId;
    if(analysis){
      workspace.replaceChildren(editor);draft.replaceChildren(workspace);
      draftHost.dataset.iaScreen='editor';workspace.setAttribute('open','');
    } else draft.replaceChildren(editor);
    if(navigate)resultsURL({version:versionId,job:jobId,candidate:openedCandidate,ia:null},{replace:analysis&&new URL(window.location.href).searchParams.has('ia')});
    editor.querySelector('h1,h2,h3')?.focus();sync();
  }
  const check = button('Check export status', async () => { if (lastJob) await poll(lastJob); });
  check.hidden = true;
  const detailDisclosure = element('details', '', { class: 'u4-evidence-detail' });
  detailDisclosure.append(element('summary', 'Inspect matching records'),cohort,detail);
  filter.onchange = () => {
    selectionDirty=true;initialPreparationStarted=true;
    generation++; exportGeneration++; lastJob = null; selection = null; check.hidden = true;
    count.textContent = 'Filter changed. Apply filters to select the exact records.';
    detail.replaceChildren(element('p','Record status changed. Apply filters in Export → More options to inspect these records.')); downloads.replaceChildren(); operation.textContent = ''; sync();
  };
  const jobControls=element('div','',{class:'u4-job-controls'});
  jobControls.append(check,downloads,operation,preparationRetry);
  toolbox.append(field,apply,element('p','Record selection · original cohort denominators unchanged.',{class:'u4-evidence-context'}));moreOptions.append(element('summary','More options'),toolbox,count);
  if(!overview){moreOptions.append(detailDisclosure);}
  const draftActions=element('div','',{class:'u4-draft-launch'});draftActions.append(create,reopen);
  dialog.append(header,analysisContext,formatField,formatDescription,moreOptions,jobControls,queue);root.append(dialog,candidateNotice);
  if(!draftHost){const exportOpener=button('Export',()=>openExport(exportOpener));exportOpener.setAttribute('aria-haspopup','dialog');root.append(exportOpener);}
  const originNote = startingSplit.length === 2 ? 'Starts a separate draft from the two top-level branches (' + startingSplit.join(' + ') + ' cards).' : 'Creates a separate draft from the selected source.';
  const draftNote = element('p', originNote + ' Resource labels and placements can be edited; category headings cannot currently be renamed. Your study and results are unchanged.', { class: 'u4-evidence-context' });
  if (draftHost && analysis) {
    draftHost.classList.add('ia-launch');
    draftHost.replaceChildren(draftActions,candidateNotice,previewHost,draft);
    if (!analysis.dendrogram?.rootNodeId) create.hidden=true;
  } else if (draftHost) draftHost.replaceChildren(draftActions, draftNote, draft);
  if (overview) {
    const views = element('div', '', { class: 'u2-result-tabs', role:'group', 'aria-label': 'Evidence view' });
    const overviewButton = button('Overview', () => {if(resultsMayLeave()){resultsURL({view:'overview',candidate:null});show(true);}});
    const rawButton = button('Raw responses', () => {if(resultsMayLeave()){resultsURL({view:'raw',candidate:null});show(false);}});
    function show(showOverview) {
      overview.hidden = !showOverview;
      detailDisclosure.open = !showOverview;
      overviewButton.setAttribute('aria-pressed', String(showOverview));
      rawButton.setAttribute('aria-pressed', String(!showOverview));
    }
    showView = show;
    views.append(overviewButton, rawButton); show(true);
    root.append(views, overview);
    inspector.prepend(button('Inspect routes', () => {
      if(!resultsMayLeave())return;resultsURL({view:'raw',candidate:null});show(false); detailDisclosure.querySelector('summary').focus();
    }));
  }
  if(overview){inspector.append(detailDisclosure);root.append(inspector);}
  if (!draftHost) root.append(draftActions, draftNote, draft);
  async function restoreCandidate(candidateId, navigate = false, newerThan = null) {
    if(!id(candidateId))throw new Error('Invalid candidate identity');
    const request=++candidateGeneration, location=window.location.href;
    if(!analysis&&!selection&&selectionDirty){throw new Error('Apply record status before opening a candidate');}
    if(!analysis&&!selection)await load();
    const analysisId=await sourceId();
    if(!current()||request!==candidateGeneration||window.location.href!==location)return;

    const {result}=await checked('/candidate-ias/'+candidateId);
    if(!current()||request!==candidateGeneration||window.location.href!==location||(!analysis&&selection?.analysisId!==analysisId))return;
    if(!matchesCandidate(result,candidateId,versionId,analysisId,newerThan))throw new Error('Unexpected candidate identity or revision');
    rememberedCandidate=candidateId;openCandidate(result,navigate);
  }
  async function restoreOpenDraft() {
    const start = window.location.href, request = ++candidateGeneration;
    const info = await readSource();
    if (!current() || start !== window.location.href || request !== candidateGeneration) return;
    if (id(info.latestCandidateIaId)) await restoreCandidate(info.latestCandidateIaId, true);
    else resultsURL({ia:'preview'}, {replace:true});
  }
  function restorePreview(mode) {
    if (mode === 'preview' && !previewHost.childElementCount && !pending) create.click();
    else if (!mode && previewHost.childElementCount) cancelPreview(false);
  }
  async function restore(){
    if(!current())return;
    try{
      const route=resultsLocation(versionId);
      if((route.job??null)!==(jobId??null))return;
      showView(route.view!=='raw');
      if(route.candidate!==openedCandidate){candidateGeneration++;closeWorkspace();
        if(route.candidate)await restoreCandidate(route.candidate);}
      if(analysis&&!route.candidate){
        const mode=new URL(window.location.href).searchParams.get('ia');
        if(mode==='open')return await restoreOpenDraft();
        restorePreview(mode);
      }
      if(!analysis&&route.view==='raw'&&!selection&&!selectionDirty)await load();
    }catch(error){if(current()){candidateGeneration++;closeWorkspace();candidateNotice.textContent='No candidate or evidence delivered. '+error.message;}}
  }
  resultsLifecycle(root,isCurrent,{pop:restore,change:restore,pending:()=>busy||pending!==null});
  sync();
  queueMicrotask(restore);
  queueMicrotask(async () => {
    try {
      const { result } = await checked('/auth/session/current');
      if (!id(result.researcherId)) return;
      draftKey = 'u4-candidate-v1:' + JSON.stringify([result.researcherId, studyId, versionId,...(analysis?[cohortId,jobId]:[])]);
      const cached = sessionStorage.getItem(draftKey);
      if (analysis && !rememberedCandidate && !id(cached)) {
        const info=await readSource();
        if (current() && !rememberedCandidate && id(info.latestCandidateIaId)) rememberedCandidate=info.latestCandidateIaId;
      }
      if (!rememberedCandidate && id(cached)) rememberedCandidate = cached;
      else if (rememberedCandidate) sessionStorage.setItem(draftKey, rememberedCandidate);
      sync();
    } catch { /* authorization is checked again on every operation */ }
  });
  return root;
}