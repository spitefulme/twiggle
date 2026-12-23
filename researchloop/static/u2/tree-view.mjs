import {drawSimilarityTree, similarity, overviewScaffold} from './tree-similarity.mjs';
import {element} from '../u1/api.mjs';
import {treeModel} from './tree-model.mjs';
import {observedNamesLayer} from './tree-names.mjs';
function svgElement(name,attrs){const node=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [key,value] of Object.entries(attrs)){
node.setAttribute(key,String(value));
}return node;}
const isNarrow=()=>window.matchMedia?.('(max-width:600px)').matches??window.innerWidth<=600;
// Phone: the 44px junction target sits at (4,8) inside the 1px border.
const phoneJoin=p=>[p.x+27,p.y+31];
function focusFirstChild(children,controls){
 children.map(child=>controls.get(child)).find(Boolean)?.focus();
}
function resetDesktopSurfaces(host){
 for(const el of host.querySelectorAll('.tree-spatial-node')){
  el.classList.remove('tree-name-before-join');delete el.dataset.visibleRow;
  for(const prop of ['--join-x','--join-y','--name-width'])el.style.removeProperty(prop);
 }
}
function hideSubtree(rootId,nodes,hidden){
 const pending=[rootId];
 while(pending.length){
  const id=pending.pop();if(hidden.has(id)){continue;}
  hidden.add(id);const node=nodes.get(id);
  if(node?.leftNodeId){pending.push(node.leftNodeId,node.rightNodeId);}
 }
}
function hideFoldNodes(middle,pathIds,hidden,nodes){
 for(const node of middle){
  hidden.add(node.nodeId);
  for(const child of [node.leftNodeId,node.rightNodeId]){if(!pathIds.has(child)){hideSubtree(child,nodes,hidden);}}
 }
}
function projectionPlan(nodes,sourceParents,depths,pathIds){
 const nodeIds=new Set(nodes.map(node=>node.nodeId)),parents=new Map(),edges=[];
 if(nodeIds.size!==nodes.length){throw new Error('Projected node identity is duplicated');}
 for(const node of nodes){
  const parentId=sourceParents.get(node.nodeId);if(parentId===undefined){continue;}
  if(!nodeIds.has(parentId)){throw new Error('Projected node has no projected parent');}
  parents.set(node.nodeId,parentId);edges.push({node,parentId});
 }
 return {nodes,parents,depths,pathIds,edges};
}
function validateProjectionLayout(plan,positions){
 for(const node of plan.nodes){
  const rect=positions.get(node.nodeId);
  if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)||rect.width<=0||rect.height<=0){throw new Error('Projected node has no finite layout rectangle');}
 }
 plan.positions=positions;
}
 function projectedNodes(actual,hidden,folds){
  const nodes=[];for(const node of actual){if(!hidden.has(node.nodeId)){nodes.push(node);if(folds.has(node.nodeId)){nodes.push(folds.get(node.nodeId));}}}return nodes;
 }


// Render the captured binary linkage losslessly: no named IA or cluster cut.
export function treeView(result){
 const model=treeModel(result),root=element('section','',{class:'twiggle-tree','data-testid':'full-width-tree','aria-label':'Which cards people put together'});
 if(!result.counts?.included||!result.dendrogram){root.append(element('p',!result.counts?.included?'No clustering — no included completed responses in this captured cohort.':'No clustering — at least two cards are required.'));for(const card of result.cards??[]){
root.append(element('p',card.label,{class:'tree-card-label'}));
}return root;}
 const instance='tree-'+crypto.randomUUID(),ids=new Map(),parents=new Map(),depths=new Map(),branchCounts=new Map(),names=new Map(),all=model.visible(model.allExpanded());let ordinal=0;
 function initializeHierarchyMetadata(){
 for(const node of all){ids.set(node.nodeId,instance+'-'+ids.size);if(node.leftNodeId){++ordinal;names.set(node.nodeId,node.nodeId===model.rootId?'All '+node.memberCardIds.length+' cards':'Branch '+ordinal);parents.set(node.leftNodeId,node.nodeId);parents.set(node.rightNodeId,node.nodeId);}}
 for(const node of all){
depths.set(node.nodeId,parents.has(node.nodeId)?depths.get(parents.get(node.nodeId))+1:0);
}
 for(const node of [...all].reverse()){
branchCounts.set(node.nodeId,node.leftNodeId?1+branchCounts.get(node.leftNodeId)+branchCounts.get(node.rightNodeId):0);
}
 }
 initializeHierarchyMetadata();
 let observed=null,namesLayer=null;
 const NAMES_STATUS={loading:'Loading participant names…',failed:'Couldn’t load participant names. The tree is unchanged. Nothing was saved.'};
 function observedBranch(id){return id!==model.rootId&&observed?.state==='ready'?observed.lookup(id):null;}
 function branchContext(id){
  const node=model.nodes.get(id),value=observedBranch(id);
  const totalNames=value?.totalNames??value?.entries?.length??0;
  if(!node?.leftNodeId||!totalNames){return null;}
  return {...value,totalNames,total:observed.total,loadPage:observed.loadPage?(offset,signal)=>observed.loadPage(id,offset,signal):null,cardLabels:node.memberCardIds.map(card=>model.label(card)),caption:null,canEdit:false};
 }
 function paintHeading(surface,node){
  const id=node.nodeId,heading=surface.querySelector('.tree-branch-heading'),toggle=surface.querySelector('.tree-node-toggle'),value=observedBranch(id);
  const entries=value?.entries??[],total=value?.totalNames??entries.length;
  const title=heading.querySelector('.tree-node-name');
  title.hidden=id!==model.rootId;heading.hidden=id!==model.rootId&&!total;
  toggle.setAttribute('aria-label',(expanded.has(id)?'Collapse ':'Expand ')+names.get(id)+(id===model.rootId?'':' · '+node.memberCardIds.length+' cards'));
  if(total){toggle.setAttribute('aria-describedby',heading.id);}else{toggle.removeAttribute('aria-describedby');}
  const signature=total?JSON.stringify([total,entries]):'';
  if(heading.dataset.namesSignature!==signature){
   heading.querySelector('.tree-observed-names')?.remove();heading.dataset.namesSignature=signature;
   if(total){heading.append(namesLayer.namesRow(id,entries,names.get(id),total,1));}
  }
 }
 root.setObservedNames=presenter=>{
  const wasActive=observed!==null;observed=presenter??null;syncNamesStatus();
  if(!observed){namesLayer?.dispose();namesLayer=null;if(wasActive){rebuild();}return;}
  namesLayer??=observedNamesLayer({canvas,scroll,host,contextFor:branchContext,fallbackFocus:id=>[...host.querySelectorAll('.tree-node-toggle')].find(button=>button.dataset.nodeId===id)??scroll});
  for(const surface of root.querySelectorAll('.tree-group-node')){const node=model.nodes.get(surface.dataset.surfaceId);if(node?.leftNodeId){paintHeading(surface,node);}}
  const camera={left:scroll.scrollLeft,top:scroll.scrollTop};namesLayer.refresh();root._drawTree?.();scroll.scrollLeft=camera.left;scroll.scrollTop=camera.top;
 };
 function rebuild(){const focused=host.contains(document.activeElement)?document.activeElement.closest('[data-surface-id]')?.dataset.surfaceId:null;render(focused,{left:scroll.scrollLeft,top:scroll.scrollTop});}
 function syncNamesStatus(){const state=observed?.state;namesStatus.hidden=!Object.hasOwn(NAMES_STATUS,state??'');namesRetry.hidden=state!=='failed';namesMessage.textContent=NAMES_STATUS[state]??'';}
 const overview=()=>new Set(all.filter(node=>node.leftNodeId&&(all.length<=23||depths.get(node.nodeId)<3)).map(node=>node.nodeId));
 const scaffold=overviewScaffold(model,all), desktopOverview=model.frontier(scaffold).filter(n=>n.leftNodeId).length>=2&&scaffold.size>0&&result.cardIds.length>12;
 let compactDesktop=!isNarrow()&&desktopOverview,beforeSearchMode=false;
 let expanded=compactDesktop?new Set(scaffold):overview(),beforeSearch=null,beforeSearchCamera=null,query='',matching=new Set(),pendingSearchFocus=false,renderGeneration=0;const openPaths=new Set();
 const searchLabel=element('label','',{class:'tree-search'}),search=element('input','',{type:'search',placeholder:'Type any part of a card name','aria-label':'Search card labels'});searchLabel.append(search);
 const tools=element('div','',{class:'tree-tools'}),expand=element('button','Expand all',{type:'button',class:'secondary','data-testid':'tree-expand-all'}),collapse=element('button','Collapse all',{type:'button',class:'secondary','data-testid':'tree-collapse-all'}),back=element('button','← Show all groups',{type:'button',class:'secondary','data-testid':'tree-show-all'}),status=element('p','',{role:'status',class:'tree-visible-status tree-nonvisual'});const namesStatus=element('div','',{class:'tree-names-status'}),namesMessage=element('p','',{role:'status','data-testid':'tree-names-status'}),namesRetry=element('button','Retry',{type:'button',class:'secondary','data-testid':'tree-names-retry'});namesStatus.hidden=true;namesRetry.hidden=true;namesRetry.onclick=()=>observed?.retry?.();namesStatus.append(namesMessage,namesRetry);tools.append(searchLabel,status,namesStatus);
 const note=element('p','Structure only · similarity-derived clusters, not a validated IA. Branch counts include all nested branches. Names are not yet proposed.',{class:'tree-layout-note'}),totals=element('p',ordinal+' analysis branches incl. nested branches · '+new Set(result.cardIds).size+' cards',{class:'tree-totals'});
 const scroll=element('div','',{class:'tree-scroll',role:'region',tabindex:'0','aria-label':'Connected clustering tree; scroll to explore branches'}),canvas=element('div','',{class:'tree-canvas'}),svg=svgElement('svg',{'aria-hidden':'true',class:'tree-lines'}),host=element('div','',{class:'tree-spatial-nodes',role:'list','aria-label':'Visible clustering hierarchy'}),pan=element('div','',{class:'tree-pan-controls'});
 for(const [label,dx,dy] of [['Pan left',-280,0],['Pan right',280,0],['Pan up',0,-240],['Pan down',0,240]]){const b=element('button',label,{type:'button',class:'secondary'});b.onclick=()=>{scroll.scrollLeft+=dx;scroll.scrollTop+=dy;};pan.append(b);}
 const selected=element('p','',{class:'tree-branch-evidence',role:'status'}),axis=element('div','',{class:'tree-similarity-axis'}),context=element('p','Branches join farther right when their card pairs were grouped together more often on average. A join does not mean the whole group was observed.',{class:'tree-similarity-context'});axis.hidden=true;canvas.append(axis,svg,host);scroll.append(canvas);const help=element('details','',{class:'tree-method-details'});help.append(element('summary','About this tree'),totals,note,selected);const actions=element('div','',{class:'tree-actions'});actions.append(expand,collapse,back,help);const toolbar=element('div','',{class:'tree-toolbar'});toolbar.append(tools,actions);const caption=element('p','',{class:'tree-search-caption',role:'status'});caption.hidden=true;root.append(context,toolbar,caption,scroll,pan);
 function evidence(node){if(!node?.leftNodeId){
return;
}const s=model.support(node);selected.textContent=names.get(node.nodeId)+' · '+s.pairs+' cross-branch card pairs. Exact dissimilarity '+s.distance.numerator+'/'+s.distance.denominator+'. Average linkage, not a count of people grouping the whole cluster.';}
 const hierarchy=element('section','',{class:'tree-hierarchy tree-nonvisual','aria-label':'Complete clustering hierarchy'}),list=element('ul');
 for(const node of all){const row=element('li','',{id:ids.get(node.nodeId)+'-description'});if(node.leftNodeId){const s=model.support(node);row.textContent=names.get(node.nodeId)+' · '+node.memberCardIds.length+' cards · exact dissimilarity '+s.distance.numerator+'/'+s.distance.denominator+'. Children: '+[node.leftNodeId,node.rightNodeId].map(id=>names.get(id)??model.label(model.nodes.get(id).memberCardIds[0])).join('; ');}else{row.textContent=model.label(node.memberCardIds[0]);row.dataset.hierarchyLeaf=node.memberCardIds[0];}list.append(row);}hierarchy.append(list);root.append(hierarchy);
 function toggle(node,force){const open=force??!expanded.has(node.nodeId);if(open){
expanded.add(node.nodeId);
if(compactDesktop&&!query&&!isNarrow()){
 const pending=[node.leftNodeId,node.rightNodeId];while(pending.length){const child=model.nodes.get(pending.pop());if(child?.leftNodeId){expanded.add(child.nodeId);pending.push(child.leftNodeId,child.rightNodeId);}}
}
}else {
expanded.delete(node.nodeId);
}evidence(node);render(node.nodeId);}
 function matchingBranchChain(start,pathIds){
  const chain=[model.nodes.get(start)];let current=chain[0];
  while(current?.leftNodeId&&expanded.has(current.nodeId)){
   const children=[current.leftNodeId,current.rightNodeId].filter(id=>pathIds.has(id));
   if(children.length!==1||!model.nodes.get(children[0]).leftNodeId){break;}
   current=model.nodes.get(children[0]);chain.push(current);
  }
  return chain;
 }
 function registerDisplayFold(start,chain,state){
  if(chain.length<=6){return;}
  const {folds,pathIds,displayParents,hidden}=state,middle=chain.slice(1,-3),id='display-path:'+start,open=openPaths.has(start),fold={nodeId:id,displayFold:true,startId:start,hiddenNodeIds:middle.map(n=>n.nodeId),memberCardIds:[],open};
  folds.set(start,fold);pathIds.add(id);if(!ids.has(id)){ids.set(id,instance+'-display-'+ids.size);}
  displayParents.set(id,start);displayParents.set(open?middle[0].nodeId:chain.at(-3).nodeId,id);
  if(!open){hideFoldNodes(middle,pathIds,hidden,model.nodes);}
 }
 function queueMatchingBranches(current,pathIds,pending){
  if(!current?.leftNodeId){return;}
  for(const child of [current.rightNodeId,current.leftNodeId]){if(pathIds.has(child)&&model.nodes.get(child).leftNodeId){pending.push(child);}}
 }
 function collectSearchPathIds(pathIds){
  for(const node of all){if(node.memberCardIds.some(id=>matching.has(id))){pathIds.add(node.nodeId);}}pathIds.add(model.rootId);
 }
 function displayProjection(){
  const actual=model.visible(expanded),pathIds=new Set(),displayParents=new Map(parents),displayDepths=new Map(),folds=new Map(),hidden=new Set();
  if(!query){return projectionPlan(actual,displayParents,depths,pathIds);}
  collectSearchPathIds(pathIds);const pending=[model.rootId],state={folds,pathIds,displayParents,hidden};
  while(pending.length){const start=pending.pop(),chain=matchingBranchChain(start,pathIds);registerDisplayFold(start,chain,state);queueMatchingBranches(chain.at(-1),pathIds,pending);}
  const nodes=projectedNodes(actual,hidden,folds);for(const node of nodes){displayDepths.set(node.nodeId,displayParents.has(node.nodeId)?(displayDepths.get(displayParents.get(node.nodeId))??0)+1:0);}return projectionPlan(nodes,displayParents,displayDepths,pathIds);
 }
 function nodeLabel(node,branch){
  if(node.displayFold){return node.hiddenNodeIds.length+' earlier ancestor branches';}if(branch){return names.get(node.nodeId);}return model.label(node.memberCardIds[0]);
 }
  function populateLeaf(surface,node,label){
surface.dataset.leafId=node.memberCardIds[0];surface.append(element('span',label,{class:'tree-card-label'}));if(matching.has(node.memberCardIds[0])){
surface.dataset.searchMatch='true';
}
  }
 function commitProjection(){host.style.visibility='';host.inert=false;namesLayer?.reanchor();}
 function render(focusId,camera=null){
   const generation=++renderGeneration,projection=displayProjection();root.classList.toggle('tree-search-active',!!query);host.style.visibility='hidden';host.inert=true;host.replaceChildren();const visible=projection.nodes,surfaces=new Map(),controls=new Map(),childIds=new Map();
   for(const {node,parentId} of projection.edges){if(!childIds.has(parentId)){childIds.set(parentId,[]);}childIds.get(parentId).push(node.nodeId);}
  function populateFold(surface,node,label){
const button=element('button',label+(node.open?' · shown':''),{type:'button','data-testid':'tree-ancestor-fold','data-node-id':node.nodeId,'aria-expanded':String(node.open),'aria-controls':ids.get(node.nodeId)+'-path'});surface.dataset.hiddenAncestorIds=JSON.stringify(node.hiddenNodeIds);const content=element('span','Display path only; '+node.hiddenNodeIds.map(id=>names.get(id)).join(' → ')+'. Their side branches are inside this disclosure.',{id:ids.get(node.nodeId)+'-path',class:'tree-nonvisual'});button.onclick=()=>{const camera={left:scroll.scrollLeft,top:scroll.scrollTop};if(openPaths.has(node.startId)){
openPaths.delete(node.startId);
}else {
openPaths.add(node.startId);
}render(node.nodeId,camera);};surface.append(button,content);controls.set(node.nodeId,button);
   
  }
  function populateBranch(surface,node,label,open){
    const id=node.nodeId,children=childIds.get(id)??[];
    const button=element('button','',{type:'button',class:'tree-join-button tree-node-toggle'+(open?'':' tree-branch-label'),'data-node-id':id,'aria-expanded':String(open),'aria-details':ids.get(id)+'-description'});
    if(children.length){button.setAttribute('aria-controls',children.map(child=>ids.get(child)).join(' '));}
    button.append(element('span',open?'−':'+',{'aria-hidden':'true',class:'tree-join-mark'}));
    const heading=element('div','',{class:'tree-branch-heading',id:ids.get(id)+'-heading'});
    heading.append(element('span',label,{class:'tree-node-name'}));
    const count=element('span',node.memberCardIds.length+' cards',{class:'tree-branch-count',title:'Cards in this branch, not a count of responses'});

    button.onclick=()=>toggle(node);
    button.onkeydown=event=>{if(event.key==='ArrowRight'){event.preventDefault();if(!expanded.has(id)){
 toggle(node,true);
 }else {focusFirstChild(children,controls);}
 }else if(event.key==='ArrowLeft'){event.preventDefault();if(expanded.has(id)){
 toggle(node,false);
 }else {controls.get(projection.parents.get(id))?.focus();}
 }else if(event.key==='Escape'&&query){event.preventDefault();restoreSearch();search.focus();}};
    surface.classList.add('tree-observed-enabled');surface.append(button,heading,count);controls.set(id,button);paintHeading(surface,node);
  }
  function createSurface(node){
const branch=!!node.leftNodeId,open=expanded.has(node.nodeId),surface=element('div','',{class:'tree-spatial-node'+(branch?' tree-group-node':' tree-card-node')+(query&&projection.pathIds.has(node.nodeId)?' tree-path-node':'')+(node.displayFold?' tree-path-fold':''),id:ids.get(node.nodeId),role:'listitem'});
surface.dataset.surfaceId=node.nodeId;
if(!branch){
surface.dataset.nodeId=node.nodeId;
}
const label=nodeLabel(node,branch);
   if(node.displayFold){populateFold(surface,node,label);}else if(branch){populateBranch(surface,node,label,open);}else{populateLeaf(surface,node,label);}
host.append(surface);
surfaces.set(node.nodeId,surface);
  }
  for(const node of visible){createSurface(node);}
  function updateSearchStatus(){
   caption.hidden=!query;const firstMatch=all.find(n=>!n.leftNodeId&&matching.has(n.memberCardIds[0])),countText=matching.size+' matching '+(matching.size===1?'card':'cards');let pathText='';
   if(firstMatch){if(matching.size===1){pathText=' · path '+names.get(model.rootId)+' → '+names.get(parents.get(firstMatch.nodeId));}else{pathText=' · connected paths from '+names.get(model.rootId);}}
   caption.textContent=countText+pathText;let matchPrefix='';if(query){matchPrefix=countText+' · connected ancestors and sibling context · ';}
   const collapsed=visible.filter(node=>node.leftNodeId&&!expanded.has(node.nodeId)).length,branchNoun=collapsed===1?'branch':'branches';status.textContent=matchPrefix+(collapsed?collapsed+' '+branchNoun+' collapsed · ':'')+result.cardIds.length+' cards';expand.disabled=expanded.size===ordinal;collapse.disabled=expanded.size===0;back.hidden=!query;
  }
  updateSearchStatus();
  function measureSearchContexts(base){
   const contextHeights=new Map();
const contextNodes=visible.filter(n=>!projection.pathIds.has(n.nodeId)),contextIds=new Set(contextNodes.map(n=>n.nodeId)),contextSizes=new Map();
for(const node of contextNodes){
surfaces.get(node.nodeId).style.width=base+'px';
}
for(const node of [...contextNodes].reverse()){const children=[node.leftNodeId,node.rightNodeId].filter(id=>contextIds.has(id)),height=surfaces.get(node.nodeId).offsetHeight||64,size=height+children.reduce((total,id)=>total+12+contextSizes.get(id),0);contextSizes.set(node.nodeId,size);const parentId=projection.parents.get(node.nodeId);if(projection.pathIds.has(parentId)){
contextHeights.set(parentId,(contextHeights.get(parentId)??0)+(contextHeights.has(parentId)?12:0)+size);
}}
   return {contextHeights,contextNodes,contextIds,contextSizes};
  }
  function placeSearchPath(state){
   const {narrow,viewport,base,indent,positions,contextHeights}=state;let y=8,right=viewport;
for(const node of visible.filter(n=>projection.pathIds.has(n.nodeId))){const depth=projection.depths.get(node.nodeId),surface=surfaces.get(node.nodeId),x=16+depth*indent,width=narrow?Math.max(Math.min(222,viewport-64),base-depth*indent):base;surface.style.width=width+'px';surface.style.left=x+'px';surface.style.top=y+'px';const height=surface.offsetHeight||(node.leftNodeId||node.displayFold?44:64);positions.set(node.nodeId,{x,y,width,height});right=Math.max(right,x+width+16);y+=Math.max(height,contextHeights.get(node.nodeId)??0)+8;}
   return right;
  }
  function placeSearchContexts(state){
   const {contextNodes,contextIds,contextSizes,positions,base}=state;let right=state.right;
const contextX=state.contextX??Math.max(...[...positions.values()].map(p=>p.x+p.width))+64,contextOffsets=new Map();
for(const node of state.contextRoots??contextNodes.filter(n=>projection.pathIds.has(projection.parents.get(n.nodeId)))){const parentId=projection.parents.get(node.nodeId),parent=positions.get(parentId),offset=contextOffsets.get(parentId)??0,pending=[{node,x:contextX,y:state.rootY??parent.y+offset}];contextOffsets.set(parentId,offset+contextSizes.get(node.nodeId)+12);while(pending.length){const entry=pending.pop(),surface=surfaces.get(entry.node.nodeId),height=surface.offsetHeight||64;surface.style.left=entry.x+'px';surface.style.top=entry.y+'px';positions.set(entry.node.nodeId,{x:entry.x,y:entry.y,width:base,height});right=Math.max(right,entry.x+base+16);let nextY=entry.y+height;for(const childId of [entry.node.leftNodeId,entry.node.rightNodeId].filter(id=>contextIds.has(id))){nextY+=12;pending.push({node:model.nodes.get(childId),x:entry.x+16,y:nextY});nextY+=contextSizes.get(childId);}}}
   return right;
  }
  function placeExpandedDesktop(state,expandedRoots){
   const {positions,base,contextNodes,contextSizes}=state,expandedIds=new Set(expandedRoots.map(n=>n.nodeId)),collapsedRoots=contextNodes.filter(n=>projection.pathIds.has(projection.parents.get(n.nodeId))&&!expandedIds.has(n.nodeId)),contextHeights=new Map();
   for(const node of collapsedRoots){const parent=projection.parents.get(node.nodeId);contextHeights.set(parent,(contextHeights.get(parent)??0)+(contextHeights.has(parent)?12:0)+contextSizes.get(node.nodeId));}
   let right=placeSearchPath({...state,contextHeights});const nearX=Math.max(...[...positions.values()].map(p=>p.x+p.width))+64;
   right=placeSearchContexts({...state,right,contextRoots:collapsedRoots,contextX:nearX});let laneX=nearX+base+32;
   for(const node of [...expandedRoots].sort((a,b)=>positions.get(projection.parents.get(b.nodeId)).y-positions.get(projection.parents.get(a.nodeId)).y)){
    const parent=positions.get(projection.parents.get(node.nodeId));right=placeSearchContexts({...state,right,contextRoots:[node],contextX:laneX,rootY:parent.y+Math.max(parent.height,contextHeights.get(projection.parents.get(node.nodeId))??0)+8});
    const relative=relativeContextDepths(contextNodes,node,projection.depths);laneX+=base+16*Math.max(0,...relative)+64;
   }
   return right;
  }
  function placeNarrowSearch(state){
   const {viewport,base,indent,positions}=state,children=new Map();let y=8,right=viewport;
   for(const {node,parentId} of projection.edges){children.set(parentId,[...(children.get(parentId)??[]),node]);}
   const pending=[model.nodes.get(model.rootId)];let previous=null;
   while(pending.length){
    const node=pending.pop();
    const depth=projection.depths.get(node.nodeId),surface=surfaces.get(node.nodeId),x=16+depth*indent,width=Math.max(Math.min(222,viewport-64),base-depth*indent);
    surface.style.width=width+'px';surface.style.left=x+'px';surface.style.top=y+'px';
    const height=surface.offsetHeight||64;positions.set(node.nodeId,{x,y,width,height});right=Math.max(right,x+width+16);y+=height+8;
    if(surface.previousElementSibling!==previous){host.insertBefore(surface,previous?previous.nextElementSibling:host.firstElementChild);}
    previous=surface;
    pending.push(...[...(children.get(node.nodeId)??[])].reverse());
   }
   return right;
  }
  function appendSearchEdges(positions,verticalContext=false,expandedContextIds=new Set()){
   svg.replaceChildren();const height=Math.max(0,...[...positions.values()].map(rect=>rect.y+rect.height+20));
   for(const {node,parentId} of projection.edges){const point=positions.get(node.nodeId),a=positions.get(parentId),parent=model.nodes.get(parentId);const path=verticalContext||projection.pathIds.has(node.nodeId)||!projection.pathIds.has(parentId),[sx,sy]=parent?.leftNodeId?phoneJoin(a):[a.x+4,a.y+a.height], [ex,ey]=node.leftNodeId?phoneJoin(point):[point.x,point.y+point.height/2],actualParent=parents.get(node.nodeId)??node.startId,actual=model.nodes.get(actualParent),zero=actual?.leftNodeId?model.support(actual).mean===0:false;let route=`M ${sx} ${sy} H ${path?Math.min(a.x+4,point.x-4):point.x-16} V ${ey} H ${ex}`;
if(expandedContextIds.has(node.nodeId)){route=`M ${sx} ${sy} V ${point.y-8} H ${point.x-16} V ${ey} H ${ex}`;}
svg.append(svgElement('path',{d:route,'data-parent-id':parentId,'data-child-id':node.nodeId,'data-actual-parent-id':actualParent,'data-display-path-edge':String(node.displayFold||parentId.startsWith('display-path:')),'data-join-id':actualParent,'data-zero-agreement':String(zero)}));}
   return height;
  }
  function drawSearch(){
const narrow=window.matchMedia?.('(max-width:600px)').matches??window.innerWidth<=600,viewport=scroll.clientWidth||(narrow?358:1300),base=narrow?Math.max(240,viewport-32):408,indent=narrow?8:24,positions=new Map();
   const context=measureSearchContexts(base),state={narrow,viewport,base,indent,positions,...context},expandedRoots=context.contextNodes.filter(node=>projection.pathIds.has(projection.parents.get(node.nodeId))&&context.contextIds.has(node.leftNodeId)),verticalContext=narrow&&expandedRoots.length>0;
   let right;
   if(verticalContext){right=placeNarrowSearch(state);}else if(expandedRoots.length){right=placeExpandedDesktop(state,expandedRoots);}else{right=placeSearchPath(state);right=placeSearchContexts({...state,right});}
   validateProjectionLayout(projection,positions);const height=appendSearchEdges(positions,verticalContext,verticalContext?new Set():new Set(expandedRoots.map(node=>node.nodeId)));
canvas.style.width=right+'px';
canvas.style.height=height+'px';
svg.setAttribute('width',right);
svg.setAttribute('height',height);commitProjection();
  }
  function draw(){
   if(generation!==renderGeneration){return;}
   const narrow=isNarrow();root.classList.toggle('tree-option-b',!narrow);

   if(!narrow){
    note.textContent='Inferred card-pair similarity uses average linkage. The low range is enlarged to separate weak joins. A join is not evidence that anyone made the whole group. Clusters are not a validated IA.';
    projection.positions=drawSimilarityTree({plan:projection,model,scroll,canvas,host,svg,axis,surfaces,matching});
    validateProjectionLayout(projection,projection.positions);commitProjection();return;
   }
   axis.hidden=true;note.textContent='Structure only · tree positions show hierarchy, not counts. Similarity-derived clusters are not a validated IA. The complete hierarchy includes all nested branches.';
   resetDesktopSurfaces(host);
   if(query){drawSearch();return;}
   drawPhoneStructure();
  }
  function drawPhoneStructure(){
   const viewport=scroll.clientWidth||358,positions=new Map();let bottom=8;
   for(const node of visible){
    const depth=depths.get(node.nodeId),surface=surfaces.get(node.nodeId),x=16+depth*16,width=Math.max(Math.min(240,viewport-64),Math.max(240,viewport-32)-depth*16),y=bottom;surface.style.width=width+'px';surface.style.left=x+'px';surface.style.top=y+'px';const height=surface.offsetHeight||64;positions.set(node.nodeId,{x,y,width,height});bottom+=height+12;
   }
   validateProjectionLayout(projection,positions);
   const width=Math.max(viewport,...[...positions.values()].map(p=>p.x+p.width+16)),height=bottom+8;
   svg.replaceChildren();
   for(const {node,parentId} of projection.edges){const p=positions.get(node.nodeId),a=positions.get(parentId),zero=similarity(model,model.nodes.get(parentId))===0;
    const [startX,startY]=phoneJoin(a),[endX,endY]=node.leftNodeId?phoneJoin(p):[p.x,p.y+p.height/2];
    svg.append(svgElement('path',{d:`M ${startX} ${startY} H ${Math.min(startX,p.x-8)} V ${endY} H ${endX}`,'data-parent-id':parentId,'data-child-id':node.nodeId,'data-join-id':parentId,'data-zero-agreement':String(zero)}));}
   canvas.style.width=width+'px';canvas.style.height=height+'px';svg.setAttribute('width',width);svg.setAttribute('height',height);commitProjection();
  }
  function focusSearchMatch(){if(generation!==renderGeneration||!pendingSearchFocus||!root.isConnected){
return;
}pendingSearchFocus=false;scroll.scrollLeft=0;const match=visible.find(node=>!node.leftNodeId&&!node.displayFold&&matching.has(node.memberCardIds[0]));const pos=projection.positions?.get(match?.nodeId);scroll.scrollTop=pos?Math.max(0,pos.y-axis.offsetHeight-48):0;}
  root._drawTree=draw;root._refreshTreeNames=updateSearchStatus;draw();if(camera){scroll.scrollLeft=camera.left;scroll.scrollTop=camera.top;}queueMicrotask(()=>{if(generation!==renderGeneration){
return;
}draw();focusSearchMatch();});if(focusId){
controls.get(focusId)?.focus({preventScroll:true});
}
 }
 function restoreSearch(){if(!beforeSearch){return;}compactDesktop=beforeSearchMode;const camera=beforeSearchCamera??{left:scroll.scrollLeft,top:scroll.scrollTop};pendingSearchFocus=false;search.value='';query='';matching=new Set();if(beforeSearch){
expanded=beforeSearch;
}beforeSearch=null;beforeSearchCamera=null;openPaths.clear();render(null,camera);}
 expand.onclick=()=>{compactDesktop=false;expanded=model.allExpanded();if(query){
for(const node of all){
if(node.leftNodeId){
openPaths.add(node.nodeId);
}
}
}render();scroll.scrollLeft=0;collapse.focus({preventScroll:true});};collapse.onclick=()=>{compactDesktop=false;expanded=new Set();render();scroll.scrollLeft=0;scroll.scrollTop=0;expand.focus({preventScroll:true});};back.onclick=()=>{restoreSearch();search.focus({preventScroll:true});};
 search.oninput=()=>{query=search.value.toLocaleLowerCase();matching=new Set((result.cardIds??[]).filter(id=>query&&model.label(id).toLocaleLowerCase().includes(query)));if(query){if(!beforeSearch){beforeSearchMode=compactDesktop;beforeSearch=new Set(expanded);}beforeSearchCamera??={left:scroll.scrollLeft,top:scroll.scrollTop};openPaths.clear();expanded=new Set();for(const node of all){
if(node.leftNodeId&&node.memberCardIds.some(id=>matching.has(id))){
expanded.add(node.nodeId);
}
}}else{restoreSearch();return;}pendingSearchFocus=matching.size>0;render();};search.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();restoreSearch();}};
 evidence(model.nodes.get(model.rootId));if(all.some(node=>node.leftNodeId&&model.support(node).mean===0)){
help.append(element('p','Dashed joins have zero agreement. They retain the algorithm’s binary linkage, not evidence of a proposed group.',{class:'tree-independent-note','data-testid':'tree-independent-note'}));
}
 render();if(typeof ResizeObserver!=='undefined'){const observer=new ResizeObserver(()=>root._drawTree?.());observer.observe(scroll);let connected=root.isConnected;const cleanup=new window.MutationObserver(()=>{if(root.isConnected){
connected=true;
}else if(connected){observer.disconnect();cleanup.disconnect();namesLayer?.dispose();namesLayer=null;}});cleanup.observe(document.body,{childList:true,subtree:true});}return root;
}
export function loadTreeStyles(){if(!document.querySelector('link[data-tree-styles]')){
document.head.append(element('link','',{rel:'stylesheet',href:'/static/u2/tree.css','data-tree-styles':'true'}));
}}
function relativeContextDepths(contextNodes,node,depths){
 const depth=depths.get(node.nodeId);
 return contextNodes.filter(n=>n.memberCardIds.every(id=>node.memberCardIds.includes(id))).map(n=>depths.get(n.nodeId)-depth);
}