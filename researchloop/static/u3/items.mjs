function itemIds(content){
 const used=new Set(content.resources.map(row=>row.resourceId));
 // Do not make an unresolved link or task reference point to a newly created item.
 for(const row of content.occurrences)used.add(row.resourceId);
 for(const task of content.tasks){for(const key of task.acceptedResourceIds)used.add(key);}
 return used;
}

function availableId(base,used){
 let key=base,suffix=0;
 while(used.has(key))key=`${base}-${++suffix}`;
 used.add(key);
 return key;
}

// Only call on the mutable V2 working definition, never a save baseline or a frozen version.
export function normalizeTreeItems(content){
 if(!content.occurrences.some(row=>row.kind==='heading'&&!row.resourceId))return content;
 const used=itemIds(content);
 for(const row of content.occurrences){
  if(row.kind!=='heading'||row.resourceId)continue;
  const resourceId=availableId('item-'+row.occurrenceId.slice(0,14),used);
  content.resources.push({resourceId,label:row.displayLabel});
  delete row.displayLabel;
  row.kind='resource';row.resourceId=resourceId;
 }
 return content;
}

export function newTreeResourceId(content){
 return availableId('item-'+crypto.randomUUID().slice(0,14),itemIds(content));
}

export function newTreeOccurrenceId(content){
 const used=new Set(content.occurrences.map(row=>row.occurrenceId));
 for(const task of content.tasks){for(const key of task.acceptedOccurrenceIds)used.add(key);}
 return availableId('at-'+crypto.randomUUID().slice(0,14),used);
}
