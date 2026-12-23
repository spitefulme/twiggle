import {icon,setIcon,iconLabel} from '../shared/icons.mjs';
import {element} from './api.mjs';
import {graphemes,validateInstructions} from '../u2/unicode.mjs';

export const instructionTemplates=Object.freeze({
 open:'Group the cards in a way that makes sense to you, then give each group a name. There are no right or wrong answers.',
 closed:'Sort each card into the group where you would expect to find it. There are no right or wrong answers.',
 hybrid:'Sort each card into the group where you would expect to find it. If none fits, create your own group. There are no right or wrong answers.'
});
export const graphemeCount=text=>graphemes(text).length;
// Exact preset recognition only: never trim, normalize, or replace custom text.
// The caller owns edit generation/dirty status when synchronization changes text.
export function synchronizeInstructions(content){
 const text=content.instructionText,next=instructionTemplates[content.mode];
 if(!next||text===next)return false;
 if(text!==''&&text!=='Sort each card.'&&!Object.values(instructionTemplates).includes(text))return false;
 content.instructionText=next;return true;
}
const treeInstructionDefault='Use the menu to find where you would go for each task. Choose the place you would look first. There are no right or wrong answers.';
export function instructionEditor(content,{changed,treeR2=false,button}){
 if(synchronizeInstructions(content))changed();
 const panel=element('section','',{class:'instruction-editor','aria-labelledby':'instruction-heading'}),head=element('div','',{class:'instruction-heading'}),count=element('span','',{class:'instruction-count','data-testid':'instructions-count',id:'instruction-count'});
 head.append(element('h2','Participant instructions',{id:'instruction-heading'}),count);
 const helper=element('p',treeR2?'Shown before the first task. Keep it to the task, not the answer.':'Shown before participants start. Keep it to the task, not the answer. You can use paragraphs and line breaks.',{id:'instruction-helper',class:'muted'});
 const area=element('textarea','',{'aria-label':'Instructions for participants','aria-describedby':'instruction-helper instruction-count instruction-error','data-testid':'instructions-input',id:'instruction-text'});area.value=content.instructionText;
 const error=element('p','',{id:'instruction-error',role:'alert','data-testid':'instructions-error',class:'instruction-error'});
 function update(){const size=graphemeCount(area.value);count.textContent=size.toLocaleString('en-US')+' of 2,000 characters';const unsafe=validateInstructions(area.value).code==='UNSAFE_TEXT';error.textContent=unsafe?'Remove unsupported control characters.':size>2000?'Keep instructions within 2,000 characters.':'';error.hidden=!error.textContent;area.setAttribute('aria-invalid',String(!!error.textContent));area.setCustomValidity(error.textContent);}
 area.oninput=()=>{content.instructionText=area.value;changed();update();};
 panel.append(head,helper,area,error);
 if(treeR2){
  const note=element('p','',{class:'r2-instruction-note muted'});
  const useDefault=button('Use default wording','r2-instructions-default',async()=>{
   if(area.value)return;
   area.value=treeInstructionDefault;area.dispatchEvent(new Event('input',{bubbles:true}));area.focus();
  },'text-button');
  const updateNote=()=>{useDefault.hidden=!!area.value;note.hidden=area.value!==treeInstructionDefault;note.textContent='Default wording for tree tests. Edit it to suit your study.';};
  area.addEventListener('input',updateNote);
  panel.append(note,useDefault);updateNote();
 }
 update();return panel;
}

// Settings is a transaction over the working copy: selection never mutates it.
export function sortSettings(content,{apply,button,trigger}){
 const dialog=element('dialog','',{class:'sort-settings','aria-labelledby':'sort-settings-title','data-testid':'sort-settings-dialog'});
 const top=element('div','',{class:'settings-title'});
 top.append(element('h2','Sort mode',{id:'sort-settings-title'}),iconLabel(button('','settings-close',async()=>dialog.close(),'settings-close'),'x','Close settings'));
 dialog.append(top,element('p','Choose how participants group cards. New studies start as Open.',{class:'settings-intro'}));
 const choices=element('fieldset');choices.append(element('legend','Card sort mode',{class:'sr-only'}));
 for(const [value,title,description] of [['open','Open','Participants create and name every group.'],['closed','Closed','Participants sort only into your fixed groups.'],['hybrid','Hybrid','Your fixed groups, plus participants’ own groups and subgroups.']]){
  const label=element('label','',{class:'mode-choice'}),radio=element('input','',{type:'radio',name:'sort-mode',value,'data-testid':'mode-'+value}),copy=element('span'),heading=element('strong',title);
  radio.checked=value===content.mode;if(value==='open')heading.append(element('span','Default',{class:'default-badge'}));
  copy.append(heading,element('span',description,{class:'mode-description'}));label.append(radio,copy);choices.append(label);
 }
 dialog.append(choices,element('p','Custom instructions are kept when you change mode; default instructions follow the mode. Switching to Open asks before removing fixed draft groups.',{class:'settings-note'}));const privacy=element('details','',{class:'settings-privacy'});privacy.append(element('summary','Data handling notice'),element('p','Operational erasure and post-erasure recovery are unavailable in this installation. Read the installation limitations before collecting participant data.'));dialog.append(privacy);
 function commit(mode){dialog.close();apply(mode);}
 function confirmOpen(){
  const confirmation=element('dialog','',{class:'editor-sheet mode-confirmation','aria-label':'Change card sort mode'});
  confirmation.append(element('h2','Remove fixed draft groups?'),element('p','Open sorts have no fixed groups. Cards and published versions remain unchanged.'));
  const actions=element('div','',{class:'dialog-actions'});
  actions.append(button('Cancel','mode-cancel',async()=>confirmation.close()),button('Remove fixed draft groups and use open','mode-confirm',async()=>{confirmation.close();commit('open');},'danger'));
  confirmation.append(actions);document.body.append(confirmation);confirmation.onclose=()=>{confirmation.remove();dialog.querySelector('[value=open]')?.focus();};confirmation.showModal();
 }
 const actions=element('div','',{class:'dialog-actions'});
 actions.append(button('Cancel','settings-cancel',async()=>dialog.close()),button('Apply','settings-apply',async()=>{const mode=choices.querySelector('input:checked').value;if(mode==='open'&&content.mode!=='open'&&content.fixedGroups.length)confirmOpen();else commit(mode);},'primary'));
 dialog.append(actions);document.body.append(dialog);dialog.onclose=()=>{dialog.remove();trigger?.focus();};dialog.showModal();dialog.querySelector('input:checked').focus();return dialog;
}

// The single researcher sequence, shared by desktop, phone and the router.
// Preview is a separate non-recorded action, never a numbered stage.
export function studySteps(method){return method==='tree-test-v2'?[['content','Tree'],['rules','Tasks'],['instructions','Instructions'],['publish','Publish'],['results','Results']]:[['content',method==='card-sort'?'Cards':'Content'],['rules','Instructions'],['publish','Publish'],['results','Results'],...(method==='card-sort'?[['ia','IA']]:[])];}
function stepNavigation({steps,step,completed,navigate,button}){
 const nav=element('nav','',{class:'card-header-steps','aria-label':'Study steps'});
 for(const [index,[id,label]] of steps.entries()){
  const control=button('','card-step-'+id,async()=>navigate(id),'card-step'),number=element('span',String(index+1),{class:'step-number','aria-hidden':'true'});
  if(completed.includes(id)&&id!==step){number.dataset.complete='true';setIcon(number,'check');}
  control.append(number,element('span',label));
  if(id===step){control.setAttribute('aria-current','step');}
  nav.append(control);
 }
 return nav;
}
export function cardHeader({draft,step,dirty,content,navigate,studies,settings,button,steps=studySteps(draft.method),treeR2=false,completed=[]}){
 const header=document.querySelector('.brand-header');
 const status=document.querySelector('#status');if(status)header.append(status);
 header.querySelector('.card-header-identity')?.remove();header.querySelector('.card-header-steps')?.remove();header.querySelector('[data-testid=header-settings]')?.remove();
 const identity=element('div','',{class:'card-header-identity'}),back=button('','card-studies-back',studies,'text-button');back.setAttribute('aria-label','Home: Studies');back.title='Studies';setIcon(back,treeR2?'chevron-left':'home',{size:24});
 const copy=element('div');copy.append(element('span',draft.title,{class:'card-study-title'}));if(status)copy.append(status);identity.append(back,copy);
 const nav=stepNavigation({steps,step,completed,navigate,button});

 const preview=document.querySelector('#header-preview'),entry=button('','header-settings',settings,'secondary');entry.setAttribute('aria-label','Settings');entry.title='Study settings';entry.textContent='';setIcon(entry,'settings',{size:24});header.querySelector('.brand').after(identity,nav);preview.before(entry);
 // A compact phone progress line is navigable; no persistent Content dropdown.
 const context=document.querySelector('#step-context'),progress=button(step==='preview'?'PREVIEW':'STEP '+(Math.max(0,steps.findIndex(s=>s[0]===step))+1)+' OF '+steps.length,'phone-step-navigation',async()=>{
  const sheet=element('dialog','',{class:'editor-sheet phone-steps','aria-label':'Study steps','data-testid':'phone-steps-dialog'});
  sheet.append(element('h2','Study steps'));
  for(const [id,label] of steps){const action=button(label,'phone-step-'+id,async()=>{sheet.close();navigate(id);},'secondary');if(id===step)action.setAttribute('aria-current','step');sheet.append(action);}
  sheet.append(button('Close','phone-steps-close',async()=>sheet.close()));document.body.append(sheet);sheet.onclose=()=>{sheet.remove();progress.focus();};sheet.showModal();
 },'phone-step-navigation');progress.setAttribute('aria-label','Study steps: '+(steps.find(s=>s[0]===step)?.[1]??(step==='results'?'Results':step)));progress.dataset.stepName=steps.find(s=>s[0]===step)?.[1]?.toUpperCase()??'';context.replaceChildren(progress);
 const index=steps.findIndex(s=>s[0]===step);if(index>0&&!treeR2){const previous=button('','editor-previous',async()=>navigate(steps[index-1][0]),'text-button editor-previous');previous.setAttribute('aria-label','Previous step: '+steps[index-1][1]);setIcon(previous,'chevron-left');context.prepend(previous);}
 const bars=element('span','',{class:'phone-progress','aria-hidden':'true'});
 for(const [index,[id]] of steps.entries()){
  bars.append(element('i','',{'data-current':String(id===step),'data-complete':String(treeR2?completed.includes(id):index<steps.findIndex(s=>s[0]===step))}));
 }
 context.append(bars);
 return {dirty,content};
}