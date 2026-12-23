// Retain the real authoring nodes/listeners while presenting the approved editor.
export function simplifyCardsContent(root,{cardCount,mode='open'}={}){
 root.dataset.sortMode=mode;
 root.querySelector('.content-mode')?.remove();
 const cards=root.querySelector('#card-inventory'),groups=root.querySelector('#fixed-groups');
 if(cards){
  const count=cards.querySelector('.panel-title .muted');
  if(count&&Number.isInteger(cardCount)){count.textContent=cardCount+' of 100 cards';cards.querySelector('.panel-title').append(count);}
  const hint=root.ownerDocument.createElement('p');hint.className='inventory-hint';hint.textContent='Type a name and press Enter or Add. Drag to reorder.';cards.querySelector('.panel-title').after(hint);
  const input=cards.querySelector('.inline-add input');if(input)input.placeholder='New card name';
 }
 if(groups){
  if(mode==='open')groups.remove();
  else{
   groups.dataset.testid='content-groups';
   const hint=root.ownerDocument.createElement('p');hint.className='inventory-hint';hint.textContent=mode==='hybrid'?'Participants can also add their own groups.':'Participants sort only into your fixed groups.';groups.querySelector('.panel-title').after(hint);
   const count=groups.querySelector('.panel-title .muted');if(count){const rows=groups.querySelectorAll('[data-testid=group-row]'),depth=Math.max(0,...[...rows].map(row=>Number(row.dataset.depth)));count.textContent=rows.length+' of 100 groups · '+depth+' of 5 levels';groups.querySelector('.panel-title').append(count);}
   const input=groups.querySelector('.inline-add input');if(input)input.placeholder='New group name';
  }
 }
 return root;
}
