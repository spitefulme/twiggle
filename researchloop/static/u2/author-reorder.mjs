import {element} from '../u1/api.mjs';

// Researcher pointer sorting is deliberately separate from the keyboard Move UI.
// Only siblings in the source's typed list can receive this gesture. Reparenting
// remains an explicit, validated Move to… operation.
export class AuthorPointerReorder{
 constructor(root,{commit,canStart=()=>true}){
  this.root=root;this.commit=commit;this.canStart=canStart;this.entries=[];this.pending=null;this.active=null;
  this.abort=new AbortController();const signal=this.abort.signal;
  document.addEventListener('pointermove',e=>this.move(e),{signal,passive:false});
  document.addEventListener('pointerup',e=>this.up(e),{signal});
  document.addEventListener('pointercancel',()=>this.cancel(),{signal});
  document.addEventListener('selectionchange',()=>this.clearGestureSelection(),{signal});
  root.addEventListener('selectstart',e=>{if(this.pending)e.preventDefault();},{signal});
  root.addEventListener('contextmenu',e=>{if(this.pending||e.target.closest('.u2-drag-handle'))e.preventDefault();},{signal});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')this.cancel();},{signal});
  window.addEventListener('blur',()=>this.cancel(),{signal});
  this.observer=new MutationObserver(()=>{if(!root.isConnected){this.cancel();this.abort.abort();this.observer.disconnect();}});
  queueMicrotask(()=>{if(root.isConnected)this.observer.observe(document.body,{childList:true,subtree:true});});
 }
 handle(handle,source,{unit,list,parent=null}){
  const entry={handle,source,unit,list,parent};this.entries.push(entry);
  handle.onpointerdown=e=>{
   if(e.button!==0||this.pending||!this.canStart())return;
   this.pending={...entry,pointer:e.pointerId,type:e.pointerType,x:e.clientX,y:e.clientY};
   this.root.classList.add('author-gesture-active');this.clearGestureSelection();e.preventDefault();
   handle.setPointerCapture?.(e.pointerId);
   if(e.pointerType==='touch')this.timer=setTimeout(()=>this.pick(),300);
   else e.preventDefault();
  };
  handle.onclick=e=>e.preventDefault();
  handle.addEventListener('touchstart',e=>{if(this.pending)e.preventDefault();},{passive:false,signal:this.abort.signal});
  handle.addEventListener('lostpointercapture',()=>this.cancel(),{signal:this.abort.signal});
 }
 clearGestureSelection(){
  if(!this.pending)return;const selection=window.getSelection();
  if(selection?.rangeCount&&Array.from({length:selection.rangeCount},(_,i)=>selection.getRangeAt(i)).some(range=>range.intersectsNode(this.root)))selection.removeAllRanges();
 }
 pick(){
  const p=this.pending;if(!p||this.active)return;
  const siblings=this.entries.filter(e=>e.list===p.list&&e.parent===p.parent&&e.source.kind===p.source.kind&&e.unit.getClientRects().length);
  const origin=siblings.indexOf(siblings.find(e=>e.unit===p.unit));
  const home=document.createComment('author reorder origin');p.unit.before(home);
  const rect=p.unit.getBoundingClientRect(),gap=element('div','',{class:'author-insertion-gap','aria-hidden':'true'});
  gap.style.height=rect.height+'px';p.unit.before(gap);
  p.unit.hidden=true;
  const remaining=siblings.filter(e=>e.unit!==p.unit).map(e=>({entry:e,mid:e.unit.getBoundingClientRect().top+e.unit.getBoundingClientRect().height/2}));
  p.unit.hidden=true;
  const ghost=element('div',p.source.label,{class:'author-drag-ghost','aria-hidden':'true'});ghost.style.width=Math.min(rect.width,300)+'px';this.root.append(ghost);
  this.root.classList.add('author-pointer-active');p.handle.setAttribute('aria-pressed','true');
  this.active={home,gap,ghost,remaining,origin,index:origin,scrollY:window.scrollY,valid:true};
  this.position(p.x,p.y);
 }
 position(x,y){
  const a=this.active,p=this.pending;if(!a||!p)return;
  a.ghost.style.left=Math.min(x+12,innerWidth-a.ghost.getBoundingClientRect().width-8)+'px';a.ghost.style.top=y+12+'px';
  const bounds=p.list.getBoundingClientRect(),hit=document.elementFromPoint(x,y);
  // Child content belongs to its enclosing sibling unit, never a reparenting target.
  const hitGroup=hit?.closest('[data-testid=group-row]');
  const sameParent=!hitGroup||p.source.kind!=='group'||this.entries.some(e=>e.unit.contains(hitGroup)&&e.parent===p.parent&&e.list===p.list);
  a.valid=x>=bounds.left&&x<=bounds.right&&y>=bounds.top&&y<=bounds.bottom&&sameParent;
  a.gap.classList.toggle('author-gap-invalid',!a.valid);
  if(!a.valid)return;
  const index=a.remaining.filter(e=>y>e.mid-(window.scrollY-a.scrollY)).length;
  a.index=index;
  const before=a.remaining[index]?.entry.unit;
  if(before)before.before(a.gap);
  else{const last=a.remaining.at(-1)?.entry.unit;if(last)last.after(a.gap);}
 }
 move(e){
  const p=this.pending;if(!p||e.pointerId!==p.pointer)return;
  if(!this.active){
   const distance=Math.hypot(e.clientX-p.x,e.clientY-p.y);
   if(p.type==='touch'){if(distance>8)this.cancel();return;}
   if(distance<5)return;this.pick();
  }
  e.preventDefault();this.position(e.clientX,e.clientY);
  this.last={x:e.clientX,y:e.clientY};
  const speed=e.clientY<60?-8:e.clientY>innerHeight-60?8:0;
  if(speed&&!this.frame){this.speed=speed;this.frame=requestAnimationFrame(()=>this.scroll());}else this.speed=speed;
 }
 scroll(){this.frame=null;if(!this.active||!this.speed)return;window.scrollBy(0,this.speed);if(this.last)this.position(this.last.x,this.last.y);this.frame=requestAnimationFrame(()=>this.scroll());}
 up(e){
  if(!this.pending||e.pointerId!==this.pending.pointer)return;
  const p=this.pending,a=this.active;
  if(a)this.position(e.clientX,e.clientY);
  const target=a?.valid?{accepts:p.source.kind,parent:p.parent,index:a.index+(a.index>a.origin?1:0)}:null;
  this.cancel();if(target)this.commit(p.source,target);
 }
 cancel(){
  clearTimeout(this.timer);if(this.frame)cancelAnimationFrame(this.frame);this.frame=null;this.speed=0;
  const a=this.active,p=this.pending;this.active=null;this.pending=null;
  if(a){a.home.replaceWith(p.unit);p.unit.hidden=false;a.gap.remove();a.ghost.remove();p.handle.setAttribute('aria-pressed','false');}
  if(p?.handle.hasPointerCapture?.(p.pointer))p.handle.releasePointerCapture(p.pointer);
  this.root.classList.remove('author-pointer-active','author-gesture-active');
 }
}
