import {validateLabel} from '../u2/unicode.mjs';
import {element} from './api.mjs';
export const BULK_BYTES=256*1024;
const fail=message=>{throw new Error(message);};

// Small bounded RFC-style CSV reader: escaped quotes, CRLF, BOM and quoted commas.
// Blank physical rows are ignored; an empty cell in a populated row is not.
function csv(text){
 text=text.replace(/^\uFEFF/,'');const rows=[];let row=[],cell='',state='start';
 const endCell=()=>{row.push(cell.trim());cell='';state='start';};
 const endRow=()=>{endCell();if(row.some(Boolean)||row.length>1)rows.push(row);row=[];};
 for(let i=0;i<text.length;i++){
  const ch=text[i];
  if(state==='quoted'){
   if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else state='closed';}else cell+=ch;
  }else if(ch===','){endCell();}
  else if(ch==='\r'||ch==='\n'){if(ch==='\r'&&text[i+1]==='\n')i++;endRow();}
  else if(state==='closed'){if(ch!==' '&&ch!=='\t')fail('CSV: unexpected text after a closing quote.');}
  else if(ch==='"'){if(cell.trim())fail('CSV: quote a complete field and escape quotes as "".');cell='';state='quoted';}
  else{cell+=ch;state='plain';}
 }
 if(state==='quoted')fail('CSV: a quoted field is not closed.');
 if(cell||row.length||state==='closed')endRow();return rows;
}
export function parseBulk(text,format,kind,{headers=true}={}){
 if(typeof text!=='string'||new TextEncoder().encode(text).length>BULK_BYTES)fail('Use a file or input of 256 KiB or less.');
 if(!['card','group'].includes(kind))fail('Choose cards or fixed groups.');
 let records;
 if(format==='json'){
  try{records=JSON.parse(text.replace(/^\uFEFF/,''));}catch{fail('JSON: use a valid array of names or label objects.');}
  if(!Array.isArray(records))fail('JSON must be an array of names or label objects.');
 }else if(format==='csv'){
  const rows=csv(text),header=rows[0];
  if(headers&&header?.[0]==='label'&&header.length>1){
   if(new Set(header).size!==header.length||header.some(key=>!['label','id','parentId'].includes(key)))fail('CSV headers must be label, id and optional parentId.');
   rows.shift();records=rows.map((row,i)=>{if(row.length!==header.length)fail('CSV row '+(i+2)+': expected '+header.length+' fields.');return Object.fromEntries(header.map((key,j)=>[key,row[j]]));});
  }else if(headers&&header?.length===1&&header[0]==='label'){rows.shift();records=rows.map(row=>{if(row.length!==1)fail('CSV: label header requires one field per row.');return {label:row[0]};});}
  else records=rows.flat();
 }else fail('Choose a .csv or .json file.');
 if(!records.length)fail('Enter a name.');
 if(records.length>100)fail('A batch can contain at most 100 '+kind+'s.');
 return records.map((value,index)=>{
  const row=typeof value==='string'?{label:value}:value;
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!(kind==='group'?['label','id','parentId']:['label','id']).includes(key)))fail('Item '+(index+1)+': unsupported fields; use label'+(kind==='group'?', id and parentId.':' and optional id.'));
  const check=validateLabel(row.label);
  if(!check.valid)fail('Item '+(index+1)+': '+(check.code==='LABEL_REQUIRED'?'enter a name.':check.code==='LABEL_LENGTH_LIMIT'?'use 120 characters or fewer.':'remove line breaks, tabs or unsafe formatting controls.'));
  for(const key of ['id','parentId'])if(row[key]!=null&&row[key]!==''&&(typeof row[key]!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(row[key])))fail('Item '+(index+1)+': IDs must use 1–80 letters, digits, hyphens or underscores.');
  return {label:row.label,...(row.id?{id:row.id}:{}),...(row.parentId?{parentId:row.parentId}:{})};
 });
}
export function appendBulk(content,batch,kind,id=()=>crypto.randomUUID().replaceAll('-','').slice(0,24)){
 // Revalidate even pre-parsed previews: current capacity and mode may have changed.
 batch=parseBulk(JSON.stringify(batch),'json',kind);
 const rows=kind==='card'?content.cards:content.fixedGroups,key=kind==='card'?'cardId':'groupId';
 if(kind==='group'&&!['closed','hybrid'].includes(content.mode))fail('Open sorts do not have fixed groups. Change the mode in Settings first.');
 if(rows.length+batch.length>100)fail('This would exceed the 100 '+kind+' limit. Nothing was added.');
 const refs=new Map(),used=new Set(rows.map(row=>row[key]));
 const added=batch.map(row=>{
  if(row.id&&refs.has(row.id))fail('Duplicate batch ID: '+row.id+'.');
  const fresh=id();if(used.has(fresh))fail('Could not generate a unique identity. Try again.');used.add(fresh);if(row.id)refs.set(row.id,fresh);
  return {[key]:fresh,label:row.label};
 });
 const counts=new Map();
 added.forEach((row,i)=>{
  if(kind==='card'){row.order=Math.max(-1,...rows.map(r=>r.order))+1+i;return;}
  const parent=batch[i].parentId;if(parent&&!refs.has(parent))fail('Parent ID '+parent+' is missing from this batch.');
  row.parentGroupId=parent?refs.get(parent):null;row.owner='fixed';
  const next=counts.get(row.parentGroupId)??(Math.max(-1,...rows.filter(g=>(g.parentGroupId??null)===row.parentGroupId).map(g=>g.order))+1);row.order=next;counts.set(row.parentGroupId,next+1);
 });
 if(kind==='group')for(const row of added){let cursor=row,depth=0;const seen=new Set();while(cursor){if(seen.has(cursor.groupId))fail('Group hierarchy contains a cycle.');seen.add(cursor.groupId);if(++depth>5)fail('Maximum five group levels.');cursor=added.find(g=>g.groupId===cursor.parentGroupId);}}
 const combined=[...rows,...added];
 if(combined.some(row=>row.order>=100)){
  for(const parent of new Set(combined.map(row=>kind==='card'?null:row.parentGroupId??null)))combined.filter(row=>kind==='card'||(row.parentGroupId??null)===parent).sort((a,b)=>a.order-b.order).forEach((row,index)=>{row.order=index;});
 }
 rows.push(...added);return added;
}

export function bulkEntry(panel,content,kind,{changed,render,focusCreatedRow}){
 const form=panel.querySelector('.inline-add');if(!form)return;
 const input=form.querySelector('input'),submit=form.querySelector('button'),key=kind==='card'?'cardId':'groupId';
 input.removeAttribute('maxlength');input.placeholder=kind==='card'?'Card names, separated by commas':'Group names, separated by commas';
 const helper=element('p','Separate names with commas. Quote names containing commas: "Research, testing".',{class:'bulk-helper',id:panel.id+'-bulk-help'});
 input.setAttribute('aria-details',helper.id);
 const upload=element('button','Upload CSV or JSON',{type:'button',class:'text-button bulk-upload','data-testid':'bulk-upload','aria-label':'Upload CSV or JSON for '+kind+'s'});
 const file=element('input','',{type:'file',accept:'.csv,.json,text/csv,application/json',class:'bulk-file','aria-label':'Choose CSV or JSON for '+kind+'s','data-testid':'bulk-file'});file.hidden=true;
 const error=panel.querySelector('#'+panel.id+'-add-error');
 function report(e){error.textContent=e.message;error.hidden=false;input.setAttribute('aria-invalid','true');}
 function commit(batch){if(!form.isConnected)fail('The editor changed. Cancel and upload again in the current study.');const added=appendBulk(content,batch,kind);changed();render();focusCreatedRow(key,added[0][key]);}
 function preview(batch){
  // Detached trial verifies topology/capacity without changing the working copy.
  appendBulk(structuredClone(content),batch,kind);
  const dialog=element('dialog','',{class:'editor-sheet bulk-preview','aria-labelledby':'bulk-preview-title','data-testid':'bulk-preview'}),title=element('h2','Append '+batch.length+' '+kind+(batch.length===1?'':'s')+'?',{id:'bulk-preview-title'});
  const note=element('p','Existing items will be kept. Review the names below, then append to your unsaved draft.',{class:'bulk-helper'}),list=element('ol');
  for(const row of batch)list.append(element('li',row.label+(row.parentId?' — inside '+(batch.find(g=>g.id===row.parentId)?.label??row.parentId):'')));
  const status=element('p','',{role:'alert'});status.hidden=true;
  const cancel=element('button','Cancel',{type:'button','data-testid':'bulk-cancel',class:'secondary'}),append=element('button','Append '+batch.length+' '+kind+(batch.length===1?'':'s'),{type:'button','data-testid':'bulk-append',class:'primary'}),actions=element('div','',{class:'dialog-actions'});actions.append(cancel,append);
  cancel.onclick=()=>dialog.close();append.onclick=()=>{try{commit(batch);dialog.close();}catch(e){status.hidden=false;status.textContent=e.message;}};
  dialog.append(title,note,list,status,actions);document.body.append(dialog);dialog.onclose=()=>{dialog.remove();if(form.isConnected)input.focus();};dialog.showModal();cancel.focus();
 }
 form.onsubmit=event=>{event.preventDefault();error.hidden=true;input.setAttribute('aria-invalid','false');try{const batch=parseBulk(input.value,'csv',kind,{headers:false});if(batch.length===1)commit(batch);else preview(batch);}catch(e){report(e);input.focus();}};
 upload.onclick=()=>file.click();file.onchange=async()=>{
  const selected=file.files?.[0];file.value='';if(!selected)return;error.hidden=true;
  try{if(selected.size>BULK_BYTES)fail('Use a file of 256 KiB or less.');const extension=selected.name.split('.').at(-1).toLowerCase();if(!['json','csv'].includes(extension))fail('Choose a .csv or .json file.');const text=await selected.text();if(!form.isConnected)return;preview(parseBulk(text,extension,kind));}catch(e){if(form.isConnected)report(e);}
 };
 // Reuse the shared add form and controls; upload wraps to its own line on phones.
 form.classList.add('bulk-entry');form.append(upload,file);form.after(helper);submit.setAttribute('aria-label','Add '+kind+' or preview multiple '+kind+'s');
}
