let previewSequence = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function cardLabels(cards) {
  const labels = new Map();
  for (const {cardId, label} of cards) {
    if (labels.has(cardId) || typeof label !== 'string') return null;
    labels.set(cardId, label);
  }
  return labels;
}

function membersPartition(node, left, right) {
  if (!Array.isArray(left?.memberCardIds) || !Array.isArray(right?.memberCardIds)) return false;
  const members = new Set(node.memberCardIds);
  if (members.size !== node.memberCardIds.length || members.size !== left.memberCardIds.length + right.memberCardIds.length) return false;
  for (const child of [left, right]) {
    for (const id of child.memberCardIds) if (!members.delete(id)) return false;
  }
  return true;
}

function walkHierarchy(root, nodes, labels) {
  const seen = new Set(), leaves = new Set(), order = [], splits = [0];
  const stack = [[root, 0]];
  while (stack.length) {
    const [node, depth] = stack.pop();
    if (!node || seen.has(node) || !Array.isArray(node.memberCardIds)) return null;
    seen.add(node);
    const left = nodes.get(node.leftNodeId), right = nodes.get(node.rightNodeId);
    const internal = node.leftNodeId != null || node.rightNodeId != null;
    if (internal) {
      if (!membersPartition(node, left, right)) return null;
      splits[depth] = (splits[depth] ?? 0) + 1;
      stack.push([right, depth + 1], [left, depth + 1]);
    } else {
      const [id] = node.memberCardIds;
      if (node.memberCardIds.length !== 1 || leaves.has(id) || !labels.has(id)) return null;
      leaves.add(id);
    }
    order.push({node, depth, internal, left, right});
  }
  if (seen.size !== nodes.size || leaves.size !== labels.size) return null;
  return {order, splits};
}

function hierarchy(payload) {
  const {cards, dendrogram} = payload ?? {};
  if (!Array.isArray(cards) || !Array.isArray(dendrogram?.nodes) || payload.counts?.included === 0) return null;
  const labels = cardLabels(cards);
  if (!labels) return null;
  const nodes = new Map(dendrogram.nodes.map(n => [n.nodeId, n]));
  if (nodes.size !== dendrogram.nodes.length) return null;
  const root = nodes.get(dendrogram.rootNodeId);
  if (root?.leftNodeId == null || root.rightNodeId == null) return null;
  const traversal = walkHierarchy(root, nodes, labels);
  if (!traversal) return null;
  const {order, splits} = traversal;
  const levels = [];
  let frontierSize = 1;
  for (let depth = 1; depth <= splits.length; depth++) {
    frontierSize += splits[depth - 1];
    const groups = splits[depth] ?? 0;
    levels.push({depth, groups, cards: frontierSize - groups});
  }
  return {root: order[0], order, labels, levels};
}

function count(n, noun) {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

function describe({groups, cards}) {
  return [groups && count(groups, 'group'), cards && count(cards, 'item')].filter(Boolean).join(' · ');
}

function button(text, className = '') {
  const control = el('button', `ia-preview-control ${className}`.trim(), text);
  control.type = 'button';
  return control;
}

function nodeKind({depth, internal}, selectedDepth) {
  if (depth === 0) return 'root';
  if (!internal) return depth <= selectedDepth ? 'peer' : 'item';
  if (depth < selectedDepth) return 'context';
  return depth === selectedDepth ? 'group' : 'branch';
}

function annotate(face, entry, depth) {
  face.dataset.nodeId = entry.node.nodeId;
  face.dataset.depth = entry.depth;
  face.dataset.iaKind = nodeKind(entry, depth);
  return face;
}

function svg(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function desktopLayout(lastDepth) {
  const pitch = 152;
  const xAt = d => d === 0 ? 82 : 204 + (d - 1) * pitch;
  const width = xAt(lastDepth) + 218;
  return {lastDepth, pitch, xAt, width, percent: units => `${(units / width) * 100}%`};
}

function dot(className) {
  const marker = el('span', className);
  marker.setAttribute('aria-hidden', 'true');
  return marker;
}

function desktopPositions(root, lastDepth, xAt) {
  const visible = new Map();
  const stack = [[root, null]];
  while (stack.length) {
    const [entry, parent] = stack.pop();
    visible.set(entry, {parent, x: xAt(entry.internal ? entry.depth : lastDepth)});
    if (entry.internal) stack.push([entry.right, entry], [entry.left, entry]);
  }
  const raw = [...visible];
  const row = raw.reduce((max, [entry]) => Math.max(max,
    Math.ceil(entry.label.trim().length / (entry.internal ? 15 : 22)) * 17 + 16), 46);
  let y = row / 2 + 4;
  for (const [entry, point] of raw) {
    if (!entry.internal) { point.y = y; y += row; }
  }
  for (let i = raw.length - 1; i >= 0; i--) {
    const [entry, point] = raw[i];
    if (entry.internal) point.y = (visible.get(entry.left).y + visible.get(entry.right).y) / 2;
  }
  const height = Math.max(162, y - row / 2 + 4);
  const shiftY = (height - (y - row / 2 + 4)) / 2;
  return {visible, raw, height, shiftY};
}

function desktopTree(world, model, depth, {lastDepth, pitch, xAt, width, percent}) {
  // The chooser, bands, connectors and dots use the same depth coordinates.
  const {visible, raw, height, shiftY} = desktopPositions(model.root, lastDepth, xAt);
  const edges = svg('svg', {viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  const overlay = document.createDocumentFragment();
  world.style.height = `${height}px`;
  for (let d = 1; d <= lastDepth; d++) {
    const column = el('div', 'ia-preview-column');
    column.dataset.iaDepthColumn = d;
    column.style.left = percent(xAt(d) - pitch / 2);
    column.style.width = percent(pitch);
    column.setAttribute('aria-hidden', 'true');
    overlay.append(column);
  }
  overlay.append(edges);
  for (const [entry, point] of raw) {
    const centerY = point.y + shiftY;
    if (point.parent) {
      const parent = visible.get(point.parent);
      edges.append(svg('path', {d: `M ${parent.x} ${parent.y + shiftY} V ${centerY} H ${point.x}`,
        'data-parent-id': point.parent.node.nodeId, 'data-child-id': entry.node.nodeId,
        'data-muted': entry.depth <= depth && point.parent.depth < depth}));
    }
    const face = annotate(el('div', 'ia-preview-plot-node'), entry, depth);
    face.style.left = percent(point.x);
    face.style.top = `${centerY}px`;
    face.style.width = percent(entry.internal ? pitch : 218);
    if (!entry.internal) face.dataset.cardId = entry.node.memberCardIds[0];
    face.append(dot(entry.internal ? 'ia-preview-branch-dot' : 'ia-preview-leaf-dot'));
    if (entry.label) face.append(el('span', 'ia-preview-plot-label', entry.label));
    overlay.append(face);
  }
  world.replaceChildren(overlay);
}

function phoneTree(tree, model, depth, ordinals) {
  const children = document.createDocumentFragment();
  const stack = [[model.root.right, children], [model.root.left, children]];
  while (stack.length) {
    const [entry, parent] = stack.pop();
    const item = annotate(el('li', 'ia-preview-phone-node'), entry, depth);
    parent.append(item);
    if (!entry.internal) {
      item.dataset.cardId = entry.node.memberCardIds[0];
      item.append(el('span', 'ia-preview-phone-item', entry.label));
      continue;
    }
    const name = entry.label || (entry.depth === depth ? `Group ${ordinals.get(entry)}` : `Level ${entry.depth} branch`);
    const label = entry.depth === depth ? `${name} · ${entry.node.memberCardIds.length}` : name;
    const branch = el('span', 'ia-preview-phone-branch');
    branch.append(dot('ia-preview-branch-dot'), el('span', '', label));
    item.append(branch);
    if (entry.depth === depth) continue;
    const list = el('ul', 'ia-preview-phone-children');
    if (entry.depth >= 5) list.classList.add('ia-preview-phone-deep');
    item.append(list);
    stack.push([entry.right, list], [entry.left, list]);
  }
  tree.replaceChildren(children);
}

function columnAt(event) {
  return Number(event.target.closest('[data-ia-depth-column]')?.dataset.iaDepthColumn) || null;
}

/** Read-only Step 5 preview. The caller owns routing, cancellation and draft
 * creation; onCreate receives depth below the root (not a group count). */
export function iaPreview(payload, {onCancel, onCreate, labelFor} = {}) {
  const model = hierarchy(payload);
  const root = el('section', 'ia-preview');
  root.dataset.testid = 'ia-preview';
  const id = `ia-preview-${++previewSequence}`;
  root.setAttribute('aria-labelledby', `${id}-title`);
  const intro = el('div', 'ia-preview-intro');
  const title = el('h2', '', 'Information architecture');
  title.id = `${id}-title`;
  intro.append(title, el('p', '', 'Choose a level to start your draft'));
  const body = el('div', 'ia-preview-body');
  body.dataset.testid = 'ia-preview-body';
  const error = el('p', 'ia-preview-error');
  error.setAttribute('role', 'alert');
  const actions = el('div', 'ia-preview-actions');
  const cancel = button('Cancel', 'ia-preview-cancel');
  const create = button('Create draft', 'ia-preview-create');
  cancel.dataset.testid = 'ia-preview-cancel';
  create.dataset.testid = 'ia-preview-create';
  actions.append(cancel, create);
  let busy = false;
  function dismiss() { if (!busy) onCancel?.(); }
  cancel.addEventListener('click', dismiss);
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  });
  root.append(intro, body, error, actions);
  create.disabled = !model || typeof onCreate !== 'function';
  if (!model) {
    body.append(el('p', '', 'An IA preview is unavailable for these results.'));
    return root;
  }

  const byNode = new Map(model.order.map(entry => [entry.node, entry]));
  for (const entry of model.order) {
    if (entry.internal) {
      const observed = entry.depth ? labelFor?.(entry.node) : null;
      entry.label = typeof observed === 'string' && observed.trim() ? observed : '';
      entry.left = byNode.get(entry.left);
      entry.right = byNode.get(entry.right);
    } else {
      entry.label = model.labels.get(entry.node.memberCardIds[0]);
    }
  }
  const field = el('fieldset', 'ia-preview-levels');
  const legend = el('legend', 'ia-preview-visually-hidden', 'Draft level');
  const choices = el('div', 'ia-preview-choices');
  const status = el('div', 'ia-preview-visually-hidden');
  status.setAttribute('role', 'status');
  field.append(legend, choices);
  intro.after(status);
  const scroller = el('div', 'ia-preview-scroller');
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', 'Connected hierarchy');
  const layout = desktopLayout(model.levels.length);
  const scene = el('div', 'ia-preview-scene');
  scene.style.setProperty('--ia-scene-width', `${layout.width}px`);
  scene.style.setProperty('--ia-choice-pitch', layout.percent(layout.pitch));
  const world = el('div', 'ia-preview-world');
  world.dataset.testid = 'ia-preview-tree';
  const narrow = el('ul', 'ia-preview-phone-tree');
  narrow.dataset.testid = 'ia-preview-phone-tree';
  narrow.setAttribute('aria-label', 'Connected hierarchy');
  scene.append(field, world, narrow);
  scroller.append(scene);
  body.append(scroller);

  let level = Math.min(2, model.levels.length);
  let hovered = null;
  const radios = new Map();
  function paintColumns() {
    for (const column of world.children) {
      const depth = Number(column.dataset.iaDepthColumn);
      if (!depth) continue;
      column.dataset.selected = String(depth === level);
      column.dataset.hovered = String(depth === hovered && depth !== level);
    }
  }
  function choose(depth, reveal = false) {
    level = depth;
    root.dataset.level = String(level);
    error.textContent = '';
    const projection = model.levels[level - 1];
    const ordinals = new Map();
    let ordinal = 0;
    for (const entry of model.order) {
      if (entry.depth === level || (!entry.internal && entry.depth < level)) ordinals.set(entry, ++ordinal);
    }
    for (const [candidate, {input, countLabel, choice}] of radios) {
      input.checked = candidate === level;
      countLabel.classList.toggle('ia-preview-visually-hidden', candidate !== level);
      choice.toggleAttribute('data-ancestor', candidate < level);
    }
    status.textContent = `Level ${level} selected · ${describe(projection)}`;
    create.textContent = `Create draft from Level ${level}`;
    desktopTree(world, model, level, layout);
    phoneTree(narrow, model, level, ordinals);
    paintColumns();
    if (reveal && world.offsetWidth) {
      const band = world.querySelector('[data-selected="true"]');
      const bounds = band.getBoundingClientRect();
      const origin = world.getBoundingClientRect().left;
      const left = Math.floor(bounds.left - origin) - 4;
      const right = Math.ceil(bounds.right - origin) + 4;
      const viewLeft = scroller.scrollLeft;
      const viewWidth = scroller.clientWidth;
      if (left < viewLeft || right - left > viewWidth) scroller.scrollLeft = left;
      else if (right > viewLeft + viewWidth) scroller.scrollLeft = right - viewWidth;
    }
  }
  for (const candidate of model.levels) {
    const choice = el('label', 'ia-preview-control ia-preview-choice');
    choice.style.setProperty('--ia-choice-x', layout.percent(layout.xAt(candidate.depth)));
    const input = el('input');
    input.type = 'radio';
    input.name = `${id}-depth`;
    input.value = String(candidate.depth);
    const text = el('span', 'ia-preview-choice-copy');
    const countLabel = el('span', 'ia-preview-choice-count');
    countLabel.append(el('span', 'ia-preview-choice-separator', ' · '), describe(candidate));
    text.append(el('span', 'ia-preview-choice-name', `Level ${candidate.depth}`), countLabel);
    choice.append(input, text);
    choices.append(choice);
    radios.set(candidate.depth, {input, countLabel, choice});
    input.addEventListener('change', () => { if (input.checked && !busy) choose(candidate.depth, true); });
  }
  world.addEventListener('pointermove', event => {
    const next = columnAt(event);
    if (hovered !== next) { hovered = next; paintColumns(); }
  });
  world.addEventListener('pointerleave', () => { hovered = null; paintColumns(); });
  world.addEventListener('click', event => {
    const depth = columnAt(event);
    if (depth && !busy) choose(depth);
  });
  function setBusy(value) {
    busy = value;
    field.disabled = busy;
    for (const control of [cancel, create]) {
      if (busy) control.setAttribute('aria-disabled', 'true');
      else control.removeAttribute('aria-disabled');
    }
  }
  create.addEventListener('click', async () => {
    if (busy || !onCreate) return;
    setBusy(true);
    error.textContent = '';
    create.textContent = 'Creating draft…';
    try { await onCreate(level); }
    catch (error_) { error.textContent = error_?.message || 'The draft could not be created. Try again.'; }
    finally {
      setBusy(false);
      create.textContent = `Create draft from Level ${level}`;
    }
  });
  root.addEventListener('ia-names-ready', () => {
    for (const entry of model.order) if (entry.internal && entry.depth) {
      const observed = labelFor?.(entry.node);
      entry.label = typeof observed === 'string' && observed.trim() ? observed : '';
    }
    const ordinals = new Map();
    for (const entry of model.order) if (entry.depth === level || (!entry.internal && entry.depth < level)) ordinals.set(entry, ordinals.size + 1);
    desktopTree(world, model, level, layout);
    phoneTree(narrow, model, level, ordinals);
    paintColumns();
  });
  choose(level);
  return root;
}
