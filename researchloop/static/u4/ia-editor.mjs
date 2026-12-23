import { element } from '../u1/api.mjs';
import { resultsLifecycle } from './results-navigation.mjs';
import { iaIndex, labelProblem, parentOf, topologySignature } from './ia-editor-model.mjs';

let nextListbox = 0;

function sameDropTarget(target, previous) {
  return target === previous || (target && previous && target.cue === previous.cue && target.edge === previous.edge &&
    target.parent === previous.parent && target.position === previous.position);
}

function siblingDropEdge(horizontal, before) {
  if (horizontal) return before ? 'left' : 'right';
  return before ? 'before' : 'after';
}

function scrollSpeed(value, start, end) {
  const edge = 36;
  if (value < start + edge) return -12;
  return value > end - edge ? 12 : 0;
}

function suggestionOption(value,id,i,choose) {
  const option = element('div',value,{role:'option',id:id+'-'+i,'aria-selected':'false'});
  option.onmousedown = event => { event.preventDefault(); };
  option.onclick = () => { choose(value); };
  return option;
}

function copyProblemTarget(field,topology,index) {
  const match=/^\/(?:editableTopology\/)?(occurrences|resources)\/(\d+)(?:\/|$)/.exec(field?.path);
  const row=match&&topology[match[1]][Number(match[2])];
  const node=row&&(match[1]==='occurrences'?row:topology.occurrences.find(item=>item.resourceId===row.resourceId));
  const label=row&&(match[1]==='resources'?row.label:index.label(row));
  return {node,label};
}

function copyProblemExplanation(field) {
  if(field.code==='EMPTY_GROUP')return 'Add an item to this group.';
  return /LIMIT|LENGTH|LONG/.test(field.code)?'This entry exceeds the tree-test limit.':'Review this entry and its placement.';
}

export function iaEditor(initial, { checked, denied, current, onBack, suggestionsFor, loadSuggestions, originalCardIds, treeTest }) {
  const level = initial.startingLevel;
  const path = '/candidate-ias/' + initial.candidateIaId;
  let saved = initial, working = structuredClone(initial.editableTopology), revision = initial.revision;
  let signature = topologySignature(working), savedSignature = signature, index = iaIndex(working);
  let pending = null, busy = false, unavailable = false;
  let selected = null, inline = null, moving = null, drag = null, press = null, suppressClick = false;
  let context = null;
  const sourceCards = new Set(originalCardIds ?? initial.editableTopology.resources.map(row => row.resourceId));
  const history = [], rows = new Map();
  const root = element('section','',{class:'ia-editor','aria-label':'Draft IA editor'});
  const header = element('header','',{class:'ia-header'});
  const scroll = element('div','',{class:'ia-scroll'});
  const canvas = element('div','',{class:'ia-canvas',tabindex:'0','aria-label':'IA canvas. Press Shift+F10 to add at the top level.','aria-keyshortcuts':'Shift+F10 ContextMenu'});
  const forest = element('ul','',{class:'ia-forest','aria-label':'Draft IA structure',role:'list'});
  const movePanel = element('div','',{class:'ia-move-panel',role:'group','aria-label':'Move destination',hidden:''});
  const addSlot = element('div','',{class:'ia-add-top',hidden:''});
  const status = element('p','',{class:'ia-status',role:'status','aria-atomic':'true',tabindex:'-1'});
  const summary = element('p','',{class:'ia-summary'});
  const heading = element('h1','Information architecture',{class:'ia-heading',tabindex:'-1'});
  const hasLevel = Number.isSafeInteger(level) && level > 0;
  const clone = () => structuredClone(working);
  const active = () => root.isConnected && current();
  const readInput = () => root.querySelector('[data-ia-action="label-input"]');
  const inputValue = () => readInput()?.value ?? inline?.value ?? '';
  const inlineDirty = () => Boolean(inline && inputValue() !== inline.original);
  const dirty = () => !unavailable && (signature !== savedSignature || inlineDirty());
  const report = (message, kind = '') => { status.dataset.kind = kind; status.textContent = message; };
  const savedMessage = () => 'Saved draft · revision ' + revision;
  function button(action, label, run, name = null, className = '') {
    const node = element('button',label,{type:'button',class:className,'data-ia-action':action});
    if (name) node.setAttribute('aria-label',name);
    node.onclick = event => { run(event); };
    return node;
  }
  const undo = button('undo','Undo',undoEdit,null,'ia-undo');
  const save = button('save','Save',saveDraft,null,'ia-save');
  const intro = element('div','',{class:'ia-intro'});
  intro.append(heading,summary);
  header.append(intro,undo,save);
  canvas.append(forest);
  scroll.append(movePanel,addSlot,canvas);
  root.append(header,status,scroll);
  const copyAction = treeTest?.action({
    ...treeTest, checked, current, candidate:()=>saved,
    needsSave:()=>dirty()||Boolean(pending)||!!movePanel.querySelector('[data-ia-action=move-apply]:enabled'),
    prepare:()=>{
      if(!editable())return false;
      clearDrag();stopPress();closeContext(false);
      return true;
    },
    save:async()=>{
      const apply=movePanel.querySelector('[data-ia-action=move-apply]:enabled');
      if(apply)apply.click();
      return saveDraft();
    },
    fix:copyProblems,
  });
  if(copyAction)scroll.append(copyAction.root);

  function copyProblems(problem,focus) {
    const lines=[];
    let first;
    const savedIndex=iaIndex(saved.editableTopology);
    for(const field of Array.isArray(problem.fieldErrors)?problem.fieldErrors:[]){
      const {node,label}=copyProblemTarget(field,saved.editableTopology,savedIndex);
      first??=node?.occurrenceId;
      const explanation=copyProblemExplanation(field);
      if(label)lines.push(label+' — '+explanation);
      else if(typeof field?.message==='string')lines.push(field.message);
    }
    if(focus&&first&&rows.has(first))focusNode(first);
    return [...new Set(lines.length?lines:[problem.detail??problem.title].filter(text=>typeof text==='string'))];
  }

  function discard() {
    working = structuredClone(saved.editableTopology); refreshIndex(); history.length = 0;
    inline = moving = selected = null;
    closeContext(false); draw(); report(savedMessage());
  }
  const dispose = resultsLifecycle(root,current,{pending:() => Boolean(pending)||busy||copyAction?.busy(),dirty,discard});
  function requestBack() {
    if (!current()) return;
    if (busy || pending) {
      report(busy ? 'Wait for this save to finish before returning to Results.' : 'Save outcome unknown. Retry the exact save before returning to Results.', 'attention');
      return;
    }
    if (dirty()) {
      if (!window.confirm('Discard unsaved candidate changes and leave this view?')) return;
      discard();
    }
    dispose(); onBack();
  }
  // The enclosing workspace may delegate guarded navigation here.
  root.requestBack = requestBack;

  function sync() {
    save.disabled = unavailable || busy || (!dirty() && !pending);
    const saveLabel = busy ? 'Saving…' : 'Save';
    save.textContent = pending && !busy ? 'Retry exact save' : saveLabel;
    undo.disabled = unavailable || busy || Boolean(inline) || Boolean(moving) || history.length <= (pending?.checkpoint ?? 0);
    scroll.toggleAttribute('inert',busy || Boolean(context?.sheet));
    header.toggleAttribute('inert',Boolean(context?.sheet));
  }
  function highlight(id) {
    if (selected !== null && rows.has(selected)) delete rows.get(selected).dataset.selected;
    selected = id;
    if (id !== null && rows.has(id)) rows.get(id).dataset.selected = 'true';
  }
  function refreshIndex() { index = iaIndex(working); signature = topologySignature(working); }
  function applyEdit(previous, focusId) {
    history.push({topology:previous, occurrenceId:focusId});
    refreshIndex();
    selected = focusId; inline = moving = null; draw(); focusNode(selected);
    if (pending) report('Earlier save unconfirmed; newer edits are unsaved.');
    else report(dirty() ? 'Unsaved draft changes' : savedMessage());
  }
  function undoEdit() {
    if (undo.disabled) return;
    const entry = history.pop();
    working = entry.topology; refreshIndex();
    selected = index.nodes.has(entry.occurrenceId) ? entry.occurrenceId : null;
    draw();
    if (pending) report('Edit undone. Earlier save still needs confirmation.');
    else report(dirty() ? 'Edit undone · unsaved draft changes' : 'Edit undone · draft matches the saved revision');
    if (undo.disabled) focusNode(selected);
  }
  function prepareSave() {
    const data = {editableTopology:clone()};
    if (new TextEncoder().encode(JSON.stringify(data)).length > 262144) {
      report('This draft exceeds the save size limit. Undo or shorten an edit before saving.','attention');
      return false;
    }
    pending = {checkpoint:history.length, signature, request:{method:'PATCH',data,revision,key:crypto.randomUUID()}};
    return true;
  }
  function acknowledgeSave(result, intent) {
    if (result?.candidateIaId !== initial.candidateIaId || result.sourceVersionId !== initial.sourceVersionId ||
        result.sourceAnalysisId !== initial.sourceAnalysisId || result.revision !== intent.request.revision + 1 ||
        (result.startingLevel !== undefined && result.startingLevel !== level) ||
        topologySignature(result.editableTopology) !== intent.signature) throw new Error('Unexpected draft acknowledgement');
    saved = result; revision = result.revision; savedSignature = intent.signature; pending = null;
    copyAction?.sync();
    report(dirty() ? 'Saved earlier changes · newer edits remain unsaved.' : savedMessage());
  }
  function rejectSave(error) {
    if (denied(error)) {
      const restoreFocus = root.contains(document.activeElement);
      pending = null; history.length = 0; inline = moving = null;
      unavailable = true; root.replaceChildren(status);
      report('This draft is no longer available.','attention');
      if (restoreFocus || document.activeElement === document.body) status.focus();
    } else if (error.problem?.status >= 400 && error.problem.status < 500) {
      pending = null;
      report(error.problem.status === 409 ? 'The saved draft changed elsewhere. Your edits are retained; return to Results and reopen the draft to see the latest revision.' :
        (error.problem.title ?? 'The draft could not be saved. Your edits are retained.'),'attention');
    } else {
      report('Save outcome unknown. Retry the exact original save; edits are retained.','attention');
    }
  }
  function finishSave(restoreSaveFocus) {
    busy = false;
    if (!active()) return;
    sync();
    if (restoreSaveFocus && document.activeElement === document.body) (save.disabled ? heading : save).focus();
  }
  async function saveDraft() {
    if (save.disabled || !current()) return;
    clearDrag(); closeContext(false);
    const restoreSaveFocus = document.activeElement === save;
    if (!pending && inline && inlineDirty() && !commitInline()) return;
    if (!pending && !dirty()) return;
    if (!pending && !prepareSave()) return;
    const intent = pending;
    busy = true; sync(); report('Saving draft…');
    try {
      const { result } = await checked(path,intent.request);
      if (!active()) return;
      acknowledgeSave(result,intent);
      return true;
    } catch (error) {
      if (!active()) return;
      rejectSave(error);
    } finally {
      finishSave(restoreSaveFocus);
    }
  }

  function editable() { return !busy && !unavailable && current(); }
  function canSwitch() {
    if (!editable()) return false;
    if (!inlineDirty()) return true;
    report('Confirm or cancel the current name first.','attention'); readInput()?.focus();
    return false;
  }
  const nodeLabel = id => rows.get(id)?.firstElementChild.querySelector('.ia-node-label');
  function focusNode(id, preventScroll = false) { (nodeLabel(id) ?? canvas).focus({preventScroll}); }

  const smallViewport = () => Boolean(window.matchMedia?.('(max-width: 680px)').matches);
  const suggestionNames = values => Array.isArray(values)
    ? [...new Set(values.filter(value => typeof value === 'string' && value.trim()))] : [];
  function descendantCards(parent) {
    const ids = new Set();
    function visit(id) {
      for (const child of index.siblings(id)) {
        if (child.kind === 'heading') visit(child.occurrenceId);
        else if (sourceCards.has(child.resourceId)) ids.add(child.resourceId);
      }
    }
    visit(parent);
    return [...ids];
  }
  async function requestSuggestions(session, cardIds) {
    let names = [], state;
    try {
      names = suggestionNames(await loadSuggestions(cardIds));
      state = names.length ? 'ready' : 'empty';
    } catch {
      state = 'error';
    }
    if (inline !== session || !active()) return;
    session.suggestions = names;
    session.suggestionsStatus = state;
    // Do not draw the tree: the user may already have typed or moved the caret.
    session.updateSuggestions();
  }
  function startRename(node) {
    if (context || !canSwitch()) return;
    const original = index.label(node);
    selected = node.occurrenceId; moving = null;
    const asyncNames = node.kind === 'heading' && typeof loadSuggestions === 'function';
    const suggestions = !asyncNames && suggestionsFor ? suggestionNames(suggestionsFor(selected,clone())) : [];
    const session = inline = {mode:'rename', id:selected, original, value:original, suggestions,
      suggestionsStatus:asyncNames ? 'loading' : null};
    draw(); readInput()?.focus(); readInput()?.select();
    if (asyncNames) void requestSuggestions(session,descendantCards(selected));
  }
  function startAdd(parent, kind) {
    if (!canSwitch()) return;
    const problem = index.addProblem(parent,kind);
    if (problem) { report(problem,'attention'); return; }
    moving = null;
    inline = {mode:'add', parent, kind, original:'', value:''};
    draw(); readInput()?.focus();
  }
  function cancelInline() {
    inline = null; draw();
    focusNode(selected);
    report(dirty() ? 'Unsaved draft changes' : savedMessage());
  }
  function commitInline() {
    if (!inline || !editable()) return false;
    const value = inputValue(), problem = labelProblem(value);
    if (problem) {
      report(problem,'attention');
      const input = readInput(); input?.setAttribute('aria-invalid','true'); input?.focus();
      return false;
    }
    if (inline.mode === 'rename' && value === inline.original) { cancelInline(); return true; }
    const previous = clone();
    let id = inline.id;
    if (inline.mode === 'rename') index.rename(index.nodes.get(id),value);
    else id = index.add(inline.parent,inline.kind,value);
    applyEdit(previous,id);
    return true;
  }
  function inlineForm() {
    const session = inline;
    const rename = inline.mode === 'rename';
    let name;
    if (rename) name = 'Rename '+inline.original;
    else name = 'Name for new '+(inline.kind === 'heading' ? 'group' : 'item');
    const form = element('form','',{class:'ia-inline','aria-label':name});
    const input = element('input','',{type:'text','aria-label':name,'data-ia-action':'label-input',placeholder:rename ? '' : name});
    let choices = session.suggestions ?? [];
    let activeOption = -1, options = [];
    const setActive = i => {
      options[activeOption]?.setAttribute('aria-selected','false');
      activeOption = i;
      if (i < 0) input.removeAttribute('aria-activedescendant');
      else {
        const option = options[i];
        option.setAttribute('aria-selected','true'); input.setAttribute('aria-activedescendant',option.id);
        option.scrollIntoView?.({block:'nearest',inline:'nearest'});
      }
    };
    const choose = value => { input.value = session.value = value; commitInline(); };
    input.value = session.value;
    input.oninput = () => { session.value = input.value; setActive(-1); input.removeAttribute('aria-invalid'); sync(); };
    const moveSuggestion = key => {
      const step = key === 'ArrowDown' ? 1 : -1;
      if (activeOption === -1) setActive(step === 1 ? 0 : options.length - 1);
      else setActive((activeOption + step + options.length) % options.length);
    };
    input.onkeydown = event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        moveSuggestion(event.key);
      } else if (event.key === 'Escape' || event.key === 'Enter') {
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'Escape') cancelInline();
        else if (activeOption >= 0) choose(choices[activeOption]);
        else commitInline();
      }
    };
    form.onsubmit = event => { event.preventDefault(); commitInline(); };
    const controls = element('div','',{class:'ia-inline-controls'});
    controls.append(button('label-cancel','×',cancelInline,rename?'Cancel rename':'Cancel adding item'),
      button('label-confirm','✓',commitInline,rename?'Confirm rename':'Confirm new item','ia-confirm'));
    form.append(input,controls);
    if (choices.length || session.suggestionsStatus) {
      const id = 'ia-label-suggestions-'+(++nextListbox);
      const popup = element('div','',{class:'ia-suggestions'});
      const message = element('p','',{class:'ia-suggestions-status',role:'status'});
      const caption = element('p','Suggested labels from participants',{id:id+'-caption'});
      const list = element('div','',{role:'listbox',id,'aria-labelledby':caption.id});
      popup.append(message,caption,list); form.append(popup);
      session.updateSuggestions = () => {
        setActive(-1);
        choices = session.suggestions;
        options = choices.map((value,i) => suggestionOption(value,id,i,choose));
        list.replaceChildren(...options);
        const hasOptions = options.length > 0;
        caption.hidden = list.hidden = !hasOptions;
        message.textContent = ({loading:'Loading participant names…',empty:'No participant names found.',
          error:'Could not load participant names.'})[session.suggestionsStatus] ?? '';
        if (hasOptions) {
          for (const [attr,value] of Object.entries({role:'combobox','aria-expanded':'true','aria-autocomplete':'list','aria-controls':id})) input.setAttribute(attr,value);
        }
      };
      session.updateSuggestions();
    }
    return form;
  }

  function closeContext(restore = true) {
    if (!context) return;
    const {layer,id} = context;
    context = null; layer.remove(); sync();
    if (restore) focusNode(id,true);
  }
  function appendContextActions(pane, parent, sheet) {
    for (const [kind, action, text] of [['heading','add-group','Add group'],['resource','add-item','Add item']]) {
      const control = button(action,text,()=>{ closeContext(false); startAdd(parent,kind); });
      if (!sheet) control.setAttribute('role','menuitem');
      const problem = index.addProblem(parent,kind);
      if (problem) { control.disabled = true; control.title = problem; }
      pane.append(control);
    }
  }
  function positionContextMenu(pane, id, event) {
    const box = (rows.get(id)?.firstElementChild ?? canvas).getBoundingClientRect();
    const click = event?.type === 'contextmenu' && (event.clientX || event.clientY);
    const x = click ? event.clientX : box.left;
    const y = click ? event.clientY : box.bottom;
    pane.style.left = Math.max(8,Math.min(x,window.innerWidth-pane.offsetWidth-8))+'px';
    pane.style.top = Math.max(8,Math.min(y,window.innerHeight-pane.offsetHeight-8))+'px';
  }
  function openContext(id,event) {
    if (!canSwitch() || drag?.ghost) return;
    closeContext(false);
    if (inline || moving) { inline = moving = null; draw(); }
    highlight(id);
    const node = index.nodes.get(id), name = node ? index.label(node) : 'Top level';
    let parent = null;
    if (node) parent = node.kind === 'heading' ? id : parentOf(node);
    const sheet = smallViewport();
    const layer = element('div','',{class:'ia-context-layer'+(sheet?' ia-context-layer--sheet':'')});
    const pane = element('div','',{class:'ia-context'+(sheet?' ia-context--sheet':''),role:sheet?'dialog':'menu','aria-label':name,tabindex:'-1'});
    if (sheet) { pane.setAttribute('aria-modal','true'); pane.append(element('p',name,{class:'ia-context-title'})); }
    appendContextActions(pane,parent,sheet);
    if (sheet) pane.append(element('p','To rename, tap the label directly.'),button('context-close','Close',()=>closeContext()));
    layer.append(pane); root.append(layer); context = {layer,id,sheet}; sync();
    layer.onclick = ev => { if (ev.target === layer) closeContext(); };
    layer.oncontextmenu = ev => { ev.preventDefault(); closeContext(); };
    const controls = [...pane.querySelectorAll('button:not(:disabled)')];
    pane.onkeydown = ev => {
      if (ev.key === 'Tab' && !sheet) { closeContext(); return; }
      const i = controls.indexOf(document.activeElement);
      if (ev.key === 'Tab' || ['ArrowDown','ArrowUp','Home','End'].includes(ev.key)) {
        ev.preventDefault();
        const step = ev.key === 'ArrowUp' || ev.shiftKey ? -1 : 1;
        let next;
        if (ev.key === 'Home') next = 0;
        else if (ev.key === 'End') next = controls.length - 1;
        else next = (i + step + controls.length) % controls.length;
        (controls[next] ?? pane).focus();
      }
    };
    if (!sheet) positionContextMenu(pane,id,event);
    (controls[0] ?? pane).focus({preventScroll:true});
  }
  function contextKey(event,id) {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault(); event.stopPropagation(); openContext(id);
  }
  function startMove(node) {
    if (!canSwitch()) return;
    selected = moving = node.occurrenceId; inline = null; draw();
    movePanel.querySelector('select')?.focus();
  }
  function stopMove() { moving = null; draw(); rows.get(selected)?.firstElementChild.querySelector('.ia-drag-handle')?.focus(); }
  function placement(node, parent, position) {
    if (!editable()) return;
    const previous = clone();
    if (!index.move(node,parent,position)) return;
    applyEdit(previous,node.occurrenceId);
    const message = 'Moved '+index.label(node)+(parent === null ? ' to the top level.' : ' inside '+index.label(index.nodes.get(parent))+'.');
    if (pending) report(message+' Earlier save still needs confirmation.');
    else report(message+(dirty() ? ' Changes are unsaved.' : ''));
  }
  function renderMove() {
    movePanel.hidden = moving === null; movePanel.replaceChildren();
    if (moving === null) return;
    const node = index.nodes.get(moving), name = index.label(node), oldParent = parentOf(node);
    movePanel.append(element('p','Move '+name,{class:'ia-move-title'}));
    const parent = element('select','',{'data-ia-action':'move-parent'});
    const position = element('select','',{'data-ia-action':'move-position'});
    const apply = button('move-apply','Place here',()=>placement(node,parent.value||null,Number(position.value)),null,'ia-confirm');
    parent.append(element('option','Top level',{value:''}));
    for (const option of index.ordered) if (index.canMove(node,option.occurrenceId)) {
      const names = [index.label(option)];
      for (let p = index.nodes.get(parentOf(option)); p; p = index.nodes.get(parentOf(p))) names.unshift(index.label(p));
      parent.append(element('option',names.join(' › '),{value:option.occurrenceId}));
    }
    const oldPosition = index.siblings(oldParent).indexOf(node);
    const syncMove = () => { apply.disabled = (parent.value||null) === oldParent && Number(position.value) === oldPosition; };
    function positions(initialPosition) {
      const peers = index.siblings(parent.value||null,node);
      position.replaceChildren(...peers.map((peer,i)=>element('option','Before '+index.label(peer),{value:i})),
        element('option',peers.length?'Last in this level':'First in this level',{value:peers.length}));
      position.value = String(initialPosition ?? peers.length); syncMove();
    }
    parent.value = oldParent ?? ''; positions(oldPosition);
    parent.onchange = () => positions(); position.onchange = syncMove;
    for (const [text,field] of [['Destination',parent],['Position',position]]) {
      const label = element('label',text); label.append(field); movePanel.append(label);
    }
    movePanel.append(button('move-cancel','Cancel',stopMove),apply);
  }

  const rowSelector = '.ia-node-row';
  const nodeId = target => target.closest(rowSelector)?.parentElement.dataset.occurrenceId ?? null;
  function clearDrag() {
    if (!drag) return;
    const {handle,pointerId,ghost,target,source,slot,temporaryList,frame} = drag;
    drag = null;
    if (frame) window.cancelAnimationFrame(frame);
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    if (target) delete target.cue.dataset.iaDrop;
    if (source) delete source.dataset.iaDragSource;
    slot?.remove(); temporaryList?.remove();
    ghost?.remove(); delete root.dataset.iaDragging;
  }
  function startDrag(event, node, handle) {
    if (event.button !== 0 || event.isPrimary === false || drag || context || inline || moving || !editable()) return;
    drag = {node,handle,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY};
    handle.setPointerCapture?.(event.pointerId);
  }
  function liftBranch() {
    const source = rows.get(drag.node.occurrenceId), box = source.getBoundingClientRect();
    const branch = source.cloneNode(true);
    for (const element of [branch,...branch.querySelectorAll('*')]) {
      for (const attr of ['id','data-ia-action','data-occurrence-id','data-selected','aria-keyshortcuts']) element.removeAttribute(attr);
      if (element.matches('button,input')) element.tabIndex = -1;
    }
    const ghost = element('div','',{class:'ia-drag-ghost',inert:'','aria-hidden':'true'});
    const compact = smallViewport() && branch.children.length > 1;
    ghost.style.width = Math.min(box.width,window.innerWidth-16,compact ? 264 : Infinity)+'px';
    ghost.append(branch); root.append(ghost);
    drag.ghost = ghost; drag.source = source;
    const slot = branch.cloneNode(true);
    slot.className = 'ia-node ia-drag-placeholder';
    slot.setAttribute('aria-hidden','true');
    for (const content of slot.children) content.setAttribute('inert','');
    slot.append(element('span','Drop here',{class:'ia-drag-slot-label'}));
    drag.slot = slot;
    if (compact) {
      ghost.classList.add('ia-drag-ghost--compact');
      const count = branch.querySelectorAll('.ia-node').length;
      ghost.append(element('p',count+(count === 1 ? ' nested entry' : ' nested entries'),{class:'ia-drag-ghost-count'}));
    }
    drag.ghostWidth = ghost.offsetWidth || box.width;
    drag.ghostHeight = ghost.offsetHeight || box.height;
    source.dataset.iaDragSource = 'true';
    highlight(null);
    root.dataset.iaDragging = 'true';
  }
  function topLevelGapTarget(x,y,from,desktop) {
    // Keep the gaps between columns in the same indexed drop lane as their headers.
    if (!desktop) return null;
    const peers = index.siblings(null,from);
    const first = rows.get(peers[0]?.occurrenceId)?.firstElementChild.getBoundingClientRect();
    if (!first || y < first.top - 8 || y > first.bottom + 8) return null;
    const position = peers.findIndex(peer => x < rows.get(peer.occurrenceId).getBoundingClientRect().left);
    return {parent:null,position:position < 0 ? peers.length : position,edge:'gap',cue:forest};
  }
  function dropTarget(x,y) {
    const hit = document.elementFromPoint?.(x,y);
    if (!hit || !canvas.contains(hit)) return null;
    const from = drag.node;
    if (hit.closest('.ia-drag-placeholder')) return drag.target;

    const row = hit.closest(rowSelector), li = hit.closest('[data-occurrence-id]');
    const node = li && index.nodes.get(li.dataset.occurrenceId);
    const desktop = !smallViewport();
    if (!node) return topLevelGapTarget(x,y,from,desktop);
    if (node === from || drag.source.contains(li)) return null;
    const cue = li.firstElementChild;
    const box = cue.getBoundingClientRect();
    const parent = parentOf(node), horizontal = desktop && parent === null;
    const ratio = horizontal ? (x-box.left)/box.width : (y-box.top)/box.height;
    // Crossing the top-level handle lane reorders. For nesting, aim at the label
    // (lower half for desktop peer-to-peer dragging, to the right of the handle on touch).
    const inside = horizontal ? (parentOf(from) !== null || y >= box.top + box.height * .67) : x >= box.left + 44;
    if (row && inside && node.kind === 'heading' && ratio >= .24 && ratio <= .76 && index.canMove(from,node.occurrenceId)) {
      return {parent:node.occurrenceId,position:index.siblings(node.occurrenceId,from).length,edge:'inside',cue};
    }
    const before = ratio < .5;
    if (!index.canMove(from,parent)) return null;
    return {parent,position:index.siblings(parent,from).indexOf(node)+(before?0:1),
      edge:siblingDropEdge(horizontal,before),cue};
  }
  function showDropSlot(target, {node,slot,source}) {
    target.cue.dataset.iaDrop = target.edge;
    const {parent,position,edge} = target;
    slot.dataset.iaDropParent = parent ?? '';
    slot.dataset.iaDropIndex = position;
    slot.dataset.iaDropIntent = edge === 'inside' ? 'inside' : 'insert';
    slot.lastElementChild.textContent = edge === 'inside' ? 'Drop inside' : 'Drop here';
    const parentRow = rows.get(parent);
    let list = parentRow ? parentRow.querySelector(':scope > .ia-children') : forest;
    if (!list) {
      list = element('ul','',{class:'ia-children','aria-hidden':'true'});
      parentRow.append(list);
    }
    const before = rows.get(index.siblings(parent,node)[position]?.occurrenceId) ?? null;
    if (slot.parentElement !== list || (slot.nextElementSibling === source ? source.nextElementSibling : slot.nextElementSibling) !== before) {
      if (before) before.before(slot);
      else list.append(slot);
    }
    if (drag.temporaryList !== list) {
      drag.temporaryList?.remove();
      drag.temporaryList = list.hasAttribute('aria-hidden') ? list : null;
    }
    source.dataset.iaDragSource = 'lifted';
  }
  function updateDrag(x,y) {
    const {slot,source,target:previous,anchor} = drag;
    // Use canvas-relative distance so scrolling still retargets a stationary pointer.
    // A new layout may move a different peer under the pointer; do not react to jitter.
    const box = canvas.getBoundingClientRect(), local = [x-box.left,y-box.top];
    if (anchor && Math.hypot(local[0]-anchor[0],local[1]-anchor[1]) < 6) return previous;
    const target = dropTarget(x,y);
    if (sameDropTarget(target,previous)) return previous;
    if (previous) delete previous.cue.dataset.iaDrop;
    drag.target = target;
    if (target) showDropSlot(target,drag);
    else {
      slot.remove(); drag.temporaryList?.remove(); drag.temporaryList = null;
      source.dataset.iaDragSource = 'true';
    }
    if (!previous || !target || previous.parent !== target.parent || previous.position !== target.position) drag.anchor = local;
    return target;
  }
  function autoScroll() {
    if (!drag?.ghost || !active()) { clearDrag(); return; }
    const {x,y} = drag;
    const box = scroll.getBoundingClientRect();
    const left = scroll.scrollLeft, top = scroll.scrollTop;
    const page = document.scrollingElement, pageTop = page?.scrollTop;
    scroll.scrollLeft += scrollSpeed(x,Math.max(0,box.left),Math.min(window.innerWidth,box.right));
    if (scroll.scrollHeight > scroll.clientHeight) {
      scroll.scrollTop += scrollSpeed(y,Math.max(0,box.top),Math.min(window.innerHeight,box.bottom));
    }
    if (page && scroll.scrollTop === top) page.scrollTop += scrollSpeed(y,0,window.innerHeight);
    if (scroll.scrollTop !== top || scroll.scrollLeft !== left || page?.scrollTop !== pageTop) updateDrag(x,y);
    drag.frame = window.requestAnimationFrame(autoScroll);
  }
  function stopPress() {
    if (press) {
      window.clearTimeout(press.timer);
    }
    press = null;
  }
  canvas.oncontextmenu = event => {
    if (event.target.closest('.ia-inline')) return;
    event.preventDefault();
    if (!context) {
      if (press) suppressClick = true;
      stopPress(); openContext(nodeId(event.target),event);
    }
  };
  canvas.onkeydown = event => {
    // DOM on* handlers cancel the native action if they return false. Only the
    // explicit context shortcut should cancel a key, and never inside a form.
    if (!event.target.closest('.ia-inline')) contextKey(event,nodeId(event.target));
  };
  root.addEventListener('pointerdown',event => {
    suppressClick = false;
    if (event.pointerType !== 'touch' || event.isPrimary === false || context || drag || !canvas.contains(event.target) ||
        event.target.closest('.ia-inline,.ia-drag-handle')) return;
    stopPress();
    const id = nodeId(event.target);
    const timer = window.setTimeout(() => {
      stopPress();
      if (active()) { suppressClick = true; openContext(id); }
    },500);
    press = {timer,id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  root.addEventListener('pointermove',event => {
    const {clientX:x,clientY:y,pointerId} = event;
    if (press?.id === pointerId && Math.hypot(x-press.x,y-press.y) > 8) stopPress();
    if (!drag || drag.pointerId !== pointerId) return;
    if (!drag.ghost) {
      if (Math.hypot(x-drag.startX,y-drag.startY) < 6) return;
      liftBranch();
    }
    drag.x = x; drag.y = y;
    const left = Math.max(8,Math.min(x+12,window.innerWidth-drag.ghostWidth-8));
    const above = y-drag.ghostHeight-20;
    const limit = window.innerHeight-drag.ghostHeight-8;
    const below = y+28;
    const preferBelow = event.pointerType === 'touch' && below <= limit;
    const preferredHeight = !preferBelow && above >= 8 ? above : below;
    const top = Math.max(8,Math.min(preferredHeight,limit));
    drag.ghost.style.transform = `translate(${left}px,${top}px)`;
    updateDrag(x,y);
    if (!drag.frame && window.requestAnimationFrame) drag.frame = window.requestAnimationFrame(autoScroll);
  });
  function finishPointer(event, commit = false) {
    if (press?.id === event.pointerId) stopPress();
    if (!drag || drag.pointerId !== event.pointerId) return;
    const {node,ghost} = drag;
    const target = commit && ghost ? updateDrag(event.clientX,event.clientY) : null;
    clearDrag();
    if (ghost) {
      suppressClick = true;
      if (target) placement(node,target.parent,target.position);
    }
  }
  root.addEventListener('pointerup',event => finishPointer(event,true));
  root.addEventListener('pointercancel',event => finishPointer(event));
  root.addEventListener('lostpointercapture',event => finishPointer(event));
  root.addEventListener('click',event => {
    if (suppressClick && event.detail !== 0) {
      suppressClick = false; event.preventDefault(); event.stopImmediatePropagation();
    }
  },true);
  root.addEventListener('keydown',event=>{
    if (!event.isComposing && event.key === 'Escape' && (context || drag || inline || moving)) {
      event.preventDefault(); event.stopPropagation();
      if (context) closeContext();
      else if (drag) { suppressClick = true; clearDrag(); }
      else if (inline) cancelInline();
      else stopMove();
    }
  });
  function arrow(event,node) {
    if (event.key === 'F2') { event.preventDefault(); startRename(node); return; }
    const i = index.ordered.indexOf(node), id = node.occurrenceId;
    const target = {ArrowUp:index.ordered[i-1],ArrowDown:index.ordered[i+1],
      ArrowLeft:index.nodes.get(parentOf(node)),ArrowRight:index.siblings(id)[0],Home:index.ordered[0],End:index.ordered.at(-1)}[event.key];
    if (target) { event.preventDefault(); focusNode(target.occurrenceId); }
  }
  function drawNode(node) {
    const id = node.occurrenceId, name = index.label(node);
    const li = element('li','',{class:'ia-node','data-occurrence-id':id,'data-kind':node.kind});
    const row = element('div','',{class:'ia-node-row'});
    rows.set(id,li); li.append(row);
    const handle = button('drag-handle','',()=>{ if (!context) startMove(node); },'Move '+name,'ia-drag-handle');
    handle.title = 'Drag to move; activate for placement options';
    handle.setAttribute('aria-expanded',String(moving === id));
    handle.addEventListener('pointerdown',event => startDrag(event,node,handle));
    row.append(handle);
    if (inline?.mode === 'rename' && inline.id === id) row.append(inlineForm());
    else {
      const label = button('label',name,()=>startRename(node),'Rename '+name,'ia-node-label');
      label.setAttribute('aria-keyshortcuts','F2 Shift+F10 ContextMenu');
      label.onkeydown = event => arrow(event,node);
      row.append(label);
    }
    if (id === selected) li.dataset.selected = 'true';
    const children = index.siblings(id);
    const adding = inline?.mode === 'add' && inline.parent === id;
    if (children.length || adding) {
      const list = element('ul','',{class:'ia-children',role:'list'});
      list.append(...children.map(drawNode));
      if (adding) {
        const item = element('li','',{class:'ia-node ia-new-node','data-kind':inline.kind});
        item.append(inlineForm()); list.append(item);
      }
      li.append(list);
    }
    return li;
  }
  function draw() {
    clearDrag(); stopPress(); rows.clear();
    const roots = index.siblings(null);
    const items = index.ordered.filter(node=>node.kind==='resource').length;
    summary.textContent = (hasLevel ? 'Draft from Level '+level : 'Draft')+' · '+items+' card placement'+(items===1?'':'s');
    addSlot.hidden = !(inline?.mode === 'add' && inline.parent === null);
    addSlot.replaceChildren();
    if (!addSlot.hidden) addSlot.append(inlineForm());
    renderMove();
    forest.replaceChildren(...roots.map(drawNode));
    if (!roots.length && addSlot.hidden) forest.append(element('li','Use the context menu to add a group or item.',{class:'ia-empty'}));
    sync();
  }
  draw(); report(savedMessage());
  return root;
}