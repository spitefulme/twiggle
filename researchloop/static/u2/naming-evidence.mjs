import {element} from '../u1/api.mjs';

// Scope and progress checks for bounded original wording. No participant IDs.
const requireValue=value=>{if(!value){throw new Error('Unrecognized naming evidence');}};
const identityKeys=['studyId','versionId','jobId','cohortId','analysisId'];
const sourceKeys=['frozenRevisionId','evidenceRevision','annotationRevision','metric'];
const linkageKeys=[...identityKeys,...sourceKeys,'denominator','cohortFingerprint'];
const counts=['distinctNameCount','matchedResponseCount'];
const keysMatch=(value,keys)=>value&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const nonnegative=value=>Number.isSafeInteger(value)&&value>=0;
const precedes=(a,b)=>a.count>b.count||(a.count===b.count&&a.label<b.label);
const MAX_NAMES=1000; // Published-version participant-session cap.

function validateScope(value,scope,source,fields){
 requireValue(keysMatch(value,[...linkageKeys,...fields]));
 requireValue(identityKeys.every(key=>value[key]===scope[key]));
 requireValue(sourceKeys.every(key=>value[key]===source[key]));
 requireValue(value.denominator===source.counts.included&&nonnegative(value.denominator));
 requireValue(typeof value.cohortFingerprint==='string'&&/^[0-9a-f]{64}$/.test(value.cohortFingerprint)&&value.cohortFingerprint===source.cohortFingerprint);
}
function validateEntries(names,limit,respondents){
 requireValue(Array.isArray(names)&&names.length<=limit);
 const labels=new Set();let sum=0,last=null;
 for(const name of names){
  requireValue(keysMatch(name,['label','count'])&&typeof name.label==='string'&&name.label.length>0&&!labels.has(name.label));
  requireValue(nonnegative(name.count)&&name.count>0&&name.count<=respondents&&(!last||precedes(last,name)));
  labels.add(name.label);sum+=name.count;last=name;
 }
 return sum;
}
export function validateNamingEvidence(value,scope,source,branches){
 validateScope(value,scope,source,['branches']);
 requireValue(Array.isArray(value.branches)&&value.branches.length===branches.size);
 const result=new Map();
 for(const branch of value.branches){
  requireValue(keysMatch(branch,['branchId','names',...counts])&&branches.has(branch.branchId)&&!result.has(branch.branchId));
  const {distinctNameCount:totalNames,matchedResponseCount:respondents,names}=branch;
  requireValue(nonnegative(respondents)&&respondents<=value.denominator&&nonnegative(totalNames)&&totalNames<=MAX_NAMES&&!!totalNames===!!respondents);
  const sum=validateEntries(names,Math.min(8,totalNames),respondents);
  requireValue(names.length<totalNames||respondents<=sum);
  result.set(branch.branchId,{entries:structuredClone(names),respondents,totalNames});
 }
 return result;
}
export function validateNamingPage(value,scope,source,branchId,summary,offset){
 validateScope(value,scope,source,['branchId','offset','nextOffset','names',...counts]);
 requireValue(value.branchId===branchId&&value.offset===offset&&value.distinctNameCount===summary.totalNames&&value.matchedResponseCount===summary.respondents);
 validateEntries(value.names,16,summary.respondents);
 const end=offset+value.names.length;
 requireValue(end>offset&&end<=summary.totalNames&&value.nextOffset===(end<summary.totalNames?end:null));
 return {entries:value.names,nextOffset:value.nextOffset};
}
const digest=async label=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(label))),byte=>byte.toString(16).padStart(2,'0')).join('');
const votes=entries=>entries.reduce((sum,item)=>sum+item.count,0);

// One live surface, one page resident. Only fixed-length hashes and the last
// rank cross pages; closing the surface aborts late work and discards the cursor.
export function namingPager(summary,load){
 const initial=summary.entries;
 let offset=initial.length,last=initial.at(-1),seen=null,sum=votes(initial),pending=null;
 async function next(){
  if(pending||offset===null||offset>=summary.totalNames){return null;}
  const abort=new AbortController();pending=abort;
  try{
   const page=await load(offset,abort.signal);
   if(abort.signal.aborted){return null;}
   requireValue(page.entries.length>0&&(!last||precedes(last,page.entries[0])));
   const [prefix,hashes]=await Promise.all([seen??Promise.all(initial.map(item=>digest(item.label))).then(rows=>new Set(rows)),Promise.all(page.entries.map(item=>digest(item.label)))]);
   if(abort.signal.aborted){return null;}
   const updated=new Set([...prefix,...hashes]),total=sum+votes(page.entries);
   requireValue(updated.size===prefix.size+hashes.length);
   requireValue(page.nextOffset!==null||summary.respondents<=total);
   seen=updated;sum=total;last=page.entries.at(-1);offset=page.nextOffset;
   return page;
  }finally{if(pending===abort){pending=null;}}
 }
 function reset(){pending?.abort();pending=null;offset=initial.length;last=initial.at(-1);seen=null;sum=votes(initial);}
 return {next,reset};
}

export function namingPageControls(summary,load,onPage){
 const pager=namingPager(summary,load),total=summary.totalNames;
 const first=element('button','Back to start',{type:'button',class:'secondary','data-testid':'branch-names-first'});
 const next=element('button','Next names',{type:'button',class:'secondary','data-testid':'branch-names-next'});
 const status=element('p','',{role:'status'}),root=element('div','',{class:'branch-names-pagination'});
 root.append(status,first,next);
 let offset=0,epoch=0,busy=false;
 function paint(length,more){
  status.textContent=length?`Names ${offset+1}–${offset+length} of ${total}`:`${total} participant names. Load to see the verbatim wording.`;
  first.hidden=offset===0;next.hidden=!more;next.textContent=length?'Next names':'Load names';
 }
 first.onclick=()=>{
  epoch++;busy=false;pager.reset();next.removeAttribute('aria-disabled');offset=0;
  onPage(summary.entries);paint(summary.entries.length,true);next.focus({preventScroll:true});
 };
 next.onclick=async()=>{
  if(busy){return;}
  const ticket=++epoch;busy=true;next.setAttribute('aria-disabled','true');status.textContent='Loading more participant names…';
  try{
   const page=await pager.next();
   if(!page||ticket!==epoch||!root.isConnected){return;}
   const end=page.nextOffset??total;
   offset=end-page.entries.length;onPage(page.entries);
   const restore=page.nextOffset===null&&document.activeElement===next;
   paint(page.entries.length,page.nextOffset!==null);
   if(restore){
    status.tabIndex=-1;
    (first.hidden?status:first).focus({preventScroll:true});
   }
  }catch{
   if(ticket===epoch&&root.isConnected){status.textContent='Couldn’t load more participant names. Retry this page.';next.textContent='Retry names';}
  }finally{if(ticket===epoch){busy=false;next.removeAttribute('aria-disabled');}}
 };
 paint(summary.entries.length,true);
 return {root,dispose:()=>{epoch++;pager.reset();}};
}