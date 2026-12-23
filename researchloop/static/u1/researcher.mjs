import {icon,setIcon,iconLabel,iconText,hydrateIcons} from '../shared/icons.mjs';
import {studiesList} from './studies.mjs';
import {bulkEntry} from './bulk-entry.mjs';
import {api,announce as baseAnnounce,element,hasPendingIntent,hasPendingMutation,StaleSessionReply} from './api.mjs';
import {authorGroups,groupDepth,authorInteractions} from '../u2/author.mjs';
import {cardResults} from '../u2/results.mjs';
import {blankTree, treeDraftPatch, addTreeTask} from '../u3/author.mjs';
import {treeAuthorR2,treeTasksR2} from '../u3/author-r2.mjs';
import {normalizeTreeItems} from '../u3/items.mjs';
import {treeResults} from '../u3/results.mjs';
import {unpublishedTreeResults,treeResultsBack,styleTreeResultsSteps,treeTasksReady} from '../u3/results-r2.mjs';
import {createStudySetup} from './setup.mjs';
import {simplifyCardsContent} from './editor-simplification.mjs';
import {sortSettings,cardHeader,studySteps,instructionEditor,synchronizeInstructions} from './card-editor-v2.mjs';
import {validateLabel,validateInstructions} from '../u2/unicode.mjs';
import {studyPreview} from './preview.mjs';
import {publishScreen,publicationConsequence} from './publish.mjs';
import {researcherRoute,returnTarget,studyPath,writeLocation} from './navigation.mjs';
import {iaTreeCounts} from '../u4/ia-tree-test.mjs';
import {exactCandidateWorkspace} from '../u4/evidence.mjs';
import {resultsId} from '../u4/results-navigation.mjs';
hydrateIcons();
function closeNavigationDialogs(){const error=document.getElementById('error');if(error?.closest('dialog'))(document.querySelector('main')??document.body).prepend(error);for(const dialog of document.querySelectorAll('dialog[open]')){dialog.onclose=null;dialog.close();if(dialog.id!=='confirmation')dialog.remove();}const confirm=document.getElementById('confirm-action');if(confirm)confirm.onclick=null;}
function routeWrite(path,replace=false){if(writeLocation(path,{replace})){navigation++;studyOpenIntent++;closeNavigationDialogs();}}
const locationKey=()=>window.location.pathname+window.location.search;
let resultsLocation=null;
function liveResults(){return resultsLocation!==null&&document.body.dataset.view==='editor'&&step==='results'&&!!$('task-content').firstElementChild;}
function sameResults(a,b){return a?.step==='results'&&b?.step==='results'&&a.studyId===b.studyId&&a.version===b.version;}
// All main-router deliberate/history departures share one guard. Nested rendering
// receives approval explicitly, so one user transition cannot double-prompt.
function resultsTransition(target,{history=false,remount=true}={}){
 if(!liveResults())return true;
 const previous=researcherRoute(resultsLocation),next=researcherRoute(target);
 const candidateChanged=new URLSearchParams(previous.search).get('candidate')!==new URLSearchParams(next?.search).get('candidate');
 if(!remount&&sameResults(previous,next)&&!candidateChanged)return true;
 const allowed=window.dispatchEvent(new window.CustomEvent('twiggle:before-results-leave',{cancelable:true}));
 if(!allowed&&history)writeLocation(resultsLocation,{replace:true});
 return allowed;
}
async function historyRoute(){
 const target=locationKey(),previous=researcherRoute(resultsLocation??''),next=researcherRoute(target);
 const reuse=liveResults()&&sameResults(previous,next)&&
  ((!isIaRoute(next)&&!new URLSearchParams(previous.search).has('sourceAnalysis'))||sameIaTarget(previous,next));
 if(!resultsTransition(target,{history:true,remount:!reuse}))return;
 if(reuse){
  await reuseHistory(target,next);
  return;
 }
 remember();navigation++;studyOpenIntent++;closeNavigationDialogs();
 const needsList=next?.path==='/studies/'&&studiesState!=='ready';
 if(identity){await applyRoute(true);if(needsList&&locationKey()===target)await load();}else await load();
}
async function reuseHistory(target,next){
  // Query-only history keeps the mounted owner's navigation generation alive.
  const intent=++studyOpenIntent,copy=activeCopy,epoch=contextEpoch,view=navigation;
  const owns=()=>studyOpenIntent===intent&&activeCopy===copy&&contextEpoch===epoch&&navigation===view&&locationKey()===target;
  const authorized=await currentContext(owns);
  if(authorized===null||!owns())return;
  const entry=iaEntry&&isIaRoute(next)?beginIaEntry():null;
  if(iaEntry&&!entry){endIaEntry();workspaceVisible();}
  resultsLocation=target;window.dispatchEvent(new window.CustomEvent('twiggle:results-pop'));
  if(entry)watchIaEntry(entry);
}
function signInRoute(){
 const target=returnTarget(window.location.pathname==='/sign-in/'?new URLSearchParams(window.location.search).get('next'):locationKey());
 setIdentity(null);endIaEntry();clearPlaceholder();clearStudyChrome();$('workspace').hidden=true;
 routeWrite('/sign-in/'+(target!=='/studies/'?'?next='+encodeURIComponent(target):''),true);
 document.title='Sign in — Twiggle';signin.hidden=false;announce('Signed out');
}
function clearPlaceholder(){
 $('route-loading').hidden=true;
 if(!iaEntry)$('ia-route-loading').hidden=true;
}
function workspaceVisible(){
 signin.hidden=true;
 $('workspace').hidden=!!iaEntry||!$('route-loading').hidden;
}
function studiesScreen(){
 if(!resultsTransition('/studies/'))return;
 clearPlaceholder();endIaEntry();remember();studyOpenIntent++;navigation++;closeNavigationDialogs();routeWrite('/studies/');workspaceVisible();showView('studies-view');$('workspace-governance').hidden=!workspaceAdmin;renderStudies();document.title='Studies — Twiggle';$('new-study').focus();void perform(load);
}
async function applyRoute(approved=false){
 const route=researcherRoute(window.location.pathname+window.location.search);
 if(!route||route.path==='/'||route.path==='/sign-in/'){const target=route?.path==='/sign-in/'?returnTarget(new URLSearchParams(window.location.search).get('next')):'/studies/';routeWrite(target,true);return applyRoute();}
 if(route.studyId)return openStudy(route.studyId,route,approved);
 clearPlaceholder();endIaEntry();remember();studyOpenIntent++;navigation++;closeNavigationDialogs();workspaceVisible();
 if(route.path==='/studies/new/')await openStudySetup();
 else{showView('studies-view');$('workspace-governance').hidden=!workspaceAdmin;renderStudies();document.title='Studies — Twiggle';}
}
const $=id=>document.getElementById(id),signin=document.querySelector('[data-testid=signin-form]');
let draft=null,content=null,step='content',version=null,dirty=false,studies=[],studiesState='loading';
let syncTreeShare=null;
const previewInputSelector='.inline-add input,input[data-testid="r2-child-name"],input[data-testid="r2-rename-input"],input[data-testid="tree-page-name"],[aria-label="This placement"] > label > input';
const workingCopies=new Map();let activeCopy=null,identity=null,workspaceAdmin=false,contextEpoch=0,navigation=0,studyOpenIntent=0;
let iaEntry=null;
function isIaRoute(route){
 if(route?.step!=='results')return false;
 const query=new URLSearchParams(route.search);
 return query.has('candidate')||query.has('ia');
}
function sameIaTarget(a,b){
 const left=new URLSearchParams(a.search),right=new URLSearchParams(b.search);
 return ['candidate','ia','sourceAnalysis'].every(key=>left.get(key)===right.get(key));
}
function endIaEntry(){
 if(!iaEntry)return;
 iaEntry.stop?.();iaEntry=null;
 $('ia-route-loading').hidden=$('ia-route-error').hidden=true;
 document.querySelector('.brand-header').hidden=false;
}
function beginIaEntry(){
 endIaEntry();
 iaEntry={};
 workspaceVisible();
 clearPlaceholder();
 document.title='Loading information architecture — Twiggle';
 $('ia-route-loading').hidden=false;
 return iaEntry;
}
function failIaEntry(entry,message){
 if(iaEntry!==entry)return;
 entry.stop?.();
 document.title='Information architecture unavailable — Twiggle';
 $('ia-route-loading').hidden=true;
 $('ia-route-error').hidden=false;
 $('ia-route-error-message').textContent=message;
 $('ia-route-error-message').focus();
}
// Keep the URL-backed Results owner mounted for its authorization and Back/Forward
// handling, but expose it only after its draft host has committed an IA screen.
function watchIaEntry(entry){
 if(iaEntry!==entry)return;
 const area=$('task-content');
 const check=()=>{
  if(iaEntry!==entry)return;
  const ready=area.querySelector('.ia-launch:is([data-ia-screen=editor],[data-ia-screen=preview])');
  if(ready){
   endIaEntry();workspaceVisible();document.title=$('editor-title').textContent+' — '+draft.title+' — Twiggle';
   const copy=entry.focusIaAction&&ready.querySelector('[data-testid=ia-create-tree-test]');
   if(copy)copy.focus();else ready.querySelector('.ia-workspace h1,.ia-workspace h2,.ia-preview button')?.focus({preventScroll:true});
   return;
  }
  const issue=area.querySelector('.ia-launch .u4-result-notice')?.textContent;
  if(issue){failIaEntry(entry,issue);return;}
  if(area.querySelector('[data-testid=analysis-run]:not([hidden])'))failIaEntry(entry,area.querySelector('[data-testid=analysis-status]').textContent);
 };
 const observer=new window.MutationObserver(check);
 document.title='Loading information architecture — Twiggle';
 observer.observe(area,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','data-ia-screen'],characterData:true});
 // Some installations do not expose guarded draft restoration at all; avoid
 // leaving a dead loading screen when the downstream host never mounts.
 const deadline=setTimeout(()=>failIaEntry(entry,'The draft could not be opened. Retry or return to Results.'),65000);
 deadline.unref?.();
 entry.stop=()=>{observer.disconnect();clearTimeout(deadline);};
 check();
}
// Keep the wire request in this tab across reloads, scoped to the authorized
// researcher and study. The server's receipt still decides the outcome.
function publicationStorageKey(studyId){return 'twiggle:publication:'+identity+':'+studyId;}
function restorePublication(studyId){
 try{return JSON.parse(window.sessionStorage.getItem(publicationStorageKey(studyId)));}
 catch{return null;}
}
function retainPublication(copy,pending){
 copy.pendingPublication=pending;
 try{
  if(pending)window.sessionStorage.setItem(copy.publicationStorageKey,JSON.stringify(pending));
  else window.sessionStorage.removeItem(copy.publicationStorageKey);
 }catch{/* The working copy still supports recovery on editor routes. */}
}
function remember(){if(activeCopy)Object.assign(activeCopy,{draft,content,step,version,dirty});}
function setIdentity(id){
 if(identity===id)return;
 workspaceAdmin=false;
 $('workspace-governance').hidden=true;identity=id;resultsLocation=null;contextEpoch++;navigation++;setup.discard({force:true});workingCopies.clear();activeCopy=null;draft=content=version=null;dirty=false;studies=[];studiesState='loading';$('task-content').replaceChildren();renderStudies();
 // Clear the old member's header even when a pending route hides the workspace.
 clearStudyChrome();
}
function refuseWorkspace(error){
 const status=error.problem?.status;
 if(status===401){signInRoute();return true;}
 if(status!==403)return false;
 setIdentity(null);clearPlaceholder();$('workspace').hidden=true;signin.hidden=true;document.title='Workspace access unavailable — Twiggle';
 if(iaEntry){
  failIaEntry(iaEntry,error.message);
 }else{
  const notice=$('error');
  notice.replaceChildren('Workspace access is unavailable. Ask your workspace administrator for access. ',element('a','Try again',{href:'/studies/'}));
  $('main').prepend(notice);
  notice.hidden=false;
  notice.focus();
 }
 return true;
}
async function currentContext(stillCurrent=()=>true){
 try{
  const current=await api('/auth/session/current',{acceptSession:stillCurrent});
  if(!stillCurrent()){return null;}
  setIdentity(current.researcherId);
  workspaceAdmin=current.role==='workspace-admin';
  $('workspace-governance').hidden=!workspaceAdmin||researcherRoute(locationKey())?.step==='results';
  return contextEpoch;
 }catch(error){
  if(!stillCurrent())return null;
  if(!(error instanceof StaleSessionReply))refuseWorkspace(error);
  throw error;
 }
}
function showRequestedStudy(entry,route,value){
 let requested=entry?{...route,version:route.version??value.currentVersionId}:route;
 if(entry&&(value.method!=='card-sort'||!value.versions?.some(version=>version.versionId===requested.version)))throw new Error('This draft needs an available card-sort version.');
 if(requested?.step==='rules'&&value.method==='tree-test-v2'&&new URLSearchParams(requested.search).get('section')==='instructions'){
  requested={...requested,step:'instructions'};
 }
 edit(value,requested??{step:'content'});
 if(importedIa()&&!dirty&&!draft.versions?.length){announce('Draft');$('status').dataset.state='draft';}
 if(entry)watchIaEntry(entry);
}
function clearStudyChrome(){
 showView('studies-view');
 $('studies-back').hidden=true;
 $('workspace-governance').hidden=true;
 const status=$('status');
 status.replaceChildren();status.removeAttribute('title');status.dataset.state='pending';
}
let editorOpening=0;
function isTreeResultsRoute(route){
 if(route?.step!=='results'||isIaRoute(route))return false;
 const query=new URLSearchParams(route.search);
 return query.get('view')!=='raw'&&query.get('presentation')!=='matrix'&&!query.has('task');
}
function isOpeningTree(next){
 const shell=$('route-loading');
 return next==='results'&&draft.method==='card-sort'&&!shell.hidden&&shell.dataset.treeShell!==undefined;
}
function showStudyLoading(route){
 editorOpening++;
 clearStudyChrome();
 $('task-content').replaceChildren();
 if(isIaRoute(route)){return beginIaEntry();}
 endIaEntry();
 const shell=$('route-loading'),screen=route?.step??'content';
 shell.dataset.screen=screen;
 shell.toggleAttribute('data-tree-shell',isTreeResultsRoute(route));
 delete shell.dataset.treeFailure;
 shell.querySelector('h1').textContent=({results:'Results',content:'Study content',rules:'Instructions',publish:'Publish',preview:'Preview',basics:'Basics'})[screen]??'Study';
 shell.hidden=false;
 workspaceVisible();document.title=shell.querySelector('h1').textContent+' — Twiggle';
 return null;
}
function failStudyOpen(entry,error){
 if(error.problem?.status===401){signInRoute();return;}
 if(entry){failIaEntry(entry,error.message);return;}
 const shell=$('route-loading');
 if(!shell.hidden&&shell.dataset.treeShell!==undefined&&(!error.problem?.status||error.problem.status>=500)){
  shell.dataset.treeFailure='retry';$('tree-load-failure').focus({preventScroll:true});return;
 }
 clearPlaceholder();
 if(error.problem?.status!==403||identity!==null){document.title='Study unavailable — Twiggle';}
 throw error;
}
async function openStudy(id,route=null,approved=false,refreshList=false,focusIaAction=false){
 const target=route?route.path+route.search:studyPath(id,'content');
 if(!approved&&!resultsTransition(target)){return;}
 remember();routeWrite(target);navigation++;closeNavigationDialogs();
 const entry=showStudyLoading(route);
 if(entry)entry.focusIaAction=focusIaAction;
 const intent=++studyOpenIntent,stillCurrent=()=>intent===studyOpenIntent;
 let ownsDetail=stillCurrent;
 try{
  const epoch=await currentContext(stillCurrent);
  if(epoch===null||!stillCurrent()||epoch!==contextEpoch){return;}
  let listView;
  const ownsList=()=>epoch===contextEpoch&&(listView===undefined?stillCurrent():navigation===listView);
  ownsDetail=()=>stillCurrent()&&epoch===contextEpoch;
  if(refreshList||studiesState==='loading'){
   void refreshStudyList(ownsList,{background:true});
  }
  const value=await api('/studies/'+id);
  if(!ownsDetail()){return;}
  showRequestedStudy(entry,route,value);
  // Results can normalize its query after mount. That changes the open intent,
  // not the mounted view responsible for a pending workspace denial.
  listView=navigation;
 }catch(error){
  if(!ownsDetail()){return;}
  studyOpenIntent++;
  failStudyOpen(entry,error);
 }
}
const card={mode:'open',instructionText:'Sort each card.',cards:[],fixedGroups:[]};
const tree={instructionText:'Find a destination.',resources:[{resourceId:'r1',label:'Home'},{resourceId:'r2',label:'Café'}],occurrences:[{occurrenceId:'o1',resourceId:'r1',order:0,parentOccurrenceId:null},{occurrenceId:'o2',resourceId:'r2',order:0,parentOccurrenceId:'o1'}],tasks:[{taskId:'t1',prompt:'Find coffee',acceptedResourceIds:['r2'],acceptedOccurrenceIds:['o2']}]};
const globalSteps=[['basics','Basics'],['content','Content'],['rules','Tasks & rules'],['preview','Preview'],['publish','Publish'],['results','Results']];
const perform=async action=>{ $('error').hidden=true;try{await action();}catch(e){if(e.field){const error=$('error');error.hidden=false;error.textContent=e.message+' — your input is retained.';e.field.focus();return;}if(draft?.method==='card-sort'&&e.problem?.status===422){cardValidationError(e);return;}announce(e.message+' — your input is retained.',true);if(draft?.method==='tree-test-v2'&&e.problem?.fieldErrors?.length)linkTreeValidation(e.problem.fieldErrors[0]);}};
function announce(message,error=false){baseAnnounce(message,error);if(draft?.method==='card-sort')for(const panel of document.querySelectorAll('#card-inventory,#fixed-groups')){const note=document.getElementById(panel.id+'-add-error'),input=panel.querySelector('.inline-add input');if(note&&!note.hidden&&input)input.setAttribute('aria-invalid','true');}}
function cardValidationError(error){
 const global=$('error');global.hidden=false;global.textContent=error.message+' — your input is retained.';
 $('status').textContent='Needs attention';$('status').dataset.state='failed';
 clearCardValidation();
 let input=null,message='';
 const instructions=validateInstructions(content.instructionText);
 const explain=code=>code==='UNSAFE_TEXT'?'Remove line breaks or unsafe formatting controls.':code==='LABEL_REQUIRED'?'Enter a name.':'Use 120 characters or fewer.';
 if(!instructions.valid){input=$('instruction-text');message=instructions.code==='UNSAFE_TEXT'?'Remove unsupported control characters.':'Keep instructions within 2,000 characters.';}
 for(const [rows,key] of [[content.cards,'cardId'],[content.fixedGroups,'groupId']])for(const row of rows){const check=validateLabel(row.label);if(!input&&!check.valid){input=[...$('task-content').querySelectorAll('[data-row-id]')].find(node=>node.dataset.rowId===row[key]);message=explain(check.code);}}
 if(!input&&!content.cards.length){input=$('card-inventory')?.querySelector('.inline-add input');message='Add at least one card before saving.';}
 if(!input&&content.mode!=='open'&&!content.fixedGroups.length){input=$('fixed-groups')?.querySelector('.inline-add input');message='Add at least one fixed group for this sort mode.';}
 if(input){const note=element('p',message,{id:'card-validation-error',role:'alert',class:'instruction-error'});$('card-validation-error')?.remove();input.closest('label,form,.instruction-editor').append(note);input.dataset.cardValidation=input.getAttribute('aria-describedby')??'';input.setAttribute('aria-describedby',note.id);input.setAttribute('aria-invalid','true');input.closest('.compact-list')?.classList.add('expanded');input.focus();}else global.focus();
}
function validationStep(section){
 if(section==='instructionText'&&draft.method==='tree-test-v2')return 'instructions';
 return ['tasks','instructionText'].includes(section)?'rules':'content';
}
function taskValidationFocus(index,error){
 const task=$('task-content').querySelectorAll('.task-editor')[Number.isFinite(index)?index:0];
 let focus;
 if(task){
  const choices=task.querySelector('.r2-targets');
  if(choices&&error.code==='INVALID_TARGET'){choices.open=true;}
  focus=error.code==='INVALID_TARGET'?task.querySelector('input[type=checkbox]:not(:disabled)')??task.querySelector('textarea'):task.querySelector('textarea');
 }
 return focus??$('task-content').querySelector('[data-testid=u3-add-task]');
}
function linkTreeValidation(error){
 const [,section,row]=error.path.split('/'),index=Number(row),copy=activeCopy,epoch=contextEpoch;
 const areas={tasks:draft.method==='tree-test-v2'?'tasks':'tasks and rules',instructionText:'instructions',resources:'items',occurrences:'tree'};
 if(!Object.hasOwn(areas,section))return;
 $('error').append(button('Review '+areas[section],'u3-validation-field',async()=>{
  if(activeCopy!==copy||contextEpoch!==epoch)throw new Error('Study changed; reopen the draft');
  renderTask(validationStep(section));
  let focus;
  if(section==='instructionText') focus=$('task-content').querySelector('textarea');
  else if(section==='tasks'){
   focus=taskValidationFocus(index,error);
  }else if(section==='resources'){
   const library=$('task-content').querySelector('.r2-resource-library');
   const resourceId=content.resources[index]?.resourceId;
   const key=resourceId&&content.occurrences.find(node=>node.resourceId===resourceId)?.occurrenceId;
   if(library&&!key){library.open=true;}
   focus=treeValidationField(key)??library?.querySelector('input,summary')??$('task-content').querySelector('[data-testid=tree-page-name]');
  }else{
   const key=content.occurrences[index]?.occurrenceId;
   focus=treeValidationField(key)??$('task-content').querySelector('[data-testid=tree-page-name]');
  }
  focus?.focus();
 },'text-button'));
}
function treeValidationField(key){
 if(!key)return null;
 const selector='[data-tree-placement="'+CSS.escape(key)+'"] > div [data-testid=u3-placement-edit]';
 const focus=$('task-content').querySelector(selector),disclosures=[];
 for(let list=focus?.closest('ul[hidden]');list;list=list.parentElement.closest('ul[hidden]')){
  const toggle=list.previousElementSibling?.querySelector('[data-testid=u3-placement-disclosure]');
  if(toggle)disclosures.unshift(toggle);
 }
 for(const toggle of disclosures){
  const current=$('task-content').querySelector('[data-tree-placement="'+CSS.escape(toggle.closest('[data-tree-placement]').dataset.treePlacement)+'"] [data-testid=u3-placement-disclosure]');
  if(current?.getAttribute('aria-expanded')==='false')current.click();
 }
 return $('task-content').querySelector(selector);
}
function button(text,id,handler,style='secondary'){const node=element('button',text,{'data-testid':id,type:'button',class:style});node.onclick=()=>perform(handler);return node;}
function clearCardValidation(){for(const input of document.querySelectorAll('[data-card-validation]')){const prior=input.dataset.cardValidation;if(prior)input.setAttribute('aria-describedby',prior);else input.removeAttribute('aria-describedby');input.removeAttribute('aria-invalid');delete input.dataset.cardValidation;}$('card-validation-error')?.remove();}
function changed(){
 clearCardValidation();
 dirty=true;
 if(activeCopy){activeCopy.generation++;}
 remember();
 announce('Unsaved changes');
 if(draft?.method==='card-sort'){
  const note=$('task-footer').querySelector(':scope > span');
  if(note){note.textContent='Unsaved changes — preview includes your edits; save before publishing.';}
 }
 syncR2Save();
 syncTreeShare?.();
}
function field(label,value,handler,{tag='input',name=label}={}){const row=element('label',label),input=element(tag,'',{'aria-label':name,'data-testid':'editor-field'});input.value=value;input.oninput=()=>{handler(input.value);changed();};row.append(input);return row;}
function showView(id){if(id!=='editor'){for(const node of document.querySelectorAll('.card-header-identity,.card-header-steps,[data-testid=header-settings]')){if(node.contains($('status')))document.querySelector('.brand-header').append($('status'));node.remove();}}if(document.querySelector('.card-header-identity #status'))document.querySelector('.brand-header').append($('status'));if(id!=='editor'){document.body.dataset.method='';if(step==='preview')$('task-content').replaceChildren();}if(id!=='setup-view')setup.leave({preserve:true});document.body.classList.remove('u2-results-view');document.body.dataset.view=id;for(const name of ['studies-view','setup-view','editor'])$(name).hidden=name!==id;$('header-preview').hidden=id!=='editor';if(id!=='editor')$('breadcrumb').textContent='';}
function renderStudies(){studiesList($('study-list'),{studies,search:$('study-search').value,state:studiesState,open:(id,href)=>perform(()=>openStudy(id,href?researcherRoute(href):null)),button,clear:async()=>{$('study-search').value='';renderStudies();$('study-search').focus();},retry:load});}
async function refreshStudyList(owns,{background=false}={}){
 try{
  const visible=await api('/studies');
  if(!owns()){return false;}
  studies=visible;studiesState='ready';renderStudies();
  return true;
 }catch(error){
  if(!owns()){return false;}
  if(refuseWorkspace(error)){return false;}
  studiesState='error';renderStudies();
  if(!background){throw error;}
  return false;
 }
}
async function load(){
 const route=researcherRoute(locationKey());
 const returning=route?.path==='/sign-in/'&&researcherRoute(returnTarget(new URLSearchParams(route.search).get('next')));
 const destination=returning||route;
 if(destination?.studyId){
  if(returning)routeWrite(destination.path+destination.search,true);
  return openStudy(destination.studyId,destination,false,true);
 }
 const intent=++studyOpenIntent,owns=()=>intent===studyOpenIntent;studiesState=studies.length?'ready':'loading';renderStudies();
 const epoch=await authorizeStudyList(owns);
 const ownsList=()=>owns()&&contextEpoch===epoch;
 if(epoch===null||!ownsList()){return;}
 clearPlaceholder();
 workspaceVisible();
 if(!await refreshStudyList(ownsList)||!ownsList()){return;}
 await applyRoute();
 if(document.body.dataset.view!=='editor'){announce('Workspace ready');}
}
async function authorizeStudyList(owns){
 try{
  return await currentContext(owns);
 }catch(error){
  const status=error.problem?.status;
  if(status===403){return null;}
  if(owns()&&status!==401){
   studiesState='error';renderStudies();
  }
  throw error;
 }
}
function defaultCopyContent(value){
 if(value.method==='card-sort')return card;
 return value.method==='tree-test-v2'?blankTree:tree;
}
function cloneCopyContent(value){
 const model=structuredClone(Object.keys(value.content).length?value.content:defaultCopyContent(value));
 if(value.method==='tree-test-v2')normalizeTreeItems(model);
 return model;
}
function treeUpgradePending(value,model){
 return value.method==='tree-test-v2'&&Object.keys(value.content).length>0&&
  JSON.stringify(value.content)!==JSON.stringify(model);
}
function sameDraft(left,right){
 return left.studyId===right?.studyId&&left.draftId===right.draftId&&left.method===right.method;
}
function withIaSource(value,detail){
 const base={...value};
 delete base.sourceIa;
 if(detail&&importedIa(detail))base.sourceIa=detail.sourceIa;
 return base;
}
function refreshWorkingCopy(copy,value){
 // Same authorized revision: refresh provenance/lifecycle without dropping the
 // inline editor. A newer or replaced draft must not inherit those inputs.
 const sameTree=value.method==='tree-test-v2'&&copy.draft.method===value.method&&
  copy.draft.draftId===value.draftId&&copy.draft.revision===value.revision;
 copy.draft=value;
 if(!sameTree){
  copy.previewInputs=null;
  copy.content=cloneCopyContent(value);
  copy.treeUpgradePending=treeUpgradePending(value,copy.content);
 }
 copy.version=(value.versions??[]).find(v=>v.versionId===copy.version?.versionId)??null;
}
function createWorkingCopy(value){
 if(workingCopies.size>=64&&!workingCopies.has(value.studyId)){
  throw new Error('Working-copy limit reached. Save your drafts and reload before opening more studies');
 }
 const copy={draft:value,version:(value.versions??[]).find(v=>v.versionId===value.currentVersionId)??null,
  content:cloneCopyContent(value),dirty:!Object.keys(value.content).length,step:'content',generation:0,
  publicationStorageKey:publicationStorageKey(value.studyId),pendingPublication:restorePublication(value.studyId)};
 copy.treeUpgradePending=treeUpgradePending(value,copy.content);
 workingCopies.set(value.studyId,copy);
 return copy;
}
function edit(value,route=null){
 remember();
 let copy=workingCopies.get(value.studyId);
 if(!copy||!sameDraft(copy.draft,value)){
  copy=createWorkingCopy(value);
 }else if(!copy.dirty&&!copy.saving){
  refreshWorkingCopy(copy,value);
 }else{
  // Detail authorizes provenance independently of unsaved destination edits.
  copy.draft=withIaSource(copy.draft,value);
 }
 copy.saveNeedsContext=false;
 activeCopy=copy;
 ({draft,content,step,version,dirty}=copy);
 if(route){
  step=route.step;
  version=(draft.versions??[]).find(v=>v.versionId===route.version)??(route.version?null:version);
  routeWrite(studyPath(draft.studyId,step,step==='results'?version?.versionId:null,route.search),true);
 }
 showView('editor');
 renderTask(step,true,true);
 announce(dirty?'Unsaved changes':'Saved');
 $('status').title=dirty?'Unsaved changes':'Loaded saved revision '+draft.revision;
}
async function requestDraftSave(copy,path,sent,ownsOpening){
 if(copy.pendingSave||copy.saveNeedsContext){
  if(await currentContext(ownsOpening)===null||!ownsOpening())return null;
  copy.saveNeedsContext=false;
  if(copy.pendingSave&&!hasPendingIntent(path,sent.request)){
   copy.saveRequiresReload=true;
   throw new Error('The earlier save cannot be confirmed in this session. Reload this page to reconcile saved state; first copy your newer unsaved edits.');
  }
 }
 try{
  return await api(path,sent.request);
 }catch(error){
  if(hasPendingIntent(path,sent.request)){
   copy.pendingSave=sent;
   throw new Error('Earlier save not confirmed. Choose Save draft to retry it exactly; newer edits stay unsaved.');
  }
  if(error.problem?.status>=400&&error.problem.status<500)copy.pendingSave=null;
  throw error;
 }
}
function acknowledgeDraftSave(copy,saved,generation){
 // Receipts omit source provenance; until another detail read use only the
 // source already authorized for this working copy, never data in a receipt.
 copy.draft=withIaSource(saved,copy.draft);
 copy.dirty=copy.generation!==generation;
 copy.pendingSave=null;copy.treeUpgradePending=false;copy.saveNeedsContext=true;
 if(activeCopy===copy){draft=copy.draft;dirty=copy.dirty;}
}
async function refreshSavedIa(copy,owns){
 if(!importedIa(copy.draft))return;
 const prior=copy.draft;
 let detail;
 try{
  detail=await api('/studies/'+prior.studyId);
  if(!sameDraft(prior,detail))return;
 }catch(error){
  if(![401,403,404].includes(error.problem?.status))return;
 }
 if(!owns())return;
 draft=copy.draft=withIaSource(copy.draft,detail);
 // Do not remount the Tree and discard an inline edit to refresh its header.
 if(!importedIa()){
  for(const node of $('task-content').querySelectorAll('.r2-source,.ia-copy-created'))node.remove();
 }
}
async function confirmSavedContext(copy,owns){
 try{
  if(await currentContext(owns)===null||!owns())return false;
 }catch{
  if(owns()){
   const note=dirty?'Unsaved changes — earlier revision '+draft.revision+' saved':'Saved revision '+draft.revision;
   announce(note+'; session check unavailable');
  }
  return false;
 }
 copy.saveNeedsContext=false;
 await refreshSavedIa(copy,owns);
 return owns();
}
function showSavedRevision(){
 clearCardValidation();
 const footerNote=$('task-footer').querySelector(':scope > span');
 if(footerNote){
  if(dirty){
   footerNote.textContent='Unsaved changes — preview includes your edits; save before publishing.';
  }else if(step==='content'&&draft.method==='card-sort'){
   footerNote.textContent='Saved revision '+draft.revision;
  }else if(step==='content'&&draft.method==='tree-test-v2'){
   footerNote.textContent='';
  }else{
   footerNote.textContent='Your saved draft is separate from published versions.';
  }
 }
 announce(dirty?'Unsaved changes — earlier revision saved':'Saved revision '+draft.revision);
}
async function save(){
 remember();const copy=activeCopy,epoch=contextEpoch,view=navigation,path='/studies/'+copy.draft.studyId+(copy.draft.method==='tree-test-v2'?'/tree-v2/draft':'');
 if(copy.pendingPublication)throw new Error('Resolve the pending request '+(copy.draft.method==='tree-test-v2'?'in Sharing options':'on Publish')+' before saving this draft');
 if(copy.saving)throw new Error('A save is already pending; wait for its acknowledgement');
 if(copy.saveRequiresReload)throw new Error('Reload this page to reconcile saved state; first copy your unsaved edits.');
 const ownsEditor=()=>epoch===contextEpoch&&activeCopy===copy&&document.body.dataset.view==='editor';
 // A reopened editor can reuse the same working copy, but its session check
 // supersedes this opening's. In-study step changes retain the opening.
 const opening=editorOpening;
 const ownsAuthorization=()=>opening===editorOpening&&ownsEditor();
 const pending=copy.pendingSave;
 if(!pending&&copy.draft.method==='tree-test-v2')normalizeTreeItems(content);
 const sent=pending??{generation:copy.generation,request:{method:'PATCH',revision:copy.draft.revision,data:structuredClone(copy.draft.method==='tree-test-v2'?treeDraftPatch(copy.draft.content,content):{content}),key:crypto.randomUUID()}};
 let settleSave;copy.saveSettled=new Promise(resolve=>settleSave=resolve);copy.saving=true;announce('Saving…');syncR2Save();syncTreeShare?.();
 try{
  const saved=await requestDraftSave(copy,path,sent,()=>ownsAuthorization()&&view===navigation);
  if(!saved||epoch!==contextEpoch||workingCopies.get(copy.draft.studyId)!==copy)return false;
  if(!sameDraft(copy.draft,saved)){
   copy.pendingSave=null;copy.saveRequiresReload=true;
   throw new Error('The acknowledged draft identity changed. Reopen the study after copying your unsaved edits.');
  }
  // Commit the acknowledged baseline before any fallible read or navigation.
  acknowledgeDraftSave(copy,saved,sent.generation);
  if(ownsEditor())showSavedRevision();
  if(!ownsAuthorization()||!await confirmSavedContext(copy,ownsAuthorization))return false;
  return !dirty&&view===navigation;
 }catch(error){
  if(!ownsAuthorization()||view!==navigation)return false;
  throw error;
 }finally{copy.saving=false;settleSave();copy.saveSettled=null;if(activeCopy===copy&&contextEpoch===epoch){syncR2Save();syncTreeShare?.();}}
}
function headingPanel(title,count,id){const panel=element('section','',{'data-testid':id,id}),head=element('div','',{class:'panel-title'}),h=element('h2',title);h.append(element('span',count,{class:'muted'}));head.append(h);panel.append(head);return panel;}
function addRow(panel,rows,key,limit,label){const form=element('form','',{class:'inline-add','data-testid':'add-row-form'}),input=element('input','',{placeholder:'Add '+label,'aria-label':'Add '+label,'data-testid':'add-row-input',maxlength:'120'}),add=setIcon(element('button','',{'aria-label':'Add '+label,type:'submit','data-testid':'add-row-submit'}),'plus');if(rows.length>=limit){const unavailable=element('button','Add '+label,{type:'button',disabled:'',class:'text-button','data-testid':'add-row-limit','aria-label':'Add '+label+' unavailable: '+limit+' '+label+' limit reached',title:'Maximum '+limit+' '+label+' rows for this local study'});panel.querySelector('.panel-title').append(unavailable);panel.append(element('p',"You've reached "+limit+' '+label+'s. Remove one to add another.',{role:'status',class:'instruction-error'}));return;}const localError=element('p','',{id:panel.id+'-add-error',role:'alert',class:'instruction-error'});localError.hidden=true;input.setAttribute('aria-describedby',localError.id);input.oninput=()=>{input.setAttribute('aria-invalid','false');localError.hidden=true;};form.append(input,add);panel.append(localError);form.onsubmit=event=>{event.preventDefault();perform(async()=>{if(rows.length>=limit)throw new Error('This local study supports up to '+limit+' '+label+' rows');if(!input.value.trim()){input.setAttribute('aria-invalid','true');localError.textContent='Enter a name';localError.hidden=false;input.focus();const error=new Error('Enter a name');error.field=input;throw error;}const row={[key]:crypto.randomUUID().slice(0,12),label:input.value};if(key!=='resourceId')row.order=rows.length;if(key==='groupId')Object.assign(row,{parentGroupId:null,owner:'fixed'});rows.push(row);changed();renderTask(step,false);focusCreatedRow(key,row[key]);});};panel.append(form);}
function focusCreatedRow(type,id){const input=[...document.querySelectorAll('[data-row-id]')].find(node=>node.dataset.rowType===type&&node.dataset.rowId===id);if(!input)return;const panel=input.closest('.compact-list');if(panel&&input.closest('.overflow-row')){panel.classList.add('expanded');const toggle=panel.querySelector('[data-testid=inventory-more]');if(toggle){toggle.textContent='Show fewer cards';toggle.setAttribute('aria-expanded','true');}}input.focus({preventScroll:true});input.scrollIntoView({block:'center'});}
function editableRows(panel,rows,key,label){rows.forEach((row,index)=>{
  const line=element('div','',{class:'object-row'}),input=field('',row.label,value=>row.label=value,{name:label+' name '+row.label}),menu=element('details','',{class:'row-menu'}),trigger=setIcon(element('summary','',{'aria-label':'Actions for '+row.label,'data-testid':'row-actions'}),'ellipsis-vertical');
  input.querySelector('input').dataset.rowId=row[key];
  input.querySelector('input').dataset.rowType=key;
  menu.append(trigger,button('Remove '+row.label,'row-remove',async()=>{rows.splice(index,1);rows.forEach((r,i)=>{if('order'in r)r.order=i;});changed();renderTask(step,false);},'row-action danger'));
  if(label==='Card'&&index>=4) {
   line.classList.add('overflow-row');
  }
  if(label==='Card'&&index>=8) {
   line.classList.add('overflow-wide');
  }
  if(label==='Item'&&content.occurrences.some(o=>o.resourceId===row.resourceId)){menu.lastChild.disabled=true;menu.lastChild.title='Remove linked positions first';}
  line.append(element('span',String(index+1),{class:'row-index','aria-hidden':'true'}),input,menu);
  panel.append(line);
 });}
function cardContent(){
 const columns=element('div','',{class:'content-columns'}),cards=headingPanel('Cards',' '+content.cards.length+' of 100','card-inventory');
 const deepest=Math.max(0,...content.fixedGroups.map(g=>groupDepth(g,content.fixedGroups)));
 const groups=headingPanel('Fixed groups',' '+content.fixedGroups.length+' of 100 · level '+deepest+' of 5','fixed-groups');
 addRow(cards,content.cards,'cardId',100,'card');editableRows(cards,content.cards,'cardId','Card');
 const cardAdd=cards.querySelector('.inline-add');if(cardAdd){cardAdd.querySelector('input').placeholder='Card name';cardAdd.querySelector('button').textContent='Add';}
 for(const input of cards.querySelectorAll('input'))input.removeAttribute('maxlength');
 cards.classList.add('compact-list');
 bulkEntry(cards,content,'card',{changed,render:()=>renderTask(step,false),focusCreatedRow});
 if(!content.cards.length)cards.append(element('p','Add your first card.',{class:'muted content-empty'}));
 if(content.cards.length>4){
  const toggle=button('','inventory-more',async()=>{const expanded=cards.classList.toggle('expanded');toggle.setAttribute('aria-expanded',String(expanded));if(expanded)toggle.textContent='Show fewer cards';else label();},'text-button list-toggle '+(content.cards.length>8?'wide-and-phone-toggle':'phone-only-toggle'));
  function label(){toggle.replaceChildren(element('span','Show '+Math.max(0,content.cards.length-8)+' more cards',{class:'wide-inventory-count'}),element('span','Show all '+content.cards.length+' cards',{class:'phone-inventory-count'}));}
  label();toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','card-inventory');cards.append(toggle);
 }
 if(content.mode!=='open'){
  addRow(groups,content.fixedGroups,'groupId',100,'group');
  const groupAdd=groups.querySelector('.inline-add');if(groupAdd){groupAdd.querySelector('input').placeholder='Group name';groupAdd.querySelector('button').textContent='Add';}
  for(const input of groups.querySelectorAll('input'))input.removeAttribute('maxlength');
  bulkEntry(groups,content,'group',{changed,render:()=>renderTask(step,false),focusCreatedRow});
  authorGroups(groups,content,{changed,render:()=>renderTask(step,false),button,field});
  for(const row of groups.querySelectorAll('[data-testid=group-row]')){
   const menu=row.querySelector('.row-menu'),actions=row.querySelector('.u2-group-inline-actions');menu.append(actions);
   const disclosure=row.querySelector('[data-testid=group-disclosure]'),toggle=disclosure.onclick;
   const name=()=>row.querySelector('input').value;
   const describe=()=>disclosure.setAttribute('aria-label',(disclosure.getAttribute('aria-expanded')==='true'?'Collapse ':'Expand ')+name());
   disclosure.onclick=event=>{toggle(event);describe();};describe();
   row.querySelector('input').addEventListener('input',describe);
  }
  if(!content.fixedGroups.length)groups.append(element('p','Add a fixed group to get started.',{class:'muted content-empty'}));
 }else groups.append(element('p','Participants will create their own groups.',{class:'muted'}));
 const guidance=element('details','',{class:'u2-group-guidance muted'});guidance.append(element('summary','Group permissions & limits'),element('ul'));
 const limits=guidance.lastChild;
 for(const text of ['Up to 100 groups per response, across five levels.','Participants cannot rename, move or remove fixed groups.',...(content.mode==='hybrid'?['Participants can add groups and subgroups, including inside fixed groups.']:[])])limits.append(element('li',text));
 groups.append(guidance);
 columns.append(cards,groups);authorInteractions(columns,content,{changed,render:()=>renderTask(step,false),button,history:activeCopy.authorMoves??=[]});
 const area=element('div','',{class:'card-content'});area.append(columns);return simplifyCardsContent(area,{scope:draft.studyId,cardCount:content.cards.length,mode:content.mode});
}
function placementPath(id){const labels=new Map(content.resources.map(r=>[r.resourceId,r.label])),nodes=new Map(content.occurrences.map(o=>[o.occurrenceId,o])),path=[],seen=new Set();let node=nodes.get(id);while(node&&!seen.has(node.occurrenceId)){seen.add(node.occurrenceId);path.unshift(labels.get(node.resourceId)??node.resourceId);node=nodes.get(node.parentOccurrenceId);}return path.join(' › ');}
function editPlacement(node){
 const dialog=element('dialog','',{'aria-labelledby':'placement-title','data-testid':'placement-dialog',class:'editor-sheet'}),title=element('h2','Edit placement',{id:'placement-title'}),resourceLabel=element('label','Item'),resource=element('select','',{'aria-label':'Item','data-testid':'placement-resource'}),parentLabel=element('label','Parent placement'),parent=element('select','',{'aria-label':'Parent placement','data-testid':'placement-parent'});
 for(const item of content.resources) {
  resource.append(element('option',item.label,{value:item.resourceId}));
 }
 resource.value=node.resourceId;
 parent.append(element('option','Root',{value:''}));
 const blocked=new Set([node.occurrenceId]);
 for(let i=0;i<16;i++) {
  for(const item of content.occurrences) {
   if(blocked.has(item.parentOccurrenceId)) {
    blocked.add(item.occurrenceId);
   }
  }
 }
 for(const item of content.occurrences.filter(item=>!blocked.has(item.occurrenceId))) {
  parent.append(element('option',placementPath(item.occurrenceId),{value:item.occurrenceId}));
 }
 parent.value=node.parentOccurrenceId??'';
 resourceLabel.append(resource);
 parentLabel.append(parent);
 dialog.append(title,element('p','Changes affect this placement only. Edit names in Item names.',{class:'muted'}),resourceLabel,parentLabel);
 const actions=element('div','',{class:'dialog-actions'});
 actions.append(button('Apply placement','placement-apply',async()=>{node.resourceId=resource.value;node.parentOccurrenceId=parent.value||null;changed();dialog.close();renderTask('content',false);document.querySelector('[data-node-id="'+node.occurrenceId+'"]')?.focus();},'primary'),button('Cancel','placement-cancel',async()=>dialog.close()));
 dialog.append(actions);
 document.body.append(dialog);
 dialog.onclose=()=>dialog.remove();
 dialog.showModal();
 resource.focus();
}
function taskSummary(){
 const task=content.tasks[0],panel=element('section','',{class:'task-card read-panel','data-testid':'task-summary'});
 panel.append(element('p','Task 1 of 1 · Participant prompt',{class:'eyebrow'}),element('h2',task.prompt),element('h3','Accepted locations · researcher only'));
 const selected=task.acceptedOccurrenceIds.length?task.acceptedOccurrenceIds:content.occurrences.filter(o=>task.acceptedResourceIds.includes(o.resourceId)).map(o=>o.occurrenceId);
 for(const id of selected) {
  panel.append(iconText(element('p','',{class:'accepted-location'}),'check',placementPath(id),{leading:true}));
 }
 if(!task.acceptedResourceIds.length) {
  panel.append(element('p','Select at least one correct item before saving.',{class:'help-panel'}));
 }
 if(!selected.length) {
  panel.append(element('p','No accepted placements selected.',{class:'muted'}));
 }
 return panel;
}
function treeContent(){
 const area=element('div'),columns=element('div','',{class:'content-columns'}),resources=headingPanel('Item names',content.resources.length+' of 16','resource-list'),nodes=headingPanel('Placements',content.occurrences.length+' of 16','occurrence-list');
 addRow(resources,content.resources,'resourceId',16,'item');
 editableRows(resources,content.resources,'resourceId','Item');
 const outline=element('ul','',{class:'placement-tree','data-testid':'navigation-tree','aria-label':'Navigation placements'}),seen=new Set(),labels=new Map(content.resources.map(r=>[r.resourceId,r.label]));
 function appendNode(node,parent){
  if(seen.has(node.occurrenceId)) {
   return;
  }
  seen.add(node.occurrenceId);
  const item=element('li'),row=element('div','',{class:'placement-row'}),label=labels.get(node.resourceId)??node.resourceId,edit=button(label,'placement-edit',async()=>editPlacement(node),'text-button placement-label');
  edit.setAttribute('aria-label','Edit placement '+label);
  edit.dataset.nodeId=node.occurrenceId;
  const menu=element('details','',{class:'row-menu'});
  menu.append(setIcon(element('summary','',{'aria-label':'Placement actions for '+label,'data-testid':'placement-actions'}),'ellipsis-vertical'));
  const remove=button('Remove this placement','placement-remove',async()=>{content.occurrences.splice(content.occurrences.indexOf(node),1);changed();renderTask(step,false);},'row-action danger');
  if(content.occurrences.some(o=>o.parentOccurrenceId===node.occurrenceId)){remove.disabled=true;remove.title='Move child placements first';}
  menu.append(remove);
  row.append(edit,menu);
  item.append(row);
  const children=content.occurrences.filter(o=>o.parentOccurrenceId===node.occurrenceId).sort((a,b)=>a.order-b.order);
  if(children.length){
   const list=element('ul');
   for(const child of children) {
    appendNode(child,list);
   }
   item.append(list);
  }
  parent.append(item);
 }
 for(const node of content.occurrences.filter(o=>!o.parentOccurrenceId).sort((a,b)=>a.order-b.order)) {
  appendNode(node,outline);
 }
 for(const node of content.occurrences.filter(o=>!seen.has(o.occurrenceId))) {
  appendNode(node,outline);
 }
 nodes.append(outline,button('Add placement','placement-add',async()=>{
  if(content.occurrences.length>=16) {
   throw new Error('This local tree supports 16 placements');
  }
  if(!content.resources.length) {
   throw new Error('Add an item name first');
  }
  const node={occurrenceId:crypto.randomUUID().slice(0,12),resourceId:content.resources[0].resourceId,parentOccurrenceId:null,order:content.occurrences.length};
  content.occurrences.push(node);
  changed();
  renderTask(step,false);
  editPlacement(node);
 },'text-button'));
 columns.append(resources,nodes);
 area.append(columns);
 const summary=taskSummary();
 summary.append(button('Edit task & accepted locations','content-task-edit',async()=>{renderTask('rules');document.querySelector('[data-testid=task-edit]').click();},'text-button'));
 area.append(summary);
 return area;
}
function rules(){
 if(draft.method==='card-sort') {
  return instructionEditor(content,{button,changed});
 }
 const area=element('div');
 area.append(instructionEditor(content,{changed}));
 if(draft.method!=='tree-test'){return area;}
 const task=content.tasks[0],summary=taskSummary(),editor=element('div','',{'data-testid':'task-editor',class:'task-editor'});
 editor.hidden=true;
 editor.append(field('Task prompt',task.prompt,value=>task.prompt=value,{tag:'textarea'}));
 for(const [key,title,rows,idKey,labelFor]of [['acceptedResourceIds','Correct items — private',content.resources,'resourceId',row=>row.label],['acceptedOccurrenceIds','Optional accepted placements — private',content.occurrences,'occurrenceId',row=>placementPath(row.occurrenceId)]]){const targets=element('fieldset','',{class:'target-list'});targets.append(element('legend',title));for(const row of rows){const label=element('label',labelFor(row)),checkbox=element('input','',{type:'checkbox','data-testid':key==='acceptedResourceIds'?'correct-resource':'correct-occurrence'});checkbox.checked=task[key].includes(row[idKey]);checkbox.onchange=()=>{task[key]=checkbox.checked?[...task[key],row[idKey]]:task[key].filter(id=>id!==row[idKey]);changed();};label.prepend(checkbox);targets.append(label);}editor.append(targets);}
 editor.append(element('p','Select at least one correct item. Optional placements must belong to selected items. Participants never see these targets.',{class:'muted'}),button('Done editing task','task-edit-done',async()=>renderTask('rules',false),'secondary'));
 const edit=button('Edit task & accepted locations','task-edit',async()=>{editor.hidden=false;edit.hidden=true;editor.querySelector('textarea').focus();},'text-button');
 summary.append(edit,editor);
 area.append(summary);
 return area;
}
function previewContent(){
 const origin=activeCopy.previewReturnStep??'content';
 if(draft.method==='tree-test-v2')normalizeTreeItems(content);
 return studyPreview({studyId:draft.studyId,method:draft.method,definition:content,savedDraft:draft,dirty:dirty||activeCopy.treeUpgradePending,button,returnToEditor:()=>renderTask(origin),returnToInstructions:()=>renderTask('instructions'),reviewContent:()=>renderTask('content'),reviewRules:()=>renderTask('rules')});
}
function publicationSubtitle(live,state){
 if(live&&state.nextVersionNumber){
  return 'Share version '+live.versionNumber+', or publish your saved changes as version '+state.nextVersionNumber+'.';
 }
 return live?'Share version '+live.versionNumber+' and manage recruitment.':'Publish your saved draft to get its first recruitment link.';
}
function publication(inline=null){
 const area=element('div','Loading publication…',{role:'status','data-testid':'publish-loading'});
 const footer=inline?.actions??$('task-footer'),copy=activeCopy,epoch=contextEpoch,view=navigation,origin=step;
 const owns=()=>activeCopy===copy&&contextEpoch===epoch&&navigation===view&&step===origin&&area.isConnected;
 const path='/studies/'+encodeURIComponent(copy.draft.studyId);
 let snapshot=null,busy=false,focusAfterLoad=false;
 const consequence=element('p','Checking the latest saved draft…',{class:'editor-consequence publish-consequence','data-testid':'publish-consequence'});
 const saveDraft=button('Save draft','draft-save',()=>run(async()=>{
  await save();
  await load();
  if(!owns())return;
  if(inline){
   (publish.disabled?inline.toggle:publish).focus();
  }else{
   $('editor-title').focus();
  }
 }),'text-button');
 const publish=button('Publish version','version-publish',()=>run(async()=>{
  if(copy.pendingPublication){await submit(copy.pendingPublication);return;}
  if(!snapshot||dirty||copy.treeUpgradePending||copy.saving||copy.pendingSave||snapshot.revision!==copy.draft.revision)return;
  await submit({kind:'publish',request:{method:'POST',key:crypto.randomUUID(),revision:snapshot.revision,
   data:{draftId:copy.draft.draftId,...expected()}}});
 }),'primary');
 const expected=()=>({expectedCurrentVersionId:snapshot.expectedCurrentVersionId,expectedState:snapshot.expectedState});
 footer.replaceChildren(consequence,saveDraft,publish);
 if(inline)syncTreeShare=()=>{if(owns())sync();};
 function sync(){
  const pending=copy.pendingPublication;
  saveDraft.disabled=busy||!!copy.saving||!!pending||!!copy.saveRequiresReload;saveDraft.hidden=!dirty&&!copy.pendingSave&&!copy.treeUpgradePending;
  if(copy.saveRequiresReload){
   saveDraft.textContent='Reload required';
  }else if(copy.pendingSave){
   saveDraft.textContent='Retry save';
  }else{
   saveDraft.textContent='Save draft';
  }
  if(pending){
   consequence.textContent='The previous '+pending.kind+' request is not confirmed. Retry the original request before any other action.';
  }else if(copy.saveRequiresReload){
   consequence.textContent='Reload this page to reconcile saved state; first copy your unsaved edits. Publishing and access changes stay paused.';
  }else if(copy.pendingSave){
   consequence.textContent='An earlier save is not confirmed. Retry that save before publishing or changing access.';
  }else if(snapshot&&snapshot.revision!==copy.draft.revision){
   consequence.textContent='The saved draft changed in another tab. Reopen or reload the study before publishing; preserve your unsaved edits first.';
  }else if(snapshot&&copy.treeUpgradePending){
   consequence.textContent='Save this draft to make every item selectable in its next published version. Existing versions stay unchanged.';
  }else if(snapshot){
   consequence.textContent=publicationConsequence(snapshot,dirty);
  }else{
   consequence.textContent='Checking the latest saved draft…';
  }
  publish.textContent=pending
   ? {publish:'Retry publication',close:'Retry close',revoke:'Retry revoke'}[pending.kind]
   : !snapshot?'Publish version':snapshot.nextVersionNumber===null?'Version limit reached':'Publish version '+snapshot.nextVersionNumber;
  publish.disabled=busy||(!pending&&(!snapshot?.draftReady||!snapshot.nextVersionNumber||dirty||copy.treeUpgradePending||
    !!copy.saving||!!copy.pendingSave||!!copy.saveRequiresReload||snapshot.revision!==copy.draft.revision));
  for(const control of area.querySelectorAll('button[data-testid^="study-"]')){
   const action=control.dataset.testid;
   control.disabled=busy||!!pending||!!copy.pendingSave||!!copy.saving||(action==='study-close' ? snapshot.expectedState!=='open' : snapshot.expectedState==='revoked');
  }
 }
 async function load(){
  // An earlier mount may still own a dispatched write.
  await copy.saveSettled?.catch(()=>{});
  await copy.publicationInFlight?.catch(()=>{});
  if(!owns())return;
  const state=await api(path+'/publication');
  if(!owns())return;
  if(state.studyId!==copy.draft.studyId)throw new Error('Publication identity changed. Reopen the study.');
  const updated=state.revision!==copy.draft.revision||state.expectedCurrentVersionId!==copy.draft.currentVersionId||
    state.expectedState!==copy.draft.lifecycleState;
  if(updated){
   const fresh=await api(path);
   if(!owns())return;
   if(!dirty&&!inline){draft=fresh;content=structuredClone(fresh.content);}
   else draft={...draft,versions:fresh.versions,currentVersionId:fresh.currentVersionId,lifecycleState:fresh.lifecycleState};
   version=(draft.versions??[]).find(row=>row.versionId===draft.currentVersionId)??null;
   remember();
  }
  snapshot=state;const live=state.versions.find(row=>row.versionId===state.expectedCurrentVersionId);
  if(inline)inline.update(state.expectedCurrentVersionId,state.expectedState);
  else $('editor-subtitle').textContent=publicationSubtitle(live,state);
  const screen=publishScreen({snapshot,draft,dirty:dirty||copy.treeUpgradePending,button,lifecycle,showResults:id=>{
   const selected=(draft.versions??[]).find(row=>row.versionId===id);
   if(!owns()||!selected)return false;
   version=selected;
   renderTask('results',true,false,studyPath(draft.studyId,'results',id));
   return true;
  }});
  if(draft.method==='card-sort'){
   for(const [id,done] of [['content',snapshot.draftReady],['rules',snapshot.instructionsReady]]){
    const number=document.querySelector('[data-testid="card-step-'+id+'"] .step-number');
    if(number){if(done)setIcon(number,'check');else number.textContent=id==='content'?'1':'2';number.dataset.complete=String(done);}
   }
  }
  if(snapshot.revision!==draft.revision&&!copy.pendingSave)screen.prepend(element('p','The saved draft changed in another tab. Reopen the study before publishing. Your edits are still here.',{class:'help-panel'}));
  area.replaceChildren(screen);
  area.removeAttribute('role');
  area.removeAttribute('data-testid');
  sync();
  if(focusAfterLoad)(inline?inline.toggle:$('editor-title')).focus();
  focusAfterLoad=false;
 }
 async function run(work){
  if(!owns()||busy)return;
  busy=true;sync();
  try{
   if(await currentContext(owns)===null||!owns())return;
   await work();
  }catch(error){
   if(!owns())return;
   if(error.problem?.status===409){await load();if(!owns())return;}
   if(owns())throw error;
  }finally{busy=false;if(owns())sync();}
 }
 async function submit(pending,dialog){
  const {kind,request}=pending;
  const endpoint=path+(kind==='publish'?'/versions':'/lifecycle');
  if(!copy.publicationInFlight){
   const retry=!!copy.pendingPublication;
   if(!retry&&hasPendingMutation('/'))throw new Error('Resolve the earlier request before changing publication');
   retainPublication(copy,pending);
   copy.publicationInFlight=(async()=>{
    try{
     const result=await api(endpoint,request);
     retainPublication(copy,null);
     return result;
    }catch(error){
     const status=error.problem?.status;
     if(!hasPendingIntent(endpoint,request)&&status>=400&&status<500&&
       (!retry||![401,403,404,429].includes(status)))retainPublication(copy,null);
     throw error;
    }finally{copy.publicationInFlight=null;}
   })();
  }
  const result=await copy.publicationInFlight;
  if(!owns())return;
  if(dialog?.open)dialog.close();
  focusAfterLoad=true;
  await load();
  if(owns())announce(kind==='publish'?'Published version '+result.versionNumber:
   kind==='close'?'Closed to new starts; existing sessions have bounded grace.':'Revoked access to all published versions.');
 }
 function lifecycle(action){
  if(!owns()||busy||copy.pendingPublication||copy.pendingSave||copy.saving||!snapshot)return;
  const dialog=$('confirmation'),trigger=document.activeElement,context=expected();
  $('confirmation-title').textContent=action==='close'?'Close recruitment?':'Revoke access immediately?';
  $('confirmation-copy').textContent=action==='close'
   ?'New participants cannot start any version. Existing sessions can finish within their remaining time, at most 24 hours from closing. Results are retained.'
   :'All published versions stop accepting participants immediately. In-progress sessions can no longer continue. Results are retained.';
  const confirm=$('confirm-action'),cancel=$('confirm-cancel');
  confirm.dataset.lifecycleAction=action;
  confirm.textContent=action==='close'?'Close recruitment':'Revoke access';
  confirm.onclick=()=>perform(async()=>{
   if(!owns()||busy||!dialog.open)return;
   confirm.disabled=cancel.disabled=true;
   try{
    await run(async()=>{
     try{
      await submit(copy.pendingPublication??{kind:action,request:{method:'POST',key:crypto.randomUUID(),
       data:{action,...context}}},dialog);
     }catch(error){
      if(owns()&&error.problem?.status===409&&!copy.pendingPublication)dialog.close();
      throw error;
     }
    });
   }finally{
    confirm.disabled=cancel.disabled=false;
    if(owns()&&dialog.open&&copy.pendingPublication)confirm.textContent='Retry '+action;
   }
  });
  cancel.onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(busy)event.preventDefault();};
  dialog.onclose=()=>{if(copy.pendingPublication)publish.focus();else trigger?.focus();};
  dialog.showModal();
  cancel.focus();
 }
 sync();
 if(inline)inline.refresh=()=>perform(()=>run(load));
 queueMicrotask(()=>perform(async()=>{
  try{await load();}catch(error){
   if(!owns())return;
   if(error.problem?.status===401||error.problem?.status===404)await currentContext(owns);
   if(!owns())return;
   area.replaceChildren(element('p','Publication details could not be loaded.'),
    button('Retry','publish-retry',()=>run(load)));
   throw error;
  }
 }));
 return area;
}
function evidence(result,area){area.replaceChildren();const metrics=element('div','',{class:'metric-grid'});for(const [key,value]of Object.entries(result.counts)){const cell=element('div');cell.append(element('strong',String(value)),element('span',key[0].toUpperCase()+key.slice(1)));metrics.append(cell);}area.append(metrics,element('p',result.completion.denominator?'Completion: '+result.completion.numerator+' / '+result.completion.denominator+' sessions':'Completion: no started sessions — rate unavailable.',{class:'muted'}),element('p','Partial and invalid counts may overlap. Full analysis is unavailable in this minimal projection.',{class:'help-panel'}));area.append(element('p','Minimal-v1 provides stable card/task/occurrence IDs and original group labels, but not immutable card/item names. IDs are shown deliberately; names are not inferred from the current draft.',{class:'muted'}));for(const item of result.evidence){const row=element('details','',{class:'evidence-row'});row.append(element('summary',item.status+' response · revision '+item.stateRevision));const dl=element('dl');for(const [key,value]of Object.entries(item.memberships??{})){dl.append(element('dt','Card ID '+key),element('dd',item.ownedGroups.find(g=>g.groupId===value)?.originalLabel??'Unassigned'));}for(const task of item.tasks??[]){dl.append(element('dt','Task ID '+task.taskId),element('dd',task.terminalCategory+' · route occurrence IDs: '+(task.route.join(' › ')||'none')));}row.append(dl);area.append(row);}if(!result.evidence.length)area.append(element('p','No participant evidence for this version yet.')); }
function results(treeReload){
 const versionedTree=draft.method==='tree-test-v2';
 const withBack=panel=>{const view=element('div');view.append(panel,treeResultsBack(button,renderTask));return view;};
 if(versionedTree&&!draft.versions?.length)return withBack(unpublishedTreeResults(content.tasks??[]));
 if(!draft.versions?.length){const empty=element('section','',{class:'editor-panel','data-testid':'results-unpublished'});empty.append(element('h2','No results yet'),element('p','Publish a version and collect participant responses to see its results.'),button('Go to Publish','results-go-publish',async()=>renderTask('publish'),'secondary'));return empty;}
 if(draft.method==='card-sort')document.body.classList.add('u2-results-view');
 const area=element('div'),target=element('div','',{id:'result-content'}),label=element('label','Retained published version'),selector=element('select','',{'data-testid':'version-selector',id:'version-selector'});let generation=0;
 selector.append(element('option','Choose a version',{value:''}));for(const item of draft.versions??[])selector.append(element('option','V'+item.versionNumber+' — '+item.state,{value:item.versionId}));selector.value=version?.versionId??'';
 const full=element('div'),copy=activeCopy,epoch=contextEpoch,view=navigation;
 const owns=()=>activeCopy===copy&&contextEpoch===epoch&&navigation===view&&step==='results'&&full.isConnected;
 const readOptions={studyId:copy.draft.studyId,getVersion:()=>selector.value,isCurrent:owns,reauthorize:()=>currentContext(owns)};
 const fullView=()=>{
  if(!full.isConnected)return;
  if(copy.draft.method==='card-sort'){
   const treeTest={actor:identity,open:id=>{if(owns())void perform(()=>openStudy(id,null,false,true));},back:()=>renderTask('results')};
   const options={...readOptions,studyTitle:copy.draft.title,treeTest};
   const exact=new URLSearchParams(window.location.search).has('sourceAnalysis');
   full.append(exact?exactCandidateWorkspace({...options,versionId:selector.value}):
    cardResults({...options,versionControl:label,treeReload,
     onTreeFailure:status=>{if(status===401)signInRoute();else $(status==='retry'?'tree-load-failure':'tree-access-failure').focus({preventScroll:true});}}));
  }
  else if(copy.draft.method==='tree-test-v2')full.append(label,treeResults({...readOptions,button}));
  else full.append(label);
 };
 selector.onchange=()=>{const selected=selector.value,target=studyPath(draft.studyId,'results',selected);selector.value=version?.versionId??'';if(!resultsTransition(target)){selector.value=version?.versionId??'';return;}generation++;version=(draft.versions??[]).find(v=>v.versionId===selected)??null;remember();renderTask('results',false,true,target);};label.append(selector);
 area.append(full);
 queueMicrotask(fullView);
 if(versionedTree){return withBack(area);}
 if(draft.method==='card-sort'){return area;}
 area.append(button('Load minimal results','minimal-results',async()=>{
  if(!version)throw new Error('Publish or select a version first');
  const copy=activeCopy,epoch=contextEpoch,view=navigation,selected=selector.value,request=++generation;
  const matches=()=>activeCopy===copy&&contextEpoch===epoch&&navigation===view&&step==='results'&&target.isConnected&&$('result-content')===target&&selector.value===selected&&version?.versionId===selected&&generation===request;
  try{const result=await api('/studies/'+copy.draft.studyId+'/minimal-results?versionId='+selected);if(!matches())return;await currentContext();if(!matches())return;if(result.studyId!==copy.draft.studyId||result.versionId!==selected)throw new Error('Results identity mismatch — reload this version before viewing evidence');evidence(result,target);announce('Minimal persisted evidence loaded (minimal-v1). '+(copy.draft.method==='card-sort'?'Full card-sort analysis is a separate version-bound view.':'Full tree analysis remains unavailable in this U1 slice.'));}
  catch(error){if(!matches())return;try{await currentContext();}catch{return;}if(matches())throw error;}
 }),target);return area;
}
function openSortSettings(){
 const copy=activeCopy,epoch=contextEpoch,trigger=$('header-settings')??document.querySelector('[data-testid=header-settings]');
 sortSettings(content,{button,trigger,apply:mode=>{
  if(activeCopy!==copy||contextEpoch!==epoch)return;
  if(mode===content.mode)return;
  content.mode=mode;if(mode==='open')content.fixedGroups=[];
  synchronizeInstructions(content);
  changed();renderTask(step,false);document.querySelector('[data-testid=header-settings]')?.focus();
 }});
}
function inIA(){
 const q=new URLSearchParams(window.location.search);
 return draft?.method==='card-sort'&&step==='results'&&(q.has('candidate')||q.has('ia'));
}
function refreshStep(){
 if(!liveResults()||draft.method!=='card-sort')return;
 const active=inIA()?'ia':'results';
 if(!document.querySelector(`[data-testid=card-step-${active}][aria-current]`))renderCardChrome();
}
window.addEventListener('twiggle:results-change',refreshStep);
window.addEventListener('twiggle:results-pop',refreshStep);
function renderCardChrome(){
 if(step==='results'){
  $('editor-title').textContent=inIA()?'Information architecture':'Results';
  document.title=$('editor-title').textContent+' — '+draft.title+' — Twiggle';
 }
 cardHeader({draft,content,step:inIA()?'ia':step,dirty,navigate:renderTask,studies:async()=>$('studies-back').click(),settings:openSortSettings,button});
 if(step==='content'){
  $('editor-subtitle').replaceChildren(element('span','Add the cards participants will sort.'));if(content.mode==='open')$('editor-subtitle').append(element('span',' Groups come from participants in an open sort.',{class:'open-sort-explanation'}));
  const footer=$('task-footer');
  const note=footer.querySelector(':scope > span');if(note&&!dirty)note.textContent='Saved revision '+draft.revision;
 }
 if(step==='rules'){ $('editor-subtitle').textContent='What participants read before they start sorting.';}
}
function taskRoute(next,approved,target){
 if(draft.method==='card-sort'&&next==='ia'){
  if(step==='results'&&inIA()){return null;}
  const q=new URLSearchParams(step==='results'?window.location.search:'');
  q.delete('presentation');q.delete('candidate');q.delete('sourceAnalysis');q.set('view','overview');q.set('ia','open');
  return {next:'results',target:studyPath(draft.studyId,'results',version?.versionId,q.toString())};
 }
 if(!approved&&next==='results'&&!target&&step==='results'&&inIA()){
  const q=new URLSearchParams(window.location.search);q.delete('ia');q.delete('candidate');q.delete('sourceAnalysis');
  target=studyPath(draft.studyId,'results',version?.versionId,q.toString());
 }
 if(next==='basics'){return {next:'content',target:null};}
 if(next==='instructions'&&draft.method!=='tree-test-v2')return {next:'rules',target:null};
 return {next,target};
}
function defaultTaskTarget(next){
 if(next!=='results'){return studyPath(draft.studyId,next,null,'');}
 const studyId=draft.studyId,versionId=version?.versionId;
 const search=window.location.pathname===studyPath(draft.studyId,'results')?window.location.search:'';
 return studyPath(studyId,next,versionId,search);
}
function capturePreviewInputs(next){
 if(next!=='preview'||step==='preview'){return;}
 activeCopy.previewReturnStep=step==='results'?'content':step;
 const controls=[...$('task-content').querySelectorAll(previewInputSelector)];
 let active;
 if(draft.method==='tree-test-v2'){
  if(controls.includes(document.activeElement)){
   active=document.activeElement;
  }else{
   active=controls.find(node=>node.matches('[data-testid=r2-rename-input],[data-testid=r2-child-name]')&&!node.closest('[hidden]'));
  }
 }else{
  active=null;
 }
 activeCopy.previewInputs={step:activeCopy.previewReturnStep,rows:controls.map(node=>({
  tag:node.tagName,label:node.getAttribute('aria-label'),type:node.type,value:node.value,checked:node.checked,
  item:node.closest('[data-tree-placement]')?.dataset.treePlacement,
  selection:node===active&&typeof node.selectionStart==='number'?[node.selectionStart,node.selectionEnd,node.selectionDirection]:null,
 }))};
}
function restoreTaskInputs(next){
 const inputs=activeCopy.previewInputs;
 if(next==='preview'||inputs?.step!==next){return false;}
 const controls=[...$('task-content').querySelectorAll(previewInputSelector)];
 let focusRestored=false;
 inputs.rows.forEach((prior,index)=>{
  const node=controls[index];
  if(node&&node.tagName===prior.tag&&node.getAttribute('aria-label')===prior.label&&node.type===prior.type&&
    node.closest('[data-tree-placement]')?.dataset.treePlacement===prior.item){
   node.value=prior.value;
   if(typeof prior.checked==='boolean'){node.checked=prior.checked;}
   if(prior.selection&&!node.closest('[hidden]')){
    node.focus({preventScroll:true});node.setSelectionRange(...prior.selection);
    focusRestored=document.activeElement===node;
   }
  }
 });
 activeCopy.previewInputs=null;
 return focusRestored;
}
function taskMethodLabel(){
 if(draft.method==='card-sort'){return content.mode[0].toUpperCase()+content.mode.slice(1)+' card sort';}
 return draft.method==='tree-test-v2'?'Tree test · Versioned navigation':'Tree test — finite navigation and one task.';
}
function renderTaskNavigation(steps){
 $('step-context').textContent=step==='preview'?'Preview':'Step '+(steps.findIndex(s=>s[0]===step)+1)+' of '+steps.length;
 $('mobile-step').replaceChildren(...steps.map(([id,label])=>element('option',label,{value:id})));
 $('mobile-step').append(element('option','Studies',{value:'studies'}));
 $('mobile-step').value=step;
 $('mobile-step').onchange=()=>{
  if($('mobile-step').value==='studies'){$('studies-back').click();return;}
  renderTask($('mobile-step').value);
 };
 const previous=steps[Math.max(0,steps.findIndex(s=>s[0]===step)-1)];
 $('step-back').hidden=true;
 iconText($('step-back'),'chevron-left',step==='basics'?'Studies':previous[1],{leading:true});
 $('step-back').onclick=()=>step==='basics'?$('studies-back').click():renderTask(previous[0]);
 $('steps').replaceChildren();
 steps.forEach(([id,label],index)=>{
  const control=button((index+1)+' '+label,'step-'+id,async()=>renderTask(id),'');
  if(id===step){control.setAttribute('aria-current','step');}
  $('steps').append(control);
 });
}
function taskContent(){
 if(draft.method==='card-sort'){return cardContent();}
 if(draft.method==='tree-test-v2'){
  const source=validIaSource(draft.sourceIa)?draft.sourceIa:null;
  const tree=treeAuthorR2({content,changed,button,field});
  return source?importedTreeContent(source,tree):tree;
 }
 return treeContent();
}
function validIaSource(source){
 return ['studyId','candidateIaId','sourceVersionId','sourceAnalysisId'].every(key=>resultsId(source?.[key]))&&
  typeof source.title==='string'&&source.title.trim()!==''&&Number.isSafeInteger(source.revision)&&source.revision>=1;
}
function importedIa(value=draft){return value?.method==='tree-test-v2'&&validIaSource(value.sourceIa);}

function importedTreeContent(source,tree){
 const root=element('div','',{class:'ia-copy-destination'});
 const query=new URLSearchParams({view:'overview',candidate:source.candidateIaId,sourceAnalysis:source.sourceAnalysisId});
 const href=studyPath(source.studyId,'results',source.sourceVersionId,query.toString());
 const back=element('a','← Back to source IA',{href,class:'secondary ia-copy-back'});
 back.onclick=event=>{
  if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();void perform(()=>openStudy(source.studyId,researcherRoute(href),false,false,true));
 };
 const firstDraft=draft.revision===1&&!draft.versions?.length;
 const counts=firstDraft?' · '+iaTreeCounts(draft.content):'';
 const header=element('div','',{class:'r2-source'});
 const provenance=element('p','Copied from the saved '+source.title+(source.title.endsWith(' IA')?'':' IA')+counts+
  ' · separate draft; changes won’t sync',{class:'ia-copy-provenance'});
 if(firstDraft&&!content.tasks.length)root.append(element('p',
  'Tree test draft created from your saved IA. Nothing is published and there are no tasks yet.',{class:'ia-copy-created'}));
 header.append(provenance,back);root.append(header,tree);
 if(!content.tasks.length){
  const tasks=element('section','',{class:'ia-copy-tasks','aria-labelledby':'ia-copy-task-title'});
  const add=button('Add your first task','ia-copy-add-task',async()=>{
   if(step!=='content'||content.tasks.length)return;
   addTreeTask(content,'');changed();renderTask('rules',false);
   $('task-content').querySelector('.task-editor textarea')?.focus();
  },'primary');
  const actions=element('div','',{class:'ia-copy-task-actions'});
  actions.append(add,element('p','Publishing stays off until a task has at least one accepted destination.',{class:'muted'}));
  tasks.append(element('h2','Tasks',{id:'ia-copy-task-title'}),element('p',
   'No tasks yet. Write a task, then choose its accepted destinations on the Tasks step. Nothing is chosen for you.'),
   actions);
  root.append(tasks);
 }
 return root;
}
function treeR2Step(){return draft?.method==='tree-test-v2'&&['content','rules','instructions','publish'].includes(step);}
function shareBadge(current,state){
 if(!current)return 'Not shared';
 if(state==='open')return 'Live';
 return state==='revoked'?'Access revoked':'Recruitment closed';
}
function treeR2Instructions(expanded){
 const area=element('div','',{class:'r2-instructions'});
 const share=element('section','',{class:'r2-panel r2-share','aria-labelledby':'r2-share-title'});
 const head=element('div','',{class:'r2-share-intro'}),title=element('div','',{class:'r2-share-title'});
 const badge=element('span','',{class:'r2-chip','data-testid':'r2-share-state'}),description=element('p','',{class:'r2-guidance'});
 title.append(element('h2','Share',{id:'r2-share-title'}),badge);head.append(title,description);
 const preview=button('Preview task','r2-preview-task',async()=>renderTask('preview'),'primary');preview.append(icon('chevron-right'));
 const options=element('details','',{class:'r2-share-options'});
 const toggle=element('summary','Sharing options',{id:'r2-share-options','data-testid':'r2-share-options'});
 const host=element('div','',{class:'r2-share-publication'}),actions=element('div','',{class:'r2-share-actions'});
 const inline={actions,toggle,update(current,state){
  badge.textContent=shareBadge(current,state);
  description.textContent=current?'Preview the draft or manage participant access from this section.':'The study is not shared. Preview the task before sharing from this section.';
 }};
 inline.update(draft.currentVersionId,draft.lifecycleState);
 options.append(toggle,host,actions);
 function mount(){host.append(publication(inline));}
 options.ontoggle=()=>{
  if(!options.isConnected)return;
  syncR2Save();
  if(options.open){
   if(!host.firstChild){mount();}
   else if(inline.reopened){inline.refresh?.();}
   inline.reopened=false;
  }else{
   inline.reopened=true;
  }
 };
 if(expanded){options.open=true;mount();}
 share.append(head,preview,options);
 area.append(instructionEditor(content,{changed,treeR2:true,button}),share);return area;
}
function renderTaskBody(area,treeReload){
 switch(step){
  case 'content': area.append(taskContent()); break;
  case 'rules': area.append(draft.method==='tree-test-v2'?treeTasksR2({content,changed,button,field}):rules()); break;
  case 'instructions': area.append(treeR2Instructions(false));break;
  case 'preview': area.append(previewContent()); break;
  case 'publish': area.append(draft.method==='tree-test-v2'?treeR2Instructions(true):publication()); break;
  case 'results': area.append(results(treeReload)); break;
  default:
   area.append(element('h2',draft.title),element('p',draft.method==='card-sort'?content.mode[0].toUpperCase()+content.mode.slice(1)+' card sort':'Tree test'),element('p','Study identity and method are retained. Edit the participant instructions in Tasks & rules.',{class:'muted'}));
 }
}
function taskFooterNote(){
 if(dirty){return 'Unsaved changes — preview includes your edits; save before publishing.';}
 if(step==='content'&&['card-sort','tree-test-v2'].includes(draft.method)){return '';}
 return 'Your saved draft is separate from published versions.';
}
function nextAfterSave(){
 if(draft.method==='card-sort'&&step==='basics'){return 'content';}
 if(step==='content')return 'rules';
 return step==='rules'&&draft.method==='tree-test-v2'?'instructions':'publish';
}
async function continueTask(){
 const copy=activeCopy,view=navigation,epoch=contextEpoch,origin=step,next=nextAfterSave();
 if(draft.method==='tree-test-v2'&&!dirty&&!copy.pendingSave){renderTask(next);return;}
 if(await save()&&activeCopy===copy&&navigation===view&&contextEpoch===epoch&&step===origin)renderTask(next);
}
function renderTaskFooter(footer){
 if(treeR2Step()){
  const instructions=step==='instructions'||step==='publish';
  const previous=(text,target)=>{const back=button(text,'r2-editor-back',async()=>renderTask(target),'secondary');iconText(back,'chevron-left',text,{leading:true});return back;};
  if(step==='rules')footer.append(previous('Tree','content'));
  if(instructions)footer.append(previous('Tasks','rules'),button('View results','r2-view-results',async()=>renderTask('results')));
  footer.append(button('Save draft','draft-save',save,'text-button r2-footer-save'));
  if(!instructions){const next=button('Continue to '+(step==='content'?'tasks':'instructions'),'task-continue',continueTask,'primary');next.append(icon('chevron-right'));footer.append(next);}
  syncR2Save();return;
 }
 if(['content','rules','instructions','basics'].includes(step)){
  const nextLabel=studySteps(draft.method).find(([id])=>id===nextAfterSave())[1].toLowerCase();
  footer.append(button('Save draft','draft-save',save,'text-button'),button('Continue to '+nextLabel,'task-continue',continueTask,'primary'));
 }else if(step==='preview'){
  footer.append(button(draft.method==='tree-test-v2'?'Review sharing options':'Review publication','review-publication',async()=>renderTask('publish'),'primary'));
 }
 const continueControl=footer.querySelector('[data-testid=task-continue]');
 if(continueControl){continueControl.append(icon('chevron-right'));}
}
function treeSaveLabel(copy){
 if(copy.saveRequiresReload)return 'Reload required';
 if(copy.saving)return 'Saving…';
 return copy.pendingSave?'Retry save':'Save draft';
}
function syncR2Save(){
 if(!treeR2Step()||document.body.dataset.view!=='editor')return;
 const control=$('task-footer').querySelector('.r2-footer-save');if(!control)return;
 const copy=activeCopy,sharing=$('task-content').querySelector('.r2-share-options[open]');
 control.hidden=!!sharing||(!dirty&&!copy.pendingSave&&!copy.treeUpgradePending);control.disabled=!!(copy.saving||copy.saveRequiresReload);
 control.textContent=treeSaveLabel(copy);
 const next=$('task-footer').querySelector('[data-testid=task-continue]');
 if(next){
  next.disabled=!!(copy.saving||copy.saveRequiresReload);
  let continueLabel;
  if(copy.pendingSave){
   continueLabel='Retry save and continue to ';
  }else if(dirty){
   continueLabel='Save and continue to ';
  }else{
   continueLabel='Continue to ';
  }
  iconText(next,'chevron-right',continueLabel+(step==='content'?'tasks':'instructions'));
 }
}
function openTreeSettings(){
 const dialog=element('dialog','',{class:'editor-sheet','aria-label':'Study settings'});
 dialog.append(element('h2','Study settings'),element('p',draft.title),element('p','Tree test · Study identity and stored method are retained.'));
 if(treeR2Step()){
  const help=$('editor').querySelector('.scope-help').cloneNode(true);
  help.className='r2-settings-help';
  delete help.querySelector('summary').dataset.testid;
  dialog.append(help);
 }
 dialog.append(button('Close','settings-close',async()=>dialog.close()));
 document.body.append(dialog);
 dialog.onclose=()=>dialog.remove();
 dialog.showModal();
}
function treeR2StudySteps(){
 return studySteps(draft.method).map(([id,label])=>[id,id==='publish'?'Share':label]);
}
function renderTreeR2Chrome(){
 const instructions=step==='instructions'||step==='publish';
 const labels=treeR2StudySteps();
 const completed=[];
 if(draft.content.occurrences?.length)completed.push('content');
 if(treeTasksReady(draft.content))completed.push('rules');
 if(draft.content.instructionText?.trim())completed.push('instructions');
 if(draft.currentVersionId)completed.push('publish');
 cardHeader({draft,content,step,dirty,navigate:renderTask,studies:async()=>$('studies-back').click(),settings:openTreeSettings,button,steps:labels,treeR2:true,completed});
 const subtitle=$('editor-subtitle');
 if(instructions){
  subtitle.textContent='What participants read before the first task.';
 }else{
  subtitle.textContent=step==='content'?'Build the menu participants will search during tasks.':'What participants try to find in your tree.';
 }
}
function renderTaskChrome(){
 if(draft.method==='card-sort'){
  renderCardChrome();
 }else if(treeR2Step()){
  renderTreeR2Chrome();
 }else{
  const resultSteps=draft.method==='tree-test-v2'&&step==='results';
  const steps=resultSteps?treeR2StudySteps():undefined;
  cardHeader({draft,content,step,dirty,navigate:renderTask,studies:async()=>$('studies-back').click(),settings:openTreeSettings,button,steps});
  if(resultSteps){
   $('editor-subtitle').textContent='What participants did once they’ve taken the study.';
   styleTreeResultsSteps(content);
  }
 }
 if(step==='publish'&&!treeR2Step()){
  $('editor-subtitle').textContent='Publish a version to get its own recruitment link. Each version keeps its link and results.';
 }
}
function renderTaskHeading(current){
 document.body.dataset.method=draft.method;document.body.dataset.step=step==='instructions'?'rules':step;
 document.body.dataset.treeR2=treeR2Step()?step:'';
 syncTreeShare=null;
 iconText($('breadcrumb'),'chevron-right',draft.title,{leading:true});
 $('editor-title').textContent=treeR2Step()&&step==='publish'?'Instructions':current[1];
 $('editor-title').hidden=false;
 $('editor-subtitle').hidden=false;
 $('editor-subtitle').textContent=draft.title+' · '+taskMethodLabel();
}
function renderTask(next,focus=true,approved=false,target=null){
 const route=taskRoute(next,approved,target);
 if(!route){return;}
 ({next,target}=route);
 capturePreviewInputs(next);
 const steps=draft.method==='tree-test-v2'?treeR2StudySteps():studySteps(draft.method);
 const current=[...steps,['preview','Preview']].find(s=>s[0]===next);
 target??=defaultTaskTarget(next);
 if(!approved&&!resultsTransition(target)){return;}
 navigation++;studyOpenIntent++;
 closeNavigationDialogs();
 routeWrite(target);
 const entering=next==='results'&&draft.method==='card-sort'&&draft.versions?.length&&isIaRoute(researcherRoute(target));
 const localEntry=entering&&!iaEntry?beginIaEntry():null;
 const treeReload=isOpeningTree(next);
 if(!entering){clearPlaceholder();endIaEntry();workspaceVisible();}
 resultsLocation=next==='results'?locationKey():null;
 document.title=current[1]+' — '+draft.title+' — Twiggle';
 step=next;
 remember();
 showView('editor');
 renderTaskHeading(current);
 renderTaskNavigation(steps);
 const area=$('task-content'),footer=$('task-footer');
 area.replaceChildren();
 footer.hidden=step==='results';
 footer.replaceChildren(element('span',taskFooterNote()));
 renderTaskBody(area,treeReload);
 renderTaskFooter(footer);
 renderTaskChrome();
 const restoredTaskFocus=restoreTaskInputs(next);
 if(localEntry)watchIaEntry(localEntry);
 if(focus&&!iaEntry&&!restoredTaskFocus){(treeR2Step()&&step==='publish'?$('r2-share-options'):$('editor-title')).focus();}
}
signin.addEventListener('submit',event=>{event.preventDefault();perform(async()=>{const data=new FormData(signin);await api('/auth/session',{method:'POST',data:{username:data.get('username'),password:data.get('password')}});await load();});});
const setup=createStudySetup($('setup-view'),{
 isCurrent:()=>document.body.dataset.view==='setup-view'&&researcherRoute(locationKey())?.path==='/studies/new/',
 authorize:async owns=>(await currentContext(owns))!==null&&owns(),
 create:async(data,{key,owns,sameView,markUncertain})=>{
  const epoch=await currentContext(sameView);
  if(epoch===null||!sameView())throw new Error('Creation paused before sending.');
  // Preserve the explicit key and exact payload across an ambiguous reply.
  const sentSession=setupSessionToken();
  markUncertain(true);
  try{return await api('/studies',{method:'POST',data,key});}
  catch(error){
   const status=error.problem?.status;
   if(status===422&&sentSession===setupSessionToken()&&!hasPendingIntent('/studies',{method:'POST',data,key}))markUncertain(false);
   if((status===401||status===403)&&owns())await currentContext(owns);
   throw error;
  }
 },
 complete:value=>{studies=[value,...studies.filter(study=>study.studyId!==value.studyId)];renderStudies();edit(value);},
 cancel:()=>{setup.discard();$('setup-back').click();},
});
let setupSession;
const setupSessionToken=()=>document.cookie.split('; ').find(part=>part.startsWith('csrftoken='));
async function openStudySetup(){
 const target=locationKey(),intent=++studyOpenIntent,owns=()=>intent===studyOpenIntent&&locationKey()===target;
 if(setup.hasRetained()){
  // Do not paint a retained draft until the return is authorized. An offline
  // return may reuse the still-known member only with its unchanged CSRF cookie.
  const member=identity,view=navigation;
  try{if(await currentContext(owns)===null)return;}
  catch(error){
   if(!owns()||identity!==member||navigation!==view)return;
   if(!['TypeError','TimeoutError'].includes(error.name)||!member||!setupSession||setupSession!==setupSessionToken())throw error;
  }
  if(!owns())return;
 }
 setupSession=setupSessionToken();showView('setup-view');setup.open({preserve:true});document.title='New study — Twiggle';
}
$('study-search').oninput=renderStudies;
$('new-study').onclick=()=>{
 if(!resultsTransition('/studies/new/')){return;}
 remember();
 routeWrite('/studies/new/');
 void perform(openStudySetup);
};
for(const id of ['studies-back','setup-back','step-back']){
 $(id).onclick=studiesScreen;
}
$('header-preview').onclick=()=>renderTask('preview');
const brand=document.querySelector('[data-testid=brand-home]');brand.href='/studies/';brand.onclick=event=>{if(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();if(identity)studiesScreen();else signInRoute();};
$('tree-load-retry').onclick=()=>perform(load);
$('ia-route-retry').onclick=()=>perform(load);
$('ia-route-results').onclick=()=>perform(async()=>{
 const route=researcherRoute(locationKey());if(!route?.studyId)return studiesScreen();
 const query=new URLSearchParams(route.search);query.delete('ia');query.delete('candidate');query.delete('sourceAnalysis');
 routeWrite(studyPath(route.studyId,'results',route.version,query.toString()),true);await applyRoute(true);
});
window.addEventListener('twiggle:results-change',()=>{if(liveResults()){resultsLocation=locationKey();studyOpenIntent++;}});
window.addEventListener('popstate',()=>perform(historyRoute));
window.addEventListener('pageshow',event=>{if(event.persisted)perform(async()=>{if(liveResults()){await historyRoute();return;}remember();navigation++;studyOpenIntent++;closeNavigationDialogs();$('workspace').hidden=true;await load();});});
window.addEventListener('beforeunload',event=>{remember();if(setup.hasUnsaved()||[...workingCopies.values()].some(copy=>copy.dirty||copy.saving||copy.pendingSave)){event.preventDefault();event.returnValue='';}});
try{await load();}catch(error){
 if(error.problem?.status!==401&&$('error').hidden){
  clearPlaceholder();
  if(!researcherRoute(locationKey())?.studyId&&error.problem?.status!==403){
   signin.hidden=true;$('workspace').hidden=false;showView('studies-view');
  }
  announce(error.message,true);
 }
}
