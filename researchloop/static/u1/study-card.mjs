import {element} from './api.mjs';
import {icon} from '../shared/icons.mjs';
import {studyPath} from './navigation.mjs';

// Approved StudyCard (Penpot rev3923 single Results entry + rev3971 phone overflow).
// One model and one renderer serve every lifecycle state and viewport.
export const PHONE_QUERY='(max-width: 767px)';
const STATUS={draft:['Draft','draft'],recruiting:['Recruiting','recruiting'],closed:['Closed','closed'],'not-recruiting':['Not recruiting','paused'],revoked:['Revoked','revoked']};
const isCount=value=>Number.isSafeInteger(value)&&value>=0;
const cardsLabel=count=>count+' card'+(count===1?'':'s');

// Existing lifecycle enum mapping; an open study is Recruiting only while its
// exact current version is open.
export function studyPhase(study){
 const versions=study.versions??[],current=versions.find(v=>v.versionId===study.currentVersionId);
 if(study.lifecycleState==='revoked')return 'revoked';
 if(study.lifecycleState==='closed')return 'closed';
 if(study.lifecycleState==='open'&&current?.state==='open')return 'recruiting';
 return versions.length?'not-recruiting':'draft';
}

function studyMetadata(phase,current,completedKnown,completed,cardCount){
 const parts=[];
 if(phase==='draft')parts.push('Not published yet');
 else if(phase!=='revoked')parts.push(completedKnown?completed+' completed':'Completed count unavailable');
 if(phase!=='draft'&&current)parts.push('Version '+current.versionNumber);
 if(cardCount!==null)parts.push(cardsLabel(cardCount));
 return parts.join(' · ');
}

function publishedCardCount(bound){
 return bound&&isCount(bound.cardCount)?bound.cardCount:null;
}

export function studyCardModel(study){
 const phase=studyPhase(study),[status,tone]=STATUS[phase];
 const current=(study.versions??[]).find(v=>v.versionId===study.currentVersionId)??null;
 const summary=study.currentVersionSummary;
 // Only an aggregate for the exact current version is evidence; anything else is unknown.
 const bound=current&&summary&&typeof summary==='object'&&summary.versionId===current.versionId?summary:null;
 const completedKnown=!!bound&&isCount(bound.completedCount),completed=completedKnown?bound.completedCount:null;
 const draftCards=study.method==='card-sort'&&Array.isArray(study.content?.cards)?study.content.cards.length:null;
 const cardCount=phase==='draft'?draftCards:publishedCardCount(bound);
 const id=study.studyId,href=step=>studyPath(id,step);
 const destinations={
  edit:['Edit study',href('content')],preview:['Preview',href('preview')],publish:['Publish',href('publish')],
  share:['Share study',href('publish')],manage:['Manage publishing',href('publish')],access:['View access details',href('publish')],
  details:['Study details',href('content')],results:['View results',studyPath(id,'results',current?.versionId)],
 };
 // Unknown counts take the variant that still offers View results: never hide it on uncertainty.
 const order={
  draft:['edit','preview','publish'],
  recruiting:completed>0?['results','share']:['share','results','preview'],
  closed:['results','details'],
  'not-recruiting':completed===0?['manage','edit']:['manage','results','edit'],
  revoked:['access','details'],
 }[phase];
 const actions=order.map((key,index)=>({key,label:destinations[key][0],href:destinations[key][1],kind:index?'secondary':'primary'}));
 const metadata=studyMetadata(phase,current,completedKnown,completed,cardCount);
 return {phase,status,tone,method:study.method==='card-sort'?'Card sort':'Tree test',metadata,completedKnown,titleHref:href('content'),actions};
}

let menuSequence=0;
const plainActivation=event=>!(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey);
function routed(anchor,studyId,open){
 // Real anchors keep native new-tab/copy behavior; plain activation routes in-app.
 anchor.addEventListener('click',event=>{
  if(!plainActivation(event)){return;}
  event.preventDefault();
  open(studyId,anchor.getAttribute('href'));
 });
 return anchor;
}

export function studyCard(study,{open}){
 const model=studyCardModel(study);
 const card=element('article','',{class:'study-card','data-study-id':study.studyId,'data-phase':model.phase});
 const badges=element('div','',{class:'study-badges'});
 badges.append(element('span',model.method,{class:'pill study-method'}),element('span',model.status,{class:'pill study-status','data-tone':model.tone}));
 const heading=element('h2','',{class:'study-title'});
 heading.append(routed(element('a',study.title,{href:model.titleHref,'data-testid':'study-open'}),study.studyId,open));
 const actions=element('div','',{class:'study-actions'});
 const anchors=model.actions.map(action=>routed(element('a',action.label,{class:'study-action',href:action.href,'data-kind':action.kind,'data-testid':'study-action-'+action.key}),study.studyId,open));
 actions.append(...anchors);
 card.append(badges,heading,element('p',model.metadata,{class:'study-publication'}),actions);
 return {card,actions,anchors,kinds:model.actions.map(action=>action.kind),title:study.title};
}

const controllers=new WeakMap();
export function releaseStudyCards(list){controllers.get(list)?.abort();controllers.delete(list);}

// Phone layouts with more than two actions move the same anchors (never copies)
// into one disclosure per card; desktop and two-action cards keep them inline.
export function mountStudyCards(list,entries){
 releaseStudyCards(list);
 const controller=new window.AbortController(),{signal}=controller;controllers.set(list,controller);
 const media=typeof window.matchMedia==='function'?window.matchMedia(PHONE_QUERY):null;
 let open=null,width=window.innerWidth;
 function close(restore=false){
  if(!open)return;
  const {trigger,menu,card}=open;open=null;
  trigger.setAttribute('aria-expanded','false');menu.hidden=true;delete card.dataset.menuOpen;
  if(restore&&trigger.isConnected)trigger.focus({preventScroll:true});
 }
 function overflow(entry){
  if(entry.trigger)return entry;
  const id='study-more-'+(++menuSequence);
  entry.menu=element('div','',{id,class:'study-more-menu','data-testid':'study-more-menu'});entry.menu.hidden=true;
  entry.trigger=element('button','',{type:'button',class:'study-more-trigger','data-testid':'study-more','aria-label':'More actions for '+entry.title,'aria-expanded':'false','aria-controls':id});
  entry.trigger.append(icon('ellipsis-vertical'));
  entry.trigger.addEventListener('click',()=>{
   if(open?.trigger===entry.trigger){close();return;}
   close();open={trigger:entry.trigger,menu:entry.menu,card:entry.card,actions:entry.actions};
   entry.trigger.setAttribute('aria-expanded','true');entry.menu.hidden=false;entry.card.dataset.menuOpen='true';
  });
  // Navigating from the menu closes it; Tab leaving the action group closes it.
  entry.actions.addEventListener('click',event=>{if(open?.actions===entry.actions&&entry.menu.contains(event.target))close();});
  entry.actions.addEventListener('focusout',event=>{if(open?.actions===entry.actions&&event.relatedTarget&&!entry.actions.contains(event.relatedTarget))close();});
  return entry;
 }
 function arrange(entry,phone){
  entry.anchors.forEach((anchor,index)=>{anchor.dataset.kind=entry.kinds[index];});
  if(!phone||entry.anchors.length<=2){entry.trigger?.remove();entry.menu?.remove();entry.actions.replaceChildren(...entry.anchors);return;}
  overflow(entry);
  for(const anchor of entry.anchors.slice(1))anchor.dataset.kind='menu';
  entry.menu.replaceChildren(...entry.anchors.slice(1));
  entry.actions.replaceChildren(entry.anchors[0],entry.trigger,entry.menu);
 }
 function layout(){close();const phone=!!media?.matches;for(const entry of entries)arrange(entry,phone);}
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!open)return;
  const inside=open.actions.contains(document.activeElement)||document.activeElement===document.body;
  event.preventDefault();close(inside);
 },{signal});
 document.addEventListener('pointerdown',event=>{
  if(!open||open.actions.contains(event.target))return;
  const trigger=open.trigger,focusable=typeof event.target?.closest==='function'&&event.target.closest('a[href],button,input,select,textarea,summary,label,[tabindex]');
  close(!focusable);
  // A tap on inert content may blur after pointerdown; keep focus on the trigger.
  if(!focusable)setTimeout(()=>{if(!signal.aborted&&trigger.isConnected&&(!document.activeElement||document.activeElement===document.body))trigger.focus({preventScroll:true});},0);
 },{signal,capture:true});
 window.addEventListener('resize',()=>{if(window.innerWidth!==width){width=window.innerWidth;close();}},{signal});
 if(media){
  const change=()=>layout();
  media.addEventListener('change',change);
  signal.addEventListener('abort',()=>media.removeEventListener('change',change));
 }
 layout();
 return controller;
}
