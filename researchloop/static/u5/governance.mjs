import {api, element} from '../u1/api.mjs';

const find = name => document.querySelector(`[data-testid="governance-${name}"]`);
const main = document.getElementById('main');
const scope = `/workspaces/${main.dataset.workspace}`;
const tabs = [...main.querySelectorAll('[role="tab"]')];
const status = find('status');
const admission = find('admit-form');
const username = find('member-user');
const selector = find('study');
const deletion = find('delete-study');
const actor = find('audit-actor');
const action = find('audit-action');
let studies = new Map();
let caseIds = new Set();
let events = [];
let review;
let busy = false;
let loaded = false;
let viewer;
let faults = {};
function panelStatus(message = '') {
  const section = tabs.find(tab => tab.getAttribute('aria-selected') === 'true').dataset.section;
  find('retry').hidden = !faults[section];
  announce([message, faults[section]].filter(Boolean).join(' '), Boolean(message), faults[section] ? 'error' : 'info');
}

function announce(message, focus = false, tone = 'info') {
  status.dataset.state = message ? tone : 'quiet';
  status.textContent = message;
  status.hidden = !message;
  if (focus && message) status.focus();
}

function dismiss(restoreFocus = false) {
  if (!review) return;
  const {box, trigger} = review;
  review = null;
  box.remove();
  trigger.hidden = false;
  if (restoreFocus) trigger.focus();
}

function activate(tab, focus, replace = false) {
  const section = tab.dataset.section;
  const path = `/governance/${section}/`;
  if (location.pathname !== path || location.search) {
    window.history[replace ? 'replaceState' : 'pushState']({}, '', path);
  }
  dismiss();

  document.title = `Twiggle — Workspace admin · ${tab.textContent.trim()}`;
  for (const item of tabs) {
    const active = item === tab;
    item.setAttribute('aria-selected', String(active));
    item.tabIndex = active ? 0 : -1;
    document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
  }
  if (loaded && !busy) panelStatus();
  if (focus) tab.focus();
}

const fromURL = () => tabs.find(tab => location.pathname === `/governance/${tab.dataset.section}/`) ?? tabs[0];
window.addEventListener('popstate', () => activate(fromURL(), true, true));
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => activate(tab, false));
  tab.addEventListener('keydown', event => {
    const next = {ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1}[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    activate(tabs[next], true);
  });
}

function button(label, style, handler) {
  const node = element('button', label, {type: 'button', class: style});
  node.addEventListener('click', handler);
  return node;
}

function confirmInline({host, trigger, title, detail, wideNote, label, danger, valid, send, success}) {
  if (busy || !loaded) return;
  dismiss();
  announce('');
  const box = element('div', '', {class: danger ? 'review danger' : 'review', role: 'group',
    tabindex: '-1', 'aria-labelledby': 'review-title', 'aria-describedby': 'review-description'});
  const actions = element('div', '', {class: 'actions'});
  const commit = button(label, danger ? 'destructive' : 'primary', () => {
    if (busy || review?.box !== box) return;
    if (!valid()) { dismiss(true); return; }
    dismiss();
    save(send, success, trigger === find('admit'));
  });
  actions.append(commit, button('Cancel', 'secondary', () => dismiss(true)));
  box.append(element('h3', title, {id: 'review-title'}),
    element('p', detail, {id: 'review-description'}), actions);
  if (wideNote) box.querySelector('p').append(element('span', wideNote, {class: 'governance-wide-copy'}));
  box.addEventListener('keydown', e => { if (e.key === 'Escape') dismiss(true); });
  trigger.hidden = true;
  review = {trigger, box};
  host.append(box);
  box.focus();
}

function controls() {
  for (const control of main.querySelectorAll('[role=tabpanel] :is(input,select,button)')) {
    const panel = control.closest('[role=tabpanel]');
    const section = document.getElementById(panel.getAttribute('aria-labelledby')).dataset.section;
    control.disabled = busy || !loaded || Boolean(faults[section]);
  }
  if (deletion) {
    deletion.disabled = selector.disabled || !studies.has(selector.value);
    find('study-value').textContent = selector.selectedOptions[0]?.textContent ?? '';
    main.querySelector('.governance-erasure-hint').hidden = Boolean(selector.value);
  }
  find('retry').disabled = busy;
}

function usernameError(message) {
  find('admit-error').textContent = message;
  find('admit-error').hidden = !message;
  username.setAttribute('aria-invalid', String(Boolean(message)));
  if (message) username.focus();
}
username.addEventListener('input', () => { dismiss(); usernameError(''); });
admission.addEventListener('submit', event => {
  event.preventDefault();
  const name = username.value.trim();
  if (!name) { usernameError('Enter a username.'); return; }
  usernameError('');
  confirmInline({host: find('admit-review'), trigger: find('admit'),
    title: `Give ${name} access to Research workspace?`,
    detail: `Account: ${name} · Role: Member · Workspace: Research workspace. Access starts as soon as you confirm.`,
    wideNote: ' You can revoke it later from this list.',
    label: 'Give access', valid: () => username.value.trim() === name,
    send: () => api(`${scope}/members`, {method: 'POST', data: {username: name}}),
    success: () => `Access granted to ${name}.`});
});

function memberRow(member) {
  const admin = member.role === 'workspace-admin';
  const row = element('li', '', {'data-testid': 'governance-membership'});
  const identity = element('div', '', {class: 'identity'});
  identity.append(element('strong', member.username));
  if (String(member.userId) === viewer) identity.append(element('small', '(you)'));
  row.append(identity, element('span', admin ? 'Admin' : 'Member', {class: 'role'}),
    element('span', member.active ? 'Active' : 'Revoked', {class: `badge ${member.active ? 'active' : 'revoked'}`}));
  if (admin) row.append(element('span', 'Protected. Admin access can’t be changed here.', {class: 'protected'}));
  if (member.role !== 'member') return row;
  const verb = member.active ? 'Revoke' : 'Restore';
  const label = `${verb} access`;
  const trigger = button(label, 'secondary', () => confirmInline({host: row, trigger,
    title: `${verb} ${member.username}’s access to Research workspace?`,
    detail: member.active ? 'They lose access straight away. Their past activity stays in the log. You can restore access later.' : 'They’ll be able to open workspace studies again.',
    label, danger: member.active, valid: () => row.isConnected,
    send: () => api(`${scope}/members/${member.userId}`, {method: 'PATCH',
      data: {active: !member.active, revision: member.revision}}),
    success: () => `Access ${member.active ? 'revoked' : 'restored'} for ${member.username}.`}));
  trigger.dataset.testid = `governance-${verb.toLowerCase()}`;
  trigger.setAttribute('aria-label', `${label} for ${member.username}`);
  row.append(trigger);
  return row;
}

const past = {'membership-granted': 'Gave access', 'membership-revoked': 'Revoked access',
  'study-created': 'Created study', 'draft-saved': 'Saved draft', 'preview-created': 'Created preview',
  'version-published': 'Published version', closed: 'Closed study', revoked: 'Revoked study access',
  'erasure-admitted': 'Accepted erasure request', 'erasure-owner-completed': 'Completed erasure step'};
const labelFor = item => past[item.action] ?? item.actionLabel;
const dateFormat = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', day: 'numeric', month: 'short',
  year: 'numeric', hour: '2-digit', minute: '2-digit'});
function auditRow(item) {
  const row = element('li', '', {class: 'governance-audit-row'});
  row.append(element('time', `${dateFormat.format(new Date(item.occurredAt))} UTC`, {datetime: item.occurredAt}),
    element('strong', item.actor), element('span', labelFor(item)));
  return row;
}
function renderAudit() {
  const matching = events.filter(item => (!actor.value || item.actor === actor.value) &&
    (!action.value || item.action === action.value));
  const noMatches = events.length > 0 && !matching.length;
  find('audit-empty').hidden = !noMatches;
  find('audit-clear').hidden = noMatches;
  find('audit').parentElement.hidden = noMatches;
  const empty = 'No activity yet.';
  find('audit').replaceChildren(...(matching.length ? matching.map(auditRow) : [element('li', empty, {class: 'empty'})]));
  find('audit-count').textContent = `Showing ${matching.length} ${matching.length === 1 ? 'event' : 'events'}. This list holds up to the 50 most recent; older events aren’t shown.`;
}
for (const filter of [actor, action]) filter.addEventListener('change', renderAudit);
for (const clear of [find('audit-clear'), find('audit-empty-clear')]) {
  clear.addEventListener('click', () => {
    actor.value = '';
    action.value = '';
    renderAudit();
    actor.focus();
  });
}
function options(select, prompt, pairs, preserve = true) {
  const current = select.value;
  select.replaceChildren(element('option', prompt, {value: ''}), ...[...pairs]
    .sort((a,b) => a[1].localeCompare(b[1])).map(([value, label]) => element('option', label, {value})));
  if (preserve && pairs.has(current)) select.value = current;
}

function caseRow(item) {
  const row = element('li');
  const states = {accepted: 'Accepted', retrying: 'Retrying', incomplete: 'Incomplete', completed: 'Completed'};
  row.append(element('strong', item.kind === 'study' ? 'Study erasure' : item.kind),
    element('span', states[item.status] ?? item.status, {class: `badge ${item.status === 'completed' ? 'completed' : item.status === 'incomplete' ? 'failed' : 'pending'}`}),
    element('small', item.caseId, {class: 'governance-case-reference'}));
  return row;
}
selector?.addEventListener('change', () => { dismiss(); controls(); });
deletion?.addEventListener('click', () => {
  const study = studies.get(selector.value);
  if (!study) return;
  confirmInline({host: find('erasure-review'), trigger: deletion, danger: true,
    title: `Permanently erase “${selector.selectedOptions[0].textContent}”?`,
    detail: 'This requests permanent erasure of the study and its data. Once erased, it can’t be undone. Track the request below. Nothing is sent until you select Request permanent erasure.',
    label: 'Request permanent erasure', valid: () => studies.get(selector.value) === study,
    send: () => api(`${scope}/erasure-cases`, {method: 'POST', data: {
      studyId: study.studyId, revision: study.revision, confirmation: study.studyId}}),
    success: result => caseIds.has(result.caseId)
      ? `This study already has an erasure request. Nothing new was submitted. Track request ${result.caseId} in Erasure requests.`
      : `Erasure request: ${result.status}. Case ID: ${result.caseId}`});
});

async function refresh() {
  const session = await api('/auth/session/current');
  if (viewer && viewer !== session.researcherId) { window.location.reload(); return; }
  viewer = session.researcherId;
  const replies = await Promise.allSettled([api(`${scope}/members`),
    api(`${scope}/erasure-cases`), selector ? api('/studies') : []]);
  const denied = replies.find(reply => [401,403].includes(reply.reason?.problem?.status));
  if (denied) throw denied.reason;
  const [membership, cases, list] = replies.map(reply => reply.value);
  faults = {};
  if (!membership) faults.members = 'Members couldn’t load. Try again.';
  if (!cases) faults.audit = 'Activity couldn’t load. Try again.';
  if (!cases || !list) faults.erasure = 'Erasure details couldn’t load. Check the latest requests before continuing.';
  find('members').replaceChildren(...(membership?.members ?? []).map(memberRow));
  find('cases').parentElement.hidden = !cases;
  main.querySelector('.governance-activity').hidden = !cases;
  if (cases) showHistory(cases);
  if (selector) showStudies(cases && list ? list : []);
  loaded = true;
}

function showHistory(cases) {
  caseIds = new Set(cases.cases.map(item => item.caseId));
  find('cases').replaceChildren(...(cases.cases.length ? cases.cases.map(caseRow) : [element('li', 'No erasure requests yet.', {class: 'empty'})]));
  events = cases.audit;
  options(actor, 'Everyone', new Map(events.map(item => [item.actor, item.actor])));
  options(action, 'All actions', new Map(events.map(item => [item.action, labelFor(item)])));
  renderAudit();
}

function showStudies(list) {
    studies = new Map(list.map(study => [study.studyId, study]));
    const titles = new Set(), duplicates = new Set();
    for (const {title} of list) { if (titles.has(title)) duplicates.add(title); titles.add(title); }
    options(selector, list.length ? 'Choose a study' : 'No studies available', new Map(list.map(({studyId, title}) =>
      [studyId, duplicates.has(title) ? `${title} · ${studyId}` : title])), false);
}

async function reload(message = '') {
  if (busy) return;
  dismiss();
  busy = true;
  loaded = false;
  controls();
  find('retry').hidden = true;
  announce('Loading workspace…');
  try {
    await refresh();
    panelStatus(message === 'Case status refreshed.' && faults.erasure ? '' : message);
  } catch (error) {
    const denied = [401, 403].includes(error.problem?.status);
    for (const name of ['audit','members','cases','audit-count']) find(name).replaceChildren();
    for (const select of [selector, actor, action]) select?.replaceChildren();
    find('audit-empty').hidden = true;
    find('retry').hidden = false;
    announce([message, denied ? 'Admin access is required. Return to Studies to sign in.' : 'Workspace data couldn’t load. Try again.'].filter(Boolean).join(' '), true, 'error');
  } finally {
    busy = false;
    controls();
  }
}
async function save(send, success, adding) {
  busy = true;
  controls();
  announce('Saving…');
  let result;
  try {
    result = await send();
  } catch (error) {
    busy = false;
    controls();
    const code = error.problem?.code;
    if (code === 'STALE_REVISION') return reload('This item changed. Check the latest details before confirming again.');
    if (adding && ['NOT_FOUND', 'MEMBERSHIP_ALREADY_EXISTS'].includes(code)) {
      announce('');
      usernameError(code === 'NOT_FOUND' ? 'No Twiggle account has this username. Check the spelling and try again.' : 'This account is already listed. Check their access below.');
      return;
    }
    if ([401,403].includes(error.problem?.status)) return reload();
    announce(error.problem?.status < 500 ? 'Request not accepted. Check the details and refresh the page.' : 'We couldn’t confirm the change. Reload to check the current status before trying again.', true, 'error');
    return;
  }
  if (adding) admission.reset();
  busy = false;
  await reload(success(result));
}
find('retry').addEventListener('click', () => reload());
find('refresh').addEventListener('click', () => reload('Case status refreshed.'));
activate(fromURL(), false, true);
reload();