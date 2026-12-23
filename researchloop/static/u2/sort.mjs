import {cardPresentation,groupPresentation,groupHeader,actionMenu,dialogPresentation} from '../shared/participant-system.mjs';
import {icon,setIcon,iconLabel} from '../shared/icons.mjs';
import {element,announce} from '../u1/api.mjs';
import {ParticipantPickupController as PickupController} from './participant-pickup.mjs';
import {openParentPicker} from './naming.mjs';
import {installSpatial,inlineRename} from './spatial.mjs';
import {placeholderGroups,cardSubgroupTarget,creationPayload} from './spatial-model.mjs';

export function groupPath(group,groups){
 const names=new Map(groups.map(g=>[g.groupId,g])),parts=[group.label],seen=new Set([group.groupId]);
 let parent=names.get(group.parentGroupId);
 while(parent&&!seen.has(parent.groupId)){seen.add(parent.groupId);parts.unshift(parent.label);parent=names.get(parent.parentGroupId);}
 return parts.join(' › ');
}
function depth(group,groups){let count=0,node=group;const seen=new Set();while(node&&!seen.has(node.groupId)){seen.add(node.groupId);count++;node=groups.find(g=>g.groupId===node.parentGroupId);}return count;}

export function targetReason(view,source,target){
 const groupIds=new Set(view.groups.map(g=>g.groupId));
 if(target.parent!==null&&!groupIds.has(target.parent))return 'Destination no longer exists';
 if(source.kind==='group'&&view.groups.find(g=>g.groupId===source.id)?.owner!=='participant')return 'Fixed groups cannot be moved';
 if(target.kind==='create'&&(view.mode==='closed'||view.groups.length>=100))return view.mode==='closed'?'Closed sort: fixed groups only':'100 total groups reached';
 if(target.targetCardId&&!cardSubgroupTarget(view,source,target.targetCardId))return 'Choose another card';
 if(target.targetCardId&&(view.membership[target.targetCardId]??null)!==target.parent)return 'Target card changed groups';
 const nodes=view.groups.map(g=>({...g})),byId=new Map(nodes.map(g=>[g.groupId,g]));
 const selected=source.kind==='group'?byId.get(source.id):null;
 if(target.kind==='create'){
  const proposal={groupId:'proposal-'+source.id,parentGroupId:target.parent};nodes.push(proposal);byId.set(proposal.groupId,proposal);
  if(selected)selected.parentGroupId=proposal.groupId;
 }else if(selected)selected.parentGroupId=target.parent;
 for(const node of nodes){const seen=new Set();let cursor=node;
  while(cursor){if(seen.has(cursor.groupId))return 'Cannot put a group inside itself or its descendants';seen.add(cursor.groupId);
   if(seen.size>5)return 'Maximum five levels, including descendants';cursor=byId.get(cursor.parentGroupId);}
 }
 return '';
}

export function sortWorkspace({view,operate,openMove,control,pending,focusCard,collapsed=new Set(),lastChange=null,sessionId='unknown',layoutStorage,namingValidation=false}){
 const root=element('div','',{class:'sort-workspace u2-sort-workspace'});
 const unsorted=element('section','',{id:'unsorted-cards',class:'compact-sort','data-testid':'unsorted-cards'});
 const groups=element('section','',{class:'u2-group-forest','data-testid':'sort-groups'});
 const ranks=new Map((view.groupOrder??[]).map(r=>[r.groupId,r.order]));
 const groupOrder=parent=>view.groups.filter(g=>(g.parentGroupId??null)===parent).sort((a,b)=>(ranks.get(a.groupId)??a.order)-(ranks.get(b.groupId)??b.order));
 const orderedCards=parent=>(view.placements??view.cards.map((c,order)=>({cardId:c.cardId,groupId:view.membership[c.cardId],order})))
  .filter(p=>p.groupId===parent).sort((a,b)=>a.order-b.order).map(p=>view.cards.find(c=>c.cardId===p.cardId));
 const eligible=(source,target)=>target.kind==='geometry'?'':target.accepts&&target.accepts!==source.kind?'Choose a '+source.kind+' target':targetReason(view,source,target);
 function destinationIndex(source,target){
  if(target.index===undefined)return {};
  const previous=source.kind==='card'?view.placements.find(p=>p.cardId===source.id):
   {groupId:view.groups.find(g=>g.groupId===source.id)?.parentGroupId??null,order:ranks.get(source.id)};
  return {targetIndex:target.index-(previous?.groupId===target.parent&&previous.order<target.index?1:0)};
 }
 const controller=new PickupController(root,{eligible,cancelAllowed:()=>!pending(),
  commit:async(source,target)=>{if(target.kind==='geometry'){controller.spatial.commitGeometry();controller.clear();return;}await operate(source.kind==='card'?'move-card':'move-group',source.kind==='card'?
   {cardId:source.id,targetGroupId:target.parent,...destinationIndex(source,target)}:
   {groupId:source.id,targetParentGroupId:target.parent,...destinationIndex(source,target)});focusCard(source.id);},
  create:async(source,target)=>{if(target.world||target.targetCardId){controller.spatial.prepareCreate(target);await operate(target.parent===null?'create-group':'create-subgroup',creationPayload(source,target));}else name(source,target);},
 });
 function source(kind,id,label,handle){return {kind,id,label,handle};}
 function name(item,target){
  let parent=target.parent;
  while(parent){collapsed.delete(parent);const node=root.querySelector('[data-group-id="'+parent+'"]');
   const body=node?.querySelector(':scope > .u2-group-body');if(body)body.hidden=false;
   const disclosure=node?.querySelector(':scope > .u2-group-header [data-testid=sort-group-disclosure]');
   if(disclosure){setIcon(disclosure,'chevron-down');disclosure.setAttribute('aria-expanded','true');disclosure.setAttribute('aria-label','Collapse '+view.groups.find(g=>g.groupId===parent)?.label);}
   parent=view.groups.find(g=>g.groupId===parent)?.parentGroupId;
  }
  const actual=controller.targets.find(t=>t.kind==='create'&&t.parent===target.parent)??{...target,node:groups};
  controller.current=actual;controller.busy=true;
  // All creation paths use the same server-numbered defaults; naming follows creation.
  return operate(target.parent===null?'create-group':'create-subgroup',
   {elementId:item.id,parentGroupId:target.parent}).catch(error=>{
    controller.busy=false;controller.bar.hidden=false;root.classList.add('u2-pickup-active');
    controller.status.textContent=error.message+' — retry this exact destination or reload saved state.';
    announce(error.message,true);
   });
 }
 function picker(item,raw=''){
  for(const menu of root.querySelectorAll('.row-menu[open]'))menu.open=false;
  controller.pick(item);controller.busy=true;
  const ordered=[];function walk(parent){for(const node of groupOrder(parent)){ordered.push(node);walk(node.groupId);}}walk(null);
  openParentPicker({root,source:item,groups:ordered,ranks:view.groupOrder,mode:view.mode,eligible,raw,
   choose:target=>name(item,target),cancel:()=>controller.cancel()});
 }
 let activeMenu=null;
 function closeMenu(menu=activeMenu,returnFocus=false){
  if(!menu)return;
  const panel=menu.querySelector('.sort-menu-panel');
  if(panel.hidePopover&&panel.matches(':popover-open'))panel.hidePopover();
  menu.open=false;menu.querySelector('summary').setAttribute('aria-expanded','false');
  if(activeMenu===menu)activeMenu=null;
  if(returnFocus)menu.querySelector('summary').focus({preventScroll:true});
 }
 function menuFor(label,id,actions){
  const menu=actionMenu(label,id,actions),trigger=menu.querySelector('summary');
  trigger.append(icon('ellipsis-vertical'));
  const panel=menu.querySelector('.sort-menu-panel');
  const place=()=>{const r=trigger.getBoundingClientRect(),height=panel.offsetHeight||actions.length*44+16;panel.style.left=Math.max(8,Math.min(innerWidth-228,r.right-220))+'px';panel.style.top=Math.max(8,Math.min(innerHeight-height-8,r.bottom+4))+'px';};
  trigger.onclick=event=>{event.preventDefault();event.stopPropagation();if(menu.open){closeMenu(menu,true);return;}closeMenu();menu.open=true;activeMenu=menu;trigger.setAttribute('aria-expanded','true');panel.showPopover?.();place();};
  menu.addEventListener('toggle',()=>{if(!menu.open){if(activeMenu===menu)closeMenu(menu);}else if(activeMenu!==menu){closeMenu();activeMenu=menu;trigger.setAttribute('aria-expanded','true');panel.showPopover?.();place();}});
  panel.addEventListener('pointerdown',event=>event.stopPropagation());
  panel.addEventListener('click',event=>{event.stopPropagation();if(event.target.closest('button'))closeMenu(menu);});
  return menu;
 }
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&activeMenu){event.preventDefault();event.stopImmediatePropagation();closeMenu(activeMenu,true);}},{signal:controller.abort.signal,capture:true});
 document.addEventListener('pointerdown',event=>{if(activeMenu&&!activeMenu.contains(event.target))closeMenu(activeMenu,true);},{signal:controller.abort.signal});
 window.addEventListener('resize',()=>closeMenu(),{signal:controller.abort.signal});
 root.addEventListener('scroll',()=>closeMenu(),{signal:controller.abort.signal,capture:true});
 function groupWith(item){
  closeMenu();controller.pick(item);controller.busy=true;
  const dialog=element('dialog','',{'aria-label':'Group with another card','data-testid':'group-with-dialog',class:'editor-sheet'});
  dialog.append(element('h2','Group with…'));
  const error=element('p','',{role:'alert'});let chosen=false;
  for(const card of view.cards){const target=cardSubgroupTarget(view,item,card.cardId);if(!target||eligible(item,target))continue;
   const choice=control(card.label,'group-with-card',async()=>{if(chosen)return;chosen=true;controller.busy=false;controller.select({...target,node:root.querySelector('[data-card-id="'+card.cardId+'"]')});await controller.release();if(controller.busy)dialog.close();else{chosen=false;error.textContent=controller.status.textContent;}},'text-button');choice.dataset.cardId=card.cardId;dialog.append(choice);
  }
  if(dialog.children.length===1)dialog.append(element('p','No other cards can be grouped here.'));
  dialog.append(error,control('Cancel','group-with-cancel',async()=>{if(chosen)return;controller.busy=false;controller.cancel();dialog.close();}));
  dialog.oncancel=event=>{if(chosen){event.preventDefault();return;}controller.busy=false;controller.cancel();};
  dialog.onclose=()=>{dialog.remove();if(!chosen){controller.busy=false;controller.cancel();}};root.append(dialog);dialogPresentation(dialog,{variant:dialog.classList.contains('editor-sheet')?'sheet':'center'});dialog.showModal();
 }
 function reorderTarget(parent,index,kind,container){
  const next=(kind==='card'?orderedCards(parent):groupOrder(parent))[index];
  const label='Move '+kind+(next?' before “'+next.label+'”':' last');
  const line=control(label,'sort-reorder-target',async()=>{},'u2-reorder-target');
  controller.target(line,{kind:'move',parent,index,accepts:kind,label});
  line.dataset.targetKind=kind;
  line.dataset.targetParent=parent??'root';line.dataset.targetIndex=String(index);
  container.append(line);return line;
 }
 function cardRow(card,parent,index){
  const row=cardPresentation(card);
  const handle=setIcon(control('','card-handle',async()=>{},'u2-drag-handle'),'grip-vertical');handle.dataset.elementId=card.cardId;
  const item=source('card',card.cardId,card.label,handle);controller.handle(handle,item);
  row.onpointerdown=event=>{if(controller.spatial?.mobileFlow())return;if(!event.target.closest('button,details,input,select,a'))handle.onpointerdown(event);};
  const move=control('Move…','card-move',async()=>openMove(card,move),'move-button');move.setAttribute('aria-label','Move '+card.label);move.dataset.cardId=card.cardId;
  const actions=[move];
  if(view.mode!=='closed')actions.push(control('Group with…','card-group-with',async()=>groupWith(item),'row-action'),control('New group','create-with-item',async()=>picker(item),'row-action'));
  move.classList.add('row-action');const menu=menuFor(card.label,'card-actions',actions);
  row.prepend(handle);row.append(menu);
  if(view.mode!=='closed'){
   // The row is a keyboard destination only while moving; nested controls never drop.
   if(parent!==null)controller.target(row,{kind:'create',parent,targetCardId:card.cardId,accepts:'card',label:'Group with '+card.label});
   row.tabIndex=-1;
  }
  return row;
 }
 function cardList(parent,container,compact=false){
  const cards=orderedCards(parent);
  cards.forEach((card,index)=>{const line=parent===null?null:reorderTarget(parent,index,'card',container),row=cardRow(card,parent,index);
   if(compact&&index>=2){row.classList.add('overflow-card');line?.classList.add('overflow-card');}
   if(compact&&index>=6){row.classList.add('overflow-wide-card');line?.classList.add('overflow-wide-card');}container.append(row);});
  if(parent!==null)reorderTarget(parent,cards.length,'card',container);return cards;
 }
 const unassigned=orderedCards(null),trayHeading=element('h2','Unsorted');trayHeading.append(element('span',String(unassigned.length),{class:'spatial-tray-count'}));unsorted.append(trayHeading);cardList(null,unsorted,true);
 function moreCards(container,count,id){
  const more=control('',id,async()=>{const expanded=container.classList.toggle('expanded');more.setAttribute('aria-expanded',String(expanded));if(expanded)more.textContent='Show fewer cards';else label();},'text-button list-toggle '+(count>6?'wide-and-phone-toggle':'phone-only-toggle'));
  function label(){more.replaceChildren(element('span','Show '+(count-6)+' more cards',{class:'wide-inventory-count'}),element('span','Show '+(count-2)+' more cards',{class:'phone-inventory-count'}));}
  label();more.setAttribute('aria-expanded','false');container.append(more);
 }
 if(unassigned.length>2)moreCards(unsorted,unassigned.length,'unsorted-more');
 if(!unassigned.length)unsorted.append(element('p','All cards placed',{class:'muted'}));
 groups.append(element('h2','Your groups · '+view.groups.length+' of 100'));
 function appendGroup(node,parent){
  const item=groupPresentation(node.groupId);
  const newlyCreated=lastChange?.operationKind.startsWith('create-')&&!lastChange.priorGroupIds.includes(node.groupId);
  if(newlyCreated)item.classList.add('u2-created-group');
  const head=groupHeader();
  const body=element('div','',{class:'u2-group-body compact-group'});body.hidden=collapsed.has(node.groupId);
  const disclosure=control('','sort-group-disclosure',async()=>{body.hidden=!body.hidden;if(body.hidden)collapsed.add(node.groupId);else collapsed.delete(node.groupId);setIcon(disclosure,body.hidden?'chevron-right':'chevron-down');disclosure.setAttribute('aria-expanded',String(!body.hidden));disclosure.setAttribute('aria-label',(body.hidden?'Expand ':'Collapse ')+node.label);},'text-button');
  setIcon(disclosure,body.hidden?'chevron-right':'chevron-down');disclosure.setAttribute('aria-label',(body.hidden?'Expand ':'Collapse ')+node.label);disclosure.setAttribute('aria-expanded',String(!body.hidden));
  const title=control(node.label,'sort-group-target',async()=>{},'u2-group-title');
  controller.target(title,{kind:'move',parent:node.groupId,label:'Move into '+groupPath(node,view.groups)});
  const nameRow=element('div','',{class:'spatial-group-name'});nameRow.append(title);
  head.append(disclosure);
  if(node.owner==='participant'){
   const handle=setIcon(control('','group-handle',async()=>{},'u2-drag-handle'),'grip-vertical');handle.dataset.elementId=node.groupId;
   const selected=source('group',node.groupId,node.label,handle);controller.handle(handle,selected);head.append(handle);
   head.onpointerdown=event=>{if(controller.spatial?.mobileFlow()||head.classList.contains('is-editing'))return;if(!event.target.closest('button,summary,details,input,select'))handle.onpointerdown(event);};
   const menu=menuFor(node.label,'group-actions',[
    control('Rename','group-rename',async()=>renameGroup(selected),'row-action'),
    control('Move…','group-move-picker',async()=>moveGroupPicker(selected),'row-action'),
    control('Remove…','group-delete',async()=>removeGroup(selected),'row-action danger')]);
   const drop=title.onclick;title.setAttribute('aria-label','Rename '+node.label);
   title.onclick=event=>{if(controller.source){drop(event);return;}event.stopPropagation();if(!pending())renameGroup(selected);};
   head.append(nameRow,menu);
  }else head.append(nameRow);
  if(newlyCreated)head.append(element('span','New',{class:'u2-new-marker'}));
  if(node.owner!=='participant')head.append(iconLabel(element('span','',{class:'spatial-fixed-marker',role:'img'}),'lock-keyhole','Researcher-defined group'));
  item.append(head,body);const members=cardList(node.groupId,body,true);if(members.length>2)moreCards(body,members.length,'group-more');
  if(placeholderGroups([node]).length){item.classList.add('needs-name');nameRow.prepend(iconLabel(element('span','',{'data-testid':'group-name-required',class:'spatial-unnamed',role:'img'}),'triangle-alert','Group needs a name before submitting'));}
  item.addEventListener('request-rename',()=>{if(node.owner==='participant'&&!pending())inlineRename({node,item,operate,pending});});
  if(newlyCreated&&lastChange.payload.label===undefined)queueMicrotask(()=>{if(item.isConnected)inlineRename({node,item,operate,pending});});
  const children=groupOrder(node.groupId);for(const [index,child]of children.entries()){reorderTarget(node.groupId,index,'group',body);appendGroup(child,body);}
  parent.append(item);
 }
 function moveGroupPicker(item){
  for(const menu of root.querySelectorAll('.row-menu[open]'))menu.open=false;
  controller.pick(item);controller.busy=true;
  openParentPicker({root,source:item,groups:view.groups,ranks:view.groupOrder,mode:view.mode,action:'move',eligible,
   choose:async target=>{try{await operate('move-group',{groupId:item.id,targetParentGroupId:target.parent});controller.clear();}catch(error){announce(error.message,true);controller.busy=false;}},cancel:()=>controller.cancel()});
 }
 function renameGroup(item){
  for(const menu of root.querySelectorAll('.row-menu[open]'))menu.open=false;
  const node=view.groups.find(g=>g.groupId===item.id),group=root.querySelector('[data-group-id="'+item.id+'"]');
  inlineRename({node,item:group,operate,pending});
 }
 function removeGroup(item){
  const dialog=element('dialog','',{'aria-label':'Remove owned group',class:'editor-sheet'});
  dialog.classList.add('participant-remove');dialogPresentation(dialog,{variant:'sheet',trigger:item.handle});
  const node=view.groups.find(g=>g.groupId===item.id),hasCards=orderedCards(item.id).length>0,hasChildren=view.groups.some(g=>g.parentGroupId===item.id);
  const top=element('div','',{class:'participant-dialog-heading'});top.append(element('h2','Remove '+item.label+'?'),control('Cancel','sort-delete-cancel',async()=>dialog.close(),'text-button'));
  const message=hasCards?'Your cards will not be deleted.':hasChildren?'This group has no cards of its own.':'This group is empty.';
  dialog.append(top,element('p',message+(hasChildren?(node.parentGroupId?' Subgroups will move to the parent group.':' Subgroups will become top-level groups.'):'')));
  const actions=element('div','',{class:'participant-remove-actions'});
  const remove=(label,id,disposition,style)=>control(label,id,async()=>{await operate('delete-group',{groupId:item.id,disposition});dialog.close();},style);
  if(hasCards&&node.parentGroupId)actions.append(remove('Ungroup cards','sort-delete-parent','move-to-parent','primary'));
  if(hasCards)actions.append(remove('Return cards to unsorted','sort-delete-unassign','unassign',node.parentGroupId?'secondary':'primary'));
  else actions.append(remove('Remove group','sort-delete-empty','unassign','primary'));
  dialog.append(actions);dialog.onclose=()=>{dialog.remove();item.handle?.focus({preventScroll:true});};root.append(dialog);dialogPresentation(dialog,{variant:dialog.classList.contains('editor-sheet')?'sheet':'center'});dialog.showModal();
 }
 for(const [index,node]of groupOrder(null).entries()){reorderTarget(null,index,'group',groups);appendGroup(node,groups);}
 const rootCreation=null;
 if(view.undoOperationId){
  const undo=control(lastChange?'Undo':'Undo last saved change','sort-undo',async()=>operate('undo',{operationId:view.undoOperationId}),lastChange?'primary':'text-button u2-undo');
  if(lastChange){const message=lastChange.operationKind.startsWith('create-')?
   'Created “'+(lastChange.payload.label??view.groups.find(g=>!lastChange.priorGroupIds.includes(g.groupId))?.label??'group')+'”'+(lastChange.parentLabel?' in “'+lastChange.parentLabel+'”':'')+' with “'+lastChange.sourceLabel+'”.':
   lastChange.operationKind==='rename-group'?'Saved new group name “'+lastChange.payload.label+'”.':'Saved '+lastChange.operationKind.replaceAll('-',' ')+'.';
   const toast=element('section','',{class:'u2-change-toast','data-testid':'last-change-toast','aria-label':'Last saved change'});toast.append(element('span',message),undo);groups.insertBefore(toast,rootCreation);
  }else groups.append(undo);
 }
 const legend=element('details','',{class:'muted u2-group-legend'});legend.append(element('summary','Counts are direct cards · sorting limits'),element('p','Nested cards remain in their subgroup.100 total fixed and owned groups per response; five levels.'));groups.append(legend);
 if(lastChange?.operationKind.startsWith('create-')){
  root.classList.add('u2-confirmation');const reveal=control('Show unsorted cards','reveal-unsorted',async()=>{root.classList.remove('u2-confirmation');reveal.remove();},'text-button u2-reveal-unsorted');groups.prepend(reveal);
 }
 root.append(unsorted,groups);installSpatial({root,unsorted,groups,view,controller,control,sessionId,lastChange,layoutStorage,namingValidation});return root;
}