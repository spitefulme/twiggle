import {element} from '../u1/api.mjs';
import {icon,setIcon} from '../shared/icons.mjs';

const missing='no data yet';
const plural=(count,word)=>`${count} ${word}${count===1?'':'s'}`;

function rate(row,base){
  return row?.denominator>0&&Number.isFinite(row.value)
    ? `${(row.value*100).toFixed(1)}% (${row.numerator} of ${row.denominator} ${base})` : missing;
}

function taskDetail({prompt,tables},index,open){
  const started=tables?.counts?.E??0,finished=tables?.counts?.F??0;
  const timing=tables?.timing;
  // The scorer also returns a bucket for empty navigation. It is not a path.
  const paths=tables?.routes?.reduce((count,row)=>count+(row.route.length?row.count:0),0)??0;
  let status='No responses';
  if(started){status=finished?plural(finished,'finished attempt'):'No finished attempts yet';}
  const detail=element('details','',{class:'r2-task-result'});detail.open=open;
  const summary=element('summary','',{class:'r2-task-result-heading'}),title=element('span');
  title.append(element('strong','Task '+(index+1)),element('span',prompt||'Untitled task',{class:'r2-task-prompt'}));
  summary.append(title,element('span',status,{class:'r2-task-result-status'}));
  const facts=element('dl','',{class:'r2-task-result-facts'});
  for(const [label,value] of [
    ['Success',finished?rate(tables.rates?.['S/F'],'finished'):missing],
    ['Directness',finished?rate(tables.rates?.['D/E'],'started'):missing],
    ['Time taken',timing?.sampleSize>0&&Number.isFinite(timing.medianMs)
      ?`${timing.medianMs} ms median (${plural(timing.sampleSize,'timed selection')})`:missing],
    ['Paths',paths?plural(paths,'recorded attempt'):'none recorded'],
  ]){
    const fact=element('div');fact.append(element('dt',label),element('dd',value));facts.append(fact);
  }
  const note=!finished?'No data isn’t the same as 0% success. Outcomes need a finished attempt.'
    :'Success means an accepted location. Directness counts direct successes among starts.';
  detail.append(summary,facts,element('p',note,{class:'r2-task-result-note'}));
  return detail;
}

export function treeResultsState(title,copy,{status=false}={}){
  const state=element('section','',{class:'r2-results-panel',...(status?{role:'status'}:{})});
  state.append(element('h2',title),element('p',copy));
  return state;
}

export function capturedTaskDetails(tasks,selected,hasExposures){
  const panel=hasExposures?element('section','',{class:'r2-results-panel'}):treeResultsState('No responses yet',
    'No task attempts have started in this captured analysis. Run tree analysis again to check for newer responses.');
  if(hasExposures)panel.append(element('h2','Results by task'));
  tasks.forEach((task,index)=>{
    if(!selected||task===selected)panel.append(taskDetail(task,index,!!selected||index===0));
  });
  return panel;
}

export function unpublishedTreeResults(tasks){
  const panel=treeResultsState('No responses yet',
    'No one has taken this study. Publish and share it before collecting responses.');
  panel.dataset.testid='results-unpublished';
  tasks.forEach((task,index)=>panel.append(taskDetail({prompt:task.prompt},index,index===0)));
  if(!tasks.length)panel.append(element('p','No tasks have been added yet.'));
  return panel;
}

export function treeResultsBack(button,navigate){
  const footer=element('div','',{class:'r2-results-back'});
  const back=button('','results-back-instructions',async()=>navigate('instructions'),'secondary');
  back.append(icon('chevron-left'),document.createTextNode('Back to instructions'));
  footer.append(back);return footer;
}

export function treeTasksReady(content){
 const placed=new Map((content.occurrences??[]).filter(item=>item.resourceId)
   .map(item=>[item.occurrenceId,item.resourceId]));
 const identities=new Set(placed.values());
 return !!content.tasks?.length&&content.tasks.every(task=>{
  const reach=new Set(task.acceptedResourceIds), paths=task.acceptedOccurrenceIds??[];
  return !!task.prompt?.trim()&&reach.size>0&&[...reach].every(id=>identities.has(id))&&
    paths.every(id=>placed.has(id)&&reach.has(placed.get(id)));
 });
}

export function styleTreeResultsSteps(content){
 const ready=[content.occurrences?.length,treeTasksReady(content),
    content.instructionText?.trim(),false];
  for(const [index,key] of ['content','rules','instructions','publish'].entries()){
    const number=document.querySelector(`[data-testid=card-step-${key}] .step-number`);
    const bar=document.querySelector(`.phone-progress i:nth-child(${index+1})`);
    if(number&&ready[index]){setIcon(number,'check');number.dataset.complete='true';}
    if(bar)bar.dataset.complete=String(Boolean(ready[index]));
  }
  const back=document.querySelector('[data-testid=card-studies-back]');
  if(back)setIcon(back,'chevron-left',{size:24});
}
