import {icon,setIcon,iconLabel} from '../shared/icons.mjs';
import {element} from './api.mjs';
import {studyPath} from './navigation.mjs';

export async function shareRecruitmentLink(url, device, fallback) {
  try {
    if (typeof device.share === 'function' && (!device.canShare || device.canShare({url}))) {
      await device.share({url});
      return 'shared';
    }
  } catch (error) {
    if (error.name === 'AbortError') return 'cancelled';
  }
  await fallback();
  return 'fallback';
}

const date = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'short', year:'numeric'});
const deadline = new Intl.DateTimeFormat('en-GB', {
  day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZoneName:'short',
});
const quantity = (count, noun) => count + ' ' + noun + (count === 1 ? '' : 's');
const summary = (method, data) => method === 'card-sort'
  ? (data.mode ? data.mode[0].toUpperCase() + data.mode.slice(1) + ' card sort' : 'Card sort') +
    ' · ' + quantity(data.cardCount, 'card')
  : 'Tree test · ' + quantity(data.taskCount, 'task');
const panel = (name, className = '') => element('section', '', {
  class:'editor-panel publish-panel ' + className, 'aria-label':name,
});
const copyText = (text, className = '') => {const node=element('p',text,{class:className});if(className==='publish-live')node.prepend(icon('circle-check'));return node;};

function recruitmentURL(link, id) {
  const expected = /^\/recruit\/[a-f0-9]{64}\/versions\/[a-f0-9-]{36}$/;
  if (!expected.test(link) || link.split('/').at(-1) !== id) throw new Error('Invalid recruitment link');
  return new URL(link, window.location.origin);
}

export function publicationConsequence(snapshot,dirty){
 const current=snapshot.versions.find(row=>row.versionId===snapshot.expectedCurrentVersionId),next=snapshot.nextVersionNumber;
 if(next===null)return 'This study has reached the published version limit. Existing links and results are retained.';
 if(dirty)return 'Save your draft changes before publishing version '+next+'. Published links and results are unchanged.';
 if(!snapshot.draftReady)return 'Your saved draft needs attention before version '+next+' can be published. Review content and instructions.';
 let copy='Saved draft ready as version '+next+'. Publishing locks it';
 if(current&&current.state==='open'&&snapshot.expectedState==='open')copy+=', closes v'+current.versionNumber+' to new starts, and gives active v'+current.versionNumber+' sessions up to 24 hours to finish.';
 else if(current)copy+='. Version '+current.versionNumber+' keeps its link and results and stays closed to new starts.';
 else copy+=' and creates its first recruitment link.';
 return copy;
}

function disclosure(title,subtitle,testid){
 const box=element('details','',{class:'editor-panel publish-panel publish-disclosure','data-testid':testid}),toggle=element('summary','',{'aria-expanded':'false'}),text=element('span');
 text.append(element('strong',title),element('span',subtitle,{class:'publish-disclosure-subtitle'}));toggle.append(text,setIcon(element('span','',{'aria-hidden':'true',class:'publish-disclosure-chevron'}),'chevron-right'));
 box.ontoggle=()=>toggle.setAttribute('aria-expanded',String(box.open));box.append(toggle);return box;
}

export function publishScreen({snapshot, draft, dirty, button, lifecycle, showResults}) {
  const layout = element('div', '', {class:'publish-grid', 'data-testid':'publish-screen'});
  const feedback = element('p', '', {role:'status', class:'publish-feedback'});
  const current = snapshot.versions.find(row => row.versionId === snapshot.expectedCurrentVersionId);
  const earlier = snapshot.versions.filter(row => row !== current);
  const open = current?.state === 'open' && snapshot.expectedState === 'open';

  function manualCopy(url, trigger) {
    if (!layout.isConnected) return;
    const dialog = element('dialog', '', {'aria-label':'Recruitment link', class:'publish-copy-dialog'});
    const label = element('label', 'Copy the recruitment link');
    const input = element('input', '', {readonly:'', type:'url'});
    input.value = url;
    label.append(input);
    dialog.append(label, button('Done', 'publish-copy-done', () => dialog.close()));
    dialog.onclose = () => { dialog.remove(); trigger.focus(); };
    layout.append(dialog);
    dialog.showModal();
    input.select();
  }

  function linkControls(row, isCurrent) {
    const url = recruitmentURL(row.recruitmentLink, row.versionId);
    const display = element('span', url.host + '/recruit/…/' + row.versionId.slice(0, 8) + '…', {
      class:isCurrent ? 'publish-link-preview publish-link-box' : 'publish-link-preview',
      'aria-hidden':'true',
    });
    const actions = element('div', '', {class:'publish-link-actions'});
    const copy = button('Copy', 'copy-link-' + row.versionNumber, async () => {
      try {
        await navigator.clipboard.writeText(url.href);
        if (layout.isConnected) feedback.textContent = 'Copied the link for version ' + row.versionNumber + '.';
      } catch {
        manualCopy(url.href, copy);
      }
    }, 'secondary publish-button');
    copy.setAttribute('aria-label', 'Copy link for version ' + row.versionNumber);
    const visit = element('a', 'Open', {
      href:url.href, target:'_blank', rel:'noopener noreferrer', class:'secondary publish-button',
      'aria-label':'Open recruitment link for version ' + row.versionNumber + ' in a new tab',
      'data-testid':isCurrent ? 'recruitment-link' : 'open-link-' + row.versionNumber,
    });
    actions.append(copy, visit);
    if (isCurrent) {
      const share = button('Share', 'share-recruitment-link', async () => {
        const result = await shareRecruitmentLink(url.href, navigator, () => manualCopy(url.href, share));
        if (layout.isConnected && result === 'shared') feedback.textContent = 'Shared the link for version ' + row.versionNumber + '.';
      }, 'secondary publish-button');
      actions.append(share);
    }
    return {display, actions};
  }

  function results(row) {
    const link = element('a', 'Results', {
      href:studyPath(draft.studyId, 'results', row.versionId), class:'publish-results',
      'aria-label':'Results for version ' + row.versionNumber,
    });
    link.onclick = event => {
      if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
        showResults(row.versionId)) event.preventDefault();
    };
    return link;
  }

  const latest = panel('Current version', 'publish-current');
  if (current) {
    const {display,actions}=linkControls(current,true),sharing=element('div','',{class:'publish-sharing-row'});
    sharing.append(display,actions);
    latest.append(element('h2','Current version · v'+current.versionNumber),
      copyText(open?'Live · accepting new participants':current.state==='revoked'?'Access revoked':'Recruitment closed',open?'publish-live':'publish-state'),sharing,
      copyText('This link always opens version '+current.versionNumber+'. Earlier links and results are kept.','publish-link-helper'),results(current));
    latest.lastChild.textContent='View v'+current.versionNumber+' results';latest.lastChild.append(icon('chevron-right'));latest.lastChild.removeAttribute('aria-label');
  } else {
    latest.append(element('h2','No published version'),copyText('Publish your saved draft to create the first recruitment link.'));
  }
  layout.append(latest);
  if(earlier.length){
    const numbers=earlier.map(row=>row.versionNumber),range=earlier.length===1?'v'+numbers[0]:'v'+Math.min(...numbers)+'–v'+Math.max(...numbers);
    const history=disclosure('Earlier versions ('+earlier.length+')',range+' · links and results kept','publish-history');
    const body=element('div','',{class:'publish-disclosure-body'});
    for(const row of earlier){
      const item=element('article','',{class:'publish-history-row'}),details=element('div','',{class:'publish-history-details'}),heading=element('div','',{class:'publish-history-heading'});
      const {display,actions}=linkControls(row,false);heading.append(element('h3','Version '+row.versionNumber),results(row));
      details.append(heading,copyText('Published '+date.format(new Date(row.publishedAt))+(row.state==='revoked'?' · Access revoked':' · Not accepting new participants')),display);
      if(row.state==='draining'&&row.writeDeadline&&Date.parse(row.writeDeadline)>Date.now())details.append(copyText('Existing sessions can finish until '+deadline.format(new Date(row.writeDeadline))+' or their earlier expiry.'));
      item.append(details,actions);body.append(item);
    }
    body.append(copyText('Published versions never change. Each version keeps its own link and its own results.','publish-history-note'));history.append(body);layout.append(history);
  }
  if(current){
    const controls=disclosure('Study-wide controls','Affects all versions · recruitment, access','publish-study-controls'),body=element('div','',{class:'publish-disclosure-body'});
    controls.querySelector('.publish-disclosure-subtitle').replaceChildren(element('span','Affects all versions · close recruitment, revoke access',{class:'publish-wide-copy'}),element('span','Affects all versions · recruitment, access',{class:'publish-phone-copy'}));
    for(const [action,label,description,enabled] of [
      ['close','Close recruitment','New participants can’t start. Active sessions can finish within their earlier expiry or up to 24 hours.',open],
      ['revoke','Revoke access','Every link closes immediately. Sessions in progress end.',snapshot.expectedState!=='revoked'],
    ]){
      const row=element('div','',{class:'publish-lifecycle-row'}),control=button(label,'study-'+action,()=>lifecycle(action),'secondary publish-button');control.disabled=!enabled;
      row.append(element('h3',label),copyText(description),control);body.append(row);
    }
    controls.append(body);layout.append(controls);
  }
  if(!snapshot.draftReady||dirty){
    const readiness=element('section','',{class:'publish-readiness','aria-label':'Saved draft readiness'});
    readiness.append(element('h2',dirty?'Unsaved draft changes':'Draft needs attention'));
    const checks=element('ul','',{class:'publish-checks'});
    for(const text of [summary(draft.method,snapshot.draftSummary),snapshot.instructionsReady?'Instructions ready':'No saved instructions',dirty?'Save your changes before publishing':'Latest draft saved'])checks.append(element('li',text));
    readiness.append(checks);layout.append(readiness);
  }
  layout.append(feedback);return layout;
}

