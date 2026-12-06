// Dot-matrix readout. Seven-segment forms drawn on a 5 x 7 lattice, one circle per lit point.

const SEG = {
  a: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
  g: [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3]],
  d: [[0, 6], [1, 6], [2, 6], [3, 6], [4, 6]],
  f: [[0, 0], [0, 1], [0, 2], [0, 3]],
  b: [[4, 0], [4, 1], [4, 2], [4, 3]],
  e: [[0, 3], [0, 4], [0, 5], [0, 6]],
  c: [[4, 3], [4, 4], [4, 5], [4, 6]],
};
const DIGITS = { 0: 'abcdef', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abfgcd' };

const col = (x) => [0, 1, 2, 3, 4, 5, 6].map((y) => [x, y]);
const GLYPH = {
  1: { w: 2, pts: [...col(1), [0, 1]] },
  ':': { w: 1, pts: [[0, 2], [0, 4]] },
  '.': { w: 1, pts: [[0, 6]] },
  '+': { w: 3, pts: [[0, 3], [1, 3], [2, 3], [1, 2], [1, 4]] },
  '-': { w: 3, pts: [[0, 3], [1, 3], [2, 3]] },
  ' ': { w: 1, pts: [] },
};
for (const [digit, segs] of Object.entries(DIGITS)) {
  const seen = new Set();
  const pts = [];
  for (const s of segs) for (const p of SEG[s]) if (!seen.has(String(p))) { seen.add(String(p)); pts.push(p); }
  GLYPH[digit] = { w: 5, pts };
}

export function matrix(text, { fill = '#fff' } = {}) {
  const GAP = 2;
  let x = 0;
  let dots = '';
  for (const ch of String(text)) {
    const g = GLYPH[ch] ?? GLYPH['-'];
    for (const [px, py] of g.pts) dots += `<circle cx="${x + px}" cy="${py}" r=".36"/>`;
    x += g.w + GAP;
  }
  const w = Math.max(1, x - GAP);
  return `<svg viewBox="-0.5 -0.5 ${w} 7" fill="${fill}" aria-hidden="true">${dots}</svg>`;
}
