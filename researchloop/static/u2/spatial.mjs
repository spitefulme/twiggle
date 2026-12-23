import {namingControls} from '../shared/participant-system.mjs';
import {icon,setIcon,iconLabel} from '../shared/icons.mjs';
import {element,announce} from '../u1/api.mjs';
import {validateLabel} from './unicode.mjs';
import {loadLayout,saveLayout,worldBounds,clampViewport,fitViewport,legalCreationParent,placeholderGroups,sortingPhase,cardSubgroupTarget,isMobileFlow,desktopColumns,previewGroupPlacement} from './spatial-model.mjs';

export function inlineRename({node,item,operate,pending}){
 const head=item.querySelector(':scope > .u2-group-header'),title=head.querySelector('.u2-group-title');
 if(head.querySelector('input')){head.querySelector('input').focus();return;}
 const {form:editor,input,save,cancel}=namingControls(node.label),error=element('p','',{role:'alert',class:'spatial-name-error'});input.setAttribute('aria-label','Name '+node.label);editor.onsubmit=event=>event.preventDefault();
 input.value=node.label;title.hidden=true;head.classList.add('is-editing');
 head.insertBefore(editor,title.closest('.spatial-group-name')??title);
 const required=head.querySelector('[data-testid=group-name-required]');if(required)required.hidden=true;
 const finish=()=>{editor.remove();error.remove();head.classList.remove('is-editing');if(required)required.hidden=false;title.hidden=false;title.focus({preventScroll:true});};
 let retry=null,saving=false;
 setIcon(save,'check');setIcon(cancel,'x');
 cancel.onclick=()=>{if(saving||pending()){error.textContent='Outcome unknown. Retry this exact name or reload saved state.';return;}finish();};
 save.onclick=async()=>{
  if(saving)return;
  const raw=retry??input.value,result=validateLabel(raw,{participant:true});
  if(!result.valid){error.textContent='Enter a name of 1–7 words, at most 120 graphemes, without unsafe formatting.';input.focus();return;}
  retry=raw;input.disabled=true;save.disabled=true;saving=true;
  try{await operate('rename-group',{groupId:node.groupId,label:raw});}
  catch(problem){error.textContent=problem.message;input.disabled=pending();if(!pending())retry=null;save.setAttribute('aria-label',pending()?'Retry exact group name':'Save group name');}
  finally{save.disabled=false;saving=false;}
 };
 input.oninput=()=>{error.textContent='';};
 input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();save.click();}if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel.click();}};
 editor.append(input,save,cancel);head.after(error);input.focus({preventScroll:true});input.select();
}

function guidanceCopy(view,phase,showNaming){
 if(showNaming){const noun=phase.missing===1?'group':'groups';return 'Name '+phase.missing+' '+noun+' before submitting.';}
 if(phase.phase!=='sorting')return 'All cards placed. Submit your response when you are ready.';
 return view.mode==='closed'?'Drag cards into the fixed groups, or use Move… from a card menu.':'Drop a card on empty canvas to create a group, or on a grouped card to make a subgroup.';
}

export function installSpatial({root,unsorted,groups,view,controller,control,sessionId,lastChange,layoutStorage,namingValidation=false}){
 root.classList.add('spatial-sort');
 let storage=layoutStorage;if(storage===undefined)try{storage=localStorage;}catch{}
 const layout=loadLayout(storage,sessionId),persist=()=>saveLayout(storage,sessionId,layout);
 const mobileWidth=()=>isMobileFlow(innerWidth)||innerWidth===768;
 let mobile=mobileWidth();
 const canvas=element('section','',{class:'spatial-canvas','data-testid':'sort-canvas','aria-label':'Sorting groups',tabindex:'0'}),world=element('div','',{class:'spatial-world','data-testid':'sort-world'});
 const toolbar=element('nav','',{class:'spatial-tools','aria-label':'Canvas view controls'});
 groups.before(canvas);canvas.append(world,toolbar);world.append(groups);
 const roots=[...groups.querySelectorAll(':scope > .u2-sort-group')],idOf=item=>item.dataset.groupId;
 const position=item=>layout.positions[idOf(item)];
 let nextDesktopPosition={x:16,y:112};
 // Mobile never reads or writes geometry. Missing desktop positions are initialized on desktop only.
 function desktopPositions(){const groupWidth=roots[0]?parseFloat(window.getComputedStyle(roots[0]).width)||340:340,columns=desktopColumns(canvas.getBoundingClientRect().width||innerWidth,groupWidth);let x=16,y=112,rowHeight=0;roots.forEach((item,index)=>{
  const id=idOf(item);let p=layout.positions[id];
  if(!p||![p.x,p.y].every(Number.isFinite))layout.positions[id]={x,y};
  if(layout.nextPosition&&lastChange?.operationKind.startsWith('create-')&&!lastChange.priorGroupIds.includes(id)){layout.positions[id]={...layout.nextPosition};delete layout.nextPosition;}
  item.style.left=position(item).x+'px';item.style.top=position(item).y+'px';
  rowHeight=Math.max(rowHeight,item.offsetHeight||320);x=position(item).x+(parseFloat(window.getComputedStyle(item).width)||340)+20;
  if((index+1)%columns===0){x=16;y+=rowHeight+20;rowHeight=0;}
 });nextDesktopPosition={x,y};}
 const size=()=>({width:canvas.clientWidth||innerWidth,height:canvas.clientHeight||Math.max(300,innerHeight-144)});
 const objects=()=>roots.map(item=>({...position(item),width:item.offsetWidth||320,height:item.offsetHeight||160}));
 let bounds=worldBounds([],size()),viewport=layout.viewport??{x:0,y:0,scale:1},panMode=false,space=false,pan=null,drag=null;
 const zoom=element('span','100%',{'data-testid':'canvas-zoom'});
 const apply=()=>{root.dataset.layout=mobile?'mobile-list':'desktop-canvas';root.classList.toggle('mobile-flow',mobile);toolbar.hidden=mobile;if(mobile){world.style.transform='none';roots.forEach(item=>{item.style.removeProperty('left');item.style.removeProperty('top');});return;}viewport=clampViewport(viewport,bounds,size());world.style.transform=`translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`;zoom.textContent=Math.round(viewport.scale*100)+'%';layout.viewport={...viewport};};
 const panButton=control('Move canvas','canvas-pan',async()=>{panMode=!panMode;panButton.setAttribute('aria-pressed',String(panMode));canvas.classList.toggle('pan-enabled',panMode);},'text-button');panButton.setAttribute('aria-pressed','false');panButton.title='Move the canvas view, not the groups. You can also hold Space on the background.';
 panButton.prepend(icon('hand'));
 const changeZoom=factor=>{if(mobile)return;const old=viewport.scale,next=Math.max(.25,Math.min(1.5,old*factor)),s=size();viewport={scale:next,x:s.width/2-(s.width/2-viewport.x)*next/old,y:s.height/2-(s.height/2-viewport.y)*next/old};apply();persist();};
 toolbar.append(panButton,setIcon(control('','canvas-zoom-out',async()=>changeZoom(1/1.2),'text-button'),'minus'),zoom,setIcon(control('','canvas-zoom-in',async()=>changeZoom(1.2),'text-button'),'plus'),control('Fit','canvas-fit',async()=>{if(mobile)return;bounds=worldBounds(objects(),size());viewport=fitViewport(bounds,size());apply();persist();},'text-button'));
 toolbar.querySelector('[data-testid=canvas-fit]').setAttribute('aria-label','Fit all groups');
 const phase=sortingPhase(view),banner=element('section','',{class:'spatial-guidance','data-testid':'sort-guidance','data-phase':{sorting:'sort',naming:'name',review:'review'}[phase.phase],'aria-label':'Sorting guidance'});
 const showNaming=namingValidation&&phase.missing>0;
 banner.append(element('span',guidanceCopy(view,phase,showNaming),{class:'spatial-guidance-copy'}));
 function focusMissing(){const missing=placeholderGroups(view.groups)[0],item=missing&&[...groups.querySelectorAll('[data-group-id]')].find(n=>idOf(n)===missing.groupId);if(!item)return;
  for(let n=item.parentElement;n&&n!==root;n=n.parentElement)if(n.classList.contains('u2-group-body')){n.hidden=false;const button=n.parentElement.querySelector(':scope > .u2-group-header [data-testid=sort-group-disclosure]');button?.setAttribute('aria-expanded','true');if(button){setIcon(button,'chevron-down');button.setAttribute('aria-label','Collapse '+view.groups.find(g=>g.groupId===idOf(n.parentElement))?.label);}}
  item.dispatchEvent(new Event('request-rename'));if(mobile)item.scrollIntoView({block:'nearest'});else{bounds=worldBounds(objects(),size());viewport=fitViewport(bounds,size());apply();persist();}item.querySelector('input')?.focus({preventScroll:true});
 }
 if(showNaming)banner.append(control('Name groups','name-groups',async()=>focusMissing(),'text-button'));
 banner.hidden=!!layout.guidanceDismissed;
 const dismiss=control('','guidance-dismiss',async()=>{layout.guidanceDismissed=true;persist();banner.hidden=true;},'text-button');setIcon(dismiss,'x');dismiss.setAttribute('aria-label','Dismiss sorting guidance');banner.append(dismiss);
 root.prepend(banner);
 const tray=element('div','',{class:'spatial-tray-cards','data-testid':'unsorted-strip',tabindex:'0','aria-label':'Unsorted cards — scroll for more'});
 for(const child of [...unsorted.children])if(!child.matches('h2,.list-toggle'))tray.append(child);
 const toggle=control(layout.trayHidden?'Show':'Hide','tray-toggle',async()=>{layout.trayHidden=!layout.trayHidden;updateTray();persist();},'text-button');
 const updateTray=()=>{tray.hidden=layout.trayHidden;unsorted.classList.toggle('is-collapsed',layout.trayHidden);toggle.textContent=layout.trayHidden?'Show':'Hide';toggle.setAttribute('aria-label',layout.trayHidden?'Show unsorted cards':'Hide unsorted cards');toggle.setAttribute('aria-expanded',String(!layout.trayHidden));};
 unsorted.querySelector('.list-toggle')?.remove();
 const scrollTray=direction=>tray.scrollBy(mobile?{left:direction*Math.max(180,tray.clientWidth*.8),behavior:'smooth'}:{top:direction*180,behavior:'smooth'});
 unsorted.append(control('','tray-previous',async()=>scrollTray(-1),'text-button'),tray,control('','tray-next',async()=>scrollTray(1),'text-button'),toggle);updateTray();
 function trayChrome(){
  unsorted.classList.toggle('has-overflow',!tray.hidden&&(mobile?tray.scrollWidth>tray.clientWidth+2:tray.scrollHeight>tray.clientHeight+2));
  for(const [id,symbol,label]of mobile?[['tray-previous','arrow-left','Scroll unsorted cards left'],['tray-next','arrow-right','Scroll unsorted cards right']]:[['tray-previous','arrow-up','Scroll unsorted cards up'],['tray-next','arrow-down','Scroll unsorted cards down']]){const button=unsorted.querySelector('[data-testid='+id+']');setIcon(button,symbol);button.setAttribute('aria-label',label);}
 }
 trayChrome();
 // Reveal a focused offscreen card in this strip only, never scroll the pinned tray or body.
 tray.addEventListener('focusin',event=>{
  if(!mobile)return;const row=event.target.closest('.u2-card-row,.u2-reorder-target');if(!row||!tray.contains(row))return;
  const box=tray.getBoundingClientRect();if(box.right<=box.left)return;
  const card=row.getBoundingClientRect(),left=card.left<box.left+4?card.left-box.left-4:card.right>box.right-4?card.right-box.right+4:0;
  if(left)tray.scrollBy({left,behavior:'instant'});
 },{signal:controller.abort.signal});
 for(const [id,label] of Object.entries({'canvas-zoom-out':'Zoom out','canvas-zoom-in':'Zoom in'}))root.querySelector('[data-testid='+id+']')?.setAttribute('aria-label',label);
 // Toast and Undo belong to the chrome, never to the transformed world.
 for(const notice of [...groups.querySelectorAll(':scope > .u2-change-toast,:scope > .u2-undo')])root.append(notice);
 if(view.mode!=='closed')controller.target(canvas,{kind:'create',parent:null,label:'New group on empty canvas'});
 const trayTarget={kind:'move',parent:null,label:'Move to Unsorted',node:unsorted};
 const preview=element('div','',{class:'spatial-group-preview','data-testid':'new-group-preview','aria-hidden':'true'});preview.hidden=true;world.append(preview);
 function placePositions(positions){for(const item of roots){const p=positions[idOf(item)];if(p){layout.positions[idOf(item)]={...p};item.style.left=p.x+'px';item.style.top=p.y+'px';}}}
 function reset(){preview.hidden=true;if(drag){if(!drag.saved){viewport=drag.viewport;placePositions(drag.positions);}drag.item.classList.remove('spatial-dragging-group');drag=null;}if(!mobile)bounds=worldBounds(objects(),size());apply();}
 function pointer(event,target){
  preview.hidden=true;const source=controller.source,r=canvas.getBoundingClientRect();
  // Explicit before/after targets must win over tray, subgroup and spatial hit-testing.
  if(target?.node.classList.contains('u2-reorder-target')&&target.node.dataset.dropValid==='true')return target;
  const hits=document.elementsFromPoint(event.clientX,event.clientY),tr=unsorted.getBoundingClientRect();
  const inTray=event.clientX>=tr.left&&event.clientX<=tr.right&&event.clientY>=tr.top&&event.clientY<=tr.bottom;
  const card=hits.map(n=>n.closest('.u2-card-row[data-card-id]')).find(n=>n&&root.contains(n));
  const pair=card&&cardSubgroupTarget(view,source,card.dataset.cardId);
  if(inTray)return null;
  if(!inTray&&(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom))return null;
  const point=inTray?{x:nextDesktopPosition.x+24,y:nextDesktopPosition.y+28}:mobile?{x:event.clientX-r.left+canvas.scrollLeft,y:event.clientY-r.top+canvas.scrollTop}:{x:(event.clientX-r.left-viewport.x)/viewport.scale,y:(event.clientY-r.top-viewport.y)/viewport.scale};
  const hovered=hits.map(n=>n.closest('.u2-sort-group')).find(n=>n&&world.contains(n));
  if(source.kind==='group'){
   if(mobile)return hovered?target?.kind==='move'&&!target.targetCardId?target:{kind:'move',parent:idOf(hovered),label:'Move into group',node:hovered}:target;
   const item=roots.find(n=>idOf(n)===source.id);if(!item)return target;
   if(!drag){drag={id:source.id,item,original:{...position(item)},positions:structuredClone(layout.positions),boxes:roots.map(n=>({id:idOf(n),...position(n),width:n.offsetWidth||320,height:n.offsetHeight||160,fixed:view.groups.find(g=>g.groupId===idOf(n))?.owner!=='participant'})),start:{x:controller.pending.x,y:controller.pending.y},saved:false,initialBounds:{...bounds},viewport:{...viewport}};item.classList.add('spatial-dragging-group');}
   const max=480;let x=drag.original.x+(event.clientX-drag.start.x)/viewport.scale,y=drag.original.y+(event.clientY-drag.start.y)/viewport.scale;
   x=Math.max(drag.initialBounds.left-max,Math.min(drag.initialBounds.right+max-320,x));y=Math.max(drag.initialBounds.top-max,Math.min(drag.initialBounds.bottom+max-100,y));
   placePositions(previewGroupPlacement(drag.boxes,source.id,{x,y}));bounds=worldBounds(objects(),size());controller.ghost.hidden=true;
   return {kind:'geometry',parent:view.groups.find(g=>g.groupId===source.id)?.parentGroupId??null,node:item,label:'Place group here — layout saves in this browser'};
  }
  // The card centre still creates a subgroup; only the current edge previews ordering.
  if(card&&controller.root.dataset.pointerPickup==='true'&&source.kind==='card'){
   const box=card.getBoundingClientRect(),parent=view.membership[card.dataset.cardId];
   if(parent&&(event.clientY<box.top+Math.min(14,box.height*.22)||event.clientY>box.bottom-Math.min(14,box.height*.22))){
    const placements=view.placements.filter(p=>p.groupId===parent).sort((a,b)=>a.order-b.order),index=placements.findIndex(p=>p.cardId===card.dataset.cardId)+(event.clientY>box.top+box.height/2?1:0);
    const insertion=controller.targets.find(t=>t.accepts==='card'&&t.parent===parent&&t.index===index);
    if(insertion&&!controller.eligible(source,insertion)){
     const container=insertion.node.parentElement,rect=container.getBoundingClientRect(),scale=mobile?1:viewport.scale;
     const edge=event.clientY>box.top+box.height/2?box.bottom+4*scale:box.top-4*scale;
     insertion.node.style.top=(edge-rect.top)/scale+'px';return insertion;
    }
   }
  }
  if(card&&!pair&&view.mode!=='closed')return null;
  if(pair)target={...pair,node:card,world:true,point};
  else if(hovered)return {kind:'move',parent:idOf(hovered),node:hovered,label:'Add card to group'};
  else if(target?.kind==='create')target={...target,world:true,point};
  else if(!legalCreationParent(view,null))return target;
  else target={kind:'create',parent:null,node:canvas,label:'Release to create a new group with this card',world:true,point};
  if(target?.kind==='create'&&legalCreationParent(view,target.parent)&&!controller.eligible(source,target)){
   preview.replaceChildren(element('span','Group '+(view.nextGroupNumber??1)),element('div',source.label,{class:'spatial-preview-card'}));
   if(target.targetCardId)preview.append(element('div',view.cards.find(c=>c.cardId===target.targetCardId).label,{class:'spatial-preview-card'}));
   if(inTray){const rect=card.getBoundingClientRect();preview.style.position='fixed';preview.style.left=Math.max(8,Math.min(innerWidth-348,rect.right+8))+'px';preview.style.top=Math.max(8,Math.min(innerHeight-220,rect.top))+'px';root.append(preview);}
   else{world.append(preview);preview.style.position='absolute';preview.style.left=Math.max(0,point.x-24)+'px';preview.style.top=Math.max(0,point.y-28)+'px';}preview.hidden=false;controller.ghost.hidden=true;
  }
  return target;
 }
 controller.spatial={pointer,reset,mobileFlow:()=>mobile,scrollContainer:canvas,trayScrollContainer:tray,commitGeometry(){if(mobile)return;if(drag){layout.geometryUndo=drag.positions;drag.saved=true;}persist();layoutUndo.hidden=!layout.geometryUndo;announce('Group position saved in this browser');},prepareCreate(target){if(!mobile&&target.parent===null&&target.point&&!target.targetCardId){layout.nextPosition={x:target.point.x-24,y:target.point.y-28};persist();}}};
 const layoutUndo=control('Undo layout','layout-undo',async()=>{if(controller.source)controller.cancel();if(!layout.geometryUndo)return;placePositions(layout.geometryUndo);delete layout.geometryUndo;layoutUndo.hidden=true;bounds=worldBounds(objects(),size());apply();persist();announce('Previous group layout restored');},'text-button spatial-layout-undo');layoutUndo.hidden=!layout.geometryUndo;root.append(layoutUndo);
 const signal=controller.abort.signal;
 canvas.addEventListener('pointerdown',event=>{if(mobile||event.button!==0||controller.source||!(panMode||space)||event.target.closest('button,input,details,.u2-sort-group,.spatial-tools'))return;event.preventDefault();pan={pointer:event.pointerId,x:event.clientX,y:event.clientY,original:{...viewport}};canvas.setPointerCapture(event.pointerId);},{signal});
 canvas.addEventListener('pointermove',event=>{if(!pan||event.pointerId!==pan.pointer)return;viewport={...pan.original,x:pan.original.x+event.clientX-pan.x,y:pan.original.y+event.clientY-pan.y};apply();},{signal});
 canvas.addEventListener('pointerup',()=>{if(pan){pan=null;persist();}},{signal});
 canvas.addEventListener('pointercancel',()=>{if(pan){viewport=pan.original;pan=null;apply();}},{signal});
 document.addEventListener('keydown',event=>{if(!mobile&&event.key===' '&&!event.target.closest('button,input,textarea,select,summary')&&!controller.source){event.preventDefault();space=true;canvas.classList.add('pan-enabled');}if(event.key==='Escape'&&pan){viewport=pan.original;pan=null;apply();}},{signal});
 document.addEventListener('keyup',event=>{if(event.key===' '){space=false;canvas.classList.toggle('pan-enabled',!mobile&&panMode);}},{signal});
 window.addEventListener('blur',()=>{space=false;canvas.classList.toggle('pan-enabled',!mobile&&panMode);if(pan){viewport=pan.original;pan=null;apply();}},{signal});
 const resize=new ResizeObserver(()=>{
  const next=mobileWidth();if(next!==mobile){if(controller.source)controller.cancel();pan=null;space=false;mobile=next;if(!mobile){viewport=layout.viewport??viewport;desktopPositions();}canvas.classList.toggle('pan-enabled',!mobile&&panMode);}
  trayChrome();
  if(!mobile)bounds=worldBounds(objects(),size());apply();
 });
 queueMicrotask(()=>{if(root.isConnected){if(!mobile)desktopPositions();resize.observe(canvas);resize.observe(tray);roots.forEach(n=>resize.observe(n));if(!mobile)bounds=worldBounds(objects(),size());apply();if(!mobile)persist();}});
 controller.abort.signal.addEventListener('abort',()=>resize.disconnect(),{once:true});
 root.openInstructions=()=>{
  layout.guidanceDismissed=false;persist();banner.hidden=false;
  const modal=element('dialog','',{'aria-label':'Sorting instructions','data-testid':'sort-instructions',class:'spatial-instructions'});
  const task=element('section','',{class:'participant-study-task'});task.append(element('h3','Your task'),element('p',view.instructionText??'',{'data-testid':'study-instructions',class:'participant-instruction-text'}));
  const content=element('div','',{class:'participant-instructions-content'}),tips=element('ul','',{class:'participant-instruction-list'});
  const essentials=view.mode==='closed'?['Put each card in the group that fits best.','Use a card’s menu to move it without dragging.','Check your groups before you finish.']:['Drag a card onto empty space to make a group.','Put related cards together.','Name your groups before you finish.'];
  for(const text of essentials)tips.append(element('li',text));
  const more=element('details','',{class:'participant-instructions-more'}),advanced=element('ul');more.append(element('summary','More ways to sort'));
  for(const text of ['Card menu: choose Move…'+(view.mode==='closed'?'.':' or Group with….'),...(view.mode==='closed'?['The fixed groups cannot be changed.']:['Subgroups: drop a card onto a card already in a group.']),'Touch: scroll on labels. Hold a grip to drag.','Keyboard: Space to pick up, arrows to choose, Enter to place, Esc to cancel.','Group arrows collapse or expand. On desktop, Move canvas changes the view.'])advanced.append(element('li',text));
  more.append(advanced,element('p','Card placements and names save to the study. The desktop layout is remembered only in this browser.',{class:'spatial-persistence-note','data-testid':'geometry-persistence-contract'}));
  content.append(task,element('h3','How to sort'),tips,more);
  const footer=element('div','',{class:'participant-instructions-footer'});footer.append(control(layout.started?'Close help':'Start sorting','sort-start',async()=>modal.close(),'primary'));
  modal.append(element('h2','Make sense of the cards'),content,footer);
  modal.onclose=()=>{layout.started=true;persist();modal.remove();};root.append(modal);modal.showModal();const heading=modal.querySelector('h2');heading.tabIndex=-1;heading.focus({preventScroll:true});modal.scrollTop=0;
 };
 queueMicrotask(()=>{if(root.isConnected&&!layout.started)root.openInstructions();});
}
