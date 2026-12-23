import {element} from './api.mjs';
import {rehearsalRequest} from './preview-request.mjs';
import {treePreviewStart} from '../u3/author.mjs';

export function studyPreview({studyId,method,definition,savedDraft,dirty,button,returnToEditor,returnToInstructions=returnToEditor,reviewContent,reviewRules}){
 if(!document.getElementById('preview-styles'))document.head.append(element('link','',{id:'preview-styles',rel:'stylesheet',href:'/static/u1/preview.css'}));
 const treeR2=method==='tree-test-v2';
 if(treeR2&&!document.getElementById('tree-preview-r2-styles'))document.head.append(element('link','',{id:'tree-preview-r2-styles',rel:'stylesheet',href:'/static/u3/tree-preview-r2.css'}));
 const snapshot=structuredClone(definition),area=element('section','',{id:'preview-content'});
 area.append(element('h2','Try the complete participant study'),element('p','Preview mode · Nothing you do here is recorded in responses or results. No study is published.',{class:'help-panel'}),element('p',dirty?'Uses your current unsaved edits. Your draft stays unsaved.':'Uses your current draft. Your published versions stay unchanged.'));
 const controls=element('div','',{class:'task-actions preview-controls'}),host=element('div','',{class:'preview-frame-host'});let generation=0,running=false;
 const owns=()=>area.isConnected&&document.body.dataset.view==='editor'&&document.body.dataset.step==='preview';
 controls.append(element('strong','Preview mode · Not recorded',{class:'preview-toolbar-label'}));
 const start=button('Retry preview','preview-start',async()=>launch(),'primary');
 const restart=button('Restart preview','preview-restart',async()=>launch());restart.hidden=true;
 controls.append(start,restart,button('Return to editor','preview-return',returnToEditor),button(treeR2?'Review tree':'Review content','preview-content',reviewContent),button(treeR2?'Review tasks':'Review instructions & tasks','preview-rules',reviewRules));
 area.append(controls,host);
 const overlay=element('dialog','',{class:treeR2?'preview-overlay tree-preview-r2-overlay':'preview-overlay','aria-label':'Participant preview'});
 const leave=treeR2?returnToInstructions:returnToEditor;
 overlay.addEventListener('cancel',event=>{event.preventDefault();leave();});
 async function launch(){
  if(running)return;running=true;start.disabled=restart.disabled=true;const request=++generation;
  try{
   const session=await rehearsalRequest(studyId,treeR2?treePreviewStart(snapshot,savedDraft):{action:'start',content:snapshot});
   if(request!==generation||!owns())return;
   const frame=element('iframe','',{title:'Participant preview',src:treeR2?'/study-preview/?surface=tree-r2':'/study-preview/'});
   frame.className='preview-participant-frame';
   area.classList.add('preview-running');
   if(!overlay.open){overlay.append(controls,host);area.append(overlay);overlay.showModal();}
   // A frame can only receive its own detached snapshot; never arbitrary messages.
   const abort=new AbortController();
   const observer=new MutationObserver(()=>{if(!frame.isConnected){abort.abort();observer.disconnect();}});
   window.addEventListener('message',event=>{
    if(!frame.isConnected||event.source!==frame.contentWindow||event.origin!==window.location.origin)return;
    if(event.data?.kind==='twiggle:preview-ready')frame.contentWindow.postMessage({kind:'twiggle:preview-init',studyId,session},window.location.origin);
    if(treeR2&&owns()&&event.data?.kind==='twiggle:preview-return-to-instructions')leave();
   },{signal:abort.signal});
   host.replaceChildren(frame);observer.observe(document.body,{childList:true,subtree:true});
   start.hidden=true;restart.hidden=false;
  }catch(error){if(owns())throw error;}finally{running=false;start.disabled=restart.disabled=false;}
 }
 queueMicrotask(()=>{if(owns())start.click();});
 return area;
}
