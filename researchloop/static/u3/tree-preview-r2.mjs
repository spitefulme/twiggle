import {element} from '../u1/api.mjs';
import {participantApi,previewMode} from '../u1/preview-transport.mjs';

// The existing tree-v2 reducer and participant projection drive this rehearsal.
// This path is dispatch-only inside preview-transport; it is not a capability.
const path='/participant/tree-preview/tree-v2';

function button(text,id,activate,style='quiet',attributes={}){
 const node=element('button',text,{type:'button',class:'r2-preview-button r2-preview-'+style,'data-testid':id,...attributes});
 node.onclick=activate;
 return node;
}

function appendPreviewPath(card,view,current,act){
 const crumbs=element('nav','',{class:'r2-preview-path','aria-label':'Current path'});
 if(current?.selectable){card.append(element('p','Current path',{class:'r2-preview-path-label'}));}
 if(!view.path.length)return;
 view.path.forEach((node,index)=>{
  if(index){crumbs.append(element('span','›',{'aria-hidden':'true'}));}
  if(node===current){
   crumbs.append(element('strong',node.label,{'aria-current':'location'}));
  }else{
   crumbs.append(button(node.label,'tree-ancestor',act('ancestor-return',{occurrenceId:node.occurrenceId}),'crumb'));
  }
 });
 card.append(crumbs);
}

function appendPreviewBranches(card,view,current,act){
 if(view.children.length){
  const choices=element('ul','',{class:'r2-preview-branches','aria-label':'Items you can open'});
  for(const child of view.children){
   const item=element('li','');
   item.append(button(child.label,'tree-enter',act('child-entry',{occurrenceId:child.occurrenceId}),'branch',{'aria-label':'Open '+child.label}));
   choices.append(item);
  }
  card.append(choices);
 }else if(!current?.selectable){
  card.append(element('p','No more items here'));
 }
}

export async function mountTreePreview({area}){
 if(!previewMode)throw new Error('Open Preview from the study editor.');
 document.body.classList.add('tree-preview-r2');
 document.head.append(element('link','',{rel:'stylesheet',href:'/static/u3/tree-preview-r2.css'}));
 document.querySelector('.preview-banner').hidden=true;
 document.getElementById('status').hidden=true;
 let session,busy=false,leaving=false;
 const mounted=()=>area.isConnected&&!leaving;
 const exit=()=>{
  if(!mounted())return;
  leaving=true;
  window.parent.postMessage({kind:'twiggle:preview-return-to-instructions'},window.location.origin);
 };

 const title=element('span','',{class:'r2-preview-title'});
 const head=element('header','',{class:'r2-preview-header'});
 head.append(title,element('span','Preview',{class:'r2-preview-badge'}),button('Exit preview','tree-preview-exit',exit,'exit'));
 const stage=element('div','',{class:'r2-preview-stage'});
 area.replaceChildren(head,stage);
 document.title='Twiggle — Tree test preview';
 window.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();exit();}});
 stage.append(element('p','Loading preview…',{role:'status'}));

 async function read(){
  const updated=await participantApi(path);
  if(updated.method!=='tree-test-v2'||updated.previewMode!==true||(session&&updated.sessionId!==session.sessionId))throw new Error('Tree preview could not be verified.');
  session=updated;
  title.textContent=session.studyTitle??'Tree test';
 }
 async function advance(data){
  await participantApi(path+'/events',{method:'POST',data:{...data,sequence:session.revision+1}});
  if(mounted())await read();
 }
 const startTask={operationKind:'task-start',payload:{}};
 async function run(next){
  if(busy||!mounted())return;
  busy=true;
  try{
   stage.firstElementChild?.setAttribute('aria-busy','true');
   for(const node of stage.querySelectorAll('button'))node.disabled=true;
   await advance(next);
   if(mounted()&&session.participantView.activeTaskId&&!session.participantView.taskStarted){
    next=startTask;
    await advance(next);
   }
   if(mounted())render();
  }catch(error){
   if(mounted())render(error,next);
  }finally{busy=false;}
 }
 const act=(operationKind,payload={})=>()=>run({operationKind,payload});
 function render(error,retry){
  const view=session.participantView,current=view.path.at(-1),parent=view.path.at(-2);
  const complete=!view.activeTaskId;
  const card=element('section','',{class:'r2-preview-card'+(complete?' r2-preview-complete':'')});
  const heading=element('h1',complete?'Preview complete':view.prompt,{tabindex:'-1'});
  card.append(heading);
  document.title=complete?'Twiggle — Preview complete':'Twiggle — Tree test preview';
  if(error){
   card.append(element('p',error.message,{class:'r2-preview-error',role:'alert'}),button('Retry preview action','tree-preview-retry',()=>run(retry),'primary'));
  }else if(complete){
   card.append(element('p','Your response was not recorded in preview.'),button('Return to instructions','tree-preview-return',exit,'primary'));
  }else{
   appendPreviewPath(card,view,current,act);
   appendPreviewBranches(card,view,current,act);
   const actions=element('div','',{class:'r2-preview-actions'});
   if(current?.selectable)actions.append(button('Confirm choice','tree-select',act('destination-selected',{occurrenceId:current.occurrenceId}),'primary'));
   if(current)actions.append(button('Back','tree-back',act('ancestor-return',{occurrenceId:parent?.occurrenceId??null})));
   actions.append(button('Skip task','tree-give-up',act('give-up')));
   card.append(actions);
  }
  stage.replaceChildren(card);
  (error?card.querySelector('button'):heading).focus();
 }
 try{
  await read();
  if(!mounted())return;
  if(session.participantView.activeTaskId&&!session.participantView.taskStarted)await run(startTask);
  else render();
 }catch(error){
  if(mounted())stage.replaceChildren(element('p',error.message,{role:'alert',class:'r2-preview-error'}));
 }
}
