// Touch controls may move vertically, never the quantitative join markers.
export function joinControlPositions(points){
 const placed=[];for(const p of points){let y=p.y;const free=value=>value>=102&&placed.every(q=>Math.abs(q.x-p.x)>=44||Math.abs(q.y-value)>=44);if(!free(y))for(let step=1;step<=points.length+2;step++){const up=p.y-step*46,down=p.y+step*46;if(free(up)){y=up;break;}if(free(down)){y=down;break;}}placed.push({...p,y,markerY:p.y});}return placed;
}
// R3 enlarges counts below one. Positions are piecewise quantitative, never
// inferred from tree depth; visible ticks/breaks disclose the non-uniform scale.
export function treeCountScale(responses){
 const n=Math.max(1,responses),knots=n<=1?[[1,0],[0,1]]:[[n,0],[1,.45],[.5,.58],[.2,.72],[.1,.85],[0,1]];
 return {ticks:n<=1?[1,0]:[...new Set([n,...(n>3?[n*2/3,n/3]:[]),1,.5,.2,.1,0])],position(value){const v=Math.max(0,Math.min(n,value));for(let i=1;i<knots.length;i++){const [high,left]=knots[i-1],[low,right]=knots[i];if(v>=low)return left+(high-v)/(high-low)*(right-left);}return 1;}};
}
// Presentation only: the owning analysis supplies exact linkage and membership.
export function treeModel(result){
 const cards=new Map((result.cards??[]).map(card=>[card.cardId,card.label]));
 const nodes=new Map((result.dendrogram?.nodes??[]).map(node=>[node.nodeId,node]));
 if(!nodes.size)for(const id of result.cardIds??[])nodes.set('card:'+id,{nodeId:'card:'+id,memberCardIds:[id],leftNodeId:null,rightNodeId:null});
 const rootId=result.dendrogram?.rootNodeId??(nodes.size===1?[...nodes.keys()][0]:null);
 const heights=new Map();
 function height(node){if(!node)return 0;if(!heights.has(node.nodeId))heights.set(node.nodeId,node.leftNodeId?1+Math.max(height(nodes.get(node.leftNodeId)),height(nodes.get(node.rightNodeId))):0);return heights.get(node.nodeId);}
 const branches=[...nodes.values()].filter(n=>n.leftNodeId);
 function initialExpanded(){return new Set(branches.filter(n=>n.memberCardIds.length>3||support(n).mean===0).map(n=>n.nodeId));}
 function visible(expanded){const list=[],stack=rootId?[rootId]:[...nodes.keys()].reverse();while(stack.length){const node=nodes.get(stack.pop());if(!node)continue;list.push(node);if(node.leftNodeId&&expanded.has(node.nodeId))stack.push(node.rightNodeId,node.leftNodeId);}return list;}
 function frontier(expanded){return visible(expanded).filter(n=>!n.leftNodeId||!expanded.has(n.nodeId));}
 function support(node){const left=nodes.get(node.leftNodeId),right=nodes.get(node.rightNodeId),pairs=(left?.memberCardIds.length??0)*(right?.memberCardIds.length??0),responses=result.counts?.included??0;
  const distance=node.exactDistance;if(!distance||!Number.isFinite(distance.numerator)||!Number.isFinite(distance.denominator)||distance.denominator<=0||distance.numerator<0||distance.numerator>distance.denominator)throw new Error('Exact clustering distance unavailable');const mean=responses*(distance.denominator-distance.numerator)/distance.denominator;
  return {mean,pairs,responses,total:responses*pairs*(distance.denominator-distance.numerator)/distance.denominator,opportunities:responses*pairs,distance};
 }
 function independentRoots(){const roots=[];function visit(id){const n=nodes.get(id);if(n.leftNodeId&&support(n).mean===0){visit(n.leftNodeId);visit(n.rightNodeId);}else roots.push(n);}if(rootId)visit(rootId);return roots;}
 return {nodes,rootId,independentRoots,height,visible,frontier,initialExpanded,allExpanded:()=>new Set(branches.map(n=>n.nodeId)),label:id=>cards.get(id)??'Unnamed card',support,
  scope:JSON.stringify([result.studyId,result.versionId,result.cohort?.cohortId,result.metric,result.evidenceRevision,result.dendrogram?.algorithmVersion])};
}
