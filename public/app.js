// Readout client. Renders the summary the server computes; holds no health logic of its own.

import { matrix } from './matrix.js';

const TABS = [
  { id: 'today', label: 'Today', icon: '<circle cx="11" cy="11" r="7.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 3.8a7.2 7.2 0 0 1 0 14.4z" fill="currentColor"/>' },
  { id: 'ready', label: 'Readiness', icon: '<path d="M2.8 11.6h4l2-5.4 3.6 10 2.2-4.6h4.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' },
  { id: 'sleep', label: 'Sleep', icon: '<path d="M17.6 13.4A7.3 7.3 0 0 1 8.6 4.4a7.3 7.3 0 1 0 9 9z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' },
  { id: 'move', label: 'Activity', icon: '<path d="M3.5 15.5l4.6-5.2 3.6 3.4 6.8-8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.6 5.7h3.9v3.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' },
  { id: 'body', label: 'Health', icon: '<path d="M11 3.4c2.6 3.3 5.2 6 5.2 9.2a5.2 5.2 0 0 1-10.4 0c0-3.2 2.6-5.9 5.2-9.2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' },
];

// Card palettes. The hero field is the same in all of them; only the cards, chips and marks change.
const PALETTES = [
  { id: 'night', label: 'Night' },
  { id: 'graphite', label: 'Graphite' },
  { id: 'field', label: 'Field' },
];

// Glyph colours are palette variables, so every mark follows the chosen card palette.
const INK = 'var(--g-ink)';
const MID = 'var(--g-mid)';
const PALE = 'var(--g-pale)';
const SIGNAL = 'var(--g-sig)';
const LINE = 'var(--g-line)';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const f1 = (n) => Number(n.toFixed(1));

const params = new URLSearchParams(location.search);
const state = { data: null, tab: params.get('tab') || localStorage.getItem('readout.tab') || 'today', loadedAt: 0, palette: params.get('palette') || localStorage.getItem('readout.palette') || PALETTES[0].id };
const applyPalette = () => {
  const device = document.querySelector('.device');
  device.dataset.palette = PALETTES.some((p) => p.id === state.palette) ? state.palette : PALETTES[0].id;
  // In the Mac app, the window's title strip takes the page colour.
  window.webkit?.messageHandlers?.readout?.postMessage({ page: getComputedStyle(device).getPropertyValue('--page').trim() });
};

// ---------- Hero scale: one tick per night, height is that night's value, needle on the chosen night ----------
function ruler(page, sel, today) {
  const hist = page.history ?? [];
  const vals = hist.map((e) => e.v).filter(isNum);
  if (!vals.length) return '';
  const W = 345;
  const H = 46;
  const base = H - 3;
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const n = hist.length;
  const x = (i) => f1(n === 1 ? W / 2 : (i / (n - 1)) * W);
  const h = (v) => f1(9 + ((v - lo) / (hi - lo)) * 25);
  let out = '';
  hist.forEach((e, i) => {
    if (i === sel) return;
    out += isNum(e.v)
      ? `<rect x="${x(i) - 0.7}" y="${f1(base - h(e.v))}" width="1.4" height="${h(e.v)}" rx=".7" fill="#fff" opacity=".6"/>`
      : `<circle cx="${x(i)}" cy="${base - 1.5}" r="1.1" fill="#fff" opacity=".4"/>`;
  });
  out += `<rect x="${x(sel) - 1.4}" y="0" width="2.8" height="${H}" rx="1.4" fill="#fff"/>`;
  const short = (e) => e.date.split(' ').slice(1).join(' ');
  const end = hist[n - 1].day === today ? 'today' : short(hist[n - 1]);
  if (n > 1) out += `<text x="0" y="${H + 15}" font-size="11" fill="#fff" opacity=".9">${esc(short(hist[0]))}</text>`;
  out += `<text x="${W}" y="${H + 15}" font-size="11" fill="#fff" opacity=".9" text-anchor="end">${esc(end)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${out}</svg>`;
}

// ---------- Card glyphs: every mark is a data point ----------
const LEVEL_Y = { 4: 5, 3: 17, 2: 29, 1: 41 };

function hypnoPath(stages, x0, w) {
  const n = stages.length;
  if (!n) return { line: '', deep: '' };
  const dx = w / n;
  let d = '';
  let deep = '';
  let run = null;
  for (let i = 0; i < n; i++) {
    const y = LEVEL_Y[stages[i]] ?? LEVEL_Y[2];
    const xa = f1(x0 + i * dx);
    d += i === 0 ? `M${xa} ${y}` : `V${y}`;
    d += `H${f1(x0 + (i + 1) * dx)}`;
    if (stages[i] === '1') run ??= i;
    if ((stages[i] !== '1' || i === n - 1) && run != null) {
      const end = stages[i] === '1' ? i + 1 : i;
      deep += `<line x1="${f1(x0 + run * dx + 1)}" x2="${f1(x0 + end * dx - 1)}" y1="45.5" y2="45.5" stroke="${SIGNAL}" stroke-width="4" stroke-linecap="round"/>`;
      run = null;
    }
  }
  return { line: `<path d="${d}" fill="none" stroke="${LINE}" stroke-width="1.3" stroke-linejoin="round"/>`, deep };
}

const GLYPHS = {
  none: () => '<svg viewBox="0 0 140 48" aria-hidden="true"><line x1="8" x2="132" y1="24" y2="24" stroke="' + PALE + '" stroke-width="1.2" stroke-dasharray="1 5" stroke-linecap="round"/></svg>',

  hypno(g) {
    const { line, deep } = hypnoPath(g.stages, 4, 132);
    return `<svg viewBox="0 0 140 48" role="img" aria-label="Sleep stages through the night, deep sleep marked">${deep}${line}</svg>`;
  },

  night(g) {
    const { line, deep } = hypnoPath(g.stages, 44, 276);
    const labels = [['Awake', 4], ['REM', 3], ['Light', 2], ['Deep', 1]]
      .map(([t, k]) => `<text x="0" y="${LEVEL_Y[k] + 3.5}" font-size="10.5" fill="${MID}">${t}</text><line x1="44" x2="320" y1="${LEVEL_Y[k]}" y2="${LEVEL_Y[k]}" stroke="${PALE}" stroke-width=".8" stroke-dasharray=".8 4" stroke-linecap="round"/>`)
      .join('');
    return `<svg viewBox="0 0 320 64" role="img" aria-label="Sleep stages from ${esc(g.start)} to ${esc(g.end)}">${labels}${deep}${line}<text x="44" y="62" font-size="10.5" fill="${MID}">${esc(g.start)}</text><text x="320" y="62" font-size="10.5" fill="${MID}" text-anchor="end">${esc(g.end)}</text></svg>`;
  },

  dots(g) {
    const vals = g.values ?? [];
    const real = vals.filter(isNum);
    if (!real.length) return GLYPHS.none();
    const all = isNum(g.usual) ? real.concat(g.usual) : real;
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const y = (v) => f1(40 - ((v - lo) / (hi - lo)) * 32);
    const x = (i) => f1(vals.length === 1 ? 70 : 8 + (i / (vals.length - 1)) * 124);
    let out = isNum(g.usual) ? `<line x1="4" x2="136" y1="${y(g.usual)}" y2="${y(g.usual)}" stroke="${PALE}" stroke-width="1.2" stroke-dasharray="1 4.5" stroke-linecap="round"/>` : '';
    let last = -1;
    vals.forEach((v, i) => { if (isNum(v)) last = i; });
    vals.forEach((v, i) => {
      if (!isNum(v)) return;
      out += i === last ? `<circle cx="${x(i)}" cy="${y(v)}" r="5.2" fill="${SIGNAL}"/>` : `<circle cx="${x(i)}" cy="${y(v)}" r="2.1" fill="${MID}"/>`;
    });
    return `<svg viewBox="0 0 140 48" role="img" aria-label="Last ${real.length} readings, latest highlighted">${out}</svg>`;
  },

  curve(g) {
    const vals = g.values ?? [];
    const real = vals.filter(isNum);
    if (real.length < 3) return GLYPHS.none();
    const lo = Math.min(...real);
    const hi = Math.max(...real);
    const y = (v) => f1(40 - ((v - lo) / (hi - lo || 1)) * 32);
    const x = (i) => f1(8 + (i / (vals.length - 1)) * 124);
    const minI = vals.indexOf(lo);
    let out = '';
    vals.forEach((v, i) => {
      if (!isNum(v)) return;
      out += i === minI ? `<circle cx="${x(i)}" cy="${y(v)}" r="5.2" fill="${SIGNAL}"/>` : `<circle cx="${x(i)}" cy="${y(v)}" r="1.9" fill="${MID}"/>`;
    });
    return `<svg viewBox="0 0 140 48" role="img" aria-label="Heart rate through the night, lowest point highlighted">${out}</svg>`;
  },

  range(g) {
    const x = (v) => f1(10 + ((Math.min(g.max, Math.max(g.min, v)) - g.min) / (g.max - g.min)) * 120);
    return `<svg viewBox="0 0 140 48" role="img" aria-label="Reading against its target range">
      <line x1="10" x2="130" y1="24" y2="24" stroke="${PALE}" stroke-width="3" stroke-linecap="round"/>
      <line x1="${x(g.lo)}" x2="${x(g.hi)}" y1="24" y2="24" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>
      <circle cx="${x(g.value)}" cy="24" r="6.4" fill="${SIGNAL}" stroke="var(--card-now)" stroke-width="2"/></svg>`;
  },

  level(g) {
    let out = '';
    for (let i = 0; i < g.n; i++) {
      const cx = f1(22 + (i / (g.n - 1)) * 96);
      out += i === g.i ? `<circle cx="${cx}" cy="24" r="6.4" fill="${SIGNAL}"/>` : `<circle cx="${cx}" cy="24" r="3.6" fill="${i < g.i ? INK : PALE}"/>`;
    }
    return `<svg viewBox="0 0 140 48" role="img" aria-label="Level ${g.i + 1} of ${g.n}">${out}</svg>`;
  },

  split(g) {
    const total = g.a + g.b;
    if (!total) return GLYPHS.none();
    const cut = f1(10 + (g.a / total) * 120);
    const a = g.a ? `<line x1="10" x2="${Math.max(10, cut - 3)}" y1="24" y2="24" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>` : '';
    const b = g.b ? `<line x1="${Math.min(130, cut + 3)}" x2="130" y1="24" y2="24" stroke="${PALE}" stroke-width="4" stroke-linecap="round"/>` : '';
    return `<svg viewBox="0 0 140 48" role="img" aria-label="Share of time stressed against restored">${a}${b}<circle cx="${cut}" cy="24" r="2.2" fill="${SIGNAL}"/></svg>`;
  },

  week(g) {
    const days = g.days ?? [];
    let out = '';
    days.forEach((on, i) => {
      const cx = f1(16 + (i / Math.max(1, days.length - 1)) * 108);
      const last = i === days.length - 1;
      out += on ? `<circle cx="${cx}" cy="24" r="${last ? 5.6 : 4.2}" fill="${last ? SIGNAL : INK}"/>` : `<circle cx="${cx}" cy="24" r="3.6" fill="none" stroke="${PALE}" stroke-width="1.4"/>`;
    });
    return `<svg viewBox="0 0 140 48" role="img" aria-label="${days.filter(Boolean).length} of ${days.length} ${esc(g.label ?? 'days')}">${out}</svg>`;
  },

  count(g) {
    let out = '';
    for (let i = 0; i < g.of; i++) {
      const cx = f1(14 + (i / (g.of - 1)) * 112);
      out += `<circle cx="${cx}" cy="24" r="${i < g.n ? 4.2 : 2.4}" fill="${i < g.n ? INK : PALE}"/>`;
    }
    return `<svg viewBox="0 0 140 48" role="img" aria-label="${g.n} alerts">${out}</svg>`;
  },

  // Symptom radar history: one mark per night, taller when more signals were off.
  steps(g) {
    const lv = g.levels ?? [];
    let out = '';
    lv.forEach((l, i) => {
      const x = f1(6 + (i / Math.max(1, lv.length - 1)) * 308);
      const last = i === lv.length - 1;
      if (l == null) out += `<circle cx="${x}" cy="40" r="2" fill="none" stroke="${PALE}" stroke-width="1.2"/>`;
      else if (l === 0) out += `<circle cx="${x}" cy="40" r="${last ? 4 : 2.6}" fill="${last ? INK : MID}"/>`;
      else out += `<rect x="${x - 3}" y="${l === 2 ? 6 : 22}" width="6" height="${l === 2 ? 37 : 21}" rx="3" fill="${last || l === 2 ? SIGNAL : LINE}"/>`;
    });
    return `<svg viewBox="0 0 320 64" role="img" aria-label="Radar level over the last ${lv.length} nights">${out}<text x="0" y="62" font-size="10.5" fill="${MID}">${esc(g.start ?? '')}</text><text x="320" y="62" font-size="10.5" fill="${MID}" text-anchor="end">${esc(g.end ?? '')}</text></svg>`;
  },

  // Heart rate across the local day in five minute steps. Sleep is drawn quiet, workouts in the signal colour.
  hrday(g) {
    const vals = g.values ?? [];
    const span = Math.max(1, g.max - g.min);
    const y = (v) => f1(44 - ((v - g.min) / span) * 38);
    let out = `<line x1="0" x2="320" y1="${y(g.min)}" y2="${y(g.min)}" stroke="${PALE}" stroke-width=".8" stroke-dasharray=".8 4" stroke-linecap="round"/><line x1="0" x2="320" y1="${y(g.max)}" y2="${y(g.max)}" stroke="${PALE}" stroke-width=".8" stroke-dasharray=".8 4" stroke-linecap="round"/>`;
    vals.forEach((v, i) => {
      if (!isNum(v)) return;
      const k = g.kinds?.[i];
      out += `<circle cx="${f1((i + 0.5) * (320 / 288))}" cy="${y(v)}" r="${k === 'w' ? 1.5 : 1.2}" fill="${k === 'w' ? SIGNAL : k === 'a' ? INK : LINE}"/>`;
    });
    out += ['00', '06', '12', '18', '24'].map((t, i) => `<text x="${i * 80}" y="62" font-size="10.5" fill="${MID}" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}">${t}</text>`).join('');
    return `<svg viewBox="0 0 320 64" role="img" aria-label="Heart rate through today, from ${g.min} to ${g.max} beats per minute">${out}</svg>`;
  },

  // A series through time with one point picked out: the lowest, the highest or the latest.
  line(g) {
    const vals = g.values ?? [];
    const real = vals.filter(isNum);
    if (real.length < 3) return GLYPHS.none();
    const lo = isNum(g.floor) ? g.floor : Math.min(...real);
    const hi = isNum(g.ceil) ? g.ceil : Math.max(...real);
    const y = (v) => f1(44 - ((v - lo) / (hi - lo || 1)) * 38);
    const x = (i) => f1((i / (vals.length - 1)) * 320);
    let d = '';
    let pen = false;
    vals.forEach((v, i) => {
      if (!isNum(v)) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i)} ${y(v)}`;
      pen = true;
    });
    let mi = -1;
    vals.forEach((v, i) => {
      if (!isNum(v)) return;
      if (g.mark === 'last') mi = i;
      else if (mi < 0 || (g.mark === 'max' ? v > vals[mi] : v < vals[mi])) mi = i;
    });
    const dot = mi >= 0 ? `<circle cx="${x(mi)}" cy="${y(vals[mi])}" r="5" fill="${SIGNAL}" stroke="var(--card-now)" stroke-width="2"/>` : '';
    return `<svg viewBox="0 0 320 64" role="img" aria-label="${esc(g.label ?? 'Series')}"><path d="${d}" fill="none" stroke="${LINE}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/>${dot}<text x="0" y="62" font-size="10.5" fill="${MID}">${esc(g.start ?? '')}</text><text x="320" y="62" font-size="10.5" fill="${MID}" text-anchor="end">${esc(g.end ?? '')}</text></svg>`;
  },

  // Movement in bed in five minute steps: still, restless, tossing, up.
  movement(g) {
    const c = g.classes ?? '';
    const H = { 1: 2, 2: 12, 3: 24, 4: 38 };
    let out = `<line x1="0" x2="320" y1="46" y2="46" stroke="${PALE}" stroke-width=".8" stroke-dasharray=".8 4" stroke-linecap="round"/>`;
    const w = 320 / Math.max(1, c.length);
    for (let i = 0; i < c.length; i++) {
      const k = Number(c[i]);
      const h = H[k] ?? 2;
      out += `<rect x="${f1(i * w)}" y="${44 - h}" width="${f1(Math.max(1.2, w - 1))}" height="${h}" rx=".8" fill="${k >= 3 ? SIGNAL : k === 2 ? LINE : PALE}"/>`;
    }
    return `<svg viewBox="0 0 320 64" role="img" aria-label="Movement through the night, restless stretches taller">${out}<text x="0" y="62" font-size="10.5" fill="${MID}">${esc(g.start ?? '')}</text><text x="320" y="62" font-size="10.5" fill="${MID}" text-anchor="end">${esc(g.end ?? '')}</text></svg>`;
  },

  strip(g) {
    const c = g.classes ?? '';
    const H = { 0: 0, 1: 2, 2: 5, 3: 14, 4: 27, 5: 40 };
    let out = `<line x1="0" x2="320" y1="46" y2="46" stroke="${PALE}" stroke-width=".8" stroke-dasharray=".8 4" stroke-linecap="round"/>`;
    for (let i = 0; i < 144; i++) {
      const k = Math.max(Number(c[i * 2] ?? -1), Number(c[i * 2 + 1] ?? -1));
      if (!(k > 0)) continue;
      const h = H[k];
      out += `<rect x="${f1(i * (320 / 144))}" y="${44 - h}" width="1.5" height="${h}" rx=".75" fill="${k >= 4 ? SIGNAL : k === 3 ? LINE : MID}"/>`;
    }
    out += ['04', '10', '16', '22', '04'].map((t, i) => `<text x="${i * 80}" y="62" font-size="10.5" fill="${MID}" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}">${t}</text>`).join('');
    return `<svg viewBox="0 0 320 64" role="img" aria-label="Activity in five minute steps across the day, medium and high effort highlighted">${out}</svg>`;
  },
};

function valueHtml(parts) {
  return parts
    .map((p, i) => {
      if (p.word) return `<span class="word${p.muted ? ' muted' : ''}">${esc(p.t)}</span>`;
      return `${i ? '<span class="gap"></span>' : ''}${esc(p.t)}${p.u ? `<small${p.u.length === 1 ? ' class="tight"' : ''}>${esc(p.u)}</small>` : ''}`;
    })
    .join('');
}

function sparkHtml(values) {
  const real = values.filter(isNum);
  if (real.length < 2) return '<span class="spark"></span>';
  const lo = Math.min(...real);
  const hi = Math.max(...real);
  const y = (v) => f1(17 - ((v - lo) / (hi - lo || 1)) * 14);
  const x = (i) => f1(2 + (i / (values.length - 1)) * 76);
  let d = '';
  let pen = false;
  let last = -1;
  values.forEach((v, i) => {
    if (!isNum(v)) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${x(i)} ${y(v)}`;
    pen = true;
    last = i;
  });
  return `<svg class="spark" viewBox="0 0 80 20" aria-hidden="true"><path d="${d}" fill="none" stroke="${LINE}" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(last)}" cy="${y(values[last])}" r="2.4" fill="${SIGNAL}"/></svg>`;
}

// A wide card that reads as a short table: contributors, trends, workouts, tags, ring details.
function listHtml(card) {
  const glyph = card.glyph ? `<div class="glyph">${(GLYPHS[card.glyph.type] ?? GLYPHS.none)(card.glyph)}</div>` : '';
  const rows = (card.rows ?? [])
    .map((r) => `<li class="${r.status ?? ''}${r.spark ? ' trend' : ''}">
        <div class="rk"><span class="k">${esc(r.k)}</span>${r.spark ? sparkHtml(r.spark) : ''}${r.v != null ? `<span class="v">${esc(r.v)}</span>` : ''}</div>
        ${isNum(r.bar) ? `<div class="bar" role="img" aria-label="${Math.round(r.bar)} of 100"><i style="width:${Math.max(2, Math.min(100, r.bar))}%"></i></div>` : ''}
        ${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}
      </li>`)
    .join('');
  return `<article class="card wide list"${card.status ? ` data-status="${card.status}"` : ''}>
    <span class="chip${card.chip.alert ? ' alert' : ''}">${esc(card.chip.text)}</span>
    ${card.title ? `<h2 class="title">${esc(card.title)}</h2>` : ''}
    ${card.sub ? `<p class="lede">${esc(card.sub)}</p>` : ''}
    ${glyph}
    ${rows ? `<ul class="rows">${rows}</ul>` : ''}
    ${card.foot ? `<p class="foot">${esc(card.foot)}</p>` : ''}
  </article>`;
}

function cardHtml(card) {
  if (card.kind === 'list') return listHtml(card);
  if (card.notes) {
    return `<article class="card wide notes"><span class="chip">${esc(card.chip.text)}</span>
      <dl>${card.notes.map((n) => `<div><dt>${esc(n.k)}</dt><dd>${esc(n.v)}</dd></div>`).join('')}</dl></article>`;
  }
  const glyph = (GLYPHS[card.glyph?.type] ?? GLYPHS.none)(card.glyph ?? {});
  return `<article class="card${card.span === 2 ? ' wide' : card.stretch ? ' stretch' : ''}"${card.status ? ` data-status="${card.status}"` : ''}>
    <span class="chip${card.chip.alert ? ' alert' : ''}">${esc(card.chip.text)}</span>
    <div class="glyph">${glyph}</div>
    <p class="caption">${esc(card.caption)}</p>
    <p class="value">${valueHtml(card.value)}</p>
  </article>`;
}

// A half-width card left alone on its row takes the full row, so the grid never shows a hole.
function fillRows(cards) {
  const out = cards.map((c) => ({ ...c }));
  let run = 0;
  out.forEach((c, i) => {
    if (c.span === 2) { if (run % 2) out[i - 1].stretch = true; run = 0; } else run++;
  });
  if (run % 2) out[out.length - 1].stretch = true;
  return out;
}

function modeChip(meta) {
  if (meta.mode === 'sample') return '<button class="mode" data-sheet="sample">Sample data, not your ring</button>';
  const failed = Object.keys(meta.errors ?? {});
  if (failed.length) return `<button class="mode" data-sheet="errors">${failed.length} Oura ${failed.length === 1 ? 'feed' : 'feeds'} unavailable</button>`;
  return '';
}

function screenHtml(id, screen, meta) {
  const hero = screen.hero.length
    ? screen.hero
    : [{ label: 'No reading yet', readout: '--', sub: 'Open the Oura app to sync your ring', tone: 'calm', scale: null }];
  const fields = hero.map((p, i) => `<div class="slot" style="opacity:${i ? 0 : 1}"><div class="field" data-tone="${p.tone ?? 'calm'}"></div></div>`).join('');
  const pages = hero
    .map((p) => {
      const n = p.history?.length ?? 0;
      const scrub = n > 1
        ? ` role="slider" tabindex="0" aria-label="${esc(p.name)} over the last ${n} days" aria-valuemin="0" aria-valuemax="${n - 1}" aria-valuenow="${n - 1}" aria-valuetext="${esc(p.label)}: ${esc(p.readout)}"`
        : '';
      return `<section class="page">
        <p class="label">${esc(p.label)}</p>
        <div class="readout" role="img" aria-label="${esc(p.readout)}">${matrix(p.readout)}</div>
        <p class="sub">${esc(p.sub)}</p>
        <div class="ruler${n > 1 ? ' scrub' : ''}"${scrub}>${n ? ruler(p, n - 1, meta.today) : ''}</div>
      </section>`;
    })
    .join('');
  const pager = hero.length > 1 ? hero.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('') : '';
  return `<section class="screen${state.tab === id ? ' on' : ''}" data-tab="${id}">
    <div class="hero"><div class="fields">${fields}</div><div class="pages">${pages}</div></div>
    <div class="pager" aria-hidden="true">${pager}</div>
    <div class="verdict">${modeChip(meta)}<h1>${esc(screen.headline)}</h1><p>${esc(screen.sub)}</p></div>
    <div class="grid">${fillRows(screen.cards).map(cardHtml).join('')}</div>
    ${id === 'body' ? `<div class="palettes" role="group" aria-label="Card colours"><span>Card colours</span>${PALETTES.map((p) => `<button type="button" data-palette="${p.id}" aria-pressed="${state.palette === p.id}">${p.label}</button>`).join('')}</div>` : ''}
  </section>`;
}

// Cross-fade the colour field when the scrubbed night falls in a different band.
function setTone(slot, tone) {
  const layers = slot.querySelectorAll('.field');
  const top = layers[layers.length - 1];
  if (top.dataset.tone === tone) return;
  const next = document.createElement('div');
  next.className = 'field in';
  next.dataset.tone = tone;
  slot.append(next);
  next.getBoundingClientRect();
  next.classList.remove('in');
  setTimeout(() => { while (slot.children.length > 1 && slot.firstElementChild !== next) slot.firstElementChild.remove(); }, 320);
}

// Scrub the scale to read any earlier night; letting go returns to the latest reading.
function wireScrub(pageEl, page, slot, today) {
  const el = $('.ruler', pageEl);
  const hist = page.history ?? [];
  const last = hist.length - 1;
  if (last < 1) return;
  const label = $('.label', pageEl);
  const readout = $('.readout', pageEl);
  const sub = $('.sub', pageEl);
  let sel = last;

  const nearest = (i, dir = 0) => {
    i = Math.min(last, Math.max(0, i));
    for (let d = 0; d <= last; d++) {
      const order = dir < 0 ? [i - d] : dir > 0 ? [i + d] : [i - d, i + d];
      for (const j of order) if (j >= 0 && j <= last && isNum(hist[j].v)) return j;
    }
    return last;
  };
  const show = (i) => {
    if (i === sel) return;
    sel = i;
    const e = i === last ? page : hist[i];
    label.textContent = i === last ? page.label : `${page.name}, ${hist[i].date}`;
    readout.innerHTML = matrix(e.readout);
    readout.setAttribute('aria-label', e.readout);
    sub.textContent = e.sub;
    el.innerHTML = ruler(page, i, today);
    el.setAttribute('aria-valuenow', i);
    el.setAttribute('aria-valuetext', `${label.textContent}: ${e.readout}. ${e.sub}`);
    pageEl.classList.toggle('past', i !== last);
    setTone(slot, e.tone ?? 'calm');
  };
  const at = (ev) => {
    const r = el.getBoundingClientRect();
    return nearest(Math.round(((ev.clientX - r.left) / r.width) * last));
  };

  el.addEventListener('pointerdown', (ev) => { el.setPointerCapture(ev.pointerId); show(at(ev)); });
  el.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || el.hasPointerCapture(ev.pointerId)) show(at(ev)); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) el.addEventListener(type, () => show(last));
  el.addEventListener('keydown', (ev) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[ev.key];
    if (step) { ev.preventDefault(); show(nearest(sel + step, step)); }
    else if (ev.key === 'Home') { ev.preventDefault(); show(nearest(0, 1)); }
    else if (ev.key === 'End' || ev.key === 'Escape') { ev.preventDefault(); show(last); }
  });
}

function wireHero(screenEl, screen, today) {
  const pages = $('.pages', screenEl);
  const slots = [...screenEl.querySelectorAll('.slot')];
  const dots = [...screenEl.querySelectorAll('.pager i')];
  let raf = 0;
  pages.addEventListener('scroll', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const p = pages.scrollLeft / (pages.clientWidth || 1);
      slots.forEach((f, i) => { f.style.opacity = Math.max(0, 1 - Math.abs(p - i)).toFixed(3); });
      dots.forEach((d, i) => d.classList.toggle('on', i === Math.round(p)));
    });
  }, { passive: true });
  [...screenEl.querySelectorAll('.page')].forEach((pageEl, i) => { if (screen.hero[i]) wireScrub(pageEl, screen.hero[i], slots[i], today); });
}

function renderTabs() {
  $('#tabs').innerHTML = TABS.map((t) => `<button type="button" data-tab="${t.id}" class="${state.tab === t.id ? 'on' : ''}" aria-current="${state.tab === t.id ? 'page' : 'false'}"><svg viewBox="0 0 22 22" aria-hidden="true">${t.icon}</svg>${t.label}</button>`).join('');
}

function selectTab(id) {
  state.tab = id;
  localStorage.setItem('readout.tab', id);
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.dataset.tab === id));
  renderTabs();
  $('#scroll').scrollTop = 0;
}

function render() {
  const { data } = state;
  const main = $('#screens');
  if (!data.tabs) {
    main.innerHTML = `<div class="state"><h1>Nothing to read yet</h1><p>${esc(data.empty ?? '')}</p><button type="button" data-reload>Reload</button></div>`;
    $('#tabs').innerHTML = '';
    return;
  }
  if (!data.tabs[state.tab]) state.tab = 'today';
  main.innerHTML = TABS.map((t) => screenHtml(t.id, data.tabs[t.id], data.meta)).join('');
  main.querySelectorAll('.screen').forEach((el) => wireHero(el, data.tabs[el.dataset.tab], data.meta.today));
  renderTabs();
}

function showState(title, text, action = 'Try again') {
  $('#screens').innerHTML = `<div class="state"><h1>${esc(title)}</h1><p>${esc(text)}</p><button type="button" data-reload>${action}</button></div>`;
  $('#tabs').innerHTML = '';
}

function openSheet(kind) {
  const meta = state.data?.meta ?? {};
  const sheet = $('#sheet');
  let body = '';
  if (kind === 'sample') {
    body = `<h2>This is sample data</h2>
      <p>${DEMO ? 'This is the public demo, so' : 'No Oura token was found, so'} every number here comes from a built-in sample of an invented wearer. None of it is from a real ring.</p>
      ${DEMO
        ? `<p>To see your own ring, run Readout on your own computer. Your Oura token stays there.</p>`
        : `<p>To show your ring, add your Oura app's client ID and secret to <code>.env</code>, restart, and choose Connect Oura. The README has the steps.</p>`}
      <div class="row">${DEMO && REPO ? `<a class="go" href="${esc(REPO)}">Get the code</a>` : meta.connect?.canConnect ? '<a class="go" href="auth/start">Connect Oura</a>' : ''}<button type="button" class="plain" data-close>Close</button></div>`;
  } else {
    const rows = Object.entries(meta.errors ?? {}).map(([k, v]) => `<p><code>${esc(k)}</code> ${esc(v)}</p>`).join('');
    body = `<h2>Some Oura feeds did not load</h2>${rows}<p>Cards that depend on them are left out. A 403 usually means that scope was not granted.</p><div class="row"><button type="button" class="plain" data-close>Close</button></div>`;
  }
  sheet.innerHTML = `<div class="panel" role="dialog" aria-modal="true">${body}</div>`;
  sheet.hidden = false;
  $('[data-close]', sheet)?.focus();
}

// The public demo is a static site with no server and no Oura account behind it.
// It builds the same summary in the browser, from the same code, out of the built-in sample.
const DEMO = 'demo' in document.documentElement.dataset;
const REPO = document.documentElement.dataset.repo ?? '';
async function demoSummary() {
  const [{ buildSummary }, { sampleRaw }] = await Promise.all([import('./lib/summary.mjs'), import('./lib/sample.mjs')]);
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const body = buildSummary(sampleRaw(today), { today, mode: 'sample', fetchedAt: d.toISOString() });
  body.meta.connect = { canConnect: false, source: null };
  return { status: 200, ok: true, json: async () => body };
}

async function load(fresh = false) {
  try {
    const res = DEMO ? await demoSummary() : await fetch(`api/summary${fresh ? '?fresh=1' : ''}`);
    const body = await res.json();
    if (res.status === 401) return showState('Oura sign-in needed', body.message ?? 'The access token was rejected.');
    if (!res.ok) return showState('Could not reach Oura', body.message ?? 'The request failed.');
    state.data = body;
    state.loadedAt = Date.now();
    render();
  } catch {
    showState('Server not reachable', 'Start it with: node server.mjs');
  }
}

document.addEventListener('click', (e) => {
  const tab = e.target.closest('#tabs button');
  if (tab) return selectTab(tab.dataset.tab);
  const pal = e.target.closest('.palettes button');
  if (pal) {
    state.palette = pal.dataset.palette;
    localStorage.setItem('readout.palette', state.palette);
    applyPalette();
    document.querySelectorAll('.palettes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.palette === state.palette)));
    return;
  }
  const sheetBtn = e.target.closest('[data-sheet]');
  if (sheetBtn) return openSheet(sheetBtn.dataset.sheet);
  if (e.target.closest('[data-close]') || e.target.id === 'sheet') { $('#sheet').hidden = true; return; }
  if (e.target.closest('[data-reload]')) { showState('Reading your ring', 'One moment.', 'Reload'); load(true); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#sheet').hidden = true; });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - state.loadedAt > 10 * 60 * 1000) load(true);
});

applyPalette();
load();
