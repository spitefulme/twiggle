/* Presentation only. Persistence, permissions and gestures stay with consumers. */
function node(tag,text='',attributes={}){
 const result=document.createElement(tag);
 result.textContent=text;
 for(const [key,value]of Object.entries(attributes)){result.setAttribute(key,value);}
 return result;
}
export function action(text,{variant='secondary',size='regular',pending=false,disabled=false,id='',className=''}={}){
 const result=node('button',text,{type:'button',class:[variant,className].filter(Boolean).join(' '),'data-action':variant,'data-size':size});
 if(id){result.dataset.testid=id;}
 result.disabled=disabled||pending;
 if(pending){result.setAttribute('aria-busy','true');}
 return result;
}
export function cardPresentation({cardId,label}){
 const row=node('div','',{class:'sort-card u2-card-row','data-sort-row':'','data-testid':'sort-card','data-card-id':cardId,'data-component':'card'});
 row.append(node('span',label,{class:'card-label'}));
 return row;
}
export function groupPresentation(groupId){return node('section','',{class:'u2-sort-group','data-testid':'sort-group','data-group-id':groupId,'data-component':'group'});}
export function groupHeader(){return node('div','',{class:'u2-group-header','data-sort-row':'','data-component':'group-header'});}
export function actionMenu(label,id,actions){
 const menu=node('details','',{class:'row-menu','data-component':'action-menu'});
 const trigger=node('summary','',{'aria-label':'Actions for '+label,'data-testid':id,'aria-expanded':'false'});
 const panel=node('div','',{class:'sort-menu-panel',popover:'manual','data-testid':'sort-menu-panel'});
 panel.append(...actions);menu.append(trigger,panel);
 return menu;
}
export function namingControls(value){
 const form=node('form','',{class:'spatial-name-editor','data-testid':'inline-name-editor','data-component':'naming'});
 const input=node('input','',{class:'spatial-name','aria-label':'Group name','data-testid':'inline-group-name'});
 input.value=value;
 const save=action('',{variant:'primary',size:'compact',id:'inline-name-save'});
 const cancel=action('',{variant:'secondary',size:'compact',id:'inline-name-cancel'});
 save.setAttribute('aria-label','Save group name');cancel.setAttribute('aria-label','Cancel name edit');
 form.append(input,save,cancel);
 return {form,input,save,cancel};
}
const terminalCopy={
 recorded:['Thank you for taking part','Your response has been saved. Your input will help the researchers understand how people organise information.','You’re all done. You can close this tab. Your submitted response cannot be changed.'],
 preview:['You completed the preview','No response was recorded. Nothing was published or added to results. Return to the editor or restart using the preview controls.'],
 declined:['Participation declined','No response was created. You can close this tab.'],
 'preview-declined':['Preview declined','No response was recorded. Restart the preview or return to the editor.'],
 recovery:['Could not confirm your saved response','Check your connection and retry. Study actions stay unavailable until the saved state is confirmed.']
};
export function terminalPanel(state,{id='',actions=[]}={}){
 const [title,message,next]=terminalCopy[state];
 const panel=node('section','',{class:'completion-panel participant-receipt','data-component':'terminal','data-terminal':state});
 if(id){panel.id=id;}
 if(state==='recorded'){panel.append(node('p','Response submitted',{class:'eyebrow'}));}
 panel.append(node('h2',title),node('p',message));
 if(next){panel.append(node('div',next,{class:'help-panel'}));}
 panel.append(...actions);
 return panel;
}
const feedbackTones={saved:'success',failed:'danger',pending:'pending'};
export function feedback(result,state){
 result.dataset.component='feedback';result.dataset.tone=feedbackTones[state]??'neutral';
 return result;
}
export function observeFeedback(status,error){
 const update=()=>{feedback(status,status.dataset.state);feedback(error,'failed');};
 const observer=new MutationObserver(update);
 observer.observe(status,{attributes:true,attributeFilter:['data-state']});
 observer.observe(error,{attributes:true,attributeFilter:['hidden']});
 update();
 return ()=>observer.disconnect();
}
export function restoreDialogFocus(trigger,fallback){
 const usable=result=>result?.isConnected&&!result.disabled&&result.getClientRects().length>0;
 const target=usable(trigger)?trigger:fallback?.();
 if(usable(target)){target.focus({preventScroll:true});}
}
export function dialogPresentation(dialog,{variant='center',trigger,fallback}={}){
 dialog.dataset.component='dialog';dialog.dataset.dialogVariant=variant;
 if(trigger||fallback){dialog.addEventListener('close',()=>restoreDialogFocus(trigger,fallback),{once:true});}
 return dialog;
}
