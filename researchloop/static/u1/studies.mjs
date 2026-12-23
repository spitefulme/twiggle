import {element} from './api.mjs';
import {studyCard,studyCardModel,mountStudyCards,releaseStudyCards} from './study-card.mjs';

// Listing DTO fields plus the owning API's current-version aggregate only:
// no client response queries, inferred counts or activity dates.
export function publicationSummary(study){
 const model=studyCardModel(study);
 return {status:model.status,tone:model.tone,detail:model.metadata};
}
export function studiesList(list,{studies,search='',state='ready',open,button,clear,retry}){
 releaseStudyCards(list);
 list.replaceChildren();list.setAttribute('aria-busy',String(state==='loading'));
 if(state!=='ready'){
  const panel=element('div','',{class:'studies-state',role:state==='error'?'alert':'status'});
  panel.append(element('p',state==='loading'?'Loading studies…':'Studies could not be loaded. Try again.'));
  if(state==='error')panel.append(button('Retry','studies-retry',retry));
  list.append(panel);return;
 }
 const matches=studies.filter(study=>study.title.toLowerCase().includes(search.toLowerCase()));
 const entries=matches.map(study=>studyCard(study,{open}));
 for(const entry of entries){entry.card.dataset.testid='study-card';list.append(entry.card);}
 if(entries.length)mountStudyCards(list,entries);
 if(!matches.length){
  const panel=element('div','',{class:'studies-state',role:'status'});
  panel.append(element('h2',search?'No matching studies':'No studies yet'),element('p',search?'Try another name or clear your search.':'Create your first card sort or tree test using Create study.'));
  if(search)panel.append(button('Clear search','studies-clear-search',clear));
  list.append(panel);
 }
}
