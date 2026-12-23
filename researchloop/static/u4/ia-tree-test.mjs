import {element} from '../u1/api.mjs';
import {validateLabel} from '../u2/unicode.mjs';
import {resultsId} from './results-navigation.mjs';

const button = (label, css, type='button') => element('button',label,{type,class:css});
const noun = (count, word) => count+' '+word+(count===1?'':'s');
export function iaTreeCounts(topology) {
  return noun(topology.occurrences.length,'item');
}
function storageRead(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}
function storageWrite(key, value) {
  try { if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key); }
  catch { /* This editor can still retry in memory. */ }
}
const fitTitle = (value,suffix) => [...value.trim()].slice(0,120-[...suffix].length).join('').trimEnd()+suffix;
const titleValid = value => typeof value==='string'&&[...value].length<=120&&validateLabel(value).valid;

function nameError(value){
  if(!value)return 'Enter a study name.';
  if([...value].length>120)return 'Use 120 characters or fewer.';
  return 'Remove unsupported formatting characters from the study name.';
}

function recoveryCopy(status,problem){
  if(status===409)return ['The IA changed since you opened this',
    'A newer version was saved. Review it before trying again. Nothing was copied.','Review changes'];
  if(status===422)return ['This structure can’t be copied yet',
    'Fix the structure in IA. Nothing is shortened or dropped.','Fix in IA'];
  const detail=problem.uncertain?
    'Workspace access changed. Ask an admin for access. We still can’t confirm the earlier request; your name is kept.':
    'Workspace access changed. Ask an admin for access. No draft was made; your name is kept.';
  return ['You can’t create studies here now',detail,'Back to IA'];
}

export function iaTreeTestAction({candidate,studyTitle,actor,checked,current,needsSave,prepare,save,openTree,review,fix}) {
  const key = 'twiggle:ia-tree-test:'+JSON.stringify([actor,candidate().candidateIaId]);
  const retained = storageRead(key);
  let name = titleValid(retained?.name)?retained.name:fitTitle(studyTitle,' IA · tree test');
  let attempt = retained?.attempt;
  if(!attempt||!resultsId(attempt.key)||!titleValid(attempt.data?.title)||!Number.isSafeInteger(attempt.data?.revision))attempt=null;
  let staleRevision = retained?.staleRevision===candidate().revision?retained.staleRevision:null;
  let issue=null, dialog=null, busy=false;
  const title = element('h2','',{class:'ia-copy-entry-title',id:'ia-copy-entry-title'});
  const provenance=element('p','',{class:'ia-copy-entry-meta'});
  const launch=button('Create tree test','ia-copy-launch');
  launch.dataset.testid='ia-create-tree-test';
  launch.setAttribute('aria-haspopup','dialog');
  const root=element('section','',{class:'ia-copy-entry','aria-labelledby':title.id});
  const description=element('div','',{class:'ia-copy-entry-description'});
  description.append(element('p','Next step',{class:'ia-copy-eyebrow'}),title,element('p',
    'Creates a separate tree-test draft from the saved IA. It appears in Studies. This card sort and its IA stay unchanged.'),provenance);
  root.append(description,launch);
  function persist(){storageWrite(key,{name,attempt,staleRevision});}
  const owns = () => root.isConnected&&current();
  const counts=()=>iaTreeCounts(candidate().editableTopology);
  function sync(){
    const level=candidate().startingLevel;
    provenance.textContent='Source · '+studyTitle+' IA'+(level?' from Level '+level:'')+' · '+counts()+' in the tree · Saved';
  }
  function close(focus=true){
    const node=dialog;dialog=null;
    if(node?.open){node.close();}
    node?.remove();
    if(focus&&owns())launch.focus({preventScroll:true});
  }
  function header(text,detail){
    const heading=element('h2',text,{id:'ia-copy-title',tabindex:'-1'});
    const intro=element('header');intro.append(heading,element('p',detail,{class:'ia-copy-detail'}));return {intro,heading};
  }
  function controls(primary,secondary){
    const actions=element('div','',{class:'ia-copy-actions'});
    actions.append(secondary,primary);return actions;
  }
  function put(children){
    dialog.replaceChildren(...children);
    if(!dialog.open)dialog.showModal();
  }
  function saveFirst(note=''){
    const {intro,heading}=header('Save your change first?',
      'The tree test copies the saved structure. Save your changes before naming the new draft.');
    const status=element('p',note,{role:'status',class:'ia-copy-progress',tabindex:'-1'});
    // Insert/update an already mounted live region when the request starts.
    const go=button('Save and continue','primary'),cancel=button('Cancel','secondary');
    go.onclick=async()=>{
      if(busy||!owns())return;
      busy=go.disabled=cancel.disabled=true; status.textContent='Saving changes…';status.focus({preventScroll:true});
      let saved=false;
      try { saved=await save(); }
      catch { /* The save remains unconfirmed; do not open naming. */ }
      finally { busy=false; }
      if(!owns()||!dialog)return;
      if(saved&&!needsSave()){sync();confirm();return;}
      const error=saved?'Finish saving your remaining changes before continuing.':
        'Your changes haven’t been confirmed saved. Try saving again, or return to the IA to review them.';
      saveFirst(error);
    };
    cancel.onclick=()=>close();
    put([intro,element('p','Cancel keeps your unsaved changes. No study is created.'),status,controls(go,cancel)]);
    (note?status:heading).focus({preventScroll:true});
  }
  function beginCopy(input,status){
    const value=input.value.trim();
    if(!titleValid(value)){
      input.setAttribute('aria-invalid','true');input.focus();
      status.textContent=nameError(value);
      return false;
    }
    if(needsSave()){saveFirst();return false;}
    name=value;
    attempt={key:crypto.randomUUID(),data:{title:value,revision:candidate().revision}};
    persist();
    return true;
  }
  function handleCopyFailure(error,retry){
    if(!owns()||!dialog){busy=false;return;}
    const problem=error.problem;
    if([401,403,404,409,410,422].includes(problem?.status)){
      if(problem.status===409)staleRevision=candidate().revision;
      const access=[401,403,404,410].includes(problem.status);
      // Losing access during a replay doesn't settle the first request.
      issue=access?{...problem,status:403,uncertain:retry}:problem;
      if(!(access&&retry))attempt=null;
      persist();
    }
    busy=false;delete dialog.dataset.iaCopyBusy;
    if(issue)recover(issue);else confirm();
  }
  function confirm(){
    const retry=Boolean(attempt);
    const {intro,heading}=header(retry?'We couldn’t confirm your tree test':'Create a tree test',retry?
      'The connection dropped before Twiggle replied. Your draft may already exist.':
      'From '+studyTitle+' IA · '+counts()+' · saved');
    const form=element('form');form.noValidate=true;
    const label=element('label','Study name',{for:'ia-copy-study-name'});
    const input=element('input','',{id:'ia-copy-study-name',type:'text',autocomplete:'off','aria-describedby':'ia-copy-name-help'});
    input.value=retry?attempt.data.title:name;input.readOnly=retry;
    const help=element('p',retry?'Your name is kept. Retrying won’t create a second draft.':
      'Suggested name. You can change it now or later.',{id:'ia-copy-name-help',class:'ia-copy-detail'});
    const info=element('p',retry?'Try again repeats the same request. If the draft was made, we open that one.':
      'This copies your structure into a separate draft. Changes won’t sync.',{class:'ia-copy-info'});
    const description=element('p',retry?'Not now keeps your name. A draft that was made appears once in Studies.':
      'Opens in the tree-test editor with your tree filled in. No tasks are added and nothing is published.');
    const status=element('p','',{role:'status',class:'ia-copy-progress',tabindex:'-1'});
    const cancel=button(retry?'Not now':'Cancel','secondary'),submit=button(retry?'Try again':'Create tree test','primary','submit');
    input.oninput=()=>{name=input.value;input.removeAttribute('aria-invalid');status.textContent='';persist();};
    cancel.onclick=()=>close();
    form.onsubmit=async event=>{
      event.preventDefault();
      if(busy||!owns())return;
      if(!attempt&&!beginCopy(input,status))return;
      busy=input.disabled=cancel.disabled=submit.disabled=true;
      dialog.dataset.iaCopyBusy='';
      submit.textContent='Creating…';
      status.textContent='Creating your tree test draft from the saved IA…';status.focus({preventScroll:true});
      let reply;
      try {
        ({result:reply}=await checked('/candidate-ias/'+encodeURIComponent(candidate().candidateIaId)+'/tree-test',
          {method:'POST',key:attempt.key,data:attempt.data}));
        if(!resultsId(reply?.studyId))throw new Error('Invalid tree test acknowledgement');
      } catch(error){
        handleCopyFailure(error,retry);
        return;
      }
      busy=false;attempt=null;storageWrite(key,null);
      if(!owns()||!dialog)return;
      close(false);openTree(reply.studyId);
    };
    form.append(label,input,help,info,description,status,controls(submit,cancel));
    put([intro,form]);
    (retry?heading:input).focus({preventScroll:true});
  }
  function recover(problem){
    const status=problem.status;
    const [text,detail,action]=recoveryCopy(status,problem);
    const {intro,heading}=header(text,detail);
    const feedback=element('div','',{class:'ia-copy-problems'});
    if(status===422)feedback.append(...fix(problem,false).map(text=>element('p',text)));
    const progress=element('p','',{role:'status',class:'ia-copy-progress',tabindex:'-1'});
    const go=button(action,'primary');
    go.onclick=async()=>{
      if(busy||!owns())return;
      if(status===409){
        busy=go.disabled=true;progress.textContent='Loading the latest saved IA…';progress.focus({preventScroll:true});
        try{
          await review(candidate().revision);
          staleRevision=null;persist();close(false);
        }catch{
          if(owns()&&dialog){progress.textContent='Couldn’t load the latest saved IA. Try reviewing changes again.';go.disabled=false;}
        }finally{busy=false;}
      }else{
        issue=null;close();
        if(status===422)fix(problem,true);
      }
    };
    put([intro,feedback,progress,go]);heading.focus({preventScroll:true});
  }
  launch.onclick=()=>{
    if(!owns()||busy||dialog||!prepare())return;
    dialog=element('dialog','',{class:'ia-copy-dialog','aria-labelledby':'ia-copy-title'});
    dialog.addEventListener('cancel',event=>{event.preventDefault();event.stopPropagation();if(!busy)close();});
    dialog.addEventListener('close',()=>{if(dialog===eventDialog&&!eventDialog.open)close();});
    const eventDialog=dialog;
    root.append(dialog);
    if(attempt)confirm();
    else if(staleRevision!==null)recover(issue??{status:409});
    else if(needsSave())saveFirst();
    else confirm();
  };
  title.append(element('span','Test whether people can find things in this structure',{class:'ia-copy-wide'}),
    element('span','Test this structure',{class:'ia-copy-narrow'}));
  sync();
  return {root,sync,busy:()=>busy};
}
