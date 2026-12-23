import {action,terminalPanel,restoreDialogFocus,dialogPresentation,observeFeedback} from '../shared/participant-system.mjs';
import {icon,setIcon,iconLabel} from '../shared/icons.mjs';
import {announce,element,hasPendingMutation} from './api.mjs';
import {participantApi as api,previewMode,previewLayoutStorage} from './preview-transport.mjs';
import {SaveQueue} from './save-state.mjs';
import {sortWorkspace as fullSortWorkspace,groupPath} from '../u2/sort.mjs';
import {destinations} from '../u2/destinations.mjs';
import {renderTree} from '../u3/participant.mjs';
import {placeholderGroups} from '../u2/spatial-model.mjs';
const area=document.getElementById('participant'),dialog=document.getElementById('move-dialog'),destination=document.getElementById('move-destination'),queue=new SaveQueue(message=>announce(message));
observeFeedback(document.getElementById('status'),document.getElementById('error'));
const kind=location.pathname.split('/')[1];let token=location.pathname.split('/')[2],session=null,submitting=false,moving=null,moveTrigger=null,namingValidation=false;
const recruitmentPath=kind==='recruit'?location.pathname.replace(/\/declined\/?$/, ''):null;
const recruitmentPending=()=>recruitmentPath&&hasPendingMutation(recruitmentPath);
let routeReady=false,routeRestoring=false,routeGeneration=0,routeUnverified=false,previewConsentGeneration=0;
function participantRoute({replace=false,force=false}={}){
 if(previewMode||!session||((routeRestoring||routeUnverified)&&!force))return;
 let phase=session.status==='submitted'?'receipt':'workspace',taskId=null;
 if(phase==='workspace'&&session.method==='tree-test-v2'){
  const view=session.state??session.participantView;taskId=view.activeTaskId;
  phase=!taskId?'tasks-complete':view.taskStarted?'workspace':'introduction';
 }else if(phase==='workspace'&&session.method==='tree-test'){
  const task=session.participantView.workingState.tasks.find(row=>row.terminalCategory==='incomplete');taskId=task?.taskId;
  phase=!task?'tasks-complete':task.startedAt?'workspace':'introduction';
 }
 const path='/participant/'+token+'/'+phase,search=taskId?'?'+new URLSearchParams({task:taskId}):'';
 if(window.location.pathname!==path||window.location.search!==search){
  window.history[replace||!routeReady||phase==='receipt'?'replaceState':'pushState']({},'',path+search);
 }
 routeReady=true;document.title='Twiggle — '+({introduction:'Task instructions',workspace:'Study','tasks-complete':'Tasks completed',receipt:'Response submitted'}[phase]);
}
function decline({replace=false}={}){
 if(previewMode){
  previewConsentGeneration++;
  const head=header('Preview declined','','terminal');
  area.replaceChildren(head,terminalPanel('preview-declined'));
  // The frame's read-only handshake can arrive after decline. Update only this label, never resume the study.
  void api('/participant/'+token).then(({method})=>{
   if(head.isConnected)head.querySelector('.eyebrow').textContent=studyLabel(method);
  },()=>{});
  return;
 }
 if(recruitmentPending())throw new Error('Starting may already be saved. Retry Start study to confirm the same session; no decline has been claimed');
 const path=recruitmentPath+'/declined';
 if(window.location.pathname!==path)window.history[replace?'replaceState':'pushState']({},'',path);
 area.replaceChildren(header('Participation ended','','terminal'));
 area.append(terminalPanel('declined'));
 document.title='Twiggle — Participation declined';announce('Declined — no response created');
}
const restoreParticipantRoute=()=>guard(async()=>{
 const generation=++routeGeneration;
 if(!session&&recruitmentPath&&window.location.pathname.startsWith(recruitmentPath)){
  if(recruitmentPending()){
   window.history.replaceState({},'', recruitmentPath);
   if(!area.querySelector('[data-testid=consent-accept]'))consent();
   throw new Error('Starting may already be saved. Retry Start study to confirm the same session; no decline has been claimed');
  }
  if(window.location.pathname.endsWith('/declined'))decline({replace:true});else consent();return;
 }
 if(!session)return;
 routeRestoring=true;area.inert=true;
 let reading=false;
 const retry=document.querySelector('[data-testid=participant-route-retry]');if(retry)retry.disabled=true;
 try{
  await queue.tail;
  if(generation!==routeGeneration)return;
  if(pendingOperation()||treeIntent||treeRunning)throw new Error('Confirm the pending saved action before changing screens');
  if(dialog.open)dialog.close();
  for(const modal of area.querySelectorAll('dialog[open]'))modal.close();
  reading=true;const updated=await api('/participant/'+token);
  if(generation!==routeGeneration)return;
  session=updated;routeUnverified=false;area.hidden=false;document.getElementById('participant-route-recovery')?.remove();
  if(dialog.open)dialog.close();render();participantRoute({replace:true,force:true});
 }catch(error){
  if(generation===routeGeneration){
   if(reading){routeUnverified=true;area.hidden=true;showRouteRecovery();}
   else participantRoute({replace:true,force:true});
  }
  throw error;
 }finally{if(generation===routeGeneration){routeRestoring=false;area.inert=routeUnverified;const retry=document.querySelector('[data-testid=participant-route-retry]');if(retry)retry.disabled=false;}}
},{restoring:true});
function showRouteRecovery(){
 document.title='Twiggle — Confirm saved response';
 if(document.getElementById('participant-route-recovery'))return;
 const retry=action('Retry saved session',{variant:'primary',id:'participant-route-retry'}),panel=terminalPanel('recovery',{id:'participant-route-recovery',actions:[retry]});
 retry.onclick=restoreParticipantRoute;
 area.before(panel);
}
window.addEventListener('popstate',restoreParticipantRoute);
window.addEventListener('pageshow',event=>{if(event.persisted)restoreParticipantRoute();});
window.addEventListener('beforeunload',event=>{
 if(pendingOperation()||recruitmentPending()||treeRunning||treeIntent||queue.failed){event.preventDefault();event.returnValue='';}
});
const collapsedGroups=new Set();
let sortExpansionInitialized=false;
let lastUIChange=null;
let acknowledgedChange=null;
let treeIntent=null,treeRunning=false;
function requireWritableStudy(){if(routeUnverified||routeRestoring||submitting||session?.status==='submitted')throw new Error('Return to a confirmed active study before making changes');}
async function treeAction(operationKind,payload){
 requireWritableStudy();
 if(treeRunning)return;
 const path='/participant/'+token+'/tree-v2', identity=session.sessionId;
 if(treeIntent&&treeIntent.identity!==identity)throw new Error('Session changed; reload to resume safely');
 treeIntent??={identity,key:crypto.randomUUID(),data:{sequence:session.revision+1,operationKind,payload},acknowledged:false};
 treeRunning=true;
 announce(treeIntent.acknowledged?'Saved on server — updating view':'Pending — not saved');
 try{
  if(!treeIntent.acknowledged){
   await api(path+'/events',{method:'POST',key:treeIntent.key,data:treeIntent.data});
   treeIntent.acknowledged=true;
  }
  const updated=await api(path);
  if(updated.sessionId!==identity||updated.revision<treeIntent.data.sequence)throw new Error('Updated state did not acknowledge this action');
  session=updated;treeIntent=null;render();area.querySelector('h2')?.focus();announce('Saved');
 }catch(error){
  const known=error.problem?.status>=400&&error.problem?.status<500;
  const committed=treeIntent.acknowledged;
  if(known&&!committed)treeIntent=null;
  render();
  announce(committed?'Saved on server — retry to refresh':known?'Action not saved — '+error.message:navigator.onLine?'Outcome unknown — retry the exact action':'Offline — outcome unknown',true);
 }finally{treeRunning=false;}
}
const pendingOperation=()=>!!acknowledgedChange||hasPendingMutation('/participant/'+token);
const guard=async(action,{restoring=false}={})=>{try{document.getElementById('error').hidden=true;if(!restoring&&(routeUnverified||routeRestoring))throw new Error('Confirm your saved response before another study action');await action();}catch(e){announce(e.message+' — no submission has been claimed.',true);e.focusInput?.focus();}};
function control(text,id,handler,style='secondary'){const variant=style.split(/\s+/).find(value=>['primary','secondary','text-button'].includes(value))??'text-button';const button=action(text,{variant,id,className:style,size:style.includes('toolbar')?'toolbar':'regular'});button.onclick=()=>guard(handler);return button;}
function focusCard(cardId){const legacy=[...area.querySelectorAll('[data-card-id]')].find(node=>node.dataset.cardId===cardId&&node.getClientRects().length);(legacy??[...area.querySelectorAll('[data-element-id]')].find(node=>node.dataset.elementId===cardId))?.focus();}
async function refresh(){const active=document.activeElement,label=active?.getAttribute('aria-label'),id=active?.dataset.testid;session=await api('/participant/'+token);render();if(id){const controls=[...area.querySelectorAll('[data-testid]')];const target=controls.find(control=>label?control.getAttribute('aria-label')===label:control.dataset.testid===id)??controls.find(control=>['tree-select','task-start','participant-submit'].includes(control.dataset.testid));target?.focus();}}
async function operate(operationKind,payload){requireWritableStudy();return await queue.run(async()=>{
 const intent=JSON.stringify([operationKind,payload]);
 if(acknowledgedChange&&acknowledgedChange.intent!==intent)throw Object.assign(new Error('The previous change is saved. Retry its refresh or reload before another change.'),{savedOnServer:true});
 if(!acknowledgedChange){
  const prior=session.participantView,acknowledgement=await api('/participant/'+token+'/operations',{method:'POST',data:{sequence:session.revision+1,operationKind,payload}});
  session.revision=acknowledgement.revision;
  lastUIChange={revision:acknowledgement.revision,operationKind,payload:structuredClone(payload),sourceLabel:[...(prior.cards??[]),...(prior.groups??[])].find(row=>(row.cardId??row.groupId)===(payload.elementId??payload.cardId??payload.groupId))?.label??'item',parentLabel:prior.groups?.find(g=>g.groupId===payload.parentGroupId)?.label,priorGroupIds:(prior.groups??[]).map(g=>g.groupId)};
  acknowledgedChange={intent,revision:acknowledgement.revision};
 }
 try{await refresh();acknowledgedChange=null;return operationKind.startsWith('create-')?session.participantView.groups.find(group=>!lastUIChange.priorGroupIds.includes(group.groupId))?.groupId:null;}catch(error){throw Object.assign(error,{savedOnServer:true});}
});}
function studyLabel(method){
 if(method==='tree-test'||method==='tree-test-v2')return 'Navigation study';
 return method==='card-sort'?'Card sorting study':'Research study';
}
function header(title,progress='',variant='page'){const head=element('header','',{class:'study-header','data-header-variant':variant}),titles=element('div');titles.append(element('p',studyLabel(session?.method??document.body.dataset.recruitmentMethod),{class:'eyebrow'}),element('h1',title,{tabindex:'-1'}));head.append(titles,element('span',progress,{class:'progress','data-testid':'placement-progress'}));return head;}
function footer(text,id,action,hint=''){const foot=element('footer','',{class:'task-footer participant-footer'});foot.append(element('span',hint,{class:'muted'}),control(text,id,action,'primary'));return foot;}
function complete(){area.replaceChildren(header(previewMode?'Preview complete':'Study complete','','terminal'),terminalPanel(previewMode?'preview':'recorded'));}
function openMove(card,trigger){document.getElementById('move-cancel').textContent='Cancel';destination.disabled=false;document.getElementById('move-confirm').textContent='Move card';moving=card;moveTrigger=trigger;document.getElementById('move-title').textContent='Move “'+card.label+'”';destination.replaceChildren();for(const target of destinations(session.participantView.groups,{source:{kind:'card',id:card.cardId},action:'move',ranks:session.participantView.groupOrder})){const option=element('option',target.parent===null?'Unsorted':target.label,{value:target.parent??''});option.disabled=!!target.reason;destination.append(option);}destination.value=session.participantView.membership[card.cardId]??'';dialog.showModal();destination.focus();}
function cardRow(card){const row=element('div','',{class:'sort-card'}),move=control('Move to…','card-move',async()=>openMove(card,move),'move-button');move.setAttribute('aria-label','Move '+card.label);move.dataset.cardId=card.cardId;row.append(element('span',card.label,{class:'card-label'}),move);return row;}
function sortWorkspace(){
 const view=session.participantView,placed=view.cards.filter(c=>view.membership[c.cardId]).length;
 if(!placeholderGroups(view.groups).length)namingValidation=false;
 const workspace=fullSortWorkspace({view,operate,openMove,control,pending:pendingOperation,focusCard,sessionId:session.sessionId,layoutStorage:previewMode?previewLayoutStorage:undefined,namingValidation,collapsed:collapsedGroups,lastChange:lastUIChange?.revision===session.revision?lastUIChange:null});
 const head=element('header','',{class:'spatial-header','data-header-variant':'workspace'}),progress=element('div','',{class:'spatial-progress','data-testid':'placement-progress'});
 progress.append(element('span',placed+' of '+view.cards.length+' sorted'));const meter=element('progress','',{max:String(view.cards.length||1),value:String(placed),'aria-label':'Cards sorted'});progress.append(meter);
 const help=control('','sort-help',async()=>workspace.openInstructions(),'text-button toolbar');help.setAttribute('aria-label','Help');help.append(icon('circle-help'),element('span','Help',{class:'spatial-help-label'}));
 head.append(element('strong','Twiggle',{class:'spatial-brand'}),element('h1',session.studyTitle??'Sort the cards',{tabindex:'-1'}),progress,help,control('Submit','participant-submit',submitResponse,'primary'));
 area.append(head,workspace);
}
function requireMeaningfulNames(){
 if(session.method!=='card-sort')return true;
 const missing=placeholderGroups(session.participantView.groups);if(!missing.length)return true;
 const message='Name '+missing.length+' numbered '+(missing.length===1?'group':'groups')+' before submitting: '+missing.map(g=>groupPath(g,session.participantView.groups)).join(', ')+'.';
 namingValidation=true;
 render();
 // The top guidance names the exact requirement; do not replace Saved with a vague error badge.
 const guidance=area.querySelector('[data-testid=sort-guidance]');if(guidance){guidance.hidden=false;guidance.setAttribute('aria-live','polite');guidance.setAttribute('aria-label',message);}
 const item=[...area.querySelectorAll('[data-group-id]')].find(n=>n.dataset.groupId===missing[0].groupId);
 if(item){for(let n=item;n&&n!==area;n=n.parentElement)if(n.classList.contains('u2-group-body')){n.hidden=false;const disclosure=n.parentElement.querySelector(':scope > .u2-group-header [data-testid=sort-group-disclosure]');if(disclosure){setIcon(disclosure,'chevron-down');disclosure.setAttribute('aria-expanded','true');disclosure.setAttribute('aria-label','Collapse '+session.participantView.groups.find(g=>g.groupId===n.parentElement.dataset.groupId)?.label);}}item.dispatchEvent(new Event('request-rename'));if(innerWidth<=767)item.scrollIntoView({block:'nearest'});else area.querySelector('[data-testid=canvas-fit]')?.click();item.querySelector('input')?.focus({preventScroll:true});}
 return false;
}
async function submitResponse(){
 if(submitting||session.status==='submitted')return;
 const draft=area.querySelector('[data-testid=inline-group-name]');
 if(draft)throw Object.assign(new Error(draft.disabled?'Retry the exact group name using the check mark before submitting':'Save your group name using the check mark, or cancel the name edit, before submitting'),{focusInput:draft.disabled?area.querySelector('[data-testid=inline-name-save]'):draft});
 submitting=true;
 const buttons=[...area.querySelectorAll('[data-testid=participant-submit]')];buttons.forEach(button=>button.disabled=true);
 try{
  await queue.tail;if(queue.failed)throw queue.failed;
  if(acknowledgedChange||hasPendingMutation('/participant/'+token+'/operations')||treeIntent||treeRunning)throw new Error('Confirm the pending saved action before submitting. Retry that action first.');
  if(!requireMeaningfulNames())return;
  if(session.method==='card-sort'){
   const unsorted=session.participantView.cards.filter(card=>!session.participantView.membership[card.cardId]);
   if(unsorted.length){focusCard(unsorted[0].cardId);throw new Error('Sort all cards before submitting. '+unsorted.length+' cards are still in Unsorted.');}
  }else if(session.method==='tree-test-v2'?(session.state??session.participantView).activeTaskId:session.participantView.workingState.tasks.some(task=>task.terminalCategory==='incomplete')){
   throw new Error('Complete each task or choose Give up this task before submitting');
  }
  await api('/participant/'+token+'/submit',{method:'POST',data:{expectedRevision:session.revision}});
  session.status='submitted';render();announce(previewMode?'Preview complete — not recorded':'Submitted');
 }finally{submitting=false;buttons.forEach(button=>button.disabled=false);}
}
function legacyTreeNavigation(view,task){
 const navigation=element('div','',{class:'tree-navigation'});
 for(const node of view.rootOccurrences){
  navigation.append(control('Open '+node.label,'tree-enter',()=>operate('child-entry',{occurrenceId:node.occurrenceId}),'text-button'));
 }
 if(!view.rootOccurrences.length){navigation.append(element('p','No further branches',{class:'muted'}));}
 const actions=element('div','',{class:'tree-navigation'});
 if(task.current){
  actions.append(control('Back to root','tree-back',()=>operate('ancestor-return',{occurrenceId:null}),'text-button'),control('Choose this destination','tree-select',()=>operate('destination-selected',{occurrenceId:task.current}),'primary'));
 }
 actions.append(control('Give up this task','tree-give-up',()=>operate('give-up',{}),'text-button'));
 return [element('p',task.current?'Current placement · '+task.current:'At the root of the navigation',{class:'eyebrow','data-testid':'tree-current'}),navigation,actions];
}
function treeWorkspace(){
 const view=session.participantView,task=view.workingState.tasks.find(t=>t.terminalCategory==='incomplete');
 area.append(header('Find a destination','Task 1 of 1'));
 const panel=element('section','',{class:'tree-panel'});
 if(!task){
  panel.append(element('h2','Task completed'),element('p','Your task response is saved. Submit when you are ready.'));
  area.append(panel,footer('Submit','participant-submit',submitResponse));return;
 }
 panel.append(element('p',view.instructionText,{class:'muted participant-instruction-text','data-testid':'study-instructions'}),element('h2',view.currentTask.prompt,{tabindex:'-1'}));
 if(task.startedAt){panel.append(...legacyTreeNavigation(view,task));}
 else{panel.append(control('Start task','task-start',()=>operate('task-start',{}),'primary'));}
 area.append(panel);
}
function render(){
 participantRoute();document.body.dataset.method=session.method;area.replaceChildren();
 if(session.status==='submitted'){complete();return;}
 if(session.method==='card-sort')sortWorkspace();
 else if(session.method==='tree-test-v2')renderTree({area,session,header,control,act:treeAction,pending:treeIntent,recover:()=>treeAction(),submit:submitResponse});
 else treeWorkspace();
}
function cancelMove(){if(hasPendingMutation('/participant/'+token))throw new Error('This move may already be committed. Retry this exact move to confirm it, or reload to resume server state');dialog.close();}
document.getElementById('move-cancel').onclick=()=>{if(hasPendingMutation('/participant/'+token)){location.reload();return;}guard(cancelMove);};
dialog.addEventListener('cancel',event=>{if(hasPendingMutation('/participant/'+token)){event.preventDefault();guard(cancelMove);}});
dialogPresentation(dialog);
dialog.onclose=()=>restoreDialogFocus(moveTrigger,()=>area.querySelector('[data-card-id="'+moving?.cardId+'"] [data-testid=card-handle]')??area.querySelector('[data-element-id="'+moving?.cardId+'"]'));
document.getElementById('move-confirm').onclick=()=>guard(async()=>{const card=moving,target=destination.value||null;document.getElementById('move-confirm').disabled=true;try{await operate('move-card',{cardId:card.cardId,targetGroupId:target});dialog.close();focusCard(card.cardId);}finally{document.getElementById('move-confirm').disabled=false;const pending=hasPendingMutation('/participant/'+token);destination.disabled=pending;document.getElementById('move-confirm').textContent=pending?'Retry move':'Move card';document.getElementById('move-cancel').textContent=pending?'Reload saved state':'Cancel';}});
function consent(){const consentGeneration=++previewConsentGeneration;document.title='Twiggle — Consent';area.replaceChildren();const panel=element('section','',{class:'consent-panel'});panel.append(element('p','Research study',{class:'eyebrow'}),element('h1','Help us organise information'),element('h2','What you’ll do'));const facts=element('ul','',{class:'consent-facts'});for(const [symbol,title,copy]of [['shuffle','Explore how information is organised','Follow the study instructions after starting.'],['check','Progress saves in this browser session','Only acknowledged actions are saved. Keep this session link to return.'],['user-round','No account needed','You do not need a participant account.']]){const item=element('li'),description=element('div');description.append(element('strong',title),element('p',copy,{class:'muted'}));item.append(setIcon(element('span','',{class:'fact-icon','aria-hidden':'true'}),symbol,{size:24}),description);facts.append(item);}panel.append(facts);const privacy=element('section','',{class:'consent-notice','aria-label':'About taking part'}),privacyList=element('ul');for(const text of ['Taking part is your choice. You can stop at any time.','Your session uses a code instead of your name. This does not guarantee anonymity.','We do not check your identity or verify that each session is a different person.','Authorised researchers can review your saved study actions.','Do not include personal details.'])privacyList.append(element('li',text));privacy.append(element('h2','About taking part'),privacyList);panel.append(privacy);const label=element('label','I’ve read this and agree to take part',{class:'consent-checkbox'}),checkbox=element('input','',{type:'checkbox','data-testid':'consent-checkbox'});label.prepend(checkbox);privacy.append(label);const start=control('Start study','consent-accept',async()=>{if(!checkbox.checked)return;start.disabled=true;try{const started=previewMode?await api('/participant/'+token):await api(recruitmentPath+'/sessions',{method:'POST',data:{accepted:true}});if(previewMode&&consentGeneration!==previewConsentGeneration)return;session=started;if(!previewMode){token=session.sessionCapability;history.replaceState({},'', '/participant/'+token);}render();area.querySelector('h1')?.focus();announce('Saved');}catch(error){if(previewMode&&consentGeneration!==previewConsentGeneration)return;start.disabled=false;throw error;}},'primary');start.disabled=true;checkbox.onchange=()=>{start.disabled=!checkbox.checked;};panel.append(start,control('No thanks — leave','consent-decline',async()=>{if(recruitmentPending())throw new Error('Starting may already be committed. Retry Start study to recover the same session; no decline has been claimed');decline();},'text-button decline'));area.append(panel);announce('Not started — consent required');}
function startParticipantRoute(){
 if(previewMode&&new URLSearchParams(window.location.search).get('surface')==='tree-r2'){
  void guard(async()=>{const {mountTreePreview}=await import('../u3/tree-preview-r2.mjs');await mountTreePreview({area});});
 }else if(previewMode){
  consent();
 }else if(kind==='recruit'){
  if(window.location.pathname.endsWith('/declined'))decline({replace:true});
  else consent();
 }else{
  void guard(async()=>{await refresh();announce(session.status==='submitted'?'Submitted':'Saved');});
 }
}
// Start guarded loading immediately without tying module evaluation to network completion.
startParticipantRoute();
