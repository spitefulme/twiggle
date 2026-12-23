import {api as liveApi} from './api.mjs';
import {rehearsalRequest} from './preview-request.mjs';
export const previewMode=window.location.pathname==='/study-preview/';
// A frame-local store retains view geometry across renders, never across previews.
const layoutValues=new Map();
export const previewLayoutStorage=Object.freeze({getItem:key=>layoutValues.get(key)??null,setItem:(key,value)=>layoutValues.set(key,String(value)),removeItem:key=>layoutValues.delete(key)});
let session,studyId;
const boot=previewMode?new Promise((resolve,reject)=>{
 if(window.parent===window){reject(new Error('Open Preview from the study editor.'));return;}
 const timeout=setTimeout(()=>{window.removeEventListener('message',receive);reject(new Error('Preview did not load. Return to the editor and restart.'));},10000);
 function receive(event){
  if(event.source!==window.parent||event.origin!==window.location.origin||event.data?.kind!=='twiggle:preview-init'||session)return;
  const data=event.data;if(data.session?.previewMode!==true||typeof data.studyId!=='string')return;
  session=structuredClone(data.session);studyId=data.studyId;clearTimeout(timeout);window.removeEventListener('message',receive);resolve();
 }
 window.addEventListener('message',receive);window.parent.postMessage({kind:'twiggle:preview-ready'},window.location.origin);
}):null;
// Only the existing participant engine calls this adapter. Never forward a
// rehearsal participant/recruit capability path to the real API.
export async function participantApi(path,options={}){
 if(!previewMode)return liveApi(path,options);
 await boot;
 if(options.method===undefined||options.method==='GET'){
  if(!/^\/participant\/[^/]*(?:\/tree-v2)?$/.test(path))throw new Error('Unsupported preview read');
  return structuredClone(session);
 }
 const action=path.endsWith('/submit')?'submit':path.endsWith('/operations')||path.endsWith('/tree-v2/events')?'operate':null;
 if(!action)throw new Error('Unsupported preview action');
 const updated=await rehearsalRequest(studyId,{action,packet:session.packet,data:options.data});
 session=updated;
 return action==='submit'?{terminalState:'submitted',previewMode:true}:{sequence:updated.revision,revision:updated.revision,saveState:'saved',previewMode:true};
}
