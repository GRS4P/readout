// Turns raw Oura API v2 collections into the view model the app renders.
// Pure: no I/O, no clock. Everything the screen says is derived here so it can be tested.

import { num, band, clamp, pad2, MONTHS, median, fmt, thousands, signed, durParts, durText, clock, clockMinutes, minutesToClock, dayDiff, shortDate, dayWord, WEEKDAYS, dateLabel, trail, hrvTone, rhrTone, effTone, hmm, usualOf, versus, usualChip, aim, fitCaption, scaleFor, SCORE, POSITIVE, HOURS, READY_VERDICT, TAG_WORDS, tagWord, mainNight, totalSleep, sampleDown } from './util.mjs';
import { buildMore, radarAt } from './more.mjs';

export function buildSummary(raw, { today, mode = 'live', fetchedAt = null } = {}) {
  const list = (k) => (Array.isArray(raw[k]) ? raw[k] : []);
  const mapByDay = (k) => new Map(list(k).map((d) => [d.day, d]));

  const readiness = mapByDay('daily_readiness');
  const dsleep = mapByDay('daily_sleep');
  const activity = mapByDay('daily_activity');
  const spo2 = mapByDay('daily_spo2');
  const stress = mapByDay('daily_stress');
  const resilience = mapByDay('daily_resilience');
  const cvAge = mapByDay('daily_cardiovascular_age');

  const sleepByDay = new Map();
  for (const p of list('sleep')) {
    if (!sleepByDay.has(p.day)) sleepByDay.set(p.day, []);
    sleepByDay.get(p.day).push(p);
  }

  // Night-based days: every day that has a score or a main night, oldest first.
  const nightDays = [...new Set([...readiness.keys(), ...dsleep.keys(), ...sleepByDay.keys()])]
    .filter((d) => d <= today)
    .sort();
  const scored = nightDays.filter((d) => num(readiness.get(d)?.score) || num(dsleep.get(d)?.score));
  const day = scored[scored.length - 1] ?? nightDays[nightDays.length - 1] ?? null;

  const errors = raw.errors ?? {};
  const meta = {
    mode,
    today,
    day,
    fetchedAt,
    nights: scored.length,
    stale: day ? day !== today : true,
    errors,
    battery: null,
    restMode: null,
    ring: null,
  };

  const bat = raw.battery_latest;
  if (bat && num(bat.level)) meta.battery = { level: bat.level, charging: !!(bat.charging || bat.in_charger), at: bat.timestamp };
  const ring = list('ring_configuration').slice(-1)[0];
  if (ring) meta.ring = { hardware: ring.hardware_type, firmware: ring.firmware_version, setUp: ring.set_up_at?.slice(0, 10) ?? null };

  const openRest = list('rest_mode_period').filter((r) => !r.end_day && r.start_day <= today).slice(-1)[0];
  if (openRest) {
    const tags = [...new Set((openRest.episodes ?? []).flatMap((e) => e.tags ?? []))].map(tagWord);
    meta.restMode = { since: openRest.start_day, at: clock(openRest.start_time), tags };
  }

  if (!day) {
    return { meta, tabs: null, empty: 'No nights yet. Open the Oura app so the ring can sync, then reload.' };
  }

  const idx = nightDays.indexOf(day);
  const nights = nightDays.map((d) => mainNight(sleepByDay.get(d) ?? []));
  const S = {
    readiness: nightDays.map((d) => readiness.get(d)?.score ?? null),
    sleep: nightDays.map((d) => dsleep.get(d)?.score ?? null),
    temp: nightDays.map((d) => readiness.get(d)?.temperature_deviation ?? null),
    hrv: nights.map((n) => n?.average_hrv ?? null),
    rhr: nights.map((n) => n?.lowest_heart_rate ?? null),
    breath: nights.map((n) => n?.average_breath ?? null),
    total: nightDays.map((d) => totalSleep(sleepByDay.get(d) ?? []) || null),
    deep: nights.map((n) => n?.deep_sleep_duration ?? null),
    rem: nights.map((n) => n?.rem_sleep_duration ?? null),
    eff: nights.map((n) => n?.efficiency ?? null),
    restless: nights.map((n) => n?.restless_periods ?? null),
    spo2: nightDays.map((d) => spo2.get(d)?.spo2_percentage?.average ?? null),
    bdi: nightDays.map((d) => spo2.get(d)?.breathing_disturbance_index ?? null),
  };
  const at = (k) => S[k][idx];
  const usual = (k, min) => usualOf(S[k], idx, min);
  const recent = (k, n = 14) => S[k].slice(Math.max(0, idx - n + 1), idx + 1);
  const window30 = (k) => S[k].slice(Math.max(0, idx - 30), idx + 1);

  const R = readiness.get(day) ?? null;
  const DS = dsleep.get(day) ?? null;
  const night = nights[idx];
  const when = dayWord(day, today);
  const stamp = meta.stale ? `, ${when}` : '';

  // ---------- Sleep facts ----------
  const bedStart = night ? clock(night.bedtime_start) : null;
  const bedEnd = night ? clock(night.bedtime_end) : null;
  let midpoint = null; // minutes after midnight, may exceed 1440 only transiently
  if (night) {
    const a = Date.parse(night.bedtime_start);
    const b = Date.parse(night.bedtime_end);
    const startMin = clockMinutes(night.bedtime_start);
    midpoint = (startMin + (b - a) / 120000) % 1440;
  }
  // Minutes relative to midnight in the range -360..+720, so 22:30 reads as -90.
  const relMidnight = (m) => (m > 1080 ? m - 1440 : m);

  const sc = DS?.contributors ?? {};
  const sleepLow = Object.entries(sc)
    .filter(([, v]) => num(v))
    .sort((a, b) => a[1] - b[1])[0];

  function sleepStory() {
    if (!night && !DS) return ['No sleep recorded', 'The ring has not synced a night yet. Open the Oura app.'];
    const total = at('total');
    const uTotal = usual('total');
    if (!sleepLow || sleepLow[1] >= 85) return ['A solid night', 'Every part of last night scored 85 or better.'];
    const [key, val] = sleepLow;
    const tail = val >= 70 ? ' It is the weakest part of a good night.' : '';
    switch (key) {
      case 'timing': {
        if (!num(midpoint)) return ['Sleep timing was off', `Oura scored sleep timing ${val}.`];
        const rel = relMidnight(midpoint);
        // A midpoint inside the window can still score low, so only name a direction when there is one.
        if (rel >= 0 && rel <= 180) return ['Sleep timing was off', `Bed at ${bedStart} put your sleep midpoint at ${minutesToClock(midpoint)}. Oura scored timing ${val}.`];
        return [
          rel > 180 ? 'Lights out came late' : 'Sleep came early',
          `Bed at ${bedStart} put your sleep midpoint at ${minutesToClock(midpoint)}. Aim for 00:00 to 03:00.`,
        ];
      }
      case 'total_sleep':
        return [
          num(uTotal) && num(total) && total >= uTotal ? 'Sleep total scored lowest' : 'A short night',
          num(uTotal) && num(total)
            ? `${durText(total)} asleep, ${durText(Math.abs(total - uTotal))} ${total < uTotal ? 'under' : 'over'} your usual ${durText(uTotal)}.`
            : `${durText(total ?? 0)} asleep.${tail}`,
        ];
      case 'efficiency':
        return ['Broken sleep', `Asleep ${night?.efficiency ?? '?'}% of ${durText(night?.time_in_bed ?? 0)} in bed, awake ${durText(night?.awake_time ?? 0)}.`];
      case 'restfulness':
        return ['A restless night', `${night?.restless_periods ?? 'Many'} restless periods and ${durText(night?.awake_time ?? 0)} awake.${tail}`];
      case 'rem_sleep':
        return ['Light on REM', `${durText(night?.rem_sleep_duration ?? 0)} of REM. About 1h 30m is the mark.${tail}`];
      case 'deep_sleep':
        return ['Light on deep sleep', `${durText(night?.deep_sleep_duration ?? 0)} of deep sleep. 1h to 1h 30m is typical.${tail}`];
      case 'latency': {
        const l = Math.round((night?.latency ?? 0) / 60);
        return [l < 5 ? 'Out in minutes' : 'Slow to fall asleep', `${l} min to fall asleep. 15 to 20 is the ideal.${tail}`];
      }
      default:
        return ['Last night', `Sleep score ${DS?.score ?? '?'}.`];
    }
  }

  // ---------- Readiness cause ----------
  const rc = R?.contributors ?? {};
  const readyLow = Object.entries(rc)
    .filter(([, v]) => num(v))
    .sort((a, b) => a[1] - b[1])[0];
  const mainCause = readyLow && readyLow[1] < 80 ? readyLow[0] : null;

  function causeSentence() {
    if (!R) return 'No readiness score for this night yet.';
    if (!mainCause) return 'Nothing is holding you back: every contributor is 80 or above.';
    const v = readyLow[1];
    switch (mainCause) {
      case 'previous_night': {
        if (sleepLow?.[0] === 'timing' && bedStart) return `A ${bedStart} bedtime dragged sleep timing to ${sleepLow[1]}.`;
        if (sleepLow?.[0] === 'total_sleep' && num(at('total'))) return `Only ${durText(at('total'))} of sleep last night.`;
        if (sleepLow?.[0] === 'restfulness') return `A restless night: ${night?.restless_periods ?? 'many'} restless periods.`;
        if (sleepLow?.[0] === 'efficiency') return `You were awake for ${durText(night?.awake_time ?? 0)} of the night.`;
        if (sleepLow?.[0] === 'rem_sleep') return `REM sleep ran short at ${durText(night?.rem_sleep_duration ?? 0)}.`;
        if (sleepLow?.[0] === 'deep_sleep') return `Deep sleep ran short at ${durText(night?.deep_sleep_duration ?? 0)}.`;
        return `Last night's sleep scored ${DS?.score ?? v}.`;
      }
      case 'resting_heart_rate':
        return num(at('rhr')) && num(usual('rhr'))
          ? `Resting heart rate ${at('rhr')} bpm, against a usual ${fmt(usual('rhr'))}.`
          : 'Resting heart rate was off your baseline.';
      case 'hrv_balance':
        return num(at('hrv')) && num(usual('hrv'))
          ? `HRV is trending under baseline: ${at('hrv')} ms against a usual ${fmt(usual('hrv'))}.`
          : 'HRV is trending under your baseline.';
      case 'body_temperature':
        return `Skin temperature ran ${signed(R.temperature_deviation ?? 0)} °C off baseline.`;
      case 'recovery_index':
        return recovery ? `Your heart rate bottomed out late, at ${recovery.lowAt}.` : 'Your heart rate settled late in the night.';
      case 'sleep_balance':
        return 'Two weeks of short sleep are adding up.';
      case 'sleep_regularity':
        return 'Bedtimes and wake times have been drifting.';
      case 'previous_day_activity':
        return "Yesterday's activity was well off your normal load.";
      case 'activity_balance':
        return 'Two weeks of activity are out of balance with your baseline.';
      default:
        return `Lowest contributor: ${mainCause.replace(/_/g, ' ')} at ${v}.`;
    }
  }

  // Time asleep after the night's lowest heart rate, the raw quantity behind Oura's recovery index.
  // Oura's own contributor score decides the chip; this app only reports the time.
  function recoveryOf(n) {
    const items = n?.heart_rate?.items;
    if (!items?.length) return null;
    let minI = -1;
    for (let i = 0; i < items.length; i++) if (num(items[i]) && items[i] > 0 && (minI < 0 || items[i] < items[minI])) minI = i;
    if (minI < 0) return null;
    const interval = n.heart_rate.interval || 300;
    const t0 = n.heart_rate.timestamp ?? n.bedtime_start;
    const after = Math.max(0, (Date.parse(n.bedtime_end) - Date.parse(t0)) / 1000 - minI * interval);
    return { lowAt: minutesToClock(clockMinutes(t0) + (minI * interval) / 60), after, low: items[minI] };
  }
  const recovery = recoveryOf(night);
  const afterLow = nights.map((n) => {
    const r = recoveryOf(n);
    return r ? r.after / 3600 : null;
  });
  const contribChip = (score, lowWord = 'Low') =>
    !num(score) ? { text: 'New', alert: false } : score >= 85 ? { text: 'Strong', alert: false, rated: true } : score >= 70 ? { text: 'Good', alert: false, rated: true } : { text: lowWord, alert: true };

  // ---------- TODAY ----------
  const readyHero = [];
  if (num(R?.score)) {
    const u = usual('readiness');
    readyHero.push({
      label: `Readiness${stamp}`,
      readout: String(R.score),
      sub: versus(R.score, u),
      tone: band(R.score),
      scale: scaleFor(window30('readiness'), R.score, u, 1, SCORE),
      name: 'Readiness',
      history: trail(nightDays, idx, (j) => ({ v: S.readiness[j], readout: String(S.readiness[j]), sub: versus(S.readiness[j], usualOf(S.readiness, j)), tone: band(S.readiness[j]) })),
    });
  }
  if (num(at('hrv'))) {
    const u = usual('hrv');
    const pct = num(u) ? (at('hrv') - u) / u : 0;
    readyHero.push({
      label: `Overnight HRV${stamp}`,
      readout: String(Math.round(at('hrv'))),
      sub: versus(at('hrv'), u, { unit: 'ms' }),
      tone: pct >= 0.05 ? 'optimal' : pct >= -0.05 ? 'good' : pct >= -0.15 ? 'fair' : 'low',
      scale: scaleFor(window30('hrv'), at('hrv'), u, 1, POSITIVE),
      name: 'Overnight HRV',
      history: trail(nightDays, idx, (j) => ({ v: S.hrv[j], readout: String(Math.round(S.hrv[j])), sub: versus(S.hrv[j], usualOf(S.hrv, j), { unit: 'ms' }), tone: hrvTone(S.hrv[j], usualOf(S.hrv, j)) })),
    });
  }
  if (num(at('rhr'))) {
    const u = usual('rhr');
    const d = num(u) ? at('rhr') - u : 0;
    readyHero.push({
      label: `Resting heart rate${stamp}`,
      readout: String(at('rhr')),
      sub: versus(at('rhr'), u, { unit: 'bpm' }),
      tone: d <= -1 ? 'optimal' : d <= 2 ? 'good' : d <= 4 ? 'fair' : 'low',
      scale: scaleFor(window30('rhr'), at('rhr'), u, 1, POSITIVE),
      name: 'Resting heart rate',
      history: trail(nightDays, idx, (j) => ({ v: S.rhr[j], readout: String(S.rhr[j]), sub: versus(S.rhr[j], usualOf(S.rhr, j), { unit: 'bpm' }), tone: rhrTone(S.rhr[j], usualOf(S.rhr, j)) })),
    });
  }

  let todayHeadline = READY_VERDICT[band(R?.score)] ?? 'No score yet';
  let todaySub = causeSentence();
  if (meta.restMode) {
    todayHeadline = 'Rest today';
    const tag = meta.restMode.tags.length ? `, tagged ${meta.restMode.tags.join(' and ')}` : '';
    const since = meta.restMode.since === today ? `since ${meta.restMode.at ?? 'this morning'}` : `since ${shortDate(meta.restMode.since)}`;
    todaySub = `Rest mode is on ${since}${tag}. ${causeSentence()}`;
  } else {
    // The symptom radar outranks the score: a good readiness is no reason to train through signs of illness.
    // Major signs read as rest; minor signs cap the verdict at an easy day.
    const radar = night ? radarAt(S, idx) : { level: null, rows: [] };
    if (radar.level === 'major' || radar.level === 'minor') {
      const off = radar.rows.filter((r) => r.state).length;
      if (radar.level === 'major') todayHeadline = READY_VERDICT.low;
      else if (['optimal', 'good'].includes(band(R?.score))) todayHeadline = READY_VERDICT.fair;
      todaySub = `Symptom radar: ${off} of ${radar.rows.length} signals ${off === 1 ? 'is' : 'are'} off your baseline.`;
    }
  }

  const readyCards = [];
  if (night) {
    readyCards.push({
      chip: mainCause === 'previous_night' ? { text: 'Main cause', alert: true } : usualChip(at('total'), usual('total'), { tol: 20 * 60, worse: 'low' }),
      glyph: { type: 'hypno', stages: night.sleep_phase_5_min ?? '' },
      caption: `Sleep, deep ${durText(night.deep_sleep_duration ?? 0)}`,
      value: durParts(at('total') ?? night.total_sleep_duration ?? 0),
    });
  }
  if (num(at('hrv'))) {
    const u = usual('hrv');
    readyCards.push({
      chip: mainCause === 'hrv_balance' ? { text: 'Main cause', alert: true } : usualChip(at('hrv'), u, { tol: num(u) ? u * 0.05 : 5, worse: 'low' }),
      glyph: { type: 'dots', values: recent('hrv'), usual: u },
      caption: num(u) ? `HRV, usual ${fmt(u)}` : 'HRV overnight',
      value: [{ t: String(Math.round(at('hrv'))), u: 'ms' }],
    });
  }
  if (num(at('rhr'))) {
    const u = usual('rhr');
    readyCards.push({
      chip: mainCause === 'resting_heart_rate' ? { text: 'Main cause', alert: true } : usualChip(at('rhr'), u, { tol: 1, worse: 'high' }),
      glyph: { type: 'curve', values: sampleDown(night?.heart_rate?.items, 24).values },
      caption: num(u) ? `Resting HR, usual ${fmt(u)}` : 'Resting HR',
      value: [{ t: String(at('rhr')), u: 'bpm' }],
    });
  }
  if (num(R?.temperature_deviation)) {
    const t = R.temperature_deviation;
    readyCards.push({
      chip: mainCause === 'body_temperature' ? { text: 'Main cause', alert: true } : aim('Aim near 0.0', Math.abs(t) >= 0.4),
      glyph: { type: 'range', min: -1, max: 1, lo: -0.3, hi: 0.3, value: t },
      caption: 'Skin temp vs baseline',
      value: [{ t: signed(t), u: '°C' }],
    });
  }
  if (recovery) {
    readyCards.push({
      chip: mainCause === 'recovery_index' ? { text: 'Main cause', alert: true } : contribChip(rc.recovery_index, 'Late low'),
      glyph: { type: 'dots', values: afterLow.slice(Math.max(0, idx - 13), idx + 1), usual: usualOf(afterLow, idx) },
      caption: `Asleep after ${recovery.lowAt} low`,
      value: durParts(recovery.after),
    });
  }
  if (num(at('breath'))) {
    const u = usual('breath');
    readyCards.push({
      chip: usualChip(at('breath'), u, { tol: 0.5, worse: 'both' }),
      glyph: { type: 'dots', values: recent('breath'), usual: u },
      caption: num(u) ? `Breathing, usual ${fmt(u, 1)}` : 'Breathing rate',
      value: [{ t: fmt(at('breath'), 1), u: '/min' }],
    });
  }

  // ---------- SLEEP ----------
  const sleepHero = [];
  if (num(DS?.score)) {
    const u = usual('sleep');
    sleepHero.push({ label: `Sleep score${stamp}`, readout: String(DS.score), sub: versus(DS.score, u), tone: band(DS.score), scale: scaleFor(window30('sleep'), DS.score, u, 1, SCORE),
      name: 'Sleep score',
      history: trail(nightDays, idx, (j) => ({ v: S.sleep[j], readout: String(S.sleep[j]), sub: versus(S.sleep[j], usualOf(S.sleep, j)), tone: band(S.sleep[j]) })),
    });
  }
  if (num(at('total'))) {
    const u = usual('total');
    const hrs = (s) => s / 3600;
    const m = Math.round(at('total') / 60);
    const diff = num(u) ? Math.round((at('total') - u) / 60) : null;
    sleepHero.push({
      label: `Time asleep${stamp}`,
      readout: `${Math.floor(m / 60)}:${pad2(m % 60)}`,
      sub: diff == null ? 'Still learning your usual' : diff === 0 ? `Right on your usual ${durText(u)}` : `${Math.abs(diff)} min ${diff < 0 ? 'under' : 'over'} your usual ${durText(u)}`,
      tone: band(sc.total_sleep) ?? 'good',
      scale: scaleFor(window30('total').map((v) => (num(v) ? hrs(v) : null)), hrs(at('total')), num(u) ? hrs(u) : null, 0.1, HOURS),
      name: 'Time asleep',
      history: trail(nightDays, idx, (j) => {
        const v = S.total[j];
        if (!num(v)) return null;
        const uj = usualOf(S.total, j);
        const d = num(uj) ? Math.round((v - uj) / 60) : null;
        return {
          v,
          readout: hmm(v),
          sub: d == null ? 'Still learning your usual' : d === 0 ? `Right on your usual ${durText(uj)}` : `${Math.abs(d)} min ${d < 0 ? 'under' : 'over'} your usual ${durText(uj)}`,
          tone: band(dsleep.get(nightDays[j])?.contributors?.total_sleep) ?? 'good',
        };
      }),
    });
  }
  if (num(at('eff'))) {
    const u = usual('eff');
    sleepHero.push({
      label: `Sleep efficiency${stamp}`,
      readout: String(at('eff')),
      sub: `Percent asleep of ${durText(night.time_in_bed)} in bed`,
      tone: at('eff') >= 85 ? 'optimal' : at('eff') >= 78 ? 'good' : at('eff') >= 70 ? 'fair' : 'low',
      scale: scaleFor(window30('eff'), at('eff'), u, 1, SCORE),
      name: 'Sleep efficiency',
      history: trail(nightDays, idx, (j) => ({ v: S.eff[j], readout: String(S.eff[j]), sub: `Percent asleep of ${durText(nights[j]?.time_in_bed ?? 0)} in bed`, tone: effTone(S.eff[j] ?? 0) })),
    });
  }
  const [sleepHeadline, sleepSub] = sleepStory();
  const sleepCards = [];
  if (night) {
    const share = (s) => (night.total_sleep_duration ? Math.round((100 * (s ?? 0)) / night.total_sleep_duration) : 0);
    sleepCards.push({
      span: 2,
      chip: { text: `${bedStart} to ${bedEnd}`, alert: false },
      glyph: { type: 'night', stages: night.sleep_phase_5_min ?? '', start: bedStart, end: bedEnd },
      caption: `Asleep, of ${durText(night.time_in_bed)} in bed`,
      value: durParts(night.total_sleep_duration ?? 0),
      legend: ['Awake', 'REM', 'Light', 'Deep'],
    });
    sleepCards.push({
      chip: contribChip(sc.deep_sleep),
      glyph: { type: 'dots', values: recent('deep'), usual: usual('deep') },
      caption: `Deep, ${share(night.deep_sleep_duration)}% of sleep`,
      value: durParts(night.deep_sleep_duration ?? 0),
    });
    sleepCards.push({
      chip: contribChip(sc.rem_sleep),
      glyph: { type: 'dots', values: recent('rem'), usual: usual('rem') },
      caption: `REM, ${share(night.rem_sleep_duration)}% of sleep`,
      value: durParts(night.rem_sleep_duration ?? 0),
    });
    if (num(midpoint)) {
      const rel = relMidnight(midpoint) / 60;
      sleepCards.push({
        chip: aim('Aim 00:00 to 03:00', rel < -0.5 || rel > 3.5),
        glyph: { type: 'range', min: -2, max: 7, lo: 0, hi: 3, value: rel },
        caption: 'Sleep midpoint',
        value: [{ t: minutesToClock(midpoint), u: '' }],
      });
    }
    if (num(night.latency)) {
      const l = night.latency / 60;
      sleepCards.push({
        chip: aim('Aim 15 to 20', l > 30 || l < 3),
        glyph: { type: 'range', min: 0, max: 40, lo: 15, hi: 20, value: l },
        caption: 'Time to fall asleep',
        value: [{ t: String(Math.round(l)), u: 'min' }],
      });
    }
    if (num(night.efficiency)) {
      sleepCards.push({
        chip: aim('Aim 85% asleep', night.efficiency < 75),
        glyph: { type: 'range', min: 60, max: 100, lo: 85, hi: 100, value: night.efficiency },
        caption: `Awake, ${night.efficiency}% efficient`,
        value: durParts(night.awake_time ?? 0),
      });
    }
    if (num(night.restless_periods)) {
      const u = usual('restless');
      sleepCards.push({
        chip: usualChip(night.restless_periods, u, { tol: num(u) ? u * 0.1 : 20, worse: 'high' }),
        glyph: { type: 'dots', values: recent('restless'), usual: u },
        caption: num(u) ? `Restless, usual ${fmt(u)}` : 'Restless periods',
        value: [{ t: String(night.restless_periods), u: '' }],
      });
    }
  }
  const advice = list('sleep_time').filter((s) => s.recommendation).slice(-1)[0];
  if (advice) {
    const words = {
      earlier_bedtime: 'Earlier bed',
      later_bedtime: 'Later bed',
      earlier_wake_up_time: 'Earlier rise',
      later_wake_up_time: 'Later rise',
      improve_efficiency: 'Tighten up',
      follow_optimal_bedtime: 'Hold steady',
    };
    const ob = advice.optimal_bedtime;
    sleepCards.push({
      chip: { text: "Oura's advice", alert: false },
      glyph: { type: 'week', days: nightDays.slice(Math.max(0, idx - 6), idx + 1).map((d) => {
        const n = mainNight(sleepByDay.get(d) ?? []);
        const m = n ? relMidnight(clockMinutes(n.bedtime_start)) : null;
        return m != null && m <= 0;
      }), label: 'in bed by midnight' },
      caption: ob && Math.abs(ob.start_offset) > 600 ? `Bedtime from ${minutesToClock(ob.start_offset / 60)}` : `Bedtime advice, ${shortDate(advice.day)}`,
      value: [{ t: words[advice.recommendation] ?? advice.recommendation.replace(/_/g, ' '), word: true }],
    });
  }

  // ---------- MOVE ----------
  const actDays = [...activity.keys()].filter((d) => d <= today).sort();
  const actDay = actDays[actDays.length - 1] ?? null;
  const A = actDay ? activity.get(actDay) : null;
  const aIdx = actDays.length - 1;
  const aSeries = (f) => actDays.map((d) => f(activity.get(d)));
  // Today's document is partial until 04:00 tomorrow, so "usual" only looks at completed days.
  const usualAct = (f) => usualOf(aSeries(f), aIdx);
  const actWhen = actDay ? dayWord(actDay, today) : '';
  const actStamp = actDay && actDay !== today ? `, ${actWhen}` : '';
  const partial = actDay === today;

  const moveHero = [];
  const moveCards = [];
  let moveHeadline = 'No activity yet';
  let moveSub = 'Activity appears once the ring syncs.';
  if (A) {
    const uSteps = usualAct((a) => a.steps);
    const stepSeries = aSeries((a) => a.steps);
    moveHero.push({
      label: partial ? 'Steps so far today' : `Steps${actStamp}`,
      readout: String(A.steps ?? 0),
      sub: num(uSteps) ? `A usual full day is ${thousands(uSteps)}` : 'Still learning your usual',
      tone: !num(uSteps) ? 'good' : A.steps >= uSteps ? 'optimal' : A.steps >= uSteps * 0.6 ? 'good' : partial ? 'calm' : 'fair',
      scale: scaleFor(aSeries((a) => a.steps).slice(-31), A.steps, uSteps, 100, POSITIVE),
      name: 'Steps',
      history: trail(actDays, aIdx, (j) => {
        const v = activity.get(actDays[j]).steps;
        if (!num(v)) return null;
        const uj = usualOf(stepSeries, j);
        const d = num(uj) ? Math.round(v - uj) : null;
        return {
          v,
          readout: String(v),
          sub: d == null ? 'Still learning your usual' : `${thousands(Math.abs(d))} ${d < 0 ? 'below' : 'above'} your usual ${thousands(uj)}`,
          tone: !num(uj) ? 'good' : v >= uj ? 'optimal' : v >= uj * 0.6 ? 'good' : 'fair',
        };
      }),
    });
    if (num(A.active_calories)) {
      const tgt = A.target_calories;
      const left = num(tgt) ? tgt - A.active_calories : null;
      moveHero.push({
        label: partial ? 'Active kcal so far' : `Active kcal${actStamp}`,
        readout: String(A.active_calories),
        sub: left == null ? 'Burned by moving' : left > 0 ? `${thousands(left)} to go, of ${thousands(tgt)} kcal` : `${thousands(-left)} over your ${thousands(tgt)} kcal target`,
        tone: left == null ? 'good' : left <= 0 ? 'optimal' : A.active_calories >= tgt * 0.5 ? 'good' : partial ? 'calm' : 'fair',
        scale: scaleFor(aSeries((a) => a.active_calories).slice(-31).concat(num(tgt) ? [tgt] : []), A.active_calories, usualAct((a) => a.active_calories), 10, POSITIVE),
        name: 'Active kcal',
        history: trail(actDays, aIdx, (j) => {
          const a = activity.get(actDays[j]);
          const v = a.active_calories;
          if (!num(v)) return null;
          const t = a.target_calories;
          const l = num(t) ? t - v : null;
          return {
            v,
            readout: String(v),
            sub: l == null ? 'Burned by moving' : l > 0 ? `${thousands(l)} short of a ${thousands(t)} kcal target` : `${thousands(-l)} over a ${thousands(t)} kcal target`,
            tone: l == null ? 'good' : l <= 0 ? 'optimal' : v >= t * 0.5 ? 'good' : 'fair',
          };
        }),
      });
    }
    if (num(A.score)) {
      const u = usualAct((a) => a.score);
      const scoreSeries = aSeries((a) => a.score);
      moveHero.push({ label: `Activity score${actStamp}`, readout: String(A.score), sub: versus(A.score, u), tone: band(A.score), scale: scaleFor(aSeries((a) => a.score).slice(-31), A.score, u, 1, SCORE),
        name: 'Activity score',
        history: trail(actDays, aIdx, (j) => { const v = activity.get(actDays[j]).score; return { v, readout: String(v), sub: versus(v, usualOf(scoreSeries, j)), tone: band(v) }; }),
      });
    }

    const km = (m) => (m / 1000).toFixed(1);
    const covered = A.equivalent_walking_distance;
    if (meta.restMode) {
      moveHeadline = 'Goals are paused';
      moveSub = `Rest mode is on. ${thousands(A.steps ?? 0)} steps and ${km(covered ?? 0)} km walking-equivalent ${partial ? 'so far' : actWhen}.`;
    } else if (num(A.meters_to_target) && A.meters_to_target > 0) {
      moveHeadline = `${km(A.meters_to_target)} km to go`;
      moveSub = `You have covered ${km(covered ?? 0)} of a ${km(A.target_meters ?? 0)} km walking-equivalent target${partial ? '' : ` ${actWhen}`}.`;
    } else if (num(A.meters_to_target)) {
      moveHeadline = 'Target met';
      moveSub = `${km(covered ?? 0)} km walking-equivalent against a ${km(A.target_meters ?? 0)} km target.`;
    } else {
      moveHeadline = `${thousands(A.steps ?? 0)} steps`;
      moveSub = partial ? 'The day is still open.' : `Recorded ${actWhen}.`;
    }

    const moving = (A.low_activity_time ?? 0) + (A.medium_activity_time ?? 0) + (A.high_activity_time ?? 0);
    moveCards.push({
      span: 2,
      chip: { text: partial ? 'Since 04:00' : '04:00 to 04:00', alert: false },
      glyph: { type: 'strip', classes: A.class_5_min ?? '' },
      caption: `Moving. Low ${durText(A.low_activity_time ?? 0)}, medium ${durText(A.medium_activity_time ?? 0)}, high ${durText(A.high_activity_time ?? 0)}`,
      value: durParts(moving),
    });
    if (num(A.sedentary_time)) {
      const h = A.sedentary_time / 3600;
      moveCards.push({
        chip: aim('Aim under 8h', h > 10),
        glyph: { type: 'range', min: 0, max: 16, lo: 0, hi: 8, value: h },
        caption: 'Sitting or still',
        value: durParts(A.sedentary_time),
      });
    }
    const last7 = actDays.slice(-7).map((d) => activity.get(d));
    const volume = last7.reduce((s, a) => s + (a.medium_activity_met_minutes ?? 0) + (a.high_activity_met_minutes ?? 0), 0);
    moveCards.push({
      chip: aim('Aim 750 to 2,000', volume < 750),
      glyph: { type: 'range', min: 0, max: 2500, lo: 750, hi: 2000, value: volume },
      caption: 'Training load, 7 days',
      value: [{ t: thousands(volume), u: 'MET min' }],
    });
    if (num(A.total_calories)) {
      const u = usualAct((a) => a.total_calories);
      moveCards.push({
        chip: partial ? { text: 'So far', alert: false } : usualChip(A.total_calories, u, { tol: 150, worse: 'none' }),
        glyph: { type: 'dots', values: aSeries((a) => a.total_calories).slice(-14), usual: u },
        caption: num(u) ? `Burn, usual ${thousands(u)}` : 'Total burn',
        value: [{ t: thousands(A.total_calories), u: 'kcal' }],
      });
    }
    if (num(A.inactivity_alerts)) {
      moveCards.push({
        chip: aim('Aim 0', A.inactivity_alerts >= 3),
        glyph: { type: 'count', n: A.inactivity_alerts, of: 8 },
        caption: 'Sat 50 min or longer',
        value: [{ t: String(A.inactivity_alerts), u: A.inactivity_alerts === 1 ? 'alert' : 'alerts' }],
      });
    }
  }
  const workouts = list('workout').filter((w) => w.day <= today).sort((a, b) => (a.start_datetime < b.start_datetime ? -1 : 1));
  const lastW = workouts[workouts.length - 1];
  if (lastW) {
    const secs = (Date.parse(lastW.end_datetime) - Date.parse(lastW.start_datetime)) / 1000;
    const week = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10);
      week.push(workouts.some((w) => w.day === d));
    }
    const name = (lastW.label || lastW.activity || 'workout').replace(/_/g, ' ');
    moveCards.push({
      chip: { text: lastW.intensity ? lastW.intensity[0].toUpperCase() + lastW.intensity.slice(1) : 'Workout', alert: lastW.intensity === 'hard' },
      glyph: { type: 'week', days: week, label: 'days trained this week' },
      caption: fitCaption(`${name[0].toUpperCase() + name.slice(1)}, ${dayWord(lastW.day, today)}`, name[0].toUpperCase() + name.slice(1)),
      value: durParts(secs),
    });
  }

  // ---------- BODY ----------
  const bodyHero = [];
  const bodyCards = [];
  const spo2Days = nightDays.filter((d) => num(spo2.get(d)?.spo2_percentage?.average));
  const spo2Day = spo2Days[spo2Days.length - 1];
  if (spo2Day) {
    const v = spo2.get(spo2Day).spo2_percentage.average;
    const i = nightDays.indexOf(spo2Day);
    const u = usualOf(S.spo2, i);
    bodyHero.push({
      label: `Blood oxygen${spo2Day !== today ? `, ${dayWord(spo2Day, today)}` : ''}`,
      readout: v.toFixed(1),
      sub: v >= 95 ? 'Percent overnight. 95 to 100 is normal' : 'Percent overnight, under the usual 95 to 100',
      tone: v >= 95 ? 'calm' : v >= 93 ? 'fair' : 'low',
      scale: scaleFor(S.spo2.slice(Math.max(0, i - 30), i + 1), v, u, 0.1, { ...SCORE, label: (x) => `${x}%` }),
      name: 'Blood oxygen',
      history: trail(nightDays, i, (j) => {
        const x = S.spo2[j];
        if (!num(x)) return null;
        return { v: x, readout: x.toFixed(1), sub: x >= 95 ? 'Percent overnight. 95 to 100 is normal' : 'Percent overnight, under the usual 95 to 100', tone: x >= 95 ? 'calm' : x >= 93 ? 'fair' : 'low' };
      }),
    });
  }
  if (num(R?.temperature_deviation)) {
    const t = R.temperature_deviation;
    const a = Math.abs(t);
    const hist = window30('temp');
    const peak = hist.filter(num).every((x) => x <= t) && hist.filter(num).length > 5 && t >= 0.3;
    bodyHero.push({
      label: `Skin temperature${stamp}`,
      readout: signed(t),
      sub: peak ? `°C over baseline, your highest in ${hist.filter(num).length} nights` : `°C ${t >= 0 ? 'over' : 'under'} your baseline`,
      tone: a < 0.3 ? 'calm' : a < 0.5 ? 'fair' : 'low',
      scale: scaleFor(hist, t, 0, 0.02, { label: (v) => signed(v, 1) }),
      name: 'Skin temperature',
      history: trail(nightDays, idx, (j) => {
        const x = S.temp[j];
        if (!num(x)) return null;
        const ax = Math.abs(x);
        return { v: x, readout: signed(x), sub: `°C ${x >= 0 ? 'over' : 'under'} your baseline`, tone: ax < 0.3 ? 'calm' : ax < 0.5 ? 'fair' : 'low' };
      }),
    });
  }
  const stressDays = [...stress.keys()].filter((d) => d <= today).sort();
  const stDay = stressDays[stressDays.length - 1];
  const ST = stDay ? stress.get(stDay) : null;
  if (ST && num(ST.stress_high)) {
    const m = Math.round(ST.stress_high / 60);
    const sIdx = stressDays.length - 1;
    const sSeries = stressDays.map((d) => (num(stress.get(d).stress_high) ? stress.get(d).stress_high / 3600 : null));
    const u = usualOf(sSeries, sIdx);
    bodyHero.push({
      label: stDay === today ? 'High stress so far today' : `High stress, ${dayWord(stDay, today)}`,
      readout: `${Math.floor(m / 60)}:${pad2(m % 60)}`,
      sub: `Hours and minutes. ${durText(ST.recovery_high ?? 0)} spent restored`,
      tone: ST.day_summary === 'stressful' ? 'fair' : ST.day_summary === 'restored' ? 'optimal' : 'calm',
      scale: scaleFor(sSeries.slice(-31), ST.stress_high / 3600, u, 0.2, HOURS),
      name: 'High stress',
      history: trail(stressDays, sIdx, (j) => {
        const d = stress.get(stressDays[j]);
        if (!num(d.stress_high)) return null;
        return {
          v: d.stress_high,
          readout: hmm(d.stress_high),
          sub: `Hours and minutes. ${durText(d.recovery_high ?? 0)} spent restored`,
          tone: d.day_summary === 'stressful' ? 'fair' : d.day_summary === 'restored' ? 'optimal' : 'calm',
        };
      }),
    });
  }

  const resDays = [...resilience.keys()].filter((d) => d <= today).sort();
  const RS = resDays.length ? resilience.get(resDays[resDays.length - 1]) : null;
  const LEVELS = ['limited', 'adequate', 'solid', 'strong', 'exceptional'];
  let bodyHeadline = 'Body signals';
  let bodySub = 'Oxygen, temperature and stress from the ring.';
  const tNow = R?.temperature_deviation;
  if (num(tNow) && tNow >= 0.4) {
    bodyHeadline = 'Running warm';
    bodySub = `Skin temperature is ${signed(tNow)} °C off baseline${meta.restMode ? ' and rest mode is on' : ''}. Watch resting heart rate with it.`;
  } else if (RS) {
    const c = RS.contributors ?? {};
    bodyHeadline = `Resilience is ${RS.level}`;
    bodySub = `Two weeks of load against recovery. Sleep recovery ${fmt(c.sleep_recovery ?? 0)}, daytime ${fmt(c.daytime_recovery ?? 0)}, stress load ${fmt(c.stress ?? 0)}.`;
  } else if (num(tNow)) {
    bodyHeadline = Math.abs(tNow) < 0.3 ? 'Steady overnight' : 'Slightly off baseline';
    bodySub = `Skin temperature ${signed(tNow)} °C off baseline. Resilience needs about two weeks of wear.`;
  }

  if (RS) {
    const li = LEVELS.indexOf(RS.level);
    bodyCards.push({
      chip: { text: '14 days', alert: false },
      glyph: { type: 'level', n: 5, i: li },
      caption: `Resilience, ${li + 1} of 5`,
      value: [{ t: RS.level[0].toUpperCase() + RS.level.slice(1), word: true }],
    });
  }
  if (ST && num(ST.stress_high)) {
    const sum = ST.day_summary;
    const hours = stressDays.slice(-14).map((d) => (num(stress.get(d).stress_high) ? stress.get(d).stress_high / 3600 : null));
    bodyCards.push({
      chip: sum ? { text: sum[0].toUpperCase() + sum.slice(1), alert: sum === 'stressful', rated: true } : { text: 'Still counting', alert: false },
      glyph: { type: 'dots', values: hours, usual: usualOf(stressDays.map((d) => (num(stress.get(d).stress_high) ? stress.get(d).stress_high / 3600 : null)), stressDays.length - 1) },
      caption: stDay === today ? 'High stress today' : `High stress, ${dayWord(stDay, today)}`,
      value: durParts(ST.stress_high),
    });
  }
  const bdiDay = spo2.get(day) ?? (spo2Day ? spo2.get(spo2Day) : null);
  if (bdiDay && num(bdiDay.breathing_disturbance_index)) {
    const b = bdiDay.breathing_disturbance_index;
    bodyCards.push({
      chip: { text: b === 0 ? 'Regular' : b < 10 ? 'Few' : 'Frequent', alert: b >= 10, rated: true },
      glyph: { type: 'dots', values: recent('bdi'), usual: null, flat: true },
      caption: 'Breathing disturbances',
      value: [{ t: String(b), u: 'of 100' }],
    });
  }
  const age = raw.personal_info?.age;
  const cvDays = [...cvAge.keys()].sort();
  const CV = cvDays.map((d) => cvAge.get(d)).filter((c) => num(c.vascular_age)).slice(-1)[0];
  if (CV) {
    const d = num(age) ? CV.vascular_age - age : null;
    bodyCards.push({
      chip: d == null ? { text: 'Estimate', alert: false } : d <= -6 ? { text: 'Below your age', alert: false, rated: true } : d >= 6 ? { text: 'Above your age', alert: true } : { text: 'Aligned', alert: false, rated: true },
      glyph: num(age) ? { type: 'range', min: age - 15, max: age + 15, lo: age - 5, hi: age + 5, value: CV.vascular_age } : { type: 'none' },
      caption: num(age) ? fitCaption(`Cardio age, you are ${age}`, 'Cardiovascular age') : 'Cardiovascular age',
      value: [{ t: String(CV.vascular_age), u: 'yrs' }],
    });
  }
  const V = list('vO2_max').slice(-1)[0];
  if (V && num(V.vo2_max)) {
    bodyCards.push({ chip: { text: shortDate(V.day), alert: false }, glyph: { type: 'none' }, caption: 'VO2 max, ml/kg/min', value: [{ t: String(V.vo2_max), u: '' }] });
  }
  const notes = [];
  if (!CV) notes.push({ k: 'Cardio age', v: num(age) && age < 15 ? `Oura needs a profile age of 15. Yours is ${age}.` : 'Oura needs 14 nights in the last 30.' });
  if (!(V && num(V.vo2_max))) notes.push({ k: 'VO2 max', v: 'Appears after the 6 minute walk test in the Oura app.' });
  if (notes.length) bodyCards.push({ span: 2, chip: { text: 'Not measured yet', alert: false }, notes });

  // The newest history entry is the page's own reading, including partial-day wording and tone.
  const settle = (page) => {
    const lastEntry = page.history?.at(-1);
    if (lastEntry && lastEntry.v !== null) Object.assign(lastEntry, { readout: page.readout, sub: page.sub, tone: page.tone });
    return page;
  };
  // Card status follows its chip: off target, on target, or no judgement (plain facts stay neutral).
  const rate = (card) => ({ ...card, status: card.status !== undefined ? card.status : card.chip.alert ? 'off' : card.chip.rated ? 'on' : null });
  const screen = (hero, headline, sub, cards) => ({ hero: hero.map(settle), headline, sub, cards: cards.filter(Boolean).map(rate) });

  const more = buildMore({ raw, list, today, meta, day, idx, nightDays, nights, night, sleepByDay, S, at, usual, R, DS, rc, sc, recovery, activity, actDays, A, actDay, partial, stress, stressDays, ST, RS, workouts, age, midpoint, bodyCards, spo2 });

  // Today is the overview: the three scores, then what needs attention, then the day so far.
  const lastNight = night ? readyCards.shift() : null; // the sleep card opens Today instead of Readiness
  const todayHero = [readyHero[0], sleepHero[0], moveHero.find((p) => p.name === 'Activity score')].filter(Boolean);
  const todayCards = [...more.todayCards.filter((x) => x.span === 2), lastNight, ...more.todayCards.filter((x) => x.span !== 2), ...more.afterSleepOnToday];

  const READY_WORD = { optimal: 'Optimal readiness', good: 'Good readiness', fair: 'Fair readiness', low: 'Pay attention' };
  const readyHeadline = READY_WORD[band(R?.score)] ?? 'No score yet';
  if (more.readyTemp) readyCards.push(more.readyTemp);

  const lightAt = sleepCards.findIndex((x) => /^REM/.test(x.caption ?? ''));
  if (more.sleepLight) sleepCards.splice(lightAt + 1, 0, more.sleepLight);
  if (more.sleepOxygen) sleepCards.splice(sleepCards.findIndex((x) => x.chip.text === "Oura's advice") < 0 ? sleepCards.length : sleepCards.findIndex((x) => x.chip.text === "Oura's advice"), 0, more.sleepOxygen);
  sleepCards.splice(1, 0, ...more.sleepSecond);
  if (more.moveWalk) moveCards.push(more.moveWalk);
  moveCards.splice(1, 0, ...more.moveSecond);

  return {
    meta,
    tabs: {
      today: screen(todayHero, todayHeadline, todaySub, todayCards),
      ready: screen(readyHero, readyHeadline, causeSentence(), [...more.readyFirst, ...readyCards, ...more.readyLast]),
      sleep: screen(sleepHero, sleepHeadline, sleepSub, [...sleepCards, ...more.sleepLast]),
      move: screen(moveHero, moveHeadline, moveSub, [...moveCards, ...more.moveLast]),
      // Resilience has a full list card on this tab, so its small card stays on Today only.
      body: screen(bodyHero, bodyHeadline, bodySub, [...more.bodyFirst, ...bodyCards.filter((x) => !/^Resilience/.test(x.caption ?? '')), ...more.bodyLast]),
    },
  };
}
