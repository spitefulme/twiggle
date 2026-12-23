// Rehearsal requests deliberately bypass durable mutation receipts and capabilities.
export async function rehearsalRequest(studyId,data){
 const csrf=document.cookie.split('; ').find(part=>part.startsWith('csrftoken='))?.split('=')[1]??document.querySelector('[name=csrfmiddlewaretoken]')?.value??'';
 const response=await fetch('/api/v1/studies/'+encodeURIComponent(studyId)+'/rehearsal',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRFToken':csrf},body:JSON.stringify(data),signal:AbortSignal.timeout(10000)});
 const result=await response.json();
 if(!response.ok)throw Object.assign(new Error(result.title??'Preview unavailable'),{problem:result});
 if(result.previewMode!==true||typeof result.packet!=='string'||!Number.isSafeInteger(result.revision)||!result.participantView)throw new Error('Preview could not be verified. Your draft is unchanged.');
 return result;
}
