// Upper bounds for the first six bands, expressed as fractions of the cohort.
const limits = [0.125, 0.30, 0.46, 0.54, 0.71, 0.875];

export function bandFor(numerator, denominator) {
  if (numerator === 0) return 0;
  const index = limits.findIndex(limit => numerator <= limit * denominator);
  return index < 0 ? 7 : index + 1;
}

export function legendRanges(denominator) {
  let lower = 1;
  return [...limits, 1].map(limit => {
    const upper = Math.floor(limit * denominator);
    if (upper < lower) return null;
    const range = lower === upper ? String(lower) : lower + '–' + upper;
    lower = upper + 1;
    return range;
  });
}

export function pairKey(left, right) {
  return JSON.stringify(left < right ? [left, right] : [right, left]);
}

export function cardIndex(cards) {
  const counts = new Map();
  for (const {label} of cards) counts.set(label, (counts.get(label) ?? 0) + 1);
  return new Map(cards.map(({cardId, label}) => [
    cardId, counts.get(label) > 1 ? label + ' [' + cardId + ']' : label
  ]));
}

export function visibleColumns(columns, left, right) {
  let first, last;
  columns.forEach((column, index) => {
    if (column.left >= left - 0.5 && column.right <= right + 0.5) {
      first ??= index + 1;
      last = index + 1;
    }
  });
  return first === undefined ? [] : [first, last];
}
