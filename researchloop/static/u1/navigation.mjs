// Only researcher screens may be authentication return targets.
const screen=/^\/studies\/([A-Za-z0-9_-]+)\/(basics|content|rules|preview|publish|results)\/$/;
export function researcherRoute(value,origin=window.location.origin){
 try{
  if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//')||/[\\%\x00-\x20]/.test(value.split('?')[0]))return null;
  const url=new URL(value,origin);if(url.origin!==origin||url.hash)return null;
  if(['/','/studies/','/studies/new/','/sign-in/'].includes(url.pathname))return {path:url.pathname,search:url.search};
  const match=url.pathname.match(screen);return match?{path:url.pathname,search:url.search,studyId:match[1],step:match[2],version:url.searchParams.get('version')}:null;
 }catch{return null;}
}
export function returnTarget(value){const route=researcherRoute(value);return route&&route.path!=='/sign-in/'?(route.path==='/'?'/studies/':route.path+route.search):'/studies/';}
export function studyPath(id,step,version,search=''){
 const root='/studies/'+encodeURIComponent(id)+'/';
 if(step==='instructions')return root+'rules/?section=instructions';
 const path=root+step+'/';
 if(step!=='results')return path;
 let query=new URLSearchParams(search);
 // Changing versions must not carry another version's task, job or candidate.
 if(query.has('version')&&query.get('version')!==(version??''))query=new URLSearchParams();
 // Deleting from the live URLSearchParams iterator can skip the next key.
 for(const key of new Set(query.keys())){
  if(!['version','view','task','candidate','job','presentation','ia','sourceAnalysis'].includes(key))query.delete(key);
 }
 if(!query.has('candidate'))query.delete('sourceAnalysis');
 if(version)query.set('version',version);else query.delete('version');
 return path+(query.size?'?'+query.toString():'');
}
export function writeLocation(path,{replace=false}={}){
 if(window.location.pathname+window.location.search===path)return false;
 window.history[replace?'replaceState':'pushState'](null,'',path);return true;
}