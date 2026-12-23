import {icon,hydrateIcons} from '../shared/icons.mjs';
function setupFailureHint(request){
 if(request.study)return 'The draft was created. Retry opening it.';
 if(request.uncertain)return 'Your input is retained. Retry to confirm this same draft.';
 return 'Your input is retained.';
}
// Study creation only. Method and title are the complete existing API contract.
export function createStudySetup(root,{create,complete,authorize=()=>true,isCurrent=()=>true,cancel,report=()=>{}}){
 hydrateIcons(root);
 const form=root.querySelector('#create'),title=form.elements.title,radios=[...form.querySelectorAll('[name=method]')];
 const submit=form.querySelector('[type=submit]'),cancelButton=root.querySelector('[data-testid=setup-cancel]');
 const error=root.querySelector('#setup-error'),titleError=root.querySelector('#setup-title-error');
 let pending=false,view=0,active=false,attempt=null;
 const selected=()=>radios.find(radio=>radio.checked);
 function clearTitleError(){title.setCustomValidity('');title.removeAttribute('aria-invalid');titleError.hidden=true;titleError.textContent='';}
 function update(){
  const method=selected()?.value??'card-sort',saved=!!attempt?.study,locked=!!attempt?.uncertain;
  const retryAction=locked?'Retry draft creation':null;
  const action=saved?'Open draft':retryAction;
  const newDraft=method==='card-sort'?'Create draft · add cards':'Create draft · add tree';
  const widePending=saved?'Opening draft…':'Creating draft…';
  const compactPending=saved?'Opening…':'Creating…';
  submit.querySelector('.setup-submit-wide').textContent=pending?widePending:action??newDraft;
  const compact=submit.querySelector('.setup-submit-small');
  compact.textContent=pending?compactPending:action??'Create draft';
  if(!pending)compact.append(icon('chevron-right'));
  form.setAttribute('aria-busy',String(pending));
  for(const input of [title,...radios])input.disabled=pending||locked||saved;
  cancelButton.disabled=pending||locked;submit.disabled=pending;
 }
 function reset(){attempt=null;pending=false;form.reset();clearTitleError();error.hidden=true;error.textContent='';update();}
 title.addEventListener('input',clearTitleError);
 form.addEventListener('change',update);
 // Native radio semantics plus deterministic wrapping across the two creation methods.
 form.addEventListener('keydown',event=>{
  if(event.target.name!=='method'||!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'].includes(event.key))return;
  const available=radios.filter(radio=>!radio.disabled);
  const index=available.indexOf(event.target);if(index<0)return;
  event.preventDefault();const next=available[(index+(['ArrowRight','ArrowDown'].includes(event.key)?1:available.length-1))%available.length];next.checked=true;next.focus();update();
 });
 cancelButton.onclick=()=>{if(!cancelButton.disabled)cancel();};
 root.addEventListener('keydown',event=>{if(event.key==='Escape'&&!cancelButton.disabled&&active){event.preventDefault();cancel();}});
 function beginAttempt(){
  clearTitleError();
  const value=title.value.trim();
  if(!value||[...value].length>120){
   const message=!value?'Enter a study title.':'Use 120 characters or fewer.';
   titleError.textContent=message;titleError.hidden=false;title.setCustomValidity(message);title.setAttribute('aria-invalid','true');title.focus();
   return false;
  }
  const method=selected()?.value;
  if(!['card-sort','tree-test-v2'].includes(method))return false;
  attempt={data:{title:value,method},key:crypto.randomUUID(),uncertain:false,study:null};
  return true;
 }
 function reportFailure(request,cause){
  if(!request.uncertain&&!request.study)attempt=null;
  const hint=setupFailureHint(request);
  const detail=['TypeError','TimeoutError'].includes(cause.name)?'Connection interrupted':cause.message??'Could not create the draft';
  error.textContent=detail.replace(/[.!?]?$/u,'.')+' '+hint;error.hidden=false;
  if(active){error.focus();}
  report(cause);
 }
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(pending||!active)return;
  if(!attempt&&!beginAttempt())return;
  // The operation outlives the view, but only the submitting view can auto-open it.
  const request=attempt,submittedView=view,owns=()=>attempt===request;
  const sameView=()=>owns()&&active&&view===submittedView&&isCurrent();
  error.hidden=true;pending=true;update();
  try{
   if(!request.study){
    const study=await create(request.data,{key:request.key,owns,sameView,markUncertain:value=>{if(owns())request.uncertain=value;}});
    if(!owns())return;
    request.uncertain=false;request.study=study;
   }
   if(sameView()&&await Promise.resolve(authorize(sameView))&&sameView()){
    await complete(request.study);if(owns())reset();
   }
  }catch(cause){
   if(!owns())return;
   reportFailure(request,cause);
  }finally{if(owns()||!attempt){pending=false;update();}}
 });
 return {
  open({preserve=false}={}){
   active=true;if(!pending&&!preserve)reset();
   if(!error.hidden)error.focus();else if(!title.disabled)title.focus();else if(!submit.disabled)submit.focus();
  },
  leave({preserve=false}={}){active=false;view++;if(!preserve)reset();},
  discard({force=false}={}){if(force||!cancelButton.disabled)reset();},
  hasRetained(){return !!attempt||!!title.value||selected()?.value!=='card-sort';},
  hasUnsaved(){return pending||!!attempt?.uncertain||(!attempt?.study&&(!!title.value||selected()?.value!=='card-sort'));},
 };
}
