import {icon,setIcon,iconLabel} from '../shared/icons.mjs';
import {element} from '../u1/api.mjs';
import {bandFor, legendRanges, pairKey, visibleColumns} from './matrix-model.mjs';

export function loadMatrixStyles() {
  if (!document.querySelector('link[data-matrix-style]')) {
    document.head.append(element('link', '', {
      rel:'stylesheet', href:new URL('./matrix.css', import.meta.url).href, 'data-matrix-style':''
    }));
  }
}

export function matrixView({cardIds, labels, pairs, denominator, metric, pairAction}) {
  const root = element('section', '', {class:'twiggle-matrix', 'aria-label':'Similarity matrix'});
  if (!denominator) {
    root.append(element('p', 'Matrix unavailable · 0 included responses'));
    return root;
  }
  const pairIndex = new Map(pairs.map(pair => [pairKey(pair.leftCardId, pair.rightCardId), pair]));
  const mobile = window.matchMedia?.('(max-width:600px)') ?? {matches:false};
  const pageSize = () => mobile.matches ? 10 : 20;
  let pageLimit = pageSize(), paginated = false;
  const rowExpansion = new Set(), columnExpansion = new Set();
  const headers = [];
  const search = element('input', '', {
    type:'search', 'aria-label':'Search cards', placeholder:'Type any part of a card name'
  });
  const clear = element('button', 'Clear', {type:'button', class:'matrix-link'});
  clear.onclick = () => { search.value = ''; filter(); search.focus(); };
  const legend = element('ul', '', {class:'matrix-legend', 'aria-label':'Pair count color bands'});
  const ranges = legendRanges(denominator);
  for (const [band, text] of ['0', ...ranges, '— same card'].entries()) {
    const chip = element('li', '', {'data-band':band});
    chip.append(element('span', '', {class:'matrix-swatch', 'aria-hidden':'true'}),
      element('span', text ?? '∅'));
    if (text === null) chip.setAttribute('aria-label', 'Band '+band+' has no possible count for this cohort');
    legend.append(chip);
  }
  const rule = metric === 'immediate' ? 'in the same immediate group' : 'under a shared explicit ancestor';
  const tools = element('div', '', {class:'matrix-tools'});
  const legendBox = element('div', '', {class:'matrix-legend-box'});
  legendBox.append(element('span', 'People who grouped the pair (out of '+denominator+'):'), legend);
  tools.append(element('div', '', {class:'matrix-search'}), legendBox);
  tools.firstChild.append(search, clear);
  const scroll = element('div', '', {class:'matrix-scroll', role:'region', tabindex:'0', 'aria-label':'Scrollable similarity matrix'});
  const table = element('table', '', {'data-testid':'similarity-table', 'aria-label':'Card pair counts'});
  const head = element('tr', ''), rows = element('tbody', '');
  const corner = element('td', '', {class:'matrix-corner'});
  const rowStatus = element('span', ''), columnStatus = element('span', ''), rest = element('span', '');
  const disclosure = element('button', '', {type:'button', class:'matrix-link matrix-disclosure', 'aria-expanded':'false'});
  const disclosureIcon = setIcon(element('span',''),'chevron-down'), disclosureText = element('span', '');
  disclosure.append(disclosureIcon, disclosureText);
  const status = element('div', '', {class:'matrix-status', 'aria-live':'polite'});
  status.append(rowStatus, columnStatus, rest);
  corner.append(disclosure, status);
  const thead = element('thead', '');
  thead.append(head);
  table.append(thead, rows);
  scroll.append(table);
  const grid = element('div', '', {class:'matrix-grid'});
  const track = element('div', '', {class:'matrix-scroll-track','aria-hidden':'true'});
  const thumb = element('span', '', {class:'matrix-scroll-thumb'});
  track.append(thumb);
  grid.append(scroll,track);
  const pager = element('div', '', {class:'matrix-pagination'});
  const more = element('button', '', {type:'button', class:'primary'});
  const all = element('button', '', {type:'button', class:'secondary'});
  pager.append(more, all);
  const empty = element('p', '', {role:'status'});
  root.append(element('p', 'Each cell shows how many people placed the row card and the column card '+rule+'.'), tools, empty, grid, pager);

  let filtered = cardIds;
  const labelControls = {row:new Map(), column:new Map()};
  function updateGlobal() {
    const controls = [...labelControls.row.values(), ...labelControls.column.values()];
    const expanded = controls.length > 0 && controls.every(control => control.isExpanded());
    disclosure.disabled = controls.length === 0;
    disclosure.setAttribute('aria-expanded', String(expanded));
    disclosureText.textContent = expanded ? 'Hide full card text' : 'Show full card text';
    setIcon(disclosureIcon,expanded?'minus':'plus');
    for (const control of controls) control.update(expanded);
  }
  function cellLabel(id, axis, expansion) {
    const text = labels.get(id) ?? id;
    const chars = Array.from(text);
    const allowance = mobile.matches ? (axis === 'row' ? 17 : 15) : (axis === 'row' ? 28 : 16);
    let compact = text;
    if (chars.length > allowance) {
      const leading = chars.slice(0, allowance).join('');
      const prefix = leading.trimEnd();
      const lastSpace = prefix.lastIndexOf(' ');
      const atWordEnd = leading !== prefix || /^[\s,.;:!?]$/u.test(chars[allowance]);
      const keepWord = mobile.matches && atWordEnd;
      compact = (lastSpace > allowance / 2 && !keepWord ? prefix.slice(0,lastSpace) : prefix) + '...';
    }
    const cell = element('th', '', {scope:axis === 'row' ? 'row' : 'col'});
    const content = element('div', '', {class:'matrix-label-content'});
    cell.append(content);
    if (compact === text) {
      content.textContent = text;
      return cell;
    }
    const button = element('button', '', {type:'button', class:'matrix-label'});
    const label = element('span', ''), less = element('span', 'Show less', {class:'matrix-less'});
    button.append(label, less);
    const isExpanded = () => expansion.has(id);
    const update = globallyExpanded => {
      const expanded = isExpanded();
      label.textContent = expanded ? text : compact;
      less.hidden = !expanded || globallyExpanded;
      button.setAttribute('aria-expanded', String(expanded));
      button.setAttribute('aria-label', (expanded ? 'Show less: ' : 'Show full text: ') + text);
    };
    button.onclick = () => {
      if (expansion.has(id)) expansion.delete(id);
      else expansion.add(id);
      updateGlobal();
      updateRange();
    };
    labelControls[axis].set(id, {isExpanded,update});
    content.append(button);
    return cell;
  }
  function updateRange() {
    if (!scroll.clientWidth || !headers.length) return;
    const cornerBounds = corner.getBoundingClientRect();
    const left = cornerBounds.right;
    const right = scroll.getBoundingClientRect().left + scroll.clientWidth;
    const bounds = headers.map(cell => cell.getBoundingClientRect());
    const [first, last] = visibleColumns(bounds, left, right);
    const maxHeight = bounds.reduce((height, column, index) =>
      column.right > left && column.left < right
        ? Math.max(height, headers[index].firstElementChild.offsetHeight + 2) : height, 48);
    head.style.height = maxHeight + 'px';
    const maxScroll = scroll.scrollWidth - scroll.clientWidth;
    scroll.toggleAttribute('data-overflow-right', maxScroll - scroll.scrollLeft > 1);
    track.hidden = maxScroll <= 0;
    if (!track.hidden) {
      track.style.top = (corner.getBoundingClientRect().bottom - grid.getBoundingClientRect().top) + 'px';
      const width = Math.max(0, right - left);
      const thumbWidth = Math.min(width, Math.max(12, width * width / (width + maxScroll)));
      track.style.width = width + 'px';
      thumb.style.width = thumbWidth + 'px';
      thumb.style.transform = 'translateX(' + (width - thumbWidth) * scroll.scrollLeft / maxScroll + 'px)';
    }
    const range = (start, end) => start === end ? String(start) : start+'–'+end;
    const before = first > 1 ? 'Before: '+range(1, first-1) : '';
    const after = last < filtered.length ? 'After: '+range(last+1, filtered.length) : '';
    columnStatus.textContent = first ? 'Columns '+range(first,last)+' of '+filtered.length : 'No complete column visible';
    rest.textContent = first ? [before, after].filter(Boolean).join(' · ') : 'Scroll sideways to see columns';
  }
  function appendRows() {
    for (const left of filtered.slice(rows.childElementCount, pageLimit)) {
      const row = element('tr', '');
      row.append(cellLabel(left, 'row', rowExpansion));
      for (const right of filtered) {
        const cell = element('td', '');
        const key = pairKey(left, right);
        const value = pairIndex.get(key);
        if (left === right) {
          cell.dataset.band = '8';
          cell.textContent = '—';
        } else if (value) {
          const text = value.numerator ? value.numerator+' of '+value.denominator : '0';
          cell.dataset.band = bandFor(value.numerator, value.denominator);
          const button = pairAction(text, left, right, value);
          button.dataset.pairKey = key;
          button.setAttribute('aria-pressed', 'false');
          button.setAttribute('aria-haspopup', 'dialog');
          button.setAttribute('aria-label', text+' — '+(labels.get(left) ?? left)+' and '+(labels.get(right) ?? right));
          cell.append(button);
        } else {
          cell.textContent = 'Unavailable';
        }
        row.append(cell);
      }
      rows.append(row);
    }
    const shown = rows.childElementCount, remaining = filtered.length - shown;
    rowStatus.textContent = 'Rows 1–'+shown+' of '+filtered.length+(remaining ? ' · more rows below' : '');
    more.textContent = 'Show '+Math.min(pageSize(), remaining)+' more rows';
    all.textContent = 'Show all '+filtered.length+' rows';
    pager.hidden = remaining === 0;
    updateGlobal();
    updateRange();
  }
  function addRows(limit) {
    const next = rows.childElementCount;
    paginated = true;
    pageLimit = limit;
    appendRows();
    const first = rows.children[next]?.querySelector('th');
    if (first) {
      first.tabIndex = -1;
      first.focus({preventScroll:true});
    }
  }
  function render() {
    const hasMatches = filtered.length > 0;
    empty.hidden = hasMatches;
    empty.textContent = search.value.trim() ? 'No matching cards. Clear or change the search.' : 'No cards in this analysis.';
    clear.hidden = !search.value;
    grid.hidden = !hasMatches;
    pager.hidden = true;
    labelControls.row.clear();
    labelControls.column.clear();
    headers.splice(0);
    head.replaceChildren(corner);
    rows.replaceChildren();
    scroll.scrollLeft = 0;
    if (!hasMatches) return;
    for (const id of filtered) headers.push(cellLabel(id, 'column', columnExpansion));
    head.append(...headers);
    appendRows();
  }
  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    filtered = cardIds.filter(id => (labels.get(id) ?? id).toLocaleLowerCase().includes(query));
    paginated = false;
    pageLimit = pageSize();
    render();
  }
  disclosure.onclick = () => {
    const expand = disclosure.getAttribute('aria-expanded') === 'false';
    for (const set of [rowExpansion, columnExpansion]) {
      set.clear();
      if (expand) for (const id of cardIds) set.add(id);
    }
    updateGlobal();
    updateRange();
  };
  search.oninput = filter;
  more.onclick = () => addRows(pageLimit + pageSize());
  all.onclick = () => addRows(filtered.length);
  scroll.onscroll = updateRange;
  // Observe the mounted region so switching back to Matrix and resizing update the range.
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (root.isConnected && scroll.clientWidth) {
      if (previousMobile !== mobile.matches) {
        previousMobile = mobile.matches;
        pageLimit = paginated ? Math.max(pageSize(), pageLimit) : pageSize();
        render();
      }
      updateRange();
    }
  }) : null;
  let previousMobile = mobile.matches;
  if (observer) queueMicrotask(() => {
    if (!root.isConnected) return;
    const removal = new window.MutationObserver(() => {
      if (root.isConnected) return;
      observer.disconnect();
      removal.disconnect();
    });
    removal.observe(root.ownerDocument, {childList:true,subtree:true});
    observer.observe(scroll);
  });
  render();
  return root;
}
