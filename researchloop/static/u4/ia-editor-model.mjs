// Mirror the v2 topology bounds for editing; the server remains authoritative.
const MAX_DEPTH = 8;
// Tree identifiers are bounded to 24 URL-safe characters. Keep all UUID bits.
const freshId = () => btoa(String.fromCodePoint(...crypto.getRandomValues(new Uint8Array(16))))
  .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const parentOf = node => node.parentOccurrenceId ?? null;
export { parentOf };

export function iaIndex(topology) {
  const nodes = new Map(), children = new Map();
  const resources = new Map(topology.resources.map(row => [row.resourceId, row]));
  for (const node of topology.occurrences) {
    nodes.set(node.occurrenceId, node);
    const parent = parentOf(node);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(node);
  }
  for (const peers of children.values()) peers.sort((a, b) => a.order - b.order);
  const siblings = (parent, except) => (children.get(parent) ?? []).filter(node => node !== except);
  const label = node => node.displayLabel ?? resources.get(node.resourceId)?.label ?? 'Untitled';
  const ordered = [], depths = new Map(), heights = new Map();
  function walk(node, depth) {
    ordered.push(node);
    const id = node.occurrenceId;
    depths.set(id, depth);
    let height = 1;
    for (const child of siblings(id)) height = Math.max(height, 1 + walk(child, depth + 1));
    heights.set(id, height);
    return height;
  }
  for (const root of siblings(null)) walk(root, 1);
  const depth = id => depths.get(id) ?? 0;
  function canMove(node, parent) {
    const target = nodes.get(parent);
    if (parent !== null && (!target || (target.kind !== 'heading' && parent !== parentOf(node)))) return false;
    if (depth(parent) + heights.get(node.occurrenceId) > MAX_DEPTH) return false;
    for (let cursor = target; cursor; cursor = nodes.get(parentOf(cursor))) if (cursor === node) return false;
    return true;
  }
  const move = (node, parent, position) => {
    if (!canMove(node, parent)) return false;
    const oldParent = parentOf(node), peers = siblings(parent, node);
    if (!Number.isInteger(position) || position < 0 || position > peers.length ||
        (parent === oldParent && siblings(parent).indexOf(node) === position)) return false;
    if (parent !== oldParent) siblings(oldParent, node).forEach((row, index) => { row.order = index; });
    node.parentOccurrenceId = parent;
    peers.splice(position, 0, node);
    peers.forEach((row, index) => { row.order = index; });
    return true;
  };
  function addProblem(parent, kind) {
    if (parent !== null && nodes.get(parent)?.kind !== 'heading') return 'Choose a group or the top level.';
    if (depth(parent) >= MAX_DEPTH) return 'This branch is already at the deepest level.';
    if (topology.occurrences.length >= 1000 || (kind === 'resource' && resources.size >= 500)) {
      return 'This draft has reached the limit for new items.';
    }
    return '';
  }
  function add(parent, kind, name) {
    const occurrenceId = freshId();
    const node = {kind, occurrenceId, parentOccurrenceId:parent, order:siblings(parent).length};
    if (kind === 'heading') node.displayLabel = name;
    else {
      node.resourceId = freshId();
      topology.resources.push({resourceId:node.resourceId,label:name});
    }
    siblings(parent).forEach((row, order) => { row.order = order; });
    topology.occurrences.push(node);
    return occurrenceId;
  }
  function rename(node, name) {
    if (node.kind === 'heading' || Object.hasOwn(node,'displayLabel')) node.displayLabel = name;
    if (node.kind === 'resource') resources.get(node.resourceId).label = name;
  }
  return { nodes, siblings, ordered, label, canMove, move, addProblem, add, rename };
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined,{granularity:'grapheme'}) : null;
export function labelProblem(text) {
  if (!text.replace(/\p{White_Space}/gu,'')) return 'Enter a name.';
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Cf}]/u.test(text.replace(/[\u200c\u200d]/g,''))) return 'Remove control characters from the name.';
  if (graphemes && Array.from(graphemes.segment(text)).length > 120) return 'Use no more than 120 characters.';
  return '';
}

// JSONB may reorder object keys on acknowledgement; array order stays significant.
// Preserve ECMAScript's default UTF-16 key order, independent of locale.
function compareKeys(a, b) {
  if (a < b) return -1;
  return a === b ? 0 : 1;
}
export const topologySignature = topology => JSON.stringify(topology, (_key, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort(compareKeys).map(key => [key, value[key]])) : value);
