import {element} from '../u1/api.mjs';
import {namingPageControls} from './naming-evidence.mjs';

// Participant-authored category wording on Tree branches. Presentation only: the
// names controller supplies exact direct card-set counts; nothing here saves.
export const SHOWN_NAMES=3;
const HIDE_DELAY=150;

export function responsesText(count){return count+' '+(count===1?'response':'responses');}
export function leadingNames(entries,limit=SHOWN_NAMES){return {shown:entries.slice(0,limit),hidden:Math.max(0,entries.length-limit)};}
export function remainingNamesText(hidden){return '+'+hidden+' '+(hidden===1?'name':'names');}
export function namesScopeNote({cards,total,respondents}){
 const unit=cards===1?'card':'cards';
 return 'Exact matches only: distinct responses (of '+total+') whose own group held exactly these '+cards+' '+unit+'. Wording is verbatim. Counts overlap, so don’t add them – '+respondents+' of '+total+' responses used at least one of these names.';
}
function media(query,fallback){return window.matchMedia?.(query)?.matches??fallback;}
const finePointer=()=>media('(hover:hover) and (pointer:fine)',true);
const narrowViewport=()=>media('(max-width:600px)',false);
function isInteractive(target){return !!target?.closest?.('button,a[href],input,select,textarea,summary,[tabindex]');}
function relativeRect(target,canvas){
 const a=target.getBoundingClientRect(),c=canvas.getBoundingClientRect();
 return {left:a.left-c.left,top:a.top-c.top,right:a.right-c.left,bottom:a.bottom-c.top,width:a.width,height:a.height};
}

function paintDetailsCaption(body,caption){
 const current=body.querySelector('.branch-details-caption');
 if(caption===null){current?.remove();return;}
 const text='Researcher branch name: '+caption;
 if(!current){body.prepend(element('p',text,{class:'branch-details-caption'}));return;}
 current.textContent=text;
}

function nameDetailRows(entries,selected){
 return entries.map(entry=>{
  const row=element('li','',{class:'branch-name-row'});
  if(entry.label===selected){row.setAttribute('aria-current','true');}
  row.append(element('span',entry.label,{class:'branch-name-label'}),element('span',responsesText(entry.count),{class:'branch-name-count'}));
  return row;
 });
}

function detailsContent(context,selected,ids,close,onPage){
 const title=element('h2','Branch details',{id:ids.title,tabindex:'-1'}),closeButton=element('button','✕',{type:'button',class:'secondary branch-details-close','aria-label':'Close branch details','data-testid':'branch-name-close'});
 closeButton.onclick=()=>close(true);
 const header=element('div','',{class:'branch-details-header'});header.append(title,closeButton);
 const body=element('div','',{class:'branch-details-body'});
 paintDetailsCaption(body,context.caption);
 const list=element('ul','',{class:'branch-name-list','aria-labelledby':ids.names});
 list.append(...nameDetailRows(context.entries,selected));
 const pager=context.loadPage&&context.entries.length<context.totalNames?namingPageControls(context,context.loadPage,entries=>{
  list.replaceChildren(...nameDetailRows(entries,selected));onPage();
 }):null;
 const cards=element('ul','',{class:'branch-card-list','aria-labelledby':ids.cards});
 for(const label of context.cardLabels){const item=element('li');item.append(element('span',label,{class:'branch-card-label'}));cards.append(item);}
 body.append(element('h3','Participant names',{id:ids.names}),list);
 if(pager){body.append(pager.root);}
 body.append(element('h3','Cards in this branch ('+context.cardLabels.length+')',{id:ids.cards}),cards,
  element('p',namesScopeNote({cards:context.cardLabels.length,total:context.total,respondents:context.respondents}),{class:'branch-details-note'}));
 return {parts:[header,body],body,title,pager};
}

/* One layer per Tree in names mode. contextFor(nodeId) returns
 * {entries,respondents,total,cardLabels,caption,canEdit} or null when unavailable.
 */
export function observedNamesLayer({canvas,scroll,host,contextFor,onEdit,fallbackFocus}){
 const uid='tree-names-'+crypto.randomUUID();
 const preview=element('div','',{class:'tree-name-preview',role:'tooltip',id:uid+'-preview','data-testid':'branch-name-preview'});preview.hidden=true;
 let previewAnchor=null,hideTimer=null,pinned=null,lastPointer='',lastPointerAt=0;
 const recentPointer=()=>performance.now()-lastPointerAt<1500?lastPointer:'';
 const queries=['(hover:hover) and (pointer:fine)','(max-width:600px)'].map(query=>window.matchMedia?.(query)).filter(Boolean);

 function anchorFor(nodeId,index){return [...host.querySelectorAll('.tree-observed-name,.tree-observed-more')].find(button=>button.dataset.observedNodeId===nodeId&&button.dataset.observedIndex===String(index))??null;}
 function cancelHide(){clearTimeout(hideTimer);hideTimer=null;}
 function hidePreview(){
  cancelHide();previewAnchor?.removeAttribute('aria-describedby');previewAnchor=null;preview.hidden=true;preview.remove();
 }
 function placePreview(){
  if(!previewAnchor){return;}
  const a=relativeRect(previewAnchor,canvas),width=preview.offsetWidth,height=preview.offsetHeight,minLeft=scroll.scrollLeft+8,maxLeft=scroll.scrollLeft+scroll.clientWidth-width-8;
  let top=a.top-height-8;
  if(top<scroll.scrollTop+4){top=a.bottom+8;}
  preview.style.left=Math.max(minLeft,Math.min(a.left,maxLeft))+'px';preview.style.top=Math.max(0,top)+'px';
 }
 function showPreview(button,entry){
  if(pinned?.anchor===button){return;}
  cancelHide();if(previewAnchor&&previewAnchor!==button){previewAnchor.removeAttribute('aria-describedby');}
  previewAnchor=button;preview.textContent=entry.label+' · '+responsesText(entry.count);preview.hidden=false;canvas.append(preview);
  button.setAttribute('aria-describedby',preview.id);placePreview();
 }
 function scheduleHide(){cancelHide();hideTimer=setTimeout(hidePreview,HIDE_DELAY);}
 preview.addEventListener('pointerenter',cancelHide);preview.addEventListener('pointerleave',scheduleHide);

 function onDocumentPointer(event){
  if(!pinned||event.target===scroll||pinned.surface.contains(event.target)||pinned.anchor?.contains(event.target)){return;}
  closeDetails(!isInteractive(event.target));
 }
 function onDocumentKey(event){
  if(event.key!=='Escape'){return;}
  if(pinned&&!pinned.sheet){event.preventDefault();closeDetails(true);return;}
  if(previewAnchor){event.preventDefault();hidePreview();}
 }
 function setExpanded(button,open){
  if(!button){return;}
  button.setAttribute('aria-expanded',String(open));button.classList.toggle('is-selected',open);
  if(open){button.setAttribute('aria-controls',pinned.surface.id);}else{button.removeAttribute('aria-controls');}
 }
 function closeDetails(restore){
  if(!pinned){return;}
  const closing=pinned,focusInside=closing.surface.contains(document.activeElement);pinned=null;
  closing.pager?.dispose();
  setExpanded(closing.anchor,false);
  if(closing.sheet&&closing.surface.open){closing.surface.close();}
  closing.surface.remove();
  if(restore||focusInside){
   const target=closing.anchor?.isConnected?closing.anchor:fallbackFocus(closing.nodeId);
   target?.focus({preventScroll:true});
  }
 }
 function placePanel(){
  if(!pinned||pinned.sheet||!pinned.anchor){return;}
  const surface=pinned.anchor.closest('.tree-spatial-node'),row=relativeRect(surface,canvas),a=relativeRect(pinned.anchor,canvas),panel=pinned.surface,viewRight=scroll.scrollLeft+scroll.clientWidth-8,width=panel.offsetWidth;
  const side=row.right+40+width<=viewRight;
  panel.classList.toggle('branch-details-side',side);
  if(side){panel.style.left=(row.right+40)+'px';}else{panel.style.left=Math.max(scroll.scrollLeft+8,Math.min(a.left,viewRight-width))+'px';}
  const top=fitPanel(panel,side?row.top:a.bottom+8);
  if(side){panel.style.setProperty('--branch-details-anchor',(a.top+a.height/2-top)+'px');}
 }
 // Keep the pinned card inside the visible tree viewport without moving the camera.
 function fitPanel(panel,preferred){
  const body=panel.querySelector('.branch-details-body'),visibleTop=scroll.scrollTop+8,visibleBottom=scroll.scrollTop+scroll.clientHeight-8;
  const scrollTop=body.scrollTop;
  body.style.maxHeight='';
  const natural=panel.offsetHeight,top=Math.max(visibleTop,Math.min(preferred,visibleBottom-natural));
  if(top+natural>visibleBottom){body.style.maxHeight=Math.max(120,visibleBottom-top-(natural-body.offsetHeight))+'px';}
  panel.style.top=top+'px';body.scrollTop=scrollTop;return top;
 }
 function openDetails(button,nodeId,selected){
  const context=contextFor(nodeId);
  if(!context){return;}
  closeDetails(false);hidePreview();
  const pointer=recentPointer(),sheet=pointer==='touch'||pointer==='pen'||narrowViewport(),id=uid+'-details',ids={title:id+'-title',names:id+'-names',cards:id+'-cards'};
  const surface=sheet?element('dialog','',{class:'branch-name-sheet',id,'aria-labelledby':ids.title,'data-testid':'branch-name-sheet'}):element('section','',{class:'branch-name-details',id,role:'dialog','aria-modal':'false','aria-labelledby':ids.title,'data-testid':'branch-name-details'});
  pinned={surface,anchor:button,nodeId,selected,sheet,caption:context.caption};
  const content=detailsContent(context,selected,ids,closeDetails,placePanel);pinned.pager=content.pager;surface.append(...content.parts);
  if(context.canEdit){
   const edit=element('button','Edit branch name',{type:'button',class:'secondary branch-details-edit'});
   edit.onclick=()=>{const origin=pinned?.anchor;closeDetails(false);onEdit(nodeId,origin);};content.body.append(edit);
  }
  setExpanded(button,true);
  if(sheet){
   surface.addEventListener('cancel',event=>{event.preventDefault();closeDetails(true);});
   surface.addEventListener('close',()=>{if(pinned?.surface===surface){closeDetails(true);}});
   surface.addEventListener('click',event=>{if(event.target===surface){closeDetails(true);}});
   document.body.append(surface);surface.showModal();
  }else{
   surface.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeDetails(true);}});
   canvas.append(surface);placePanel();
  }
  content.title.focus({preventScroll:true});
 }
 function bind(button,nodeId,index,entry){
  button.dataset.observedNodeId=nodeId;button.dataset.observedIndex=String(index);
  button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-expanded','false');
  button.addEventListener('pointerdown',event=>{lastPointer=event.pointerType||'mouse';lastPointerAt=performance.now();});
  button.addEventListener('click',()=>{openDetails(button,nodeId,entry?.label??null);lastPointerAt=0;});
  if(!entry){return;}
  button.addEventListener('pointerenter',event=>{if((event.pointerType??'mouse')==='mouse'&&finePointer()){showPreview(button,entry);}});
  button.addEventListener('pointerleave',()=>{if(previewAnchor===button){scheduleHide();}});
  button.addEventListener('focus',()=>{if(!recentPointer()){showPreview(button,entry);}});
  button.addEventListener('blur',()=>{if(previewAnchor===button){hidePreview();}});
 }
 function namesRow(nodeId,entries,heading,totalNames=entries.length,inlineLimit=SHOWN_NAMES){
  const row=element('div','',{class:'tree-observed-names',role:'group','aria-label':'Participant names for '+heading}),{shown}=leadingNames(entries,inlineLimit),hidden=totalNames-shown.length;
  shown.forEach((entry,index)=>{
   if(index){row.append(element('span','·',{class:'tree-name-separator','aria-hidden':'true'}));}
   const button=element('button',entry.label,{type:'button',class:'tree-observed-name','aria-label':entry.label+' · participant name · '+responsesText(entry.count)});
   bind(button,nodeId,index,entry);row.append(button);
  });
  if(hidden&&(inlineLimit!==1||!shown.length)){
   const more=element('button',remainingNamesText(hidden),{type:'button',class:'tree-observed-more','aria-label':'Show all '+totalNames+' participant names'});
   bind(more,nodeId,-1,null);row.append(more);
  }
  return row;
 }
 // After every canvas draw: rebind open surfaces to the rebuilt controls or close stranded ones.
 function reanchor(){
  if(previewAnchor&&!previewAnchor.isConnected){hidePreview();}
  if(!pinned){return;}
  const index=pinned.anchor?.dataset.observedIndex??'-1',next=anchorFor(pinned.nodeId,index);
  if(!next){closeDetails(false);return;}
  if(next!==pinned.anchor){pinned.anchor=next;setExpanded(next,true);}
  placePanel();
 }
 function refresh(){
  if(!pinned){return;}
  const context=contextFor(pinned.nodeId);
  if(!context){closeDetails(false);return;}
  if(context.caption===pinned.caption){return;}
  // Captions arrive independently: keep the existing evidence, focus and dialog in place.
  const body=pinned.surface.querySelector('.branch-details-body'),scrollport=pinned.sheet?pinned.surface:body;
  const scrollTop=scrollport.scrollTop;
  paintDetailsCaption(body,context.caption);
  pinned.caption=context.caption;
  scrollport.scrollTop=scrollTop;
 }
 function onViewportChange(){hidePreview();if(pinned&&!pinned.sheet&&narrowViewport()){closeDetails(false);return;}placePanel();}
 function onModeChange(){hidePreview();closeDetails(false);}
 document.addEventListener('pointerdown',onDocumentPointer,true);document.addEventListener('keydown',onDocumentKey);window.addEventListener('resize',onViewportChange);
 for(const query of queries){query.addEventListener?.('change',onModeChange);}
 function dispose(){
  hidePreview();closeDetails(false);
  document.removeEventListener('pointerdown',onDocumentPointer,true);document.removeEventListener('keydown',onDocumentKey);window.removeEventListener('resize',onViewportChange);
  for(const query of queries){query.removeEventListener?.('change',onModeChange);}
 }
 return {namesRow,reanchor,refresh,close:()=>closeDetails(false),dispose};
}