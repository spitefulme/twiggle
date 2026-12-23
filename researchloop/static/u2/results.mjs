import {api,element,hasPendingMutation} from '../u1/api.mjs';
import {resultsLocation,resultsURL,resultsMayLeave,resultsLifecycle} from '../u4/results-navigation.mjs';
import {evidencePanel,protectedEvidenceAvailable} from '../u4/evidence.mjs';
import {treeView,loadTreeStyles} from './tree-view.mjs';
import {bindAnalysisNames} from './analysis-names-integration.mjs';
import {matrixView,loadMatrixStyles} from './matrix-view.mjs';
import {cardIndex,pairKey} from './matrix-model.mjs';

// Each view owns a generation; no response may cross version/member/navigation.
export function cardResults({studyId,studyTitle,getVersion,isCurrent,reauthorize,versionControl,treeReload=false,onTreeFailure=()=>{},treeTest}){
 const root=element('section','',{class:'u2-results tree-presentation','aria-label':'Card sort analysis'});
 loadTreeStyles();
 let labels=new Map(),naming=null,currentTree=null;
 let generation=0,detailGeneration=0,resultGeneration=0,analysisCurrent=false,result=null,metric='immediate',tab='overview',pendingAnnotation=null,annotationBusy=false,activeJob=null,analysisBusy=false,retryingAnalysis=false;
 const controls=element('div','',{class:'u2-result-controls'}),metricLabel=element('label','Similarity metric'),metricSelect=element('select','',{'aria-label':'Similarity metric'});
 for(const [value,label]of [['immediate','Same immediate group'],['ancestor','Shared explicit ancestor']])metricSelect.append(element('option',label,{value}));
 metricLabel.append(metricSelect);
 const status=element('p','Loading published analysis…',{'data-testid':'analysis-status',role:'status'}),summary=element('div','',{class:'u2-cohort-summary','data-testid':'analysis-summary'});
 const workspace=element('div','',{class:'u2-results-workspace'}),rail=element('aside','',{class:'u2-result-filters'}),main=element('section','',{class:'u2-result-main'}),inspector=element('aside','',{class:'u2-result-inspector','aria-label':'Selected pair inspector'});
 const right=element('div','',{class:'u4-card-right'}),draftHost=element('section','',{class:'u4-card-draft'});
 function clearU4(){
  naming?.dispose();naming=null;
  exportButton.hidden=true;
  const delivery=right.querySelector('.u4-evidence');
  delivery?.closeExport();
  delivery?.remove();
  if(right.contains(inspector)){
   right.replaceWith(inspector);
  }
  draftHost.remove();
  draftHost.replaceChildren();
 }
 function mountNames(payload,jobId){
  if(!payload.counts?.included||!payload.dendrogram?.nodes?.some(node=>node.leftNodeId&&node.rightNodeId)){return;}
  const epoch=resultGeneration,selectedMetric=metric,evidenceRevision=payload.evidenceRevision,annotationRevision=payload.annotationRevision,frozenRevisionId=payload.frozenRevisionId;
  naming=bindAnalysisNames({owner:root,studyId,result:payload,jobId,reauthorize,isCurrent:()=>captured()&&analysisCurrent&&result===payload&&resultGeneration===epoch&&activeJob===jobId&&metric===selectedMetric&&payload.evidenceRevision===evidenceRevision&&payload.annotationRevision===annotationRevision&&payload.frozenRevisionId===frozenRevisionId});
  main.append(naming.root);naming.attachTree(currentTree);return naming;
 }
 function finishRestoring(){
  delete root.dataset.restoring;
  if(root.dataset.treeEntry==='loading')delete root.dataset.treeEntry;
 }
 function setTreeFailure(error){
  const code=error?.problem?.status;
  const transient=code===408||code===429||!(code>=400&&code<500);
  const state=error&&(denied(error)||!transient)?'denied':'retry';
  root.dataset.treeEntry=state;
  onTreeFailure(code===401?401:state);
 }
 function failTreeEntry(error){prepareRestore();setTreeFailure(error);}
 async function readEvidenceAvailability(valid){
  try{return await protectedEvidenceAvailable({requireResponse:root.dataset.treeEntry==='loading'});}
  catch(error){
   if(valid()){failTreeEntry(error);}
   return false;
  }
 }
 async function revealCapturedEvidence(payload,valid){
  const available=await readEvidenceAvailability(valid);
  if(!available||!valid()||!analysisCurrent||result!==payload)return;
  const {versionId}=payload,jobId=activeJob;
  inspector.replaceWith(right);right.append(inspector,evidencePanel({studyId,versionId,jobId,cohortId:payload.cohort.cohortId,
   isCurrent:()=>isCurrent()&&analysisCurrent&&result===payload&&getVersion()===versionId,reauthorize,draftHost,analysis:payload,studyTitle,treeTest,labelsFor:node=>naming?.labelsFor?.(node)??[],labelFor:node=>naming?.labelFor?.(node)}));
  tabs.after(draftHost);exportButton.hidden=false;
  const binding=mountNames(payload,jobId);
  if(!binding)return;
  const pending=binding.load();
  if(root.dataset.treeEntry!=='loading')return;
  await pending;
  if(!valid()||naming!==binding)return;
  const {ready,refusal}=binding.initialOutcome();
  if(!ready)failTreeEntry(refusal);
 }
 function resetInspector(){body?.querySelector('dialog[open]')?.close();inspector.replaceChildren(element('h2','Raw label inspector'),element('p','Open a pair in Matrix to inspect its original response labels.',{class:'muted'}));for(const button of root.querySelectorAll('[data-pair-key]'))button.setAttribute('aria-pressed','false');}
 const settingsId='results-filters-'+crypto.randomUUID(),settings=element('dialog','',{class:'results-view-settings','data-testid':'results-view-settings','aria-labelledby':settingsId}),settingsSummary=element('h2','Filters',{id:settingsId}),closeSettings=element('button','Close filters',{type:'button',class:'secondary'}),filterButton=element('button','Filters',{type:'button',class:'text-button','aria-haspopup':'dialog','aria-controls':settingsId+'-dialog'}),exportButton=element('button','Export',{type:'button',class:'text-button','aria-haspopup':'dialog'}),headingActions=element('div','',{class:'results-heading-actions'});settings.id=settingsId+'-dialog';settings.append(settingsSummary,closeSettings);filterButton.onclick=()=>settings.showModal();closeSettings.onclick=()=>settings.close();settings.addEventListener('close',()=>filterButton.focus({preventScroll:true}));exportButton.hidden=true;exportButton.onclick=()=>{const target=right.querySelector('.u4-evidence');if(target){return target.openExport(exportButton);}};headingActions.append(filterButton,exportButton);root.append(headingActions);
 const body=element('div','',{class:'ia-results-source'}),tabs=element('div','',{class:'u2-result-tabs view-switcher',role:'group','aria-label':'Results view'}),recovery=element('div','',{class:'help-panel','data-testid':'annotation-recovery'});recovery.hidden=true;resetInspector();
 const denied=error=>['UNAUTHORIZED','FORBIDDEN','NOT_FOUND','COHORT_STALE','ERASURE_PENDING','ANALYSIS_ERASURE_PENDING','ANALYSIS_FENCED','SUPPRESSED','GOVERNANCE_UNAVAILABLE'].includes(error.problem?.code);
 function invalidateEvidence(error){pendingAnnotation=null;analysisCurrent=false;result=null;generation++;detailGeneration++;resultGeneration++;body.replaceChildren();summary.replaceChildren();resetInspector();root.querySelector('.u2-cohort-explanation')?.remove();clearU4();syncAnnotationLock();status.hidden=false;status.textContent=error.message+' — previous evidence cleared. Reload or choose an authorized version before viewing evidence.';}
 function action(text,id,handler,style='secondary'){const b=element('button',text,{type:'button',class:style,'data-testid':id});b.onclick=async()=>{try{await handler();}catch(error){const failedGeneration=generation,failedResult=resultGeneration;try{await reauthorize();}catch{return;}if(isCurrent()&&root.isConnected&&failedGeneration===generation&&failedResult===resultGeneration){if(denied(error)){invalidateEvidence(error);return;}if(id==='analysis-run')return;status.hidden=false;status.textContent=error.message+' — input retained. Retry the exact action if its acknowledgement was lost.';}}};return b;}
 async function authenticatedRead(path,valid){
  const payload=await api(path);
  if(valid()){await reauthorize();}
  return payload;
 }
 let autoTimer=null,analysisDispatch=null,resumeJob=null;
 function failedRun(error,knownJob){
  if(knownJob&&root.dataset.treeEntry==='loading'){failTreeEntry(error);return;}
  run.hidden=false;status.hidden=false;
  status.textContent=hasPendingMutation('/studies/'+studyId+'/analysis-jobs')?'Analysis request failed — retry this exact request. The metric stays locked until its acknowledgement is confirmed.':'Analysis failed — '+error.message+'. Retry analysis when the service is available.';
  body.replaceChildren(element('p','Analysis unavailable. No previous results displayed.'));
  throw error;
 }
 const scheduleAnalysis=()=>{clearTimeout(autoTimer);run.hidden=true;status.hidden=false;status.textContent='Metric changed — loading analysis…';autoTimer=setTimeout(()=>{if(isCurrent()&&root.isConnected)run.click();},180);};
 const run=action('Retry analysis','analysis-run',async()=>{
  const requestedMetric=metric;const queued=generation;if(analysisDispatch){try{await analysisDispatch;}catch{return;}if(queued!==generation||metric!==requestedMetric||!root.isConnected||!isCurrent())return;}
  retryingAnalysis=true;const allowed=resultsMayLeave();retryingAnalysis=false;if(!allowed)return;
  const versionId=getVersion();if(!versionId)throw new Error('Publish or select a version first');
  const request=++generation,valid=()=>isCurrent()&&root.isConnected&&getVersion()===versionId&&request===generation;
  let knownJob=!!resumeJob;
  detailGeneration++;resultGeneration++;analysisCurrent=false;resetInspector();summary.replaceChildren();clearU4();if(tab==='overview')body.replaceChildren(element('p','Computing a new captured cohort. No current analysis displayed.'));
  try{
  analysisBusy=true;run.hidden=true;root.setAttribute('aria-busy','true');if(tab!=='raw')body.replaceChildren(element('p','Loading analysis…',{role:'status'}));status.hidden=false;status.textContent='Requesting analysis…';
  let job=resumeJob;const linked=!!job;resumeJob=null;if(!job){const dispatch=api('/studies/'+studyId+'/analysis-jobs',{method:'POST',data:{versionId,metric:requestedMetric}});analysisDispatch=dispatch;metricSelect.disabled=true;try{job=await dispatch;}finally{if(analysisDispatch===dispatch)analysisDispatch=null;metricSelect.disabled=hasPendingMutation('/studies/'+studyId+'/analysis-jobs');}}
  if(!valid()){return;}
  await reauthorize();
  if(!valid()){return;}
  resultsURL({version:versionId,job:job.jobId,view:tab,task:null,candidate:null});
  knownJob=true;
  const deadline=Date.now()+31000;
  while(valid()){
   if(!job.statusLocation.startsWith('/api/v1/studies/'+studyId+'/analysis-jobs/'))throw new Error('Analysis status identity mismatch');
   const current=await api(job.statusLocation.slice('/api/v1'.length));if(!valid())return;
   if(current.state==='succeeded'){
    const payload=await api('/studies/'+studyId+'/results?versionId='+versionId+'&jobId='+job.jobId);if(!valid())return;
    await reauthorize();if(!valid())return;
    if(payload.studyId!==studyId||payload.versionId!==versionId||payload.cohort.cohortId!==job.cohortId)throw new Error('Analysis identity mismatch');
    const capturedMetric=payload.metric??payload.dendrogram?.metric;if(!['immediate','ancestor'].includes(capturedMetric)||(!linked&&capturedMetric!==requestedMetric))throw new Error('Analysis metric mismatch');metric=capturedMetric;metricSelect.value=metric;
    activeJob=job.jobId;resultsURL({version:versionId,job:activeJob,view:tab,task:null,candidate:null});
    result=payload;resultGeneration++;detailGeneration++;analysisCurrent=true;resetInspector();status.hidden=false;status.textContent='Ready — captured revision '+payload.evidenceRevision;status.hidden=true;await render();
    if(!valid())return;
    await revealCapturedEvidence(payload,valid);
    return;
   }
   status.hidden=false;status.textContent=current.state==='stalled'?'Worker unavailable — analysis stalled. Retry after the local worker recovers.':current.state+' — '+current.progress+'%';
   if(['failed','cancelled','stalled'].includes(current.state)){run.hidden=false;body.replaceChildren(element('p','Analysis could not complete. Retry when the worker is available.'));return;}
   if(Date.now()>=deadline){status.hidden=false;status.textContent='Analysis deadline reached. No completed result claimed.';body.replaceChildren(element('p','Analysis timed out. Retry to request a completed result.'));run.hidden=false;return;}
   await new Promise(resolve=>setTimeout(resolve,1000));
  }
  }catch(error){if(valid())failedRun(error,knownJob);}
  finally{
   if(valid()){
    analysisBusy=false;
    root.removeAttribute('aria-busy');
    // A run started by restore owns its skeleton until it settles.
    finishRestoring();
   }
  }
 },'primary');
 const annotationRetry=action('Retry exact annotation','annotation-retry',async()=>{const pending=pendingAnnotation;if(pending)await annotate(pending.data,pending.revision,pending.message);});
 recovery.append(element('p','The original annotation input is retained. Resolve this outcome before another change.'),annotationRetry);
 function syncAnnotationLock(){const locked=pendingAnnotation!==null;body.inert=locked;metricSelect.disabled=locked;run.disabled=locked;const selector=versionControl.querySelector('select');if(selector)selector.disabled=locked;for(const button of tabs.children)button.disabled=locked;recovery.hidden=!locked;annotationRetry.disabled=annotationBusy;annotationRetry.textContent=pendingAnnotation?.phase==='acknowledged'?'Retry saved annotation view':'Retry exact annotation';}
 metricSelect.onchange=()=>{if(analysisDispatch||pendingAnnotation||(!analysisDispatch&&!resultsMayLeave())){metricSelect.value=metric;return;}resumeJob=null;generation++;detailGeneration++;resultGeneration++;analysisCurrent=false;metric=metricSelect.value;result=null;resetInspector();body.replaceChildren();summary.replaceChildren();clearU4();scheduleAnalysis();};
 run.hidden=true;controls.append(metricLabel);settings.append(versionControl,controls,summary);rail.append(settings,status,run,recovery);workspace.append(rail,main,inspector);main.append(tabs,body);root.append(workspace);
 for(const [name,id,presentation] of [['Tree','similarity-chart',null],['Matrix','similarity-table-tab','matrix'],['Individual responses','results-raw-responses',null]])tabs.append(action(name,id,async()=>{if(!resultsMayLeave())return;tab=name==='Individual responses'?'raw':'overview';resultsURL({view:tab,presentation,task:null,candidate:null});await render();}));
 function captured(){return result&&root.isConnected&&isCurrent()&&getVersion()===result.versionId;}
 async function annotate(data,revision,message){
  if(annotationBusy)return;
  if(!pendingAnnotation&&!resultsMayLeave())return;
  if(pendingAnnotation&&JSON.stringify([pendingAnnotation.revision,pendingAnnotation.data])!==JSON.stringify([revision,data]))throw new Error('Resolve the original pending annotation before changing its input');
  pendingAnnotation??={data:structuredClone(data),revision,message,phase:'unacknowledged'};
  const pending=pendingAnnotation;annotationBusy=true;
  generation++;detailGeneration++;resultGeneration++;resetInspector();
  analysisCurrent=false;summary.replaceChildren();root.querySelector('.u2-cohort-explanation')?.remove();clearU4();syncAnnotationLock();root.setAttribute('aria-busy','true');status.hidden=false;status.textContent=pending.phase==='acknowledged'?'Refreshing saved annotation…':'Saving annotation…';
  try{if(pending.phase!=='acknowledged'){await api('/studies/'+studyId+'/analysis-annotations',{method:'POST',revision:pending.revision,data:pending.data});pending.phase='acknowledged';}if(!captured())return;await raw();if(!captured())return;pendingAnnotation=null;status.hidden=false;status.textContent=pending.message+' Refreshing analysis…';scheduleAnalysis();}
  catch(error){try{await reauthorize();}catch{return;}if(!isCurrent()||!root.isConnected)return;if(denied(error)){invalidateEvidence(error);return;}if(error.problem?.status>=400&&error.problem.status<500){pendingAnnotation=null;throw error;}status.hidden=false;status.textContent=pending.phase==='acknowledged'?'Saved on server; view refresh failed. Retry the saved annotation view without sending another change.':'Annotation outcome unknown; retry the exact original request.';}
  finally{annotationBusy=false;root.removeAttribute('aria-busy');syncAnnotationLock();if(isCurrent()&&root.isConnected){if(pendingAnnotation)annotationRetry.focus();else body.querySelector('button')?.focus();}}
 }
 function tabIsPressed(button){
  if(tab==='raw'){return button.dataset.testid==='results-raw-responses';}
  const presentation=new URL(window.location.href).searchParams.get('presentation');
  return button.dataset.testid===(presentation==='matrix'?'similarity-table-tab':'similarity-chart');
 }
 function pairAction(text,left,right,value){
  const button=action(text,'pair-'+left+'-'+right,()=>inspectPair(left,right,value,button),'matrix-pair');
  return button;
 }
 async function render(){
  if(!captured())return;
  labels=cardIndex(result.cards);
  summary.replaceChildren(...(analysisCurrent?['included','excluded','completion']:[]).map(key=>{const cell=element('div');cell.append(element('strong',key==='completion'?result.counts.submitted+'/'+result.counts.started:String(result.counts[key])),element('span',' '+(key==='completion'?'completed':key)));return cell;}));
  const explanation=element('details','',{class:'u2-cohort-explanation'});explanation.append(element('summary','Cohort rules and counts'),element('p',result.populationExplanation,{class:'muted'}),element('p',result.counts.partial+' partial · '+result.counts.invalid+' invalid'),element('p','Eligible completed responses only; preview and researcher-excluded responses do not enter clustering.',{class:'muted'}));
  const previousExplanation=settings.querySelector('.u2-cohort-explanation');if(previousExplanation)previousExplanation.replaceWith(explanation);else settings.append(explanation);
  for(const b of tabs.children){
    b.setAttribute('aria-pressed',String(tabIsPressed(b)));
  }
  tabs.children[0].hidden=false;
  right.querySelector('.u4-evidence')?.cancelPreview?.();naming?.attachTree(null);currentTree=null;body.replaceChildren();main.prepend(tabs);root.classList.remove('matrix-presentation');root.classList.toggle('tree-presentation',tab==='overview');if(tab==='raw'){await raw();return;}
  if(!analysisCurrent){body.append(element('p','Annotations changed — run analysis for the current cohort.'));return;}
  const versionNumber=versionControl.querySelector('select')?.selectedOptions[0]?.textContent.match(/^V(\d+)/)?.[1];const context=element('p',(versionNumber?'Version '+versionNumber:'Published version')+' · '+result.counts.included+' responses · '+result.cardIds.length+' cards',{class:'tree-meta'});
  const metricExplanation=element('p',metric==='immediate'?'Fraction of included responses placing each pair in the same immediate group.':'Fraction sharing an explicit ancestor; the synthetic root is excluded.',{class:'muted tree-metric-explanation'});
  const chart=treeView(result);chart.querySelector('.tree-method-details')?.append(metricExplanation,element('p','Average linkage · Captured revision '+result.evidenceRevision,{class:'muted'}));
  let matrix=null;
  async function showMatrix(){
    loadMatrixStyles();
    matrix=matrixView({cardIds:result.cardIds,labels,denominator:result.counts.included,metric,
      pairs:result[metric==='immediate'?'immediateSimilarity':'ancestorSimilarity'],
      pairAction});
    body.append(matrix);chart.hidden=true;root.classList.remove('tree-presentation');root.classList.add('matrix-presentation');
  }
  body.append(context,chart);currentTree=chart;naming?.attachTree(chart);if(new URL(window.location.href).searchParams.get('presentation')==='matrix')await showMatrix();
 }
 function label(id){return labels.get(id)??id;}
 async function inspectPair(left,right,value,trigger){
  if(!captured()||!analysisCurrent||!root.classList.contains('matrix-presentation'))return;const selected=result,request=++detailGeneration,epoch=resultGeneration,selectedMetric=metric;
  const matches=()=>captured()&&analysisCurrent&&result===selected&&request===detailGeneration&&epoch===resultGeneration&&metric===selectedMetric&&trigger.isConnected&&root.classList.contains('matrix-presentation');
  let pair;
  try{pair=await authenticatedRead('/studies/'+studyId+'/analysis-pairs?'+new URLSearchParams({versionId:selected.versionId,cohortId:selected.cohort.cohortId,leftCardId:left,rightCardId:right}),matches);}
  catch(error){
   if(matches()){throw error;}
   return;
  }
  if(!matches())return;
  if(pair.versionId!==selected.versionId||pair.cohortId!==selected.cohort.cohortId||pair.metric!==selectedMetric||pair.leftCardId!==left||pair.rightCardId!==right)throw new Error('Pair identity mismatch');
  if(pair.numerator!==value.numerator||pair.denominator!==value.denominator)throw new Error('Captured pair evidence mismatch');
  const title=element('h2',label(left)+' ↔ '+label(right),{id:'matrix-pair-title'});
  const dialog=element('dialog','',{class:'matrix-evidence','aria-labelledby':title.id});
  const close=element('button','Close',{type:'button',class:'secondary',autofocus:''});close.onclick=()=>dialog.close();
  const list=element('ul','',{'data-testid':'pair-raw-labels'});
  for(const entry of pair.rawLabels)list.append(element('li',entry.label+' · '+entry.count));
  if(!pair.rawLabels.length)list.append(element('li','No included response groups this pair together.'));
  dialog.append(title,element('p',value.numerator+' of '+value.denominator+' included responses · '+metric),list,
    element('p','These are the original labels. Ancestor labels use the deepest shared explicit ancestor.',{class:'muted'}),
    action('Inspect and code responses','pair-code',async()=>{if(!resultsMayLeave())return;dialog.close();tab='raw';resultsURL({view:tab,task:null,candidate:null});await render();if(tab==='raw'&&captured())body.querySelector('[data-testid=raw-responses]')?.focus();}),close);
  const selectedButtons=[...body.querySelectorAll('[data-pair-key]')].filter(button=>button.dataset.pairKey===pairKey(left,right));
  for(const button of selectedButtons)button.setAttribute('aria-pressed','true');
  dialog.addEventListener('close',()=>{for(const button of selectedButtons)button.setAttribute('aria-pressed','false');dialog.remove();if(trigger.isConnected&&root.classList.contains('matrix-presentation'))trigger.focus({preventScroll:true});});
  body.append(dialog);dialog.showModal();
 }
 function originalResponseGuard(epoch,inspection){
  return ()=>captured()&&epoch===resultGeneration&&inspection===detailGeneration;
 }
 async function raw(){
  const versionId=getVersion(),request=++detailGeneration,epoch=resultGeneration;
  const matches=()=>tab==='raw'&&captured()&&request===detailGeneration&&epoch===resultGeneration&&getVersion()===versionId;
  let index;
  try{index=await authenticatedRead('/studies/'+studyId+'/analysis-evidence?versionId='+versionId,matches);}
  catch(error){
   if(matches()){throw error;}
   return;
  }
  if(!matches())return;
  if(index.versionId!==versionId)throw new Error('Raw index version mismatch');
  body.replaceChildren();const list=element('div','',{'data-testid':'raw-responses',tabindex:'-1','aria-label':'Raw responses'});body.append(list);
  if(!index.rows.length){list.append(element('p','No participant evidence for this version.'));return;}
  const filter=element('select','',{'aria-label':'Response status'});for(const value of ['all','started','partial','submitted'])filter.append(element('option',value,{value}));body.prepend(filter);
  function entries(){list.replaceChildren();for(const row of index.rows.filter(row=>filter.value==='all'||row.status===filter.value)){
   const detail=element('article','',{class:'evidence-row'});detail.append(element('h3',row.status+' · '+row.structuralStatus),element('p',row.included?'Included in eligible cohort':row.exclusionReason??'Not included in clustering',{class:'muted'}));
   detail.append(action('Inspect original response','inspect-'+row.evidenceId,async()=>{
    const inspection=++detailGeneration,current=originalResponseGuard(epoch,inspection);
    let original;
    try{original=await authenticatedRead('/studies/'+studyId+'/analysis-evidence/'+row.evidenceId+'?versionId='+versionId,current);}
    catch(error){
     if(current()){throw error;}
     return;
    }
    if(!current())return;
    if(original.versionId!==versionId||original.evidenceId!==row.evidenceId||original.responseId!==row.responseId)throw new Error('Raw response identity mismatch');
    const panel=element('div','',{class:'u2-raw-detail'});panel.append(element('p','Original evidence · revision '+original.stateRevision));
    const originalGroups=original.groups.filter(group=>group&&typeof group==='object'&&typeof group.groupId==='string'&&typeof group.label==='string');
    if(original.structuralStatus==='malformed')panel.append(element('p','Malformed historical evidence — excluded, displayed without repair.'),element('pre',JSON.stringify(original.rawState,null,2)));
    else{
     const table=element('table','',{'data-testid':'raw-sort-memberships',class:'u2-similarity-table'});table.append(element('caption','Original ordered card placements — no coding replacements'));
     const head=element('tr');for(const name of ['Card','Original group path','Position'])head.append(element('th',name,{scope:'col'}));const thead=element('thead');thead.append(head);table.append(thead);const tbody=element('tbody');
     for(const placement of [...original.rawState.placements].sort((a,b)=>(a.groupId??'').localeCompare(b.groupId??'')||a.order-b.order)){
      const path=[],seen=new Set();let id=placement.groupId;while(id!==null&&!seen.has(id)){seen.add(id);const group=originalGroups.find(group=>group.groupId===id);if(!group)break;path.unshift(group.label);id=group.parentGroupId??null;}
      const tr=element('tr');tr.append(element('th',label(placement.cardId),{scope:'row'}),element('td',path.join(' › ')||'Unsorted'),element('td',String(placement.order+1)));tbody.append(tr);
     }table.append(tbody);const scroll=element('div','',{class:'u2-matrix-scroll',tabindex:'0','aria-label':'Original sort placements'});scroll.append(table);panel.append(scroll);
    }
    for(const group of originalGroups){const field=element('label','Original: '+group.label),input=element('input','',{'aria-label':'Coding label for '+group.label});input.value=group.displayLabel??group.label;field.append(input);panel.append(field);if(original.codingAvailable){for(const active of [true,false])panel.append(action(active?'Apply coding':'Reverse coding','coding-'+active+'-'+group.groupId,async()=>{await annotate({versionId,kind:'coding',responseId:row.responseId,groupId:group.groupId,label:input.value,active},original.annotationRevision,active?'Coding saved.':'Coding reversed.');}));}}
    const history=element('ol','',{'aria-label':'Annotation history'});for(const event of original.annotationHistory)history.append(element('li','Revision '+event.revision+' · '+event.kind+' · '+(event.active?'applied':'reversed')+' · '+event.occurredAt));panel.append(history);detail.querySelector('.u2-raw-detail')?.remove();detail.append(panel);
   }));
   if(row.responseId&&row.status==='submitted'&&row.structuralStatus==='valid'){const reason=element('input','',{'aria-label':'Exclusion reason'});reason.value=row.exclusionReason??'Researcher review';detail.append(reason,action(row.included?'Exclude response':'Include response','exclusion-'+row.evidenceId,async()=>{await annotate({versionId,kind:'exclusion',responseId:row.responseId,reason:reason.value,active:row.included},index.annotationRevision,'Exclusion saved.');}));}list.append(detail);
  }}filter.onchange=entries;entries();
 }
 function prepareRestore(){
  analysisCurrent=false;result=null;analysisBusy=false;root.removeAttribute('aria-busy');
  run.hidden=true;
  detailGeneration++;resultGeneration++;body.replaceChildren();summary.replaceChildren();clearU4();resetInspector();
 }
 function failedRestore(error,route){
  prepareRestore();
  if(route&&!route.job&&['ANALYSIS_NOT_READY','ANALYSIS_FAILED'].includes(error.problem?.code)){run.click();return;}
  if(root.dataset.treeEntry==='loading'){setTreeFailure(error);return;}
  status.hidden=false;status.textContent=error.message+' — no results delivered.';run.hidden=false;
 }
 function selectTreeGate(route){
  const tree=route.view==='overview'&&new URLSearchParams(window.location.search).get('presentation')!=='matrix';
  if(treeReload&&tree)root.dataset.treeEntry='loading';else delete root.dataset.treeEntry;
 }
 function resumeQueuedJob(job){
  if(!['queued','running'].includes(job?.state))return false;
  resumeJob=job;run.click();return true;
 }
 async function readLinkedJob(jobId,versionId,valid){
  if(!jobId)return null;
  const job=await authenticatedRead('/studies/'+studyId+'/analysis-jobs/'+jobId+'?versionId='+encodeURIComponent(versionId),valid);
  if(valid()&&(job.jobId!==jobId||job.versionId!==versionId))throw new Error('Analysis identity mismatch');
  return job;
 }
 function restoreCapturedResult(payload,job,versionId,route){
  if(payload.studyId!==studyId||payload.versionId!==versionId||!payload.cohort?.cohortId||(job&&payload.cohort.cohortId!==job.cohortId))throw new Error('Analysis identity mismatch');
  const capturedMetric=payload.metric??payload.dendrogram?.metric;
  if(!['immediate','ancestor'].includes(capturedMetric))throw new Error('Captured metric unavailable');
  if(root.dataset.treeEntry!=='loading')delete root.dataset.restoring;
  result=payload;metric=capturedMetric;metricSelect.value=metric;activeJob=route.job??payload.jobId??null;analysisCurrent=true;
  resultsURL({view:tab,version:versionId,...(activeJob?{job:activeJob}:{})},{replace:true});
  status.textContent='Ready — captured revision '+payload.evidenceRevision;status.hidden=true;
 }
 function terminalJob(job,payload){
  if(job&&job.state!=='succeeded'){
   status.hidden=false;status.textContent='Analysis did not complete. Retry analysis when the worker is available.';run.hidden=false;return true;
  }
  if(payload?.state!=='stalled')return false;
  status.hidden=false;status.textContent='Worker unavailable — analysis stalled. Retry after the local worker recovers.';
  body.replaceChildren(element('p','No completed analysis is available.'));run.hidden=false;return true;
 }
 async function restore(){
  clearTimeout(autoTimer);resumeJob=null;
  if(!isCurrent()||!root.isConnected)return;
  const versionId=getVersion(),request=++generation,valid=()=>isCurrent()&&root.isConnected&&getVersion()===versionId&&request===generation;
  let route;
  try{
   route=resultsLocation(versionId);if(route.task)throw new Error('Task is unavailable for card results');
   tab=route.view;
   if(result&&analysisCurrent&&route.job===activeJob&&!Object.hasOwn(root.dataset,'treeEntry')){await render();return;}
   selectTreeGate(route);prepareRestore();
   if(!versionId){status.hidden=false;status.textContent='No published versions yet.';body.append(element('p','Publish a study version before viewing results.'));return;}status.hidden=false;status.textContent='Loading analysis…';root.dataset.restoring='';
   const job=await readLinkedJob(route.job,versionId,valid);
   if(!valid()||resumeQueuedJob(job)||terminalJob(job))return;
   const payload=await authenticatedRead('/studies/'+studyId+'/results?'+new URLSearchParams({versionId,...(route.job?{jobId:route.job}:{})}),valid);if(!valid())return;
   if((!job&&resumeQueuedJob(payload))||terminalJob(null,payload))return;
   restoreCapturedResult(payload,job,versionId,route);
   await render();if(!valid())return;
   await revealCapturedEvidence(payload,valid);
  }catch(error){if(valid())failedRestore(error,route);}
  finally{if(valid())finishRestoring();}
 }
 resultsLifecycle(root,isCurrent,{pop:restore,pending:()=>annotationBusy||pendingAnnotation!==null||(!retryingAnalysis&&hasPendingMutation('/studies/'+studyId+'/analysis-'))});
 queueMicrotask(restore);
 return root;
}