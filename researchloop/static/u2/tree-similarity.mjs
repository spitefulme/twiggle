// The captured linkage owns every join; this module only projects it.
const HEADER=72, PAD=16, ROW=38, MIN_WIDTH=510, LOW=.1, VERY_LOW=.025;
const LEAF_LEAD=36, LABEL_GAP=12;
const TARGET_RADIUS=22, NAME_INSET=24, NAME_LIFT=3;
const KNOTS=[[0,0],[VERY_LOW,.07],[LOW,.20],[1,1]];
const TICKS=[[0],[VERY_LOW,true],[LOW,true],[.25],[.5],[.75],[1]];
export function similarity(model,node){const {distance}=model.support(node);return (distance.denominator-distance.numerator)/distance.denominator;}
// Shared scale: enlarge low similarities modestly, leaving most of the plot for
// the range where stronger branches differ. The ruler marks both slope changes.
export function similarityPosition(v){
 for(let i=1;i<KNOTS.length;i++){
  const [low,left]=KNOTS[i-1],[high,right]=KNOTS[i];
  if(v<=high){return left+(right-left)*(v-low)/(high-low);}
 }
 return 1;
}
export function overviewScaffold(model,all){return new Set(all.filter(n=>n.leftNodeId&&similarity(model,n)<.5).map(n=>n.nodeId));}
function svgNode(tag,attrs){const item=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs)){item.setAttribute(k,String(v));}return item;}
function text(axis,value,cls,x){const el=document.createElement('span');el.className=cls;el.textContent=value;el.style.left=x+'px';axis.append(el);return el;}
function ruler(axis,card,start,end,viewport){
 axis.hidden=false;axis.replaceChildren();
 const captions=document.createElement('div');captions.className='tree-similarity-captions';
 captions.style.setProperty('--ruler-viewport',viewport+'px');
 text(captions,'Inferred card-pair similarity','tree-similarity-title',0);
 text(captions,'Low similarity (scale enlarged)','tree-similarity-low',0);
 text(captions,'Pairs grouped together more often →','tree-similarity-direction',0);
 axis.append(captions);
 text(axis,'Card','tree-similarity-column',card);
 text(axis,'','tree-similarity-line',start).style.width=end-start+'px';
 for(const [value,broken] of TICKS){
  const tick=text(axis,broken?'//':'',broken?'tree-similarity-break':'tree-similarity-tick',start+(end-start)*similarityPosition(value));
  tick.setAttribute('aria-hidden','true');if(broken)tick.dataset.similarityBreak='';
 }
}
function orderedChildren(plan,model){
 const children=new Map(plan.nodes.map(n=>[n.nodeId,[]]));
 for(const {node,parentId} of plan.edges){children.get(parentId).push(node);}
 const sourceOrder=new Map([...model.nodes.values()].filter(n=>!n.leftNodeId).map((n,i)=>[n.memberCardIds[0],i]));
 const ordinal=n=>Math.min(...n.memberCardIds.map(c=>sourceOrder.get(c)??Infinity));
 for(const kids of children.values()){kids.sort((a,b)=>ordinal(a)-ordinal(b));}
 return children;
}
function horizontalLayout(plan,model,start,end,leafX){
 // Bound the entire tie-routing offset even for a long all-equal chain. Leaves
 // have a dedicated rail beyond the maximum score, independent of this offset.
 const exact=new Map(),routed=new Map(),step=Math.min(1.4,10/model.nodes.size);
 for(const node of plan.nodes){
  const id=node.nodeId,parent=routed.get(plan.parents.get(id));
  if(node.leftNodeId){const value=similarity(model,node);exact.set(id,{value,x:start+(end-start)*similarityPosition(value)});}
  if(!node.leftNodeId&&!node.displayFold){routed.set(id,leafX);continue;}
  const desired=exact.get(id)?.x??(parent??start)+step;
  // Equal joins share the exact position, not an invented similarity. A slight
  // separation of their rail preserves the right-angle connections.
  routed.set(id,parent===undefined?desired:Math.max(desired,parent+step));
 }
 return {exact,routed};
}
function branchTargets(node,heading,x,nameBefore){
 if(!node.leftNodeId){return [];}
 const targets=[{left:x-TARGET_RADIUS,right:x+TARGET_RADIUS,top:-TARGET_RADIUS,bottom:TARGET_RADIUS}];
 const w=heading.offsetWidth,h=heading.offsetHeight;
 if(w&&h){
  const left=nameBefore?x-NAME_INSET-w:x+NAME_INSET;
  targets.push({left,right:left+w,top:-NAME_LIFT-h,bottom:-NAME_LIFT});
 }
 return targets;
}
function branchCenter(descendants,rects){
 const first=rects.get(descendants[0].nodeId).rect.center,last=rects.get(descendants.at(-1).nodeId).rect.center;
 return descendants.length===1?first-24:(first+last)/2;
}
function measureRow(node,surface,descendants,x,y,{leafX,cardX,cardWidth,rects}){
 const open=Boolean(descendants);
 const heading=surface.querySelector('.tree-branch-heading'),label=surface.querySelector('.tree-card-label');
 surface.toggleAttribute('data-visible-row',!open);
 const nameBefore=x>=246;
 surface.classList.toggle('tree-name-before-join',nameBefore);
 surface.style.setProperty('--name-width',Math.min(nameBefore?x-PAD-NAME_INSET:leafX-x-NAME_INSET,240)+'px');
 surface.style.width=cardWidth+'px';surface.style.left=cardX+'px';
 const targets=branchTargets(node,heading,x,nameBefore);
 if(open){
  const center=branchCenter(descendants,rects);
  return {node,rect:{x,y:center,width:1,height:1,center},surface,open,x,targets};
 }
 const textHeight=label?.offsetHeight??0;
 const height=Math.max(ROW,textHeight+10,(heading?.offsetHeight??0)+11);
 return {node,rect:{x:cardX,y,width:cardWidth,height,center:y+height/2},surface,open,x,targets};
}
function measurePlacement(root,state){
 const {children,surfaces,routed,rects}=state;
 const pending=[{node:root}];let y=HEADER;
 while(pending.length){
  const {node,descendants}=pending.pop();
  const id=node.nodeId,kids=children.get(id),surface=surfaces.get(id),open=kids.length>0,x=routed.get(id);
  if(open&&!descendants){
   pending.push({node,descendants:kids});
   for(let i=kids.length-1;i>=0;i--){pending.push({node:kids[i]});}
   continue;
  }
  const entry=measureRow(node,surface,descendants,x,y,state);
  if(!open){y+=entry.rect.height;}
  rects.set(id,entry);
 }
 return y;
}
function separateTargets(ordered){
 const maxRise=ordered.reduce((max,entry)=>entry.targets.reduce((rise,target)=>Math.max(rise,-target.top),max),0);
 let active=[],offset=0;
 for(const {rect,targets} of ordered){
  active=active.filter(previous=>previous.bottom+1>rect.center+offset-maxRise);
  // Preserve join X and the painted inline name offsets. Add vertical room only
  // when native disclosure/name targets would steal one another's hit area.
  for(const target of targets){
   for(const previous of active){
    if(target.left<previous.right&&target.right>previous.left){
     offset=Math.max(offset,previous.bottom+1-rect.center-target.top);
    }
   }
  }
  for(const target of targets){active.push({...target,bottom:rect.center+offset+target.bottom});}
  rect.y+=offset;rect.center+=offset;
 }
 return offset;
}
function paintPlacement(entry,{cardX,leafX},{lines,points}){
 const {node,rect,surface,open,x}=entry;
 surface.style.width=rect.width+'px';surface.style.left=rect.x+'px';
 surface.style.setProperty('--join-x',(open?0:x-cardX)+'px');surface.style.setProperty('--join-y',rect.center-rect.y+'px');
 surface.style.top=rect.y+'px';surface.style.height=rect.height+'px';
 if(!open&&node.leftNodeId){lines.append(svgNode('path',{d:`M ${x} ${rect.center} H ${leafX}`,class:'tree-similarity-stub'}));}
 if(!open&&!node.displayFold){points.append(svgNode('circle',{cx:leafX,cy:rect.center,r:2.5,class:'tree-similarity-point',...(node.leftNodeId?{}:{'data-leaf-terminal':node.nodeId})}));}
}
function appendEdges(lines,{plan,model,routed},positions,matching){
 for(const {node,parentId} of plan.edges){
  const id=node.nodeId,p=positions.get(parentId),q=positions.get(id),px=routed.get(parentId),x=routed.get(id),actual=model.nodes.get(parentId);
  lines.append(svgNode('path',{d:`M ${x} ${q.center} H ${px} V ${p.center}`,'data-parent-id':parentId,'data-child-id':id,'data-join-id':parentId,'data-display-path-edge':!!node.displayFold||!actual,'data-zero-agreement':!!actual?.leftNodeId&&similarity(model,actual)===0,'data-match-path':node.memberCardIds.some(c=>matching.has(c))}));
 }
}
function appendPoints(points,exact,routed,positions){
 for(const [id,{x,value}] of exact){const y=positions.get(id).center;
  points.append(svgNode('circle',{cx:x,cy:y,r:routed.get(id)-x>10?2:0,class:'tree-similarity-point','data-similarity-node':id,'data-similarity':value}));
 }
}
function orderSurfaces(host,ordered){
 // Keep tab and reading order predictable as the rendered projection changes.
 let prior=null;
 for(const {surface} of ordered){
  if(surface.previousElementSibling!==prior){
   if(prior){prior.after(surface);}else{host.prepend(surface);}
  }
  prior=surface;
 }
}
export function drawSimilarityTree({plan,model,scroll,canvas,host,svg,axis,surfaces,matching}){
 const viewport=scroll.clientWidth||650,width=Math.max(viewport,MIN_WIDTH);
 const cardWidth=Math.round(Math.min(264,Math.max(156,width*.2))),cardX=width-cardWidth-PAD,leafX=cardX-LABEL_GAP;
 const start=Math.round(Math.max(32,width*.04)),end=leafX-LEAF_LEAD;
 const {exact,routed}=horizontalLayout(plan,model,start,end,leafX);
 ruler(axis,cardX,start,end,viewport);svg.replaceChildren();
 const lines=svgNode('g',{class:'tree-similarity-edges'}),points=svgNode('g',{class:'tree-similarity-points'});svg.append(lines,points);
 const state={plan,model,children:orderedChildren(plan,model),routed,surfaces,cardX,cardWidth,leafX,rects:new Map()};
 const bottom=measurePlacement(model.nodes.get(model.rootId),state);
 const ordered=[...state.rects.values()].sort((a,b)=>a.rect.center-b.rect.center);
 const offset=separateTargets(ordered),positions=new Map(),layers={lines,points};
 for(const [id,entry] of state.rects){positions.set(id,entry.rect);paintPlacement(entry,state,layers);}
 appendEdges(lines,state,positions,matching);appendPoints(points,exact,routed,positions);
 const height=bottom+offset+PAD;canvas.style.width=width+'px';canvas.style.height=height+'px';svg.setAttribute('width',width);svg.setAttribute('height',height);
 orderSurfaces(host,ordered);
 return positions;
}
