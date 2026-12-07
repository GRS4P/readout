// Shared formatting, date and series helpers for the summary builders. Pure.

export const num = (v) => typeof v === 'number' && Number.isFinite(v);
export const band = (s) => (!num(s) ? null : s >= 85 ? 'optimal' : s >= 70 ? 'good' : s >= 60 ? 'fair' : 'low');
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const pad2 = (n) => String(n).padStart(2, '0');
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function median(list) {
  const s = list.filter(num).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const fmt = (v, digits = 0) => (digits ? v.toFixed(digits) : String(Math.round(v)));
export const thousands = (v) => Math.round(v).toLocaleString('en-US');
export const signed = (v, digits = 2) => (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(digits);

export function durParts(sec) {
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  return h ? [{ t: String(h), u: 'h' }, { t: pad2(m % 60), u: 'm' }] : [{ t: String(m), u: 'min' }];
}
export function durText(sec) {
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${pad2(m % 60)}m` : `${m} min`;
}

// Oura event timestamps carry the wearer's own offset; read the wall clock straight from the string.
export const clock = (iso) => (typeof iso === 'string' && iso.length >= 16 ? iso.slice(11, 16) : null);
export const clockMinutes = (iso) => {
  const c = clock(iso);
  return c ? Number(c.slice(0, 2)) * 60 + Number(c.slice(3, 5)) : null;
};
export const minutesToClock = (min) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
};

export function dayDiff(a, b) {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}
export function shortDate(day) {
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
export function dayWord(day, today) {
  const d = dayDiff(today, day);
  return d === 0 ? 'today' : d === 1 ? 'yesterday' : shortDate(day);
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const dateLabel = (day) => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${shortDate(day)}`;

// The last 30 readings behind a hero page, oldest first, so the scale can scrub back through them.
// entry(j) returns { v, readout, sub, tone } for index j of `days`, or null when there is no reading.
export function trail(days, endIdx, entry) {
  const out = [];
  for (let j = Math.max(0, endIdx - 29); j <= endIdx; j++) {
    const e = entry(j);
    out.push({ day: days[j], date: dateLabel(days[j]), ...(e && num(e.v) ? e : { v: null }) });
  }
  return out;
}

export const hrvTone = (v, u) => {
  const p = num(u) ? (v - u) / u : 0;
  return p >= 0.05 ? 'optimal' : p >= -0.05 ? 'good' : p >= -0.15 ? 'fair' : 'low';
};
export const rhrTone = (v, u) => {
  const d = num(u) ? v - u : 0;
  return d <= -1 ? 'optimal' : d <= 2 ? 'good' : d <= 4 ? 'fair' : 'low';
};
export const effTone = (v) => (v >= 85 ? 'optimal' : v >= 78 ? 'good' : v >= 70 ? 'fair' : 'low');
export const hmm = (sec) => {
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}:${pad2(m % 60)}`;
};

// "Usual" is the wearer's own median over up to 30 earlier readings.
export function usualOf(series, idx, min = 3) {
  const prior = series.slice(Math.max(0, idx - 30), idx).filter(num);
  return prior.length >= min ? median(prior) : null;
}

export function versus(v, u, { unit = '', digits = 0 } = {}) {
  if (!num(u)) return 'Still learning your usual';
  const d = Number((v - u).toFixed(digits));
  const U = fmt(u, digits) + (unit ? ` ${unit}` : '');
  if (d === 0) return `Right on your usual ${U}`;
  return `${fmt(Math.abs(d), digits)} ${d < 0 ? 'below' : 'above'} your usual ${U}`;
}

// Chip: navy ("alert") only when the reading sits on the unfavourable side of usual.
export function usualChip(v, u, { tol, worse }) {
  if (!num(v) || !num(u)) return { text: 'New', alert: false };
  const d = v - u;
  if (Math.abs(d) <= tol) return { text: 'Usual', alert: false, rated: worse !== 'none' };
  const dir = d < 0 ? 'low' : 'high';
  return { text: d < 0 ? 'Below usual' : 'Above usual', alert: worse === dir || worse === 'both', rated: worse !== 'none' };
}

// Captions share one line at half width. Take the first wording that fits, or cut the last one.
export const CAPTION_MAX = 22;
export const fitCaption = (...options) => options.find((o) => o.length <= CAPTION_MAX) ?? options.at(-1).slice(0, CAPTION_MAX).trimEnd();

// A chip that judges the reading against a target. Rated chips tint their card: on target or off it.
export function aim(text, alert) {
  return { text, alert, rated: true };
}

// Ruler for the hero: spans the wearer's own range, one tick per step, needle at today.
export function scaleFor(values, value, usual, floorStep = 1, { floor = -Infinity, ceil = Infinity, label = (v) => (Math.abs(v) >= 1000 ? thousands(v) : String(v)) } = {}) {
  const all = values.filter(num).concat(num(value) ? [value] : [], num(usual) ? [usual] : []);
  if (!all.length) return null;
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
  const span = Math.max((hi - lo) * 1.2, floorStep * 30);
  const step = steps.find((s) => s >= floorStep && span / s <= 48) ?? steps[steps.length - 1];
  const major = step * 5;
  const mid = (hi + lo) / 2;
  let min = Math.max(floor, Math.floor((mid - span / 2) / major) * major);
  let max = Math.min(ceil, Math.ceil((mid + span / 2) / major) * major);
  while (max - min < major * 6) {
    if (min - major >= floor) min -= major;
    if (max + major <= ceil) max += major;
    if (min - major < floor && max + major > ceil) break;
  }
  const r = (x) => Number(x.toFixed(4));
  return { min: r(min), max: r(max), step, value: num(value) ? value : null, usual: num(usual) ? r(usual) : null, ends: [label(r(min)), label(r(max))] };
}

export const SCORE = { floor: 0, ceil: 100 };
export const POSITIVE = { floor: 0 };
export const HOURS = { floor: 0, label: (v) => `${v}h` };

export const READY_VERDICT = {
  optimal: 'Push today',
  good: 'Train as planned',
  fair: 'Train easy today',
  low: 'Rest and recover',
};

export const TAG_WORDS = { tag_generic_flu: 'flu', tag_generic_caffeine: 'caffeine' };
export const tagWord = (t) => TAG_WORDS[t] ?? String(t).replace(/^tag_generic_|^generic_/, '').replace(/_/g, ' ');

export function mainNight(periods) {
  const longs = periods.filter((p) => p.type === 'long_sleep');
  const pool = longs.length ? longs : periods.filter((p) => (p.total_sleep_duration ?? 0) >= 3 * 3600);
  return pool.sort((a, b) => (b.total_sleep_duration ?? 0) - (a.total_sleep_duration ?? 0))[0] ?? null;
}
export function totalSleep(periods) {
  let sum = 0;
  for (const p of periods) {
    if (p.type === 'deleted' || p.type === 'rest') continue;
    const t = p.total_sleep_duration ?? 0;
    if (p.type === 'long_sleep' || (t >= 900 && (p.efficiency ?? 0) >= 50)) sum += t;
  }
  return sum;
}

export function sampleDown(items, n) {
  const vals = (items ?? []).map((v) => (num(v) && v > 0 ? v : null));
  let a = 0;
  let b = vals.length;
  while (a < b && vals[a] == null) a++;
  while (b > a && vals[b - 1] == null) b--;
  const core = vals.slice(a, b);
  if (core.length <= n) return { values: core, offset: a, ratio: 1 };
  const out = [];
  const ratio = core.length / n;
  for (let i = 0; i < n; i++) {
    const chunk = core.slice(Math.floor(i * ratio), Math.floor((i + 1) * ratio)).filter(num);
    out.push(chunk.length ? chunk.reduce((x, y) => x + y, 0) / chunk.length : null);
  }
  return { values: out, offset: a, ratio };
}
