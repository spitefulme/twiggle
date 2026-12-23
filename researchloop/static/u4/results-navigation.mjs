// Query-only Results navigation. No mutations are initiated by this module.
export const resultsId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
export function resultsLocation(versionId) {
 const query=new URL(window.location.href).searchParams;
 for(const key of ['version','view','job','task','candidate','sourceAnalysis'])if(query.getAll(key).length>1)throw new Error('Ambiguous result identity');
 if(query.has('version')&&query.get('version')!==versionId)throw new Error('Unexpected result version');
 const view=query.get('view')??'overview';
 if(!['overview','raw'].includes(view))throw new Error('Unknown results view');
 const result={view};
 for(const key of ['job','task','candidate']){const value=query.get(key);if(value!==null&&!resultsId(value))throw new Error('Invalid result '+key);result[key]=value;}
 if(query.has('sourceAnalysis')&&(!result.candidate||!resultsId(query.get('sourceAnalysis'))))throw new Error('Invalid IA source analysis');
 return result;
}
export function resultsURL(values,{replace=false}={}) {
 const url=new URL(window.location.href);
 for(const [key,value] of Object.entries(values)){if(value===null||value===undefined||value==='')url.searchParams.delete(key);else url.searchParams.set(key,value);}
 if(!url.searchParams.has('candidate'))url.searchParams.delete('sourceAnalysis');
 if(url.href!==window.location.href){window.history[replace?'replaceState':'pushState'](window.history.state,'',url);window.dispatchEvent(new window.CustomEvent('twiggle:results-change'));}
}
export function resultsMayLeave(){return window.dispatchEvent(new window.CustomEvent('twiggle:before-results-leave',{cancelable:true}));}
export function resultsLifecycle(root,current,{pop=()=>{},change=()=>{},pending=()=>false,dirty=()=>false,discard=()=>{}}={}) {
 const owner=window;let connected=root.isConnected;
 const active=()=>root.isConnected&&current();
 const leave=event=>{if(!active())return;if(pending()){event.preventDefault();return;}if(dirty()){if(!owner.confirm('Discard unsaved candidate changes and leave this view?'))event.preventDefault();else discard();}};
 const unload=event=>{if(active()&&(pending()||dirty())){event.preventDefault();event.returnValue='';}};
 const restore=()=>{if(active())Promise.resolve(pop()).catch(()=>{});};
 const changed=()=>{if(active())Promise.resolve(change()).catch(()=>{});};
 owner.addEventListener('twiggle:before-results-leave',leave);owner.addEventListener('beforeunload',unload);owner.addEventListener('twiggle:results-pop',restore);owner.addEventListener('twiggle:results-change',changed);
 const observer=new owner.MutationObserver(()=>{if(root.isConnected)connected=true;else if(connected)dispose();});observer.observe(document,{childList:true,subtree:true});
 function dispose(){observer.disconnect();owner.removeEventListener('twiggle:before-results-leave',leave);owner.removeEventListener('beforeunload',unload);owner.removeEventListener('twiggle:results-pop',restore);owner.removeEventListener('twiggle:results-change',changed);}
 return dispose;
}
