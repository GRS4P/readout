// The parts of the Oura app beyond the headline numbers: contributors, symptom radar, rest mode,
// heart rate through the day, workouts, tags, sessions, ring details and trends. Pure, like summary.mjs.

import { num, band, pad2, median, fmt, thousands, signed, durParts, durText, clock, clockMinutes, minutesToClock, shortDate, dayWord, dateLabel, dayDiff, usualOf, aim, tagWord, totalSleep } from './util.mjs';

const BAND_WORD = { optimal: 'Optimal', good: 'Good', fair: 'Fair', low: 'Pay attention' };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const avg = (list) => {
  const r = list.filter(num);
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
};
const sd = (list) => {
  const r = list.filter(num);
  if (r.length < 3) return null;
  const m = avg(r);
  return Math.sqrt(r.reduce((s, v) => s + (v - m) ** 2, 0) / (r.length - 1));
};
const offsetOf = (iso) => {
  const m = /([+-])(\d\d):(\d\d)$/.exec(iso ?? '');
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
};
// Wall-clock day and minute of an instant, in the wearer's own offset.
const localOf = (ms, offsetMin) => {
  const d = new Date(ms + offsetMin * 60000);
  return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
};
const hm = (iso) => clock(iso) ?? '';
const secsBetween = (a, b) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 1000);

// One row per contributor: Oura's own sub-score as a bar, its band as the word, the raw reading as the note.
function contributorRows(contributors, defs) {
  return defs.map(([key, name, note]) => {
    const s = contributors?.[key];
    return {
      k: name,
      note: note || null,
      v: num(s) ? BAND_WORD[band(s)] : 'No score yet',
      bar: num(s) ? s : null,
      status: !num(s) ? null : s >= 70 ? 'on' : 'off',
    };
  });
}

function trendRow(name, series, endIdx, show) {
  if (endIdx < 0) return null;
  const last30 = series.slice(Math.max(0, endIdx - 29), endIdx + 1);
  const a7 = avg(series.slice(Math.max(0, endIdx - 6), endIdx + 1));
  const a30 = avg(last30);
  if (!num(a7)) return null;
  return { k: name, v: show(a7), note: num(a30) ? `30 day average ${show(a30)}` : null, spark: last30.map((v) => (num(v) ? Number(v.toFixed(2)) : null)) };
}
const trendCard = (rows) => {
  const real = rows.filter(Boolean);
  return real.length ? { span: 2, kind: 'list', chip: { text: 'Trends', alert: false }, title: '7 day averages', rows: real } : null;
};

// ---------- Symptom radar ----------
// Oura's radar is not in its API. This is the same idea worked out in the open: four overnight signals,
// each measured against the wearer's own last 30 nights, scored by how far they sit on the strained side.
const RADAR = [
  { key: 'temp', name: 'Skin temperature', worse: 1, floor: 0.12, show: (v) => `${signed(v)} °C` },
  { key: 'rhr', name: 'Resting heart rate', worse: 1, floor: 1.2, show: (v) => `${fmt(v)} bpm` },
  { key: 'hrv', name: 'Heart rate variability', worse: -1, floorPct: 0.06, show: (v) => `${fmt(v)} ms` },
  { key: 'breath', name: 'Breathing rate', worse: 1, floor: 0.3, show: (v) => `${fmt(v, 1)} /min` },
];
const RADAR_WORD = { none: 'No signs', minor: 'Minor signs', major: 'Major signs' };

export function radarAt(S, i) {
  let points = 0;
  let known = 0;
  const rows = RADAR.map((d) => {
    const v = S[d.key][i];
    const prior = S[d.key].slice(Math.max(0, i - 30), i).filter(num);
    if (!num(v) || prior.length < 7) return { k: d.name, v: num(v) ? d.show(v) : 'No reading', note: 'Still learning your baseline', status: null, state: null };
    known++;
    const med = median(prior);
    const spread = Math.max(1.4826 * median(prior.map((x) => Math.abs(x - med))), d.floor ?? Math.abs(med) * d.floorPct);
    const z = (d.worse * (v - med)) / spread;
    const state = z >= 2 ? 2 : z >= 1 ? 1 : 0;
    points += state;
    const side = v === med ? 'on' : v > med ? 'above' : 'below';
    return {
      k: d.name,
      v: d.show(v),
      note: `${state === 2 ? 'Well ' : state === 1 ? 'Slightly ' : ''}${state ? side : `Steady, ${side}`} your usual ${d.show(med)}`.replace('Steady, on', 'Right on'),
      status: state ? 'off' : 'on',
      state,
    };
  });
  const level = known < 2 ? null : points >= 4 ? 'major' : points >= 2 ? 'minor' : 'none';
  return { level, points, rows };
}

function radarCard({ S, idx, nightDays, meta, today }) {
  const now = radarAt(S, idx);
  const strip = [];
  for (let j = Math.max(0, idx - 13); j <= idx; j++) strip.push(radarAt(S, j).level);
  if (!now.level) {
    return { span: 2, kind: 'list', chip: { text: 'Symptom radar', alert: false }, title: 'Still learning', sub: 'The radar needs about a week of nights to know your baseline.', rows: now.rows.map(({ state, ...r }) => r) };
  }
  const off = now.rows.filter((r) => r.state).map((r) => r.k.toLowerCase());
  const listed = off.length > 1 ? `${off.slice(0, -1).join(', ')} and ${off.at(-1)}` : off[0];
  const sub =
    now.level === 'none'
      ? 'Temperature, heart rate, HRV and breathing all sit close to your own baseline.'
      : `${cap(listed)} ${off.length > 1 ? 'are' : 'is'} off your baseline. ${meta.restMode ? 'Rest mode is already on.' : now.level === 'major' ? 'Consider turning on rest mode in the Oura app.' : 'Take it easier and watch tomorrow.'}`;
  return {
    span: 2,
    kind: 'list',
    status: now.level === 'none' ? 'on' : 'off',
    chip: { text: 'Symptom radar', alert: now.level !== 'none' },
    title: RADAR_WORD[now.level],
    sub,
    glyph: { type: 'steps', levels: strip.map((l) => (l === 'major' ? 2 : l === 'minor' ? 1 : l === 'none' ? 0 : null)), start: shortDate(nightDays[Math.max(0, idx - 13)]), end: dayWord(nightDays[idx], today) },
    rows: now.rows.map(({ state, ...r }) => r),
    foot: "Worked out here from four of the signals Oura's radar uses, against your last 30 nights. Oura's own model also weighs inactive time and your profile, and its result is not in the API, so the level can differ from the Oura app. Not a diagnosis.",
  };
}

// ---------- Heart rate through the day ----------
function heartDay({ heartrate, periods, today, offsetMin }) {
  const sums = new Array(288).fill(0);
  const counts = new Array(288).fill(0);
  const kinds = new Array(288).fill(' ');
  const rank = { ' ': 0, s: 1, r: 2, a: 3, w: 4 };
  const code = { rest: 'r', awake: 'a', workout: 'w', sleep: 's', live: 'a', session: 'r' };
  let latest = null;
  const put = (ms, bpm, kind) => {
    if (!num(bpm) || bpm <= 0 || !num(ms)) return;
    const loc = localOf(ms, offsetMin);
    if (loc.day !== today) return;
    const b = Math.floor(loc.min / 5);
    sums[b] += bpm;
    counts[b]++;
    if (rank[kind] > rank[kinds[b]]) kinds[b] = kind;
    if (!latest || ms > latest.ms) latest = { ms, bpm, at: minutesToClock(loc.min) };
  };
  for (const r of heartrate) put(Date.parse(r.timestamp), r.bpm, code[r.source] ?? 'a');
  for (const p of periods) {
    const hr = p.heart_rate;
    if (!hr?.items?.length) continue;
    const t0 = Date.parse(hr.timestamp ?? p.bedtime_start);
    hr.items.forEach((v, i) => put(t0 + i * (hr.interval || 300) * 1000, v, 's'));
  }
  const values = sums.map((s, i) => (counts[i] ? Math.round(s / counts[i]) : null));
  const real = values.filter(num);
  if (real.length < 6) return null;
  const min = Math.min(...real);
  const max = Math.max(...real);
  const awake = values.filter((v, i) => num(v) && kinds[i] === 'a');
  return { values, kinds: kinds.join(''), min, max, minAt: minutesToClock(values.indexOf(min) * 5), maxAt: minutesToClock(values.indexOf(max) * 5), latest, dayLow: awake.length ? Math.min(...awake) : null };
}

// Time in each heart rate zone during one workout, as shares of an age-estimated maximum (220 minus age).
function zonesFor(workout, heartrate, age) {
  if (!num(age)) return null;
  const a = Date.parse(workout.start_datetime);
  const b = Date.parse(workout.end_datetime);
  const rows = heartrate
    .map((r) => ({ t: Date.parse(r.timestamp), bpm: r.bpm }))
    .filter((r) => r.t >= a && r.t <= b && num(r.bpm))
    .sort((x, y) => x.t - y.t);
  if (rows.length < 5) return null;
  const max = 220 - age;
  const secs = [0, 0, 0, 0, 0, 0];
  rows.forEach((r, i) => {
    const dt = rows[i + 1] ? Math.min(60, (rows[i + 1].t - r.t) / 1000) : 5;
    const p = r.bpm / max;
    secs[p < 0.5 ? 0 : p < 0.6 ? 1 : p < 0.7 ? 2 : p < 0.8 ? 3 : p < 0.9 ? 4 : 5] += dt;
  });
  return { secs, max, avg: Math.round(avg(rows.map((r) => r.bpm))), peak: Math.max(...rows.map((r) => r.bpm)) };
}

const READY_DEFS = ['resting_heart_rate', 'hrv_balance', 'body_temperature', 'recovery_index', 'previous_night', 'sleep_balance', 'sleep_regularity', 'previous_day_activity', 'activity_balance'];
const READY_NAMES = {
  resting_heart_rate: 'Resting heart rate',
  hrv_balance: 'HRV balance',
  body_temperature: 'Body temperature',
  recovery_index: 'Recovery index',
  previous_night: 'Sleep',
  sleep_balance: 'Sleep balance',
  sleep_regularity: 'Sleep regularity',
  previous_day_activity: 'Previous day activity',
  activity_balance: 'Activity balance',
};
const SESSION_WORD = { breathing: 'Breathing', meditation: 'Meditation', nap: 'Nap', relaxation: 'Relaxation', rest: 'Rest', body_status: 'Body status' };
const RING_WORD = { or5: 'Oura Ring 4', gen4: 'Oura Ring 4', gen3: 'Oura Ring Gen 3', heritage: 'Heritage', horizon: 'Horizon' };

export function buildMore(c) {
  const { raw, list, today, meta, day, idx, nightDays, nights, night, sleepByDay, S, at, usual, R, DS, rc, sc, recovery, activity, actDays, A, actDay, partial, stress, stressDays, ST, RS, workouts, age, midpoint, bodyCards } = c;
  const out = { todayCards: [], readyFirst: [], readyLast: [], sleepSecond: [], sleepLast: [], moveSecond: [], moveLast: [], bodyFirst: [], bodyLast: [] };
  const offsetMin = offsetOf(night?.bedtime_end ?? A?.timestamp ?? '');
  const heartrate = list('heartrate');
  const push = (arr, card) => { if (card) arr.push(card); };

  // ---------- TODAY ----------
  if (meta.restMode) {
    const n = dayDiff(today, meta.restMode.since) + 1;
    out.todayCards.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Rest mode', alert: true },
      title: 'Rest mode is on',
      sub: `Day ${n} of rest. Readiness and sleep stay in view; activity goals wait until you turn it off.`,
      rows: [
        { k: 'Started', v: meta.restMode.since === today ? `Today ${meta.restMode.at ?? ''}`.trim() : `${shortDate(meta.restMode.since)}${meta.restMode.at ? ` ${meta.restMode.at}` : ''}` },
        ...(meta.restMode.tags.length ? [{ k: 'Tagged', v: meta.restMode.tags.map(cap).join(', ') }] : []),
        { k: 'Paused', v: 'Activity goal and score', note: 'Activity contributors pause with them' },
        { k: 'Still counted', v: 'Steps, burn, movement', note: 'Inactive time and daily movement stay in view' },
      ],
      foot: 'Rest mode ends only when you turn it off in the Oura app, which then eases your goals back over up to seven days. This app can read rest mode but not change it.',
    });
  }
  out.todayCards.push(radarCard({ S, idx, nightDays, meta, today }));

  if (A) {
    const tgt = A.target_calories;
    const v = A.active_calories ?? 0;
    out.todayCards.push({
      chip: meta.restMode ? { text: 'Goal paused', alert: false } : partial || !num(tgt) ? { text: 'So far', alert: false } : aim(`Goal ${thousands(tgt)}`, v < tgt),
      glyph: num(tgt) ? { type: 'range', min: 0, max: Math.max(tgt * 1.6, v * 1.1), lo: tgt, hi: Math.max(tgt * 1.6, v * 1.1), value: v } : { type: 'none' },
      caption: num(tgt) ? `Active, goal ${thousands(tgt)}` : 'Active burn',
      value: [{ t: thousands(v), u: 'kcal' }],
    });
  }

  const dayPeriods = [...(sleepByDay.get(today) ?? []), ...(sleepByDay.get(nightDays[idx]) ?? [])];
  const hd = heartDay({ heartrate, periods: [...new Set(dayPeriods)], today, offsetMin });
  const heartCard = hd
    ? {
        span: 2,
        chip: { text: hd.latest ? `Latest ${hd.latest.at}` : 'Today', alert: false },
        glyph: { type: 'hrday', values: hd.values, kinds: hd.kinds, min: hd.min, max: hd.max },
        caption: `Heart rate today, ${hd.min} to ${hd.max} bpm${num(hd.dayLow) ? `. Lowest awake ${hd.dayLow}` : ''}`,
        value: [{ t: String(hd.latest?.bpm ?? hd.min), u: 'bpm' }],
      }
    : null;

  const stressCard = bodyCards.find((x) => /^High stress/.test(x.caption ?? ''));
  const resilienceCard = bodyCards.find((x) => /^Resilience/.test(x.caption ?? ''));
  out.afterSleepOnToday = [heartCard, stressCard, resilienceCard].filter(Boolean);

  // ---------- READINESS ----------
  if (R) {
    const bedtimes = nights.slice(Math.max(0, idx - 13), idx + 1).map((n) => (n ? ((clockMinutes(n.bedtime_start) + 720) % 1440) - 720 : null));
    const spread = sd(bedtimes);
    const total14 = avg(S.total.slice(Math.max(0, idx - 13), idx + 1));
    const prevAct = actDays.filter((d) => d < day).slice(-1)[0];
    const notes = {
      resting_heart_rate: num(at('rhr')) ? `${at('rhr')} bpm${num(usual('rhr')) ? `, usual ${fmt(usual('rhr'))}` : ''}` : '',
      hrv_balance: num(at('hrv')) ? `${fmt(at('hrv'))} ms last night${num(usual('hrv')) ? `, usual ${fmt(usual('hrv'))}` : ''}` : '',
      body_temperature: num(R.temperature_deviation) ? `${signed(R.temperature_deviation)} °C from baseline` : '',
      recovery_index: recovery ? `Heart rate lowest at ${recovery.lowAt}, ${durText(recovery.after)} asleep after` : '',
      previous_night: num(DS?.score) ? `Sleep score ${DS.score}` : '',
      sleep_balance: num(total14) ? `${durText(total14)} a night over two weeks` : '',
      sleep_regularity: num(spread) ? `Bedtime varies by about ${Math.round(spread)} min` : '',
      previous_day_activity: prevAct && num(activity.get(prevAct)?.score) ? `Activity score ${activity.get(prevAct).score} ${dayWord(prevAct, today)}` : '',
      activity_balance: 'Two weeks of activity against your baseline',
    };
    const appOnly = [];
    if (night) {
      appOnly.push({ k: 'Restorative sleep', v: durText((night.deep_sleep_duration ?? 0) + (night.rem_sleep_duration ?? 0)), note: 'Deep and REM together' });
      if (num(night.awake_time)) appOnly.push({ k: 'Time awake', v: durText(night.awake_time), note: 'During the night' });
      if (num(night.average_breath)) appOnly.push({ k: 'Respiratory rate', v: `${fmt(night.average_breath, 1)} /min`, note: num(usual('breath')) ? `Usual ${fmt(usual('breath'), 1)}` : null });
    }
    const bdiNow = c.spo2.get(day)?.breathing_disturbance_index;
    if (num(bdiNow)) appOnly.push({ k: 'Nighttime breathing', v: `${bdiNow} of 100`, note: 'Breathing disturbance index. 0 is steady' });
    out.readyFirst.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Contributors', alert: false },
      title: `Readiness ${R.score ?? ''}`.trim(),
      rows: [
        ...contributorRows(rc, READY_DEFS.map((k) => [k, READY_NAMES[k], notes[k]])),
        ...appOnly,
      ],
      foot: appOnly.length ? 'The last readings are contributors in the current Oura app. Its API shares the reading but not the score, so they carry no bar here.' : null,
    });
  }
  if (num(R?.temperature_trend_deviation)) {
    const t = R.temperature_trend_deviation;
    out.readyTemp = {
      chip: aim('Aim near 0.0', Math.abs(t) >= 0.4),
      glyph: { type: 'dots', values: S.temp.slice(Math.max(0, idx - 13), idx + 1), usual: 0 },
      caption: 'Temp trend, 3 nights',
      value: [{ t: signed(t), u: '°C' }],
    };
  }
  if (night?.heart_rate?.items?.length) {
    const items = night.heart_rate.items.map((v) => (num(v) && v > 0 ? v : null));
    out.readyLast.push({
      span: 2,
      chip: { text: recovery ? `Lowest at ${recovery.lowAt}` : 'Overnight', alert: false },
      glyph: { type: 'line', values: items, mark: 'min', start: clock(night.bedtime_start), end: clock(night.bedtime_end), label: 'Heart rate through the night' },
      caption: `Heart rate overnight${num(night.average_heart_rate) && night.average_heart_rate > 0 ? `, average ${fmt(night.average_heart_rate)} bpm` : ''}`,
      value: [{ t: String(night.lowest_heart_rate ?? Math.min(...items.filter(num))), u: 'bpm lowest' }],
    });
  }
  if (night?.hrv?.items?.length) {
    const items = night.hrv.items.map((v) => (num(v) && v > 0 ? v : null));
    const real = items.filter(num);
    if (real.length >= 3) {
      out.readyLast.push({
        span: 2,
        chip: { text: `Peak ${Math.max(...real)} ms`, alert: false },
        glyph: { type: 'line', values: items, mark: 'max', start: clock(night.bedtime_start), end: clock(night.bedtime_end), label: 'Heart rate variability through the night' },
        caption: 'HRV overnight, five minute averages',
        value: [{ t: String(Math.round(night.average_hrv ?? avg(real))), u: 'ms average' }],
      });
    }
  }
  push(out.readyLast, trendCard([
    trendRow('Readiness', S.readiness, idx, (v) => fmt(v)),
    trendRow('HRV', S.hrv, idx, (v) => `${fmt(v)} ms`),
    trendRow('Resting heart rate', S.rhr, idx, (v) => `${fmt(v, 1)} bpm`),
    trendRow('Skin temperature', S.temp, idx, (v) => `${signed(v)} °C`),
    trendRow('Breathing rate', S.breath, idx, (v) => `${fmt(v, 1)} /min`),
  ]));

  // ---------- SLEEP ----------
  if (DS) {
    const share = (s) => (night?.total_sleep_duration ? `${Math.round((100 * (s ?? 0)) / night.total_sleep_duration)}% of sleep` : '');
    const notes = {
      total_sleep: num(at('total')) ? `${durText(at('total'))} asleep` : '',
      efficiency: num(night?.efficiency) ? `${night.efficiency}% of ${durText(night.time_in_bed ?? 0)} in bed` : '',
      restfulness: num(night?.restless_periods) ? `${night.restless_periods} restless periods` : '',
      rem_sleep: night ? `${durText(night.rem_sleep_duration ?? 0)}, ${share(night.rem_sleep_duration)}` : '',
      deep_sleep: night ? `${durText(night.deep_sleep_duration ?? 0)}, ${share(night.deep_sleep_duration)}` : '',
      latency: num(night?.latency) ? `${Math.round(night.latency / 60)} min to fall asleep` : '',
      timing: num(midpoint) ? `Sleep midpoint ${minutesToClock(midpoint)}` : '',
    };
    out.sleepSecond.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Contributors', alert: false },
      title: `Sleep ${DS.score ?? ''}`.trim(),
      rows: contributorRows(sc, [
        ['total_sleep', 'Total sleep'], ['efficiency', 'Efficiency'], ['restfulness', 'Restfulness'], ['rem_sleep', 'REM sleep'], ['deep_sleep', 'Deep sleep'], ['latency', 'Latency'], ['timing', 'Timing'],
      ].map(([k, n]) => [k, n, notes[k]])),
    });
  }
  if (night) {
    if (num(night.light_sleep_duration) && night.total_sleep_duration) {
      out.sleepLight = {
        chip: { text: 'Light sleep', alert: false },
        glyph: { type: 'dots', values: nights.slice(Math.max(0, idx - 13), idx + 1).map((n) => n?.light_sleep_duration ?? null), usual: usualOf(nights.map((n) => n?.light_sleep_duration ?? null), idx) },
        caption: `Light, ${Math.round((100 * night.light_sleep_duration) / night.total_sleep_duration)}% of sleep`,
        value: durParts(night.light_sleep_duration),
      };
    }
    if (night.movement_30_sec) {
      const m = night.movement_30_sec;
      let buckets = '';
      for (let i = 0; i < m.length; i += 10) buckets += String(Math.max(...m.slice(i, i + 10).split('').map(Number).filter((x) => x > 0), 1));
      const still = m.split('').filter((x) => x === '1').length / m.length;
      out.sleepLast.push({
        span: 2,
        chip: { text: `${Math.round(still * 100)}% still`, alert: false },
        glyph: { type: 'movement', classes: buckets, start: clock(night.bedtime_start), end: clock(night.bedtime_end) },
        caption: `Time moving in bed${num(night.restless_periods) ? `, across ${night.restless_periods} restless periods` : ''}`,
        value: durParts((m.length - m.split('').filter((x) => x === '1').length) * 30),
      });
    }
    const spo = c.spo2.get(day);
    if (num(spo?.spo2_percentage?.average)) {
      const v = spo.spo2_percentage.average;
      out.sleepOxygen = {
        chip: aim('Aim 95 to 100', v < 95),
        glyph: { type: 'dots', values: S.spo2.slice(Math.max(0, idx - 13), idx + 1), usual: usual('spo2') },
        caption: 'Blood oxygen, average',
        value: [{ t: v.toFixed(1), u: '%' }],
      };
    }
    // Every other sleep period of the day, with the reason it does or does not count.
    const others = (sleepByDay.get(day) ?? []).filter((p) => p !== night && p.type !== 'deleted').sort((a, b) => (a.bedtime_start < b.bedtime_start ? -1 : 1));
    if (others.length) {
      out.sleepLast.push({
        span: 2,
        kind: 'list',
        chip: { text: others.length === 1 ? 'Nap' : 'Naps', alert: false },
        title: totalSleep(others) ? `${durText(totalSleep(others))} counted` : 'Not counted',
        rows: others.map((p) => {
          const t = p.total_sleep_duration ?? 0;
          const counts = p.type === 'long_sleep' || (t >= 900 && (p.efficiency ?? 0) >= 50);
          return { k: `${hm(p.bedtime_start)} to ${hm(p.bedtime_end)}`, v: durText(t), note: counts ? 'Counted toward total sleep' : `Not counted: ${t < 900 ? 'under 15 minutes' : `only ${p.efficiency}% asleep`}`, status: counts ? 'on' : null };
        }),
      });
    }
    const mids = nights.slice(Math.max(0, idx - 29), idx + 1).map((n) => (n ? ((clockMinutes(n.bedtime_start) + secsBetween(n.bedtime_start, n.bedtime_end) / 120 + 720) % 1440) - 720 : null));
    const beds = nights.slice(Math.max(0, idx - 13), idx + 1).map((n) => (n ? ((clockMinutes(n.bedtime_start) + 720) % 1440) - 720 : null));
    const wakes = nights.slice(Math.max(0, idx - 13), idx + 1).map((n) => (n ? clockMinutes(n.bedtime_end) : null));
    const rows = [];
    if (num(rc.sleep_balance)) rows.push({ k: 'Sleep balance', v: BAND_WORD[band(rc.sleep_balance)], bar: rc.sleep_balance, status: rc.sleep_balance >= 70 ? 'on' : 'off', note: num(avg(S.total.slice(Math.max(0, idx - 13), idx + 1))) ? `${durText(avg(S.total.slice(Math.max(0, idx - 13), idx + 1)))} a night over two weeks` : null });
    if (num(rc.sleep_regularity)) rows.push({ k: 'Sleep regularity', v: BAND_WORD[band(rc.sleep_regularity)], bar: rc.sleep_regularity, status: rc.sleep_regularity >= 70 ? 'on' : 'off', note: num(sd(beds)) ? `Bedtime varies by about ${Math.round(sd(beds))} min, wake time by ${Math.round(sd(wakes) ?? 0)}` : null });
    const allTotals = S.total.slice(0, idx + 1).filter(num);
    const last14 = S.total.slice(Math.max(0, idx - 13), idx + 1);
    if (allTotals.length >= 14 && last14.filter(num).length >= 5) {
      const need = median(allTotals);
      let debt = 0;
      last14.forEach((t, i) => { if (num(t)) debt += (0.5 + i / Math.max(1, last14.length - 1)) * (need - t); });
      debt = Math.max(0, debt);
      const level = debt < 60 ? 'None' : debt < 7200 ? 'Low' : debt <= 18000 ? 'Moderate' : 'High';
      rows.push({ k: 'Sleep debt', v: level === 'None' ? 'None' : `${level}, ${durText(debt)}`, status: level === 'None' || level === 'Low' ? 'on' : 'off', note: `Estimate: your last 14 nights against a sleep need of ${durText(need)}, recent nights weighted more. Oura's own figure is not in its API.` });
    }
    if (num(avg(beds))) rows.push({ k: 'Usual bedtime', v: minutesToClock(avg(beds)), note: 'Average of the last two weeks' });
    if (num(avg(wakes))) rows.push({ k: 'Usual wake time', v: minutesToClock(avg(wakes)), note: 'Average of the last two weeks' });
    if (num(avg(mids))) rows.push({ k: 'Usual sleep midpoint', v: minutesToClock(avg(mids)), note: 'Your body clock over 30 nights. Oura names a chronotype from this; the name is not in its API.' });
    if (rows.length) out.sleepLast.push({ span: 2, kind: 'list', chip: { text: 'Sleep health', alert: false }, title: 'Rhythm and balance', rows });
  }
  push(out.sleepLast, trendCard([
    trendRow('Sleep score', S.sleep, idx, (v) => fmt(v)),
    trendRow('Total sleep', S.total, idx, (v) => durText(v)),
    trendRow('Efficiency', S.eff, idx, (v) => `${fmt(v)}%`),
    trendRow('Deep sleep', S.deep, idx, (v) => durText(v)),
    trendRow('REM sleep', S.rem, idx, (v) => durText(v)),
    trendRow('Blood oxygen', S.spo2, idx, (v) => `${fmt(v, 1)}%`),
  ]));

  // ---------- ACTIVITY ----------
  if (A) {
    // Today's contributors are null until the day has run; fall back to the last day that has them.
    const scoredDay = [...actDays].reverse().find((d) => Object.values(activity.get(d).contributors ?? {}).some(num));
    if (scoredDay) {
      const a = activity.get(scoredDay);
      const last7 = actDays.filter((d) => d <= scoredDay).slice(-7).map((d) => activity.get(d));
      const met = (x) => (x.medium_activity_met_minutes ?? 0) + (x.high_activity_met_minutes ?? 0);
      const notes = {
        stay_active: num(a.sedentary_time) ? `${durText(a.sedentary_time)} sitting or still` : '',
        move_every_hour: num(a.inactivity_alerts) ? `${a.inactivity_alerts} inactivity ${a.inactivity_alerts === 1 ? 'alert' : 'alerts'}` : '',
        meet_daily_targets: `Goal met on ${last7.filter((x) => num(x.target_calories) && (x.active_calories ?? 0) >= x.target_calories).length} of the last ${last7.length} days`,
        training_frequency: `${last7.filter((x) => met(x) >= 100).length} training days in the last ${last7.length}`,
        training_volume: `${thousands(last7.reduce((s, x) => s + met(x), 0))} MET minutes in ${last7.length} days`,
        recovery_time: `${last7.filter((x) => (x.high_activity_time ?? 0) <= 900 && (x.medium_activity_time ?? 0) + (x.high_activity_time ?? 0) <= 5100).length} easy days in the last ${last7.length}`,
      };
      out.moveSecond.push({
        span: 2,
        kind: 'list',
        chip: { text: scoredDay === today ? 'Contributors' : `Contributors, ${dayWord(scoredDay, today)}`, alert: false },
        title: `Activity ${a.score ?? ''}`.trim(),
        sub: meta.restMode ? 'Rest mode is on, so Oura pauses this score. These are the last scored values.' : null,
        rows: contributorRows(a.contributors, [
          ['stay_active', 'Stay active'], ['move_every_hour', 'Move every hour'], ['meet_daily_targets', 'Meet daily targets'], ['training_frequency', 'Training frequency'], ['training_volume', 'Training volume'], ['recovery_time', 'Recovery time'],
        ].map(([k, n]) => [k, n, notes[k]])),
      });
    }
    if (num(A.equivalent_walking_distance)) {
      const km = (m) => (m / 1000).toFixed(1);
      out.moveWalk = {
        chip: meta.restMode ? { text: 'Goal paused', alert: false } : num(A.target_meters) ? (partial ? { text: `Goal ${km(A.target_meters)} km`, alert: false } : aim(`Goal ${km(A.target_meters)} km`, (A.meters_to_target ?? 0) > 0)) : { text: 'Today', alert: false },
        glyph: num(A.target_meters) ? { type: 'range', min: 0, max: Math.max(A.target_meters * 1.5, A.equivalent_walking_distance * 1.1), lo: A.target_meters, hi: Math.max(A.target_meters * 1.5, A.equivalent_walking_distance * 1.1), value: A.equivalent_walking_distance } : { type: 'none' },
        caption: 'Walking equivalent',
        value: [{ t: km(A.equivalent_walking_distance), u: 'km' }],
      };
    }
  }
  const recentW = workouts.slice(-6).reverse();
  if (recentW.length) {
    out.moveLast.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Workouts', alert: false },
      title: `${workouts.filter((w) => dayDiff(today, w.day) < 7).length} in the last 7 days`,
      rows: recentW.map((w) => {
        const name = cap((w.label || w.activity || 'workout').replace(/_/g, ' '));
        const bits = [durText(secsBetween(w.start_datetime, w.end_datetime))];
        if (num(w.calories)) bits.push(`${Math.round(w.calories)} kcal`);
        if (num(w.distance) && w.distance >= 100) bits.push(`${(w.distance / 1000).toFixed(1)} km`);
        return { k: name, v: bits.join(', '), note: `${cap(dayWord(w.day, today))} ${hm(w.start_datetime)}, ${w.intensity ?? 'unrated'}${w.source === 'manual' ? ', added by hand' : ''}` };
      }),
    });
    const zoned = [...workouts].reverse().map((w) => ({ w, z: zonesFor(w, heartrate, age) })).find((x) => x.z);
    if (zoned) {
      const { w, z } = zoned;
      const total = z.secs.reduce((a, b) => a + b, 0) || 1;
      const names = ['Zone 0, under 50%', 'Zone 1, 50 to 60%', 'Zone 2, 60 to 70%', 'Zone 3, 70 to 80%', 'Zone 4, 80 to 90%', 'Zone 5, 90% and over'];
      out.moveLast.push({
        span: 2,
        kind: 'list',
        chip: { text: 'Heart rate zones', alert: false },
        title: `${cap((w.label || w.activity).replace(/_/g, ' '))}, ${dayWord(w.day, today)} ${hm(w.start_datetime)}`,
        sub: `Average ${z.avg} bpm, peak ${z.peak}. Zones are shares of an estimated maximum of ${z.max} bpm (220 minus age).`,
        rows: z.secs.map((s, i) => ({ k: names[i], v: s >= 60 ? durText(s) : `${Math.round(s)} s`, bar: Math.round((100 * s) / total) })).filter((r, i) => z.secs[i] > 0),
      });
    }
  }
  const aEnd = partial ? actDays.length - 2 : actDays.length - 1;
  const aS = (f) => actDays.map((d) => f(activity.get(d)));
  push(out.moveLast, trendCard([
    trendRow('Activity score', aS((a) => a.score), aEnd, (v) => fmt(v)),
    trendRow('Steps', aS((a) => a.steps), aEnd, (v) => thousands(v)),
    trendRow('Active burn', aS((a) => a.active_calories), aEnd, (v) => `${thousands(v)} kcal`),
    trendRow('Total burn', aS((a) => a.total_calories), aEnd, (v) => `${thousands(v)} kcal`),
    trendRow('Sitting or still', aS((a) => a.sedentary_time), aEnd, (v) => durText(v)),
  ]));

  // ---------- HEALTH ----------
  if (RS?.contributors) {
    const rcn = RS.contributors;
    out.bodyFirst.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Resilience', alert: false },
      title: cap(RS.level),
      sub: 'Fourteen days of stress load set against recovery, recent days weighted more.',
      rows: [
        { k: 'Nighttime recovery', v: fmt(rcn.sleep_recovery ?? 0), bar: rcn.sleep_recovery, note: 'Out of 100. Higher is better' },
        { k: 'Daytime recovery', v: fmt(rcn.daytime_recovery ?? 0), bar: rcn.daytime_recovery, note: 'Restorative time while awake. Higher is better' },
        { k: 'Daytime stress load', v: fmt(rcn.stress ?? 0), bar: rcn.stress, note: 'Out of 100. Lower is easier on you' },
      ],
    });
  }
  if (ST) {
    const last7 = stressDays.slice(-7).map((d) => stress.get(d));
    const count = (w) => last7.filter((d) => d.day_summary === w).length;
    out.bodyFirst.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Daytime stress', alert: ST.day_summary === 'stressful' },
      title: ST.day_summary ? cap(ST.day_summary) : 'Day still open',
      sub: 'Oura reads stress from heart rate, HRV, movement and temperature while you are awake and still.',
      rows: [
        { k: 'Stressed', v: durText(ST.stress_high ?? 0), note: 'Time in the highest stress zone' },
        { k: 'Restored', v: durText(ST.recovery_high ?? 0), note: 'Restorative time, the lowest zone' },
        { k: 'This week', v: `${count('stressful')} stressful, ${count('restored')} restored`, note: `${count('normal')} normal ${count('normal') === 1 ? 'day' : 'days'} in the last ${last7.length}` },
      ],
      foot: 'The Oura app also draws the day as a timeline of stressed, engaged, relaxed and restored. Its API gives the totals only.',
    });
  }

  const rests = list('rest_mode_period').filter((r) => r.start_day <= today).sort((a, b) => (a.start_day < b.start_day ? 1 : -1));
  out.bodyLast.push({
    span: 2,
    kind: 'list',
    chip: { text: 'Rest mode', alert: !!meta.restMode },
    title: meta.restMode ? 'On' : 'Off',
    sub: rests.length ? null : 'No rest mode periods in the last 90 days.',
    rows: rests.slice(0, 4).map((r) => {
      const tags = [...new Set((r.episodes ?? []).flatMap((e) => e.tags ?? []))].map((t) => cap(tagWord(t)));
      const days = dayDiff(r.end_day ?? today, r.start_day) + 1;
      return { k: r.end_day ? `${shortDate(r.start_day)} to ${shortDate(r.end_day)}` : `Since ${shortDate(r.start_day)}`, v: `${days} ${days === 1 ? 'day' : 'days'}`, note: tags.length ? `Tagged ${tags.join(', ')}` : 'No tags', status: r.end_day ? null : 'off' };
    }),
  });

  const tags = [
    ...list('enhanced_tag').map((t) => ({ at: t.start_time, day: t.start_day, name: t.tag_type_code === 'custom' ? t.custom_name || 'Custom tag' : cap(tagWord(t.tag_type_code ?? 'note')), end: t.end_time, comment: t.comment })),
    ...list('tag').flatMap((t) => (t.tags?.length ? t.tags : ['note']).map((code) => ({ at: t.timestamp, day: t.day, name: cap(tagWord(code)), end: null, comment: t.text }))),
  ]
    .filter((t) => t.day <= today)
    .filter((t, i, all) => all.findIndex((o) => o.at === t.at && o.name === t.name) === i)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  if (tags.length) {
    out.bodyLast.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Tags', alert: false },
      title: `${tags.length} in the last 90 days`,
      rows: tags.slice(0, 6).map((t) => ({ k: t.name, v: t.end ? durText(secsBetween(t.at, t.end)) : hm(t.at), note: `${dateLabel(t.day)}${t.end ? `, ${hm(t.at)} to ${hm(t.end)}` : ''}${t.comment ? `. ${t.comment}` : ''}` })),
    });
  }
  const sessions = list('session').filter((s) => s.day <= today).sort((a, b) => (a.start_datetime < b.start_datetime ? 1 : -1));
  if (sessions.length) {
    out.bodyLast.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Sessions', alert: false },
      title: `${sessions.length} in the last 90 days`,
      rows: sessions.slice(0, 6).map((s) => {
        const secs = secsBetween(s.start_datetime, s.end_datetime);
        const hr = avg((s.heart_rate?.items ?? []).filter((v) => num(v) && v > 0));
        return { k: SESSION_WORD[s.type] ?? cap(String(s.type)), v: secs >= 60 ? durText(secs) : `${Math.round(secs)} s`, note: `${dateLabel(s.day)} ${hm(s.start_datetime)}${s.mood ? `, felt ${s.mood}` : ''}${num(hr) ? `, average ${Math.round(hr)} bpm` : ''}` };
      }),
    });
  }

  const ringRaw = list('ring_configuration').slice(-1)[0];
  const batt = list('battery').filter((b) => num(b.level));
  if (ringRaw || meta.battery) {
    const lastCharge = [...batt].reverse().find((b) => b.charging || b.in_charger);
    const rows = [];
    if (meta.battery) rows.push({ k: 'Battery', v: `${meta.battery.level}%`, bar: meta.battery.level, status: meta.battery.level <= 15 && !meta.battery.charging ? 'off' : null, note: meta.battery.charging ? 'Charging now' : lastCharge ? `Last on the charger ${dateLabel(localOf(Date.parse(lastCharge.timestamp), offsetMin).day)}` : 'Not charged in the last week' });
    if (ringRaw?.hardware_type) rows.push({ k: 'Ring', v: RING_WORD[ringRaw.hardware_type] ?? ringRaw.hardware_type, note: [ringRaw.color ? cap(ringRaw.color.replace(/_/g, ' ')) : null, num(ringRaw.size) ? `size ${ringRaw.size}` : null].filter(Boolean).join(', ') || null });
    if (ringRaw?.firmware_version) rows.push({ k: 'Firmware', v: ringRaw.firmware_version });
    if (ringRaw?.set_up_at) rows.push({ k: 'Set up', v: shortDate(ringRaw.set_up_at.slice(0, 10)), note: `${dayDiff(today, ringRaw.set_up_at.slice(0, 10))} days of wear` });
    if (meta.fetchedAt) rows.push({ k: meta.mode === 'sample' ? 'Sample built' : 'Read from Oura', v: clock(new Date(Date.parse(meta.fetchedAt) + offsetMin * 60000).toISOString()) ?? '', note: meta.mode === 'sample' ? 'Invented data, not from a ring' : 'Refreshes every five minutes' });
    out.bodyLast.push({
      span: 2,
      kind: 'list',
      chip: { text: 'Ring', alert: false },
      glyph: batt.length > 3 ? { type: 'line', values: batt.slice(-200).map((b) => b.level), mark: 'last', start: '7 days ago', end: 'now', label: 'Battery level over the last week', floor: 0, ceil: 100 } : null,
      rows,
    });
  }

  out.bodyLast.push({
    span: 2,
    kind: 'list',
    chip: { text: 'Only in the Oura app', alert: false },
    title: 'What Oura keeps to itself',
    sub: 'Oura does not put these in its API, so no other app can show them.',
    rows: ONLY_IN_APP.map(([k, note]) => ({ k, note })),
  });
  return out;
}

export const ONLY_IN_APP = [
  ['Symptom radar result', "Oura's own verdict. The radar on Today is this app's estimate from the same signals."],
  ['Daytime stress timeline', 'The 15 minute chart of stressed, engaged, relaxed and restored. Daily totals are shown here.'],
  ['Cumulative stress', 'The weekly low, moderate or high reading and its contributors.'],
  ['Chronotype and body clock', 'The named type. Your usual sleep midpoint is shown under Sleep.'],
  ['Sleep debt and sleep need', "Oura's own figures. Sleep shows an estimate worked out the same way."],
  ['New readiness scores', 'Restorative sleep, time awake, sleep fragmentation, respiratory rate and nighttime breathing as scores.'],
  ['My Health ratings and Health Radar', 'The 90 day health areas and blood pressure signals.'],
  ['Live heart rate', 'A spot reading taken on demand. Recent samples are on Today.'],
  ['Advisor, Meals, Glucose, Experiments, Reports', 'Features that run inside the Oura app.'],
  ['Cycle and pregnancy insights', 'Not shared through the API.'],
  ['Switching rest mode, adding tags', 'The API is read only.'],
];
