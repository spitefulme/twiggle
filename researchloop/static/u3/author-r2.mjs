import {element} from '../u1/api.mjs';
import {icon,setIcon} from '../shared/icons.mjs';
import {validateLabel} from '../u2/unicode.mjs';
import {normalizeTreeItems,newTreeOccurrenceId,newTreeResourceId} from './items.mjs';
import {addTreeTask,movePlacement} from './author.mjs';

const parentOf=node=>node.parentOccurrenceId??null;

const count=(n,label)=>n+' '+label+(n===1?'':'s');
const stateByDraft=new WeakMap();
const panel=(title,description,total,properties={})=>{
 const section=element('section','',{class:'r2-panel',...properties}),head=element('div','',{class:'r2-panel-head'});
 head.append(element('h2',title),element('span',total,{class:'r2-chip','data-testid':'r2-item-count'}));
 section.append(head,element('p',description,{class:'r2-guidance'}));return section;
};
function requireLabel(value,field){
 const result=validateLabel(value);
 if(!result.valid)throw Object.assign(new Error(result.code==='LABEL_REQUIRED'?'Enter a name.':'Use a supported name of up to 120 characters.'),{field});
}
function submitOnEnter(form,apply,control){
 form.onsubmit=event=>{event.preventDefault();apply.click();};
 // Buttons supplied by the host are type=button, so Enter needs an explicit path.
 control.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();apply.click();}};
}

function treeGuidance(total){
 if(!total)return 'Your tree is empty. Name a first item, then choose Add item.';
 if(total===1)return 'Use ⋯ on an item to add underneath it or rename it.';
 return 'Drag an item, or use ⋯ to add underneath, rename, move or show it in another place.';
}

const treeMoveErrors=new Map([
 ['A placement cannot move into itself or its descendants','An item cannot move underneath itself or an item below it.'],
 ['A move cannot exceed eight placement levels','Your tree can have up to eight levels.'],
]);
function moveTreeItem(content,node,parent,index){
 try{movePlacement(content,node,parent,index);}
 catch(error){throw new Error(treeMoveErrors.get(error.message)??'Choose an available destination.');}
}

function itemPaths(children,labelFor){
 const paths=new Map();
 function visit(parent,breadcrumb){
  const peers=children.get(parent)??[],totals=new Map(),seen=new Map();
  for(const node of peers){const name=labelFor(node);totals.set(name,(totals.get(name)??0)+1);}
  for(const node of peers){
   const name=labelFor(node),total=totals.get(name),ordinal=(seen.get(name)??0)+1;
   seen.set(name,ordinal);
   const segment=total>1?`${name} · ${ordinal} of ${total}`:name;
   const path=breadcrumb?`${breadcrumb} › ${segment}`:segment;
   paths.set(node.occurrenceId,path);
   visit(node.occurrenceId,path);
  }
 }
 visit(null,'');return paths;
}

export function treeAuthorR2({content,changed,button,field}){
 normalizeTreeItems(content);
 const state=stateByDraft.get(content)??{collapsed:new Set(),edit:null,addName:'',undo:null};
 stateByDraft.set(content,state);
 const area=panel('Study tree','',count(content.occurrences.length,'item'),{'aria-label':'Study tree',class:'r2-panel r2-item-tree'});
 const guidance=area.querySelector('.r2-guidance');
 const tally=area.querySelector('[data-testid=r2-item-count]');
 const empty=element('p','No items yet. Items you add appear here, and you can add more underneath any item.',{class:'r2-tree-empty'});
 const status=element('p','',{role:'status',class:'r2-tree-status'});
 const form=element('form','',{class:'r2-tree-add'});
 const name=element('input','',{'aria-label':'New item name',placeholder:'New item name','data-testid':'tree-page-name'});
 name.value=state.addName;
 name.oninput=()=>{state.addName=name.value;};
 const addRoot=button('Add item','r2-add-node',async()=>{
  create(null,name);name.value=state.addName='';name.focus();
 },'r2-blue');
 form.append(name,addRoot);submitOnEnter(form,addRoot,name);
 const library=element('details','',{class:'r2-resource-library'});
 library.append(element('summary','Items not in the tree'));
 const resourceBody=element('section','',{'aria-label':'Items not in the tree'});library.append(resourceBody);
 const toolRow=element('div','',{class:'r2-tree-tools'});
 const undo=button('Undo move','u3-undo-move',async()=>{
  if(!canUndo())return;
  const {before,key,parent}=state.undo;
  content.occurrences=before;state.undo=null;expand(parent);commit({focus:key});status.textContent='Move undone.';
 },'text-button');toolRow.append(undo);
 area.append(form,empty,toolRow,status);
 // The connected outline is a semantic nested list, not an ARIA tree with incomplete keyboard semantics.
 let outline=null,openMenu=null,items,children,paths,locations;
 const canUndo=()=>state.undo?.after===JSON.stringify(content.occurrences);
 function renderIndex(){
  items=new Map(content.resources.map(resource=>[resource.resourceId,resource]));
  children=new Map();locations=new Map();
  for(const node of content.occurrences){
   const parent=parentOf(node),siblings=children.get(parent)??[];siblings.push(node);children.set(parent,siblings);
   const shown=locations.get(node.resourceId)??[];shown.push(node);locations.set(node.resourceId,shown);
  }
  for(const siblings of children.values())siblings.sort((a,b)=>a.order-b.order);
  paths=itemPaths(children,labelFor);
 }
 const siblings=parent=>children.get(parent)??[];
 const labelFor=node=>node.displayLabel??items.get(node.resourceId)?.label??'Unnamed item';
 const linkedWith=node=>locations.get(node.resourceId)??[];
 const listFocus=key=>outline.querySelector('[data-tree-placement="'+CSS.escape(key)+'"] > div [data-testid=u3-placement-edit]');
 function expand(key){
  while(key!==null){state.collapsed.delete(key);key=parentOf(content.occurrences.find(node=>node.occurrenceId===key));}
 }
 function render(){
  openMenu=null;area.style.removeProperty('--r2-menu-room');
  renderIndex();const next=draw(null,0);
  if(outline){
   outline.replaceWith(next);
  }else{
   status.before(next);
  }
  outline=next;undo.hidden=!canUndo();
  const total=content.occurrences.length;
  tally.textContent=count(total,'item');tally.hidden=total<=1;empty.hidden=total>0;
  guidance.textContent=treeGuidance(total);
 }
 function commit({focus=null,resources=false,preventScroll=false}={}){
  changed();render();
  if(resources){renderLibrary();}
  if(focus){listFocus(focus)?.focus({preventScroll});}
 }
 function add(parent,row){
  if(content.occurrences.length>=1000)throw new Error('Your tree can have up to 1,000 items.');
  let cursor=parent,depth=1;
  while(cursor!==null){cursor=parentOf(content.occurrences.find(node=>node.occurrenceId===cursor));depth++;}
  if(depth>8)throw new Error('Your tree can have up to eight levels.');
  const occurrenceId=newTreeOccurrenceId(content),peers=siblings(parent);
  content.occurrences.push({occurrenceId,parentOccurrenceId:parent,order:peers.length?peers.at(-1).order+1:0,...row});
  // Removing a row or older sparse order data must not exhaust the next rank.
  if(content.occurrences.at(-1).order>=1000){peers.forEach((node,order)=>node.order=order);content.occurrences.at(-1).order=peers.length;}
  expand(parent);state.edit=null;return occurrenceId;
 }
 function create(parent,input){
  const value=input.value;requireLabel(value,input);
  const resourceId=newTreeResourceId(content),focus=add(parent,{kind:'resource',resourceId});
  content.resources.push({resourceId,label:value});commit({focus:parent===null?null:focus});
 }
 function place(node,parent,index,preventScroll=false){
  status.textContent='';const before=structuredClone(content.occurrences),originalParent=parentOf(node);
  moveTreeItem(content,node,parent,index);
  state.undo={before,after:JSON.stringify(content.occurrences),key:node.occurrenceId,parent:originalParent};
  state.edit=null;expand(parent);commit({focus:node.occurrenceId,preventScroll});status.textContent='Item moved.';
 }
 function startEdit(node,mode,value='',fromMenu=false){
  status.textContent='';
  state.edit={id:node.occurrenceId,mode,value,local:node.displayLabel!==undefined,fromMenu};render();
  outline.querySelector('.r2-node-edit :is(input,select)')?.focus();
 }
 function closeEdit(key){
  const {fromMenu}=state.edit;state.edit=null;render();
  const label=listFocus(key);
  if(fromMenu){label?.closest('.r2-tree-row').querySelector('.r2-node-trigger')?.focus();}
  else{label?.focus();}
 }
 function renderLibrary(){
  resourceBody.replaceChildren();
  const unplaced=content.resources.filter(item=>!locations.has(item.resourceId));
  library.hidden=!unplaced.length;
  for(const resource of unplaced){
   const row=element('div','',{class:'r2-resource-row'});
   const rename=field('Item name',resource.label,value=>{
    resource.label=value;render();
   },{name:'Rename '+resource.label});
   row.append(rename,button('Show at the top level','u3-link-resource',async()=>{
    const focus=add(null,{kind:'resource',resourceId:resource.resourceId});commit({focus,resources:true});
   }),button('Remove item','u3-remove-resource',async()=>{
    if(content.tasks.some(task=>task.acceptedResourceIds.includes(resource.resourceId)))throw new Error('Update the accepted answer on Tasks before removing this item.');
    content.resources=content.resources.filter(item=>item!==resource);commit({resources:true});
    (resourceBody.querySelector('input')??name).focus();
   },'text-button'));
   resourceBody.append(row);
  }
 }
 function editor(node,index){
  const edit=state.edit,key=node.occurrenceId,parent=parentOf(node);
  const form=element('form','',{class:'r2-node-edit','data-mode':edit.mode}),controls=element('div','',{class:'r2-edit-buttons'});
  const cancel=button('Cancel','r2-cancel-edit',async()=>closeEdit(key));
  form.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();cancel.click();}};
  if(edit.mode==='move'){
   appendMoveEditor(form,controls,{cancel,edit,node,key,parent,index});
  }else if(edit.mode==='link'){
   appendLinkEditor(form,controls,{cancel,edit,node});
  }else{
   appendNameEditor(form,controls,{cancel,edit,node,key});
  }
  form.append(controls);return form;
 }
 function appendMoveEditor(form,controls,{cancel,edit,node,key,parent,index}){
  const target=element('select','',{'aria-label':'New location for '+labelFor(node),'data-testid':'r2-move-parent'});
  const blocked=new Set();
  function descendants(item){
   blocked.add(item);
   for(const child of siblings(item))descendants(child.occurrenceId);
  }
  descendants(key);
  appendLocations(target,blocked);target.value=edit.value;
  target.onchange=()=>{edit.value=target.value;};
  const apply=button('Move','u3-move-placement',async()=>place(node,target.value||null,siblings(target.value||null).length),'r2-blue');
  const earlier=button('Move earlier','u3-earlier',async()=>place(node,parent,index-1));earlier.disabled=index===0;
  const later=button('Move later','u3-later',async()=>place(node,parent,index+1));later.disabled=index+1>=siblings(parent).length;
  const label=element('label','Move '+labelFor(node));label.append(target);form.append(label);controls.append(earlier,later,cancel,apply);
 }
 function appendLocations(target,blocked=new Set()){
  target.append(element('option','Top level',{value:''}));
  for(const [value,path] of paths){
   if(!blocked.has(value))target.append(element('option',path,{value}));
  }
 }
 function appendLinkEditor(form,controls,{cancel,edit,node}){
  const target=element('select','',{'aria-label':'Where to show '+labelFor(node),'data-testid':'r2-link-parent'});
  appendLocations(target);target.value=edit.value;
  target.onchange=()=>{edit.value=target.value;};
  const label=element('label','Where should this item also appear?');label.append(target);form.append(label);
  controls.append(cancel,button('Show item','r2-link-child',async()=>{
   if(!items.has(node.resourceId))throw new Error('This item is missing. Remove it and add it again.');
   const focus=add(target.value||null,{kind:'resource',resourceId:node.resourceId});commit({focus});
  },'r2-blue'));
 }
 function appendNameEditor(form,controls,{cancel,edit,node,key}){
  const rename=edit.mode==='rename';
  const input=element('input','',{'data-testid':rename?'r2-rename-input':'r2-child-name','aria-label':rename?'Item name':'New item name underneath '+labelFor(node)});
  input.value=edit.value;input.oninput=()=>{edit.value=input.value;};
  const label=element('label',rename?'Item name':'New item name');label.append(input);
  const fields=element('div','',{class:'r2-edit-fields'});fields.append(label);form.append(fields);
  if(rename&&items.has(node.resourceId)&&linkedWith(node).length>1)appendRenameScope(fields,input,edit,node);
  const apply=button(rename?'Rename':'Add item',rename?'u3-apply-placement-label':'r2-add-child',async()=>{
   if(!rename){create(key,input);return;}
   requireLabel(input.value,input);
   const item=items.get(node.resourceId);
   if(!item)throw new Error('This item is missing. Remove it and add it again.');
   if(input.value===(edit.local?labelFor(node):item.label)){closeEdit(key);return;}
   if(edit.local){node.displayLabel=input.value;}
   else{item.label=input.value;}
   state.edit=null;commit({focus:key});
  },'r2-blue');
  controls.append(cancel,apply);submitOnEnter(form,apply,input);
 }
 function appendRenameScope(fields,input,edit,node){
  const label=element('label','Rename only here',{class:'r2-rename-scope'});
  const onlyHere=element('input','',{type:'checkbox','data-testid':'r2-rename-local'});
  onlyHere.checked=edit.local;
  onlyHere.onchange=()=>{
   const previous=edit.local?labelFor(node):items.get(node.resourceId).label;
   edit.local=onlyHere.checked;
   if(input.value===previous){input.value=edit.value=edit.local?labelFor(node):items.get(node.resourceId).label;}
  };
  label.prepend(onlyHere);fields.append(label);
 }
 function dropPlacement(node,target,fraction){
  if(fraction<=.22||fraction>=.78){
   const parent=parentOf(target),destination=siblings(parent).filter(other=>other!==node);
   place(node,parent,destination.indexOf(target)+(fraction>=.78?1:0),true);
  }else{
   place(node,target.occurrenceId,siblings(target.occurrenceId).length,true);
  }
 }
 function handleDrag(handle,node){
  let pointer=null,suppress=false;
  const move=()=>{if(!suppress)startEdit(node,'move',parentOf(node)??'');};
  handle.onclick=event=>{
   if(!event.detail){suppress=false;}
   move();
  };
  handle.onpointerdown=event=>{
   suppress=false;if(event.button!==0||!event.isPrimary)return;
   pointer={id:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,dragging:false};
   handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove=event=>{
   if(pointer?.id!==event.pointerId)return;
   pointer.lastX=event.clientX;pointer.lastY=event.clientY;
   if(Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)>8&&!pointer.dragging){pointer.dragging=true;status.textContent='Moving '+labelFor(node)+'…';}
  };
  handle.onpointercancel=()=>{pointer=null;suppress=false;status.textContent='Move cancelled; item unchanged.';};
  handle.onpointerup=event=>{
   if(pointer?.id!==event.pointerId)return;
   const {dragging,lastX,lastY}=pointer;pointer=null;if(!dragging)return;
   if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);
   suppress=true;
   const x=event.pointerType==='touch'?lastX:event.clientX,y=event.pointerType==='touch'?lastY:event.clientY;
   const drop=document.elementFromPoint(x,y)?.closest('[data-tree-placement-drop]');
   const target=content.occurrences.find(other=>other.occurrenceId===drop?.dataset.treePlacementDrop);
   if(!target||target===node){status.textContent='Move cancelled; item unchanged.';return;}
   const bounds=drop.getBoundingClientRect(),fraction=(y-bounds.top)/Math.max(1,bounds.height);
   // Do not replace the capturing row in the current native pointer sequence.
   window.requestAnimationFrame(()=>{
    if(!handle.isConnected||!drop.isConnected)return;
    try{
     dropPlacement(node,target,fraction);
    }catch(error){status.textContent=error.message;}
   });
  };
 }
 function draw(parent,depth){
  const list=element('ul','',{class:'r2-tree-list','data-depth':String(depth)});
  for(const [index,node] of siblings(parent).entries()){
   const key=node.occurrenceId,editing=state.edit?.id===key;
   const item=element('li','',{'data-tree-placement':key});
   const line=element('div','',{class:'r2-tree-row','data-tree-placement-drop':key});
   const handle=button('','u3-placement-drag',async()=>{},'r2-grip');
   handle.append(icon('grip-vertical'));handle.setAttribute('aria-label','Move '+labelFor(node)+' by dragging or choosing a location');handleDrag(handle,node);
   const nested=siblings(key).length?draw(key,depth+1):null;
   const disclosure=nested?button('','u3-placement-disclosure',async()=>{
    nested.hidden=!nested.hidden;
    if(nested.hidden)state.collapsed.add(key);else state.collapsed.delete(key);
    describe();
   },'r2-disclosure'):element('span','',{'aria-hidden':'true',class:'r2-disclosure-space'});
   function describe(){
    disclosure.setAttribute('aria-expanded',String(!nested.hidden));
    disclosure.setAttribute('aria-label',(nested.hidden?'Expand ':'Collapse ')+labelFor(node));
    setIcon(disclosure,nested.hidden?'chevron-right':'chevron-down');
   }
   if(nested){nested.hidden=state.collapsed.has(key);describe();}
   line.append(handle,disclosure);
   item.append(line);
   if(editing){
    line.classList.add('r2-tree-row-editing');line.append(editor(node,index));
   }else{
    item.append(placementActions(line,node,index,{key,parent,nested}));
   }
   if(nested){item.append(nested);}
   list.append(item);
  }
  return list;
 }
 function placementActions(line,node,index,{key,parent,nested}){
  const name=labelFor(node);
  const label=button(name,'u3-placement-edit',async()=>startEdit(node,'rename',name),'r2-node-name text-button');
  const actions=element('div','',{class:'r2-menu',hidden:''});
  const links=element('div','',{class:'r2-menu-links'});
  const trigger=button('⋯','u3-placement',async()=>{
   if(!actions.hidden){close();return;}
   openMenu?.();openMenu=close;
   actions.hidden=false;trigger.setAttribute('aria-expanded','true');
   showLinkedItems(links,node);
   const needed=actions.getBoundingClientRect().bottom-area.getBoundingClientRect().top+26;
   area.style.setProperty('--r2-menu-room',Math.ceil(needed)+'px');
  },'r2-node-trigger');
  trigger.setAttribute('aria-label','Actions for '+name);trigger.setAttribute('aria-expanded','false');
  function close(){
   actions.hidden=true;trigger.setAttribute('aria-expanded','false');openMenu=null;
   for(const row of outline.querySelectorAll('.r2-linked-item'))row.classList.remove('r2-linked-item');
   area.style.removeProperty('--r2-menu-room');
  }
  function cancel(){close();trigger.focus();}
  function escape(event){if(event.key==='Escape'&&!actions.hidden){event.preventDefault();cancel();}}
  actions.onkeydown=escape;trigger.onkeydown=escape;
  const path=paths.get(key)+(parent===null?' · top level':'');
  const edit=(mode,value)=>startEdit(node,mode,value,true);
  actions.append(element('h3',name),element('p',path,{class:'r2-menu-path'}),
   button('Add item underneath','r2-open-add-child',async()=>edit('add','')),
   button('Rename','r2-open-rename',async()=>edit('rename',name)),
   button('Move underneath another item…','r2-open-move',async()=>edit('move',parent??'')),
   button('Show in another place…','r2-open-link-child',async()=>edit('link','')),links);
  if(node.displayLabel!==undefined&&node.displayLabel!==items.get(node.resourceId)?.label){
   actions.append(button('Use the shared name here','r2-reset-placement-label',async()=>{
    delete node.displayLabel;commit({focus:key});
   }));
  }
  actions.append(button('Remove from here','u3-remove-placement',async()=>removeItem(node,index,{key,parent,nested})),
   button('Cancel','r2-cancel-menu',async()=>cancel(),'r2-close-menu'));
  line.append(label,trigger);return actions;
 }
 function showLinkedItems(links,node){
  const others=linkedWith(node).filter(other=>other!==node);
  if(!others.length)return;
  const pathsList=element('ul');
  for(const other of others){
   pathsList.append(element('li',paths.get(other.occurrenceId)));
   listFocus(other.occurrenceId)?.closest('.r2-tree-row').classList.add('r2-linked-item');
  }
  links.replaceChildren(element('strong','Also shown at: '),pathsList,
   element('p','It’s one item shown in more than one place. A shared name updates everywhere that uses it.'));
 }
 function removeItem(node,index,{key,parent,nested}){
  if(nested)throw new Error('Move the items underneath this one before removing it.');
  const last=linkedWith(node).length===1;
  if(content.tasks.some(task=>task.acceptedOccurrenceIds.includes(key)||last&&task.acceptedResourceIds.includes(node.resourceId))){
   throw new Error('Update the accepted answer on Tasks before removing this item.');
  }
  content.occurrences=content.occurrences.filter(other=>other!==node);
  siblings(parent).filter(other=>other!==node).forEach((other,order)=>{other.order=order;});
  if(last)content.resources=content.resources.filter(item=>item.resourceId!==node.resourceId);
  const next=siblings(parent).at(index+1)??siblings(parent).at(index-1);
  commit({focus:next?.occurrenceId??parent});
  if(!next&&parent===null)name.focus();
 }
 render();renderLibrary();area.append(library);
 return area;
}

// Task keys stay internal. Breadcrumbs follow the order in which a researcher sees the tree.
const pathDisplayKey=path=>path.normalize('NFC').replace(/\s+/gu,' ').trim();

function groupRows(rows,keyFor){
 const groups=new Map();
 for(const row of rows){
  const key=keyFor(row),group=groups.get(key)??[];
  group.push(row);groups.set(key,group);
 }
 return groups;
}

function taskPathRows(occurrences,labels){
 const siblings=groupRows(occurrences,parentOf);
 // The buckets are private arrays; sorting them does not reorder the draft.
 for(const group of siblings.values())group.sort((a,b)=>a.order-b.order);
 const rows=[],seen=new Set();
 function visit(node,ancestors){
  if(seen.has(node.occurrenceId))return;
  seen.add(node.occurrenceId);
  const label=node.displayLabel??labels.get(node.resourceId)??'Unnamed item';
  const path=[...ancestors,label];
  rows.push({id:node.occurrenceId,item:node.resourceId,path:path.join(' › ')});
  for(const child of siblings.get(node.occurrenceId)??[])visit(child,path);
 }
 for(const root of siblings.get(null)??[])visit(root,[]);
 return rows;
}

function distinguishTaskPaths(rows){
 const byPath=groupRows(rows,row=>pathDisplayKey(row.path)),names=new Set(byPath.keys());
 for(const [path,matches] of byPath){
  if(matches.length<2)continue;
  for(const [index,row] of matches.entries()){
   let suffix=' (path '+(index+1)+' of '+matches.length+')';
   while(names.has(path+suffix))suffix+=' · another match';
   row.path+=suffix;
   names.add(path+suffix);
  }
 }
}

function taskPathIndex(content){
 const labels=new Map(content.resources.map(row=>[row.resourceId,row.label]));
 const rows=taskPathRows(content.occurrences,labels);
 distinguishTaskPaths(rows);
 return {rows,labels,byItem:groupRows(rows,row=>row.item),byId:new Map(rows.map(row=>[row.id,row]))};
}

function ruleMode(task){
 return task.acceptedResourceIds.length&&!task.acceptedOccurrenceIds.length?'linked':'exact';
}

function amendExactRule(before,row,checked,byId){
 const paths=new Set(before.paths),items=new Set(before.items);
 if(checked){
  paths.add(row.id);items.add(row.item);
 }else{
  paths.delete(row.id);
  if(![...paths].some(id=>byId.get(id)?.item===row.item))items.delete(row.item);
  // In V2 an empty path list means all paths; clear both lists rather than broadening the rule.
  if(!paths.size)items.clear();
 }
 return {paths,items};
}

function amendTaskRule(task,mode,row,checked,index){
 const same=ruleMode(task)===mode;
 const before={paths:same?task.acceptedOccurrenceIds:[],items:same?task.acceptedResourceIds:[]};
 let next;
 if(mode==='exact'){
  next=amendExactRule(before,row,checked,index.byId);
 }else{
  const items=new Set(before.items);
  if(checked)items.add(row.item);else items.delete(row.item);
  next={items,paths:new Set()};
 }
 if(next.items.size>20)return 'Choose up to 20 different items.';
 if(next.paths.size>100)return 'Choose up to 100 specific paths.';
 task.acceptedResourceIds=[...next.items];
 task.acceptedOccurrenceIds=[...next.paths];
 return '';
}

function taskRuleSummary(task,{rows,byItem},list,notes){
 const items=new Set(task.acceptedResourceIds),paths=new Set(task.acceptedOccurrenceIds);
 const selected=rows.filter(row=>items.has(row.item)&&(!paths.size||paths.has(row.id)));
 list.replaceChildren(...selected.map(row=>element('li',row.path)));
 if(!selected.length)list.append(element('li','No destination selected.'));
 const acceptedItems=new Set(selected.map(row=>row.item)),acceptedPaths=new Set(selected.map(row=>row.id));
 const alternatives=rows.filter(row=>acceptedItems.has(row.item)&&!acceptedPaths.has(row.id));
 notes.replaceChildren();
 if(paths.size>selected.length)notes.append(element('p','A saved path is no longer available. Review the accepted destinations.'));
 for(const row of alternatives){
  notes.append(element('p','Not selected: '+row.path+' (the same item shown in another place)'));
 }
 const extra=[...items].filter(item=>!acceptedItems.has(item));
 for(const item of extra){
  const path=byItem.get(item)?.[0]?.path;
  const message=path?'Finding '+path+' is tracked, but none of its paths is accepted.':'A previously selected item is no longer in the tree.';
  notes.append(element('p',message));
 }
}

function linkedItemChoices({byItem,labels},task){
 const choices=[];
 for(const [item,rows] of byItem){
  const paths=rows.slice(0,2).map(row=>row.path);
  if(rows.length>2)paths.push('and '+count(rows.length-2,'other path'));
  choices.push({item,path:paths.join('; ')});
 }
 for(const [position,item] of task.acceptedResourceIds.entries()){
  if(byItem.has(item))continue;
  const label=labels.get(item)??'Unnamed item';
  choices.push({item,path:label+' (not in the tree · choice '+(position+1)+')'});
 }
 return choices;
}

function taskChoice(row,checked,onChange){
 const label=element('label',row.path),input=element('input','',{type:'checkbox'});
 input.checked=checked;
 input.onchange=()=>onChange(input);
 label.prepend(input);
 return label;
}

function renderTaskChoices(choices,state,{task,index,onChoose}){
 const linked=state.mode==='linked';
 const same=ruleMode(task)===state.mode;
 const checkedIds=new Set(linked?task.acceptedResourceIds:task.acceptedOccurrenceIds);
 const rows=linked?linkedItemChoices(index,task):index.rows;
 choices.replaceChildren(element('legend',linked?'Items to accept':'Paths to accept'));
 if(!rows.length)choices.append(element('p','Add items to your tree to choose a destination.'));
 for(const row of rows){
  choices.append(taskChoice(row,same&&checkedIds.has(linked?row.item:row.id),input=>onChoose(row,input)));
 }
}

function taskModePicker(task,state,onChange){
 const modes=element('fieldset','',{class:'r2-task-modes'});
 modes.append(element('legend','Which paths count?'));
 for(const [value,text] of [['exact','Specific paths'],['linked','Any linked path']]){
  const label=element('label',text),radio=element('input','',{type:'radio',name:'task-answer-mode-'+task.taskId});
  radio.checked=state.mode===value;
  radio.onchange=()=>{state.mode=value;onChange();};
  label.prepend(radio);modes.append(label);
 }
 return modes;
}

function taskModeHint(task,mode){
 const copy=mode==='linked'?'When you choose an item, every path to it counts, including links added later.':'Choose each path that should count.';
 if(task.acceptedResourceIds.length&&ruleMode(task)!==mode)return copy+' Your first choice replaces the current answer.';
 return copy;
}

function taskDestinations(task,index,open,{button,changed}){
 const destinations=element('div','',{class:'r2-destinations'});
 const accepted=element('ul','',{'data-testid':'r2-accepted-paths'});
 const notes=element('div','',{class:'r2-task-path-notes'});
 const status=element('p','',{class:'r2-task-choice-status',role:'status'});
 const targets=element('details','',{class:'r2-targets'});
 targets.open=open.has(task.taskId)||!task.acceptedResourceIds.length;
 targets.ontoggle=()=>{if(targets.open)open.add(task.taskId);else open.delete(task.taskId);};
 const choices=element('fieldset','',{class:'target-list'});
 const hint=element('p','',{class:'r2-task-choice-hint'});
 const state={mode:ruleMode(task)};
 const summary=element('summary','Choose accepted destinations');
 const clear=button('Clear accepted destinations','r2-clear-task-destinations',async()=>{
  task.acceptedResourceIds=[];
  task.acceptedOccurrenceIds=[];
  state.mode='exact';
  modes.querySelector('input').checked=true;
  redraw();updateRule();changed();summary.focus();
 },'text-button');
 function updateRule(){
  taskRuleSummary(task,index,accepted,notes);
  clear.hidden=!task.acceptedResourceIds.length&&!task.acceptedOccurrenceIds.length;
  hint.textContent=taskModeHint(task,state.mode);
 }
 function onChoose(row,input){
  status.textContent=amendTaskRule(task,state.mode,row,input.checked,index);
  if(status.textContent){input.checked=!input.checked;return;}
  updateRule();changed();
 }
 function redraw(){
  status.textContent='';
  renderTaskChoices(choices,state,{task,index,onChoose});
  hint.textContent=taskModeHint(task,state.mode);
 }
 const modes=taskModePicker(task,state,redraw);
 targets.append(summary,modes,hint,status,choices,clear);
 destinations.append(element('h4','Accepted destination · private, not shown to participants'),accepted,notes,targets);
 redraw();updateRule();
 return destinations;
}

export function treeTasksR2({content,changed,button,field}){
 const area=panel('Study tasks','Participants see one task at a time. The accepted destination stays private.',count(content.tasks.length,'task'),{class:'r2-panel r2-tasks-panel','aria-label':'Study tasks'});
 const cards=element('div','',{class:'r2-task-list'});area.append(cards);
 const open=new Set(),paths=taskPathIndex(content);
 const taskCount=area.querySelector('[data-testid=r2-item-count]');
 function render(){
  cards.replaceChildren();taskCount.textContent=count(content.tasks.length,'task');
  for(const [index,task] of content.tasks.entries()){
   const row=element('article','',{class:'task-editor r2-task','data-task-id':task.taskId});
   const head=element('div','',{class:'r2-task-head'}),actions=element('details','',{class:'r2-task-actions'});actions.append(element('summary','Task actions'));
   function reorder(to){[content.tasks[to],content.tasks[index]]=[content.tasks[index],content.tasks[to]];changed();render();focusTask(task.taskId);}
   if(index>0)actions.append(button('Move task earlier','u3-task-earlier',async()=>reorder(index-1)));
   if(index+1<content.tasks.length)actions.append(button('Move task later','u3-task-later',async()=>reorder(index+1)));
   actions.append(button('Remove task','u3-remove-task',async()=>{
    content.tasks.splice(index,1);open.delete(task.taskId);changed();render();focusTask(content.tasks[Math.min(index,content.tasks.length-1)]?.taskId);
   }));
   const prompt=field('Task prompt · shown to participants',task.prompt,value=>{task.prompt=value;},{tag:'textarea',name:'Task prompt'});
   prompt.querySelector('textarea').rows=1;
   head.append(element('h3','Task '+(index+1)),actions);row.append(head,prompt,taskDestinations(task,paths,open,{button,changed}));cards.append(row);
  }
  if(!content.tasks.length)cards.append(element('p','No tasks yet. Add a prompt and choose where it should lead.',{class:'r2-guidance'}));
  add.disabled=content.tasks.length>=20;
 }
 function focusTask(key){(key?cards.querySelector('[data-task-id="'+CSS.escape(key)+'"] textarea'):add)?.focus();}
 const add=button('Add task','u3-add-task',async()=>{addTreeTask(content);changed();render();focusTask(content.tasks.at(-1).taskId);});
 const guide=area.querySelector(':scope > .r2-guidance');
 const tools=element('div','',{class:'r2-task-tools'});
 guide.replaceWith(tools);tools.append(guide,add);render();return area;
}
