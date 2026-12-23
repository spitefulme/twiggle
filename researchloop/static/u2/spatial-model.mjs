// Research grouping/names persist through operations. Geometry is local browser UI state only.
export function groupCardCount(view,id){const included=new Set([id]),queue=[id];for(let i=0;i<queue.length;i++)for(const g of view.groups)if(g.parentGroupId===queue[i]&&!included.has(g.groupId)){included.add(g.groupId);queue.push(g.groupId);}return Object.values(view.membership).filter(groupId=>included.has(groupId)).length;}
export const desktopColumns=(width,groupWidth=340)=>Math.max(1,Math.floor((width-32+20)/(groupWidth+20)+1e-6));
export const layoutKey=id=>'twiggle:sort-layout:v1:'+id;
export const placeholderGroups=groups=>groups.filter(g=>g.owner==='participant'&&/^group [0-9]+$/.test(g.label.normalize('NFKC').toLowerCase().split(/\p{White_Space}+/u).filter(Boolean).join(' ')));
export function legalCreationParent(view,parent){return view.mode!=='closed'&&view.groups.length<100&&(parent===null||view.groups.some(g=>g.groupId===parent));}
export const isMobileFlow=width=>width<=767;
export function sortingPhase(view){const unsorted=view.cards.filter(c=>!view.membership[c.cardId]).length,missing=placeholderGroups(view.groups).length;return {phase:unsorted?'sorting':missing?'naming':'review',missing,unsorted};}
export function cardSubgroupTarget(view,source,targetCardId){
 const parent=view.membership[targetCardId]??null;
 if(source.kind!=='card'||source.id===targetCardId||!view.cards.some(c=>c.cardId===targetCardId)||!legalCreationParent(view,parent))return null;
 return {kind:'create',parent,targetCardId,label:'Group with '+view.cards.find(c=>c.cardId===targetCardId).label+(parent===null?' — new group':' — new subgroup')};
}
export function creationPayload(source,target){return {elementId:source.id,parentGroupId:target.parent,...(target.targetCardId?{targetCardId:target.targetCardId}:{})};}
// Resolve from the drag-start snapshot on every frame: no accumulated drift.
// Fixed groups are obstacles; only participant-owned neighbours make room.
export function previewGroupPlacement(boxes,id,point,gap=20){
 const result=Object.fromEntries(boxes.map(b=>[b.id,{x:b.x,y:b.y}])),moving=boxes.find(b=>b.id===id);
 if(!moving||moving.fixed)return result;
 const overlap=(a,b)=>a.x<b.x+b.width+gap&&a.x+a.width+gap>b.x&&a.y<b.y+b.height+gap&&a.y+a.height+gap>b.y;
 const fit=(box,placed)=>{let value={...box};for(let i=0;i<=placed.length;i++){const hits=placed.filter(p=>overlap(value,p));if(!hits.length)break;value.y=Math.max(...hits.map(p=>p.y+p.height+gap));}return value;};
 const placed=boxes.filter(b=>b.fixed&&b.id!==id).map(b=>({...b}));
 const active=fit({...moving,...point},placed);result[id]={x:active.x,y:active.y};placed.push(active);
 for(const box of boxes.filter(b=>b.id!==id&&!b.fixed)){const next=fit(box,placed);result[box.id]={x:next.x,y:next.y};placed.push(next);}
 return result;
}
const finite=n=>Number.isFinite(n)?n:0;
export function worldBounds(objects,size,margin=120){
 const valid=objects.filter(o=>[o.x,o.y,o.width,o.height].every(Number.isFinite));
 return {left:Math.min(0,...valid.map(o=>o.x-margin)),top:Math.min(0,...valid.map(o=>o.y-margin)),right:Math.max(size.width,...valid.map(o=>o.x+o.width+margin)),bottom:Math.max(size.height,...valid.map(o=>o.y+o.height+margin))};
}
export function clampViewport(v,b,size){
 const scale=Math.max(.02,Math.min(1.5,finite(v.scale)||1));
 const clamp=(n,min,max)=>Math.max(min,Math.min(max,finite(n)));
 return {scale,x:clamp(v.x,Math.min(size.width-b.right*scale,-b.left*scale),-b.left*scale),y:clamp(v.y,Math.min(size.height-b.bottom*scale,-b.top*scale),-b.top*scale)};
}
export function fitViewport(b,size){const scale=Math.max(.02,Math.min(1,size.width/(b.right-b.left),size.height/(b.bottom-b.top)));return {scale,x:(size.width-(b.right-b.left)*scale)/2-b.left*scale,y:(size.height-(b.bottom-b.top)*scale)/2-b.top*scale};}
export function loadLayout(storage,id){try{const value=JSON.parse(storage.getItem(layoutKey(id)));if(value&&value.positions&&typeof value.positions==='object')return value;}catch{}return {positions:{},viewport:{x:0,y:0,scale:1},trayHidden:false,started:false};}
export function saveLayout(storage,id,value){try{storage.setItem(layoutKey(id),JSON.stringify(value));return true;}catch{return false;}}
