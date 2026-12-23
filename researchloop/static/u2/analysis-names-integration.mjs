import {element} from '../u1/api.mjs';
import {analysisNames,localNamingDenial,nameExchange} from './analysis-names.mjs';
const denied=error=>[401,403,404,410,423].includes(error.problem?.status)||['COHORT_STALE','SUPPRESSED','SOURCE_REVOKED','ERASURE_PENDING','ANALYSIS_FENCED','ANALYSIS_ERASURE_PENDING','GOVERNANCE_UNAVAILABLE'].includes(error.problem?.code);
function securityFailure(error,namingGet,request){
 if(request?.signal?.aborted){return false;}
 if(denied(error)){return true;}
 const status=error.problem?.status;
 if(namingGet&&!error.problem?.code&&status>=400){return true;}
 return status===409&&request?.method!=='PATCH'&&!(namingGet&&localNamingDenial(error));
}

// One actual captured card analysis. No API/model mutation or latest-job lookup.
export function bindAnalysisNames({owner,studyId,result,jobId,isCurrent,reauthorize}){
 
if(!document.querySelector('link[data-analysis-names-style]')){
document.head.append(element('link','',{rel:'stylesheet',href:'/static/u2/analysis-names.css','data-analysis-names-style':'true'}));
}

 const root=element('div','',{class:'analysis-name-integration'}),status=element('p','Loading participant names…',{role:'status'}),retry=element('button','Retry participant names',{type:'button',class:'secondary'});retry.hidden=true;root.append(status,retry);
 let controller=null,tree=null,disposed=false,generation=0,proofState='loading',refusal=null;
 // Tree-facing participant-name state: proof phase first, then the controller's whole-cohort hydration.
 function presenter(){
  if(!controller){return {state:proofState,total:result.counts.included,lookup:()=>null,retry:()=>{void load();}};}
  const state=controller.evidenceState();
  if(state==='idle'){return {state:proofState,total:result.counts.included,lookup:()=>null,retry:()=>{controller?.loadEvidence();}};}
  return {state,total:controller.analysisCount,lookup:id=>controller.branchNames(id),loadPage:(id,offset,signal)=>controller.loadNamePage(id,offset,signal),retry:()=>{controller?.loadEvidence();}};
 }
 function publishNames(){
if(current()){
  tree?.setObservedNames(presenter());
  const preview=owner.querySelector('[data-testid="ia-preview"]');
  if(preview) preview.dispatchEvent(new owner.ownerDocument.defaultView.Event('ia-names-ready'));
}
}
 const current=()=>!disposed&&root.isConnected&&owner.isConnected&&isCurrent();
 function attachTree(next){
  if(tree!==next){tree?.setObservedNames(null);}
  tree=next;tree?.setObservedNames(presenter());
 }
 function dispose(){
  if(disposed){return;}
  disposed=true;generation++;observer.disconnect();controller?.dispose();controller=null;tree?.setObservedNames(null);root.remove();
 }
 async function authorize(){try{await reauthorize();
if(!current()){
throw new Error('Analysis source changed');
}
}catch(error){dispose();throw error;}}
 async function transport(path,request){try{return await nameExchange(path,request);}catch(error){
const namingGet=path.startsWith('/studies/'+studyId+'/analysis-naming-evidence?');
if(securityFailure(error,namingGet,request)){
   if(denied(error)||error.problem?.status<500){refusal=error;}
   dispose();
}
throw error;}}
 async function load(){
  const ticket=++generation;
if(!current()){
return;
}
retry.hidden=true;proofState='loading';publishNames();
  try{
   await authorize();
if(!current()||ticket!==generation){
return;
}

   const analysisId=result.analysisId;
   
if(typeof analysisId!=='string'){
throw new TypeError('Unexpected captured analysis identity');
}

   controller=analysisNames({scope:{studyId,versionId:result.versionId,jobId,cohortId:result.cohort.cohortId,analysisId},result:{...result,analysisId},isCurrent:current,reauthorize:authorize,onEvidence:publishNames,exchange:transport,aggregateEvidence:true});root.append(controller.root);
   // Tree only consumes the exact, cohort-bound participant aggregate.
   attachTree(tree);status.hidden=true;await controller.loadEvidence();
  }catch(error){
if(current()){
if(denied(error)){dispose();return;}
status.textContent='Participant names unavailable. Retry the authorized source.';retry.hidden=false;proofState='failed';publishNames();}}
 }
 retry.onclick=load;
 const observer=new owner.ownerDocument.defaultView.MutationObserver(()=>{
if(!owner.isConnected||!isCurrent()){
dispose();
}
});observer.observe(owner.ownerDocument,{childList:true,subtree:true});
 return {root,load,attachTree,dispose,initialOutcome:()=>({ready:!disposed&&presenter().state==='ready',refusal}),labelsFor:node=>presenter().lookup(node.nodeId)?.entries?.map(e=>e.label)??[],labelFor:node=>presenter().lookup(node.nodeId)?.entries?.[0]?.label};
}