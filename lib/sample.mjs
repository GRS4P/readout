// Sample data in the exact shape of the Oura API, used only when no token is configured.
// Every value is invented: an imaginary wearer, 45 days of wear, generated from a fixed seed so the
// demo and the tests always see the same numbers. The newest day is written by hand to exercise the
// interesting paths at once: a late bedtime, a readiness score pulled down by sleep timing, a night that
// runs warm with a raised heart rate, a short doze that must not count as sleep, and rest mode switched on.
// The app labels this mode on every screen. It is never mixed with live data.

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad2 = (n) => String(n).padStart(2, '0');
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const TZ = '+01:00';
const iso = (day, minutes) => {
  const d = shift(day, Math.floor(minutes / 1440));
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${d}T${pad2(Math.floor(m / 60))}:${pad2(m % 60)}:01.000${TZ}`;
};
const score = (v) => Math.max(1, Math.min(100, Math.round(v)));

// A plausible night: four to five cycles, deep early, REM late, short wakes between.
function stages(r, steps) {
  let s = '44';
  let cycle = 0;
  while (s.length < steps - 2) {
    const deep = Math.max(0, Math.round(6 - cycle * 1.6 + r() * 2));
    const rem = Math.round(2 + cycle * 1.3 + r() * 2);
    s += '2'.repeat(2 + Math.floor(r() * 3)) + '1'.repeat(deep) + '2'.repeat(4 + Math.floor(r() * 5)) + '3'.repeat(rem);
    s += r() < 0.55 ? '4'.repeat(1 + Math.floor(r() * 2)) : '2';
    cycle++;
  }
  return `${s.slice(0, steps - 2)}24`;
}

export function sampleRaw(today) {
  const r = rng(90317);
  const N = 45;
  const raw = {
    errors: {},
    personal_info: { age: 31 },
    ring_configuration: [{ id: 'sample-ring', color: 'black', design: null, firmware_version: '2.1.0', hardware_type: 'or5', set_up_at: `${shift(today, -N + 1)}T00:00:00.000Z`, size: 9 }],
    daily_readiness: [],
    daily_sleep: [],
    daily_activity: [],
    daily_spo2: [],
    daily_stress: [],
    daily_resilience: [],
    daily_cardiovascular_age: [],
    vO2_max: [],
    sleep_time: [],
    sleep: [],
    workout: [],
    rest_mode_period: [],
    battery_latest: { timestamp: `${today}T05:48:20.000Z`, charging: false, in_charger: false, level: 64 },
  };

  for (let i = N - 1; i >= 0; i--) {
    const day = shift(today, -i);
    const last = i === 0;
    const ill = i >= 26 && i <= 28; // an earlier three-day illness, so the history has one
    const busyWeek = i >= 8 && i <= 13; // a stressful stretch: lower HRV, more daytime stress

    // ----- night -----
    const bed = last ? 41 : Math.round(-70 + r() * 110 + (r() < 0.15 ? 60 : 0)); // minutes after midnight
    const inBed = last ? 548 : Math.round(505 + r() * 80);
    const steps = Math.round(inBed / 5);
    const phase = stages(r, steps);
    const count = (c) => [...phase].filter((x) => x === c).length * 300;
    const deep = count('1');
    const rem = count('3');
    const light = count('2');
    const awake = count('4');
    const total = deep + rem + light;
    const rhr = last ? 57 : Math.round(52 + (r() - 0.5) * 3 + (ill ? 3 : 0));
    const hrv = last ? 68 : Math.round(86 + (r() - 0.5) * 24 - (ill ? 12 : 0) - (busyWeek ? 6 : 0));
    const lowAt = last ? 0.2 : 0.35 + r() * 0.4;
    const hr = Array.from({ length: steps }, (_, k) => {
      if (k === 0 || k >= steps - 1) return null;
      const x = k / steps;
      const dip = Math.exp(-((x - lowAt) ** 2) / 0.06);
      return Math.round((rhr + 11 - 11 * dip + (r() - 0.5) * 2.4) * 10) / 10;
    });
    const minI = hr.reduce((m, v, k) => (v != null && (m < 0 || v < hr[m]) ? k : m), -1);
    if (minI >= 0) hr[minI] = rhr;
    const bedStart = iso(day, bed);
    raw.sleep.push({
      id: `sample-sleep-${day}`,
      average_breath: last ? 15.875 : Math.round((15.6 + (r() - 0.5) * 0.9 + (ill ? 0.8 : 0)) * 8) / 8,
      average_heart_rate: rhr + 5.5,
      average_hrv: hrv,
      awake_time: awake,
      bedtime_end: iso(day, bed + inBed),
      bedtime_start: bedStart,
      day,
      deep_sleep_duration: deep,
      efficiency: Math.round((100 * total) / (total + awake)),
      heart_rate: { interval: 300, items: hr, timestamp: bedStart },
      latency: last ? 540 : Math.round(300 + r() * 900),
      light_sleep_duration: light,
      lowest_heart_rate: rhr,
      period: 1,
      rem_sleep_duration: rem,
      restless_periods: last ? 322 : Math.round(250 + r() * 130),
      sleep_phase_5_min: phase,
      time_in_bed: total + awake,
      total_sleep_duration: total,
      type: 'long_sleep',
    });
    if (last) {
      // An 11-minute doze on the sofa before the main night: under 15 minutes, so it must not count as sleep.
      raw.sleep.push({
        id: `sample-doze-${day}`, average_breath: null, average_heart_rate: 0, average_hrv: null, awake_time: 960,
        bedtime_end: iso(day, -17), bedtime_start: iso(day, -44), day, deep_sleep_duration: 0, efficiency: 41,
        heart_rate: { interval: 300, items: [null, null, null, null, null], timestamp: iso(day, -44) }, latency: 0,
        light_sleep_duration: 660, lowest_heart_rate: null, period: 0, rem_sleep_duration: 0, restless_periods: 19,
        sleep_phase_5_min: '424444', time_in_bed: 1620, total_sleep_duration: 660, type: 'sleep',
      });
    }

    const midpoint = bed + inBed / 2;
    const timing = last ? 31 : score(100 - Math.max(0, midpoint - 185) * 0.75 - Math.max(0, -midpoint) * 0.4);
    const sleepC = last
      ? { deep_sleep: 92, efficiency: 86, latency: 78, rem_sleep: 72, restfulness: 64, timing: 31, total_sleep: 77 }
      : {
          deep_sleep: score(60 + deep / 200),
          efficiency: score((100 * total) / (total + awake) + 2),
          latency: score(78 + r() * 18),
          rem_sleep: score(40 + rem / 110),
          restfulness: score(58 + r() * 26),
          timing,
          total_sleep: score(30 + total / 520),
        };
    const sleepScore = last ? 70 : score(0.3 * sleepC.total_sleep + 0.15 * sleepC.efficiency + 0.13 * sleepC.restfulness + 0.12 * sleepC.rem_sleep + 0.12 * sleepC.deep_sleep + 0.06 * sleepC.latency + 0.12 * sleepC.timing);
    raw.daily_sleep.push({ id: `sample-ds-${day}`, contributors: sleepC, day, score: sleepScore, timestamp: `${day}T00:00:00.000+00:00` });

    const temp = last ? 0.46 : Math.round((0.02 + (r() - 0.5) * 0.4 + (i === 28 ? 0.52 : ill ? 0.3 : 0)) * 100) / 100;
    const early = N - 1 - i; // days since setup: baselines are null at first
    const readyC = last
      ? { activity_balance: 82, body_temperature: 71, hrv_balance: 79, previous_day_activity: 88, previous_night: 58, recovery_index: 97, resting_heart_rate: 66, sleep_balance: 81, sleep_regularity: 74 }
      : {
          activity_balance: early < 2 ? null : score(78 + r() * 18),
          body_temperature: score(100 - Math.abs(temp) * 70),
          hrv_balance: early < 6 ? null : score(62 + (hrv - 70) * 1.2),
          previous_day_activity: early < 2 ? null : score(72 + r() * 24),
          previous_night: score(sleepScore - 6 + r() * 8),
          recovery_index: score(100 - Math.max(0, lowAt - 0.4) * 120),
          resting_heart_rate: score(96 - Math.max(0, rhr - 51) * 8),
          sleep_balance: early < 3 ? null : score(76 + r() * 18),
          sleep_regularity: early < 5 ? null : score(70 + r() * 22),
        };
    const vals = Object.values(readyC).filter((v) => v != null);
    const ready = last ? 71 : score(vals.reduce((a, b) => a + b, 0) / vals.length - (ill ? 8 : 0));
    raw.daily_readiness.push({
      id: `sample-dr-${day}`, contributors: readyC, day, score: ready, temperature_deviation: temp,
      temperature_trend_deviation: early === 0 ? null : last ? 0.05 : Math.round((temp * 0.4 + 0.04) * 100) / 100, timestamp: `${day}T00:00:00.000+00:00`,
    });

    // ----- day -----
    const sport = !ill && r() < 0.5;
    let classes = '';
    for (let k = 0; k < 288; k++) {
      const hour = (4 + k / 12) % 24;
      const asleep = hour >= 0 && hour < 8.5 ? true : hour >= 23.5;
      let c = asleep ? 1 : r() < 0.62 ? 2 : r() < 0.85 ? 3 : 2;
      if (!asleep && sport && hour >= 18 && hour < 19.25) c = r() < 0.7 ? 4 : r() < 0.5 ? 5 : 3;
      if (!asleep && hour >= 7.5 && hour < 8.2) c = 3;
      classes += c;
    }
    const partialTo = last ? Math.round(288 * (6.6 / 24)) : 288; // "today" is only filled to about 10:30
    if (last) classes = classes.slice(0, partialTo).replace(/.{12}$/, '233323332223');
    const n = (c) => [...classes].filter((x) => x === String(c)).length * 300;
    const stepsCount = last ? 518 : Math.round(n(3) * 0.19 + n(4) * 1.6 + n(5) * 2.4 + r() * 600);
    const active = last ? 44 : Math.round(n(3) * 0.02 + n(4) * 0.085 + n(5) * 0.16);
    raw.daily_activity.push({
      id: `sample-da-${day}`, active_calories: active, class_5_min: classes,
      contributors: { meet_daily_targets: null, move_every_hour: null, recovery_time: null, stay_active: null, training_frequency: null, training_volume: null },
      day, equivalent_walking_distance: Math.round(active * 16), high_activity_met_minutes: Math.round(n(5) / 60 * 8), high_activity_time: n(5),
      inactivity_alerts: last ? 0 : Math.floor(r() * 3), low_activity_met_minutes: Math.round(n(3) / 60 * 0.65), low_activity_time: n(3),
      medium_activity_met_minutes: Math.round(n(4) / 60 * 3.8), medium_activity_time: n(4), meters_to_target: Math.max(0, 10000 - Math.round(active * 16)),
      non_wear_time: last ? 0 : Math.round(r() * 900), resting_time: n(1), score: null, sedentary_met_minutes: 11, sedentary_time: n(2),
      steps: stepsCount, target_calories: 550, target_meters: 10000, timestamp: `${day}T04:00:00.000${TZ}`, total_calories: last ? 812 : 2140 + active,
    });
    if (sport && !last) {
      const kind = r() < 0.45 ? 'running' : r() < 0.6 ? 'cycling' : 'walking';
      const len = 13 + Math.floor(r() * 50);
      raw.workout.push({
        id: `sample-w-${day}`, activity: kind, calories: Math.round(len * 7.4 * 100) / 100, day, distance: null,
        end_datetime: iso(day, 18 * 60 + 10 + len), intensity: r() < 0.08 ? 'hard' : 'moderate', label: null, source: 'confirmed', start_datetime: iso(day, 18 * 60 + 10),
      });
    }

    const spoMissing = [2, 17, 23, 36].includes(i);
    raw.daily_spo2.push({ id: `sample-o2-${day}`, breathing_disturbance_index: 0, day, spo2_percentage: spoMissing ? null : { average: last ? 96.412 : Math.round((96.9 + (r() - 0.5) * 1.4) * 1000) / 1000 } });
    const stressHigh = last ? 900 : Math.round((4 + r() * 12 + (busyWeek ? 14 : 0)) ) * 900;
    const recHigh = last ? 0 : Math.round(r() * 5 + (busyWeek ? 0 : 2)) * 900;
    raw.daily_stress.push({
      id: `sample-st-${day}`, day, day_summary: early < 6 || last ? null : stressHigh > 20000 ? 'stressful' : recHigh > stressHigh ? 'restored' : 'normal',
      recovery_high: recHigh, stress_high: stressHigh,
    });
    if (early >= 17) {
      raw.daily_resilience.push({
        id: `sample-rs-${day}`, day, level: 'strong',
        contributors: last ? { sleep_recovery: 71.2, daytime_recovery: 57.8, stress: 49.6 } : { sleep_recovery: Math.round((66 + r() * 8) * 10) / 10, daytime_recovery: Math.round((55 + r() * 10) * 10) / 10, stress: Math.round((42 + r() * 24) * 10) / 10 },
      });
    }
    raw.daily_cardiovascular_age.push({ id: `sample-cv-${day}`, day, pulse_wave_velocity: null, vascular_age: early < 14 ? null : 28 + (early % 9 === 0 ? 1 : 0) }); // Oura needs 14 nights first
    if (i >= 3 && early >= 6) raw.sleep_time.push({ id: `sample-stm-${day}`, day, optimal_bedtime: null, recommendation: 'earlier_bedtime', status: 'only_recommended_found' });
  }

  raw.rest_mode_period.push(
    { id: 'sample-rest-1', end_day: shift(today, -26), end_time: iso(shift(today, -26), 630), episodes: [], start_day: shift(today, -28), start_time: iso(shift(today, -28), 555) },
    { id: 'sample-rest-2', end_day: null, end_time: null, episodes: [{ tags: ['tag_generic_flu'], timestamp: iso(today, 465) }], start_day: today, start_time: iso(today, 465) },
  );
  // ---------- Feeds beyond the daily scores. A second generator keeps the numbers above unchanged. ----------
  const q = rng(58213);
  for (const p of raw.sleep) {
    const hr = p.heart_rate?.items ?? [];
    if (p.type === 'long_sleep' && hr.length) {
      const base = p.average_hrv ?? 85;
      p.hrv = { interval: 300, items: hr.map((v, i) => Math.round(base * (0.72 + 0.5 * Math.sin((i / hr.length) * Math.PI) + (q() - 0.5) * 0.3))), timestamp: p.heart_rate.timestamp ?? p.bedtime_start };
    }
    const phase = p.sleep_phase_5_min ?? '';
    p.movement_30_sec = [...phase].map((c) => {
      let out = '';
      for (let k = 0; k < 10; k++) out += c === '4' ? (q() < 0.5 ? '3' : '4') : c === '2' && q() < 0.12 ? '2' : '1';
      return out;
    }).join('');
  }
  raw.daily_activity.forEach((a, i) => {
    const lastDay = i === raw.daily_activity.length - 1;
    a.score = lastDay ? null : score(74 + q() * 22);
    a.contributors = lastDay
      ? a.contributors
      : { meet_daily_targets: score(55 + q() * 45), move_every_hour: score(78 + q() * 22), recovery_time: score(80 + q() * 20), stay_active: score(62 + q() * 30), training_frequency: score(85 + q() * 15), training_volume: score(80 + q() * 20) };
  });

  // Heart rate samples for yesterday and today: resting through the night, awake by day, one workout each.
  const utc = (day, minutes) => new Date(Date.parse(iso(day, minutes))).toISOString();
  raw.heartrate = [];
  for (const [d, until] of [[shift(today, -1), 1440], [today, 14 * 60 + 20]]) {
    for (let m = 0; m < until; m += 5) {
      const asleep = m < 9 * 60 + 35 && m > 15;
      if (asleep) { if (m % 15 === 0) raw.heartrate.push({ timestamp: utc(d, m), bpm: Math.round(56 + q() * 6), source: 'rest' }); continue; }
      const workout = raw.workout.find((w) => w.day === d && Date.parse(iso(d, m)) >= Date.parse(w.start_datetime) && Date.parse(iso(d, m)) <= Date.parse(w.end_datetime));
      if (workout) for (let k = 0; k < 5; k++) raw.heartrate.push({ timestamp: utc(d, m + k), bpm: Math.round(118 + q() * 44), source: 'workout' });
      else raw.heartrate.push({ timestamp: utc(d, m), bpm: Math.round(66 + q() * 24 + (m > 12 * 60 ? 6 : 0)), source: 'awake' });
    }
  }
  raw.workout.push({ id: 'sample-w-today', activity: 'walking', calories: 41.8, day: today, distance: null, end_datetime: iso(today, 12 * 60 + 47), intensity: 'moderate', label: null, source: 'confirmed', start_datetime: iso(today, 12 * 60 + 34) });
  for (let m = 12 * 60 + 34; m <= 12 * 60 + 47; m++) raw.heartrate.push({ timestamp: utc(today, m), bpm: Math.round(104 + q() * 30), source: 'workout' });

  raw.enhanced_tag = [
    { id: 'sample-tag-1', tag_type_code: 'custom', start_time: iso(shift(today, -36), 5 * 60 + 15), end_time: iso(shift(today, -36), 6 * 60 + 45), start_day: shift(today, -36), end_day: shift(today, -36), comment: 'Twenty minutes', custom_name: 'Sauna' },
    { id: 'sample-tag-2', tag_type_code: 'tag_generic_caffeine', start_time: iso(shift(today, -41), 12 * 60 + 49), end_time: null, start_day: shift(today, -41), end_day: null, comment: null, custom_name: null },
  ];
  raw.tag = [{ id: 'sample-note-1', day: shift(today, -41), text: null, timestamp: iso(shift(today, -41), 12 * 60 + 49), tags: ['tag_generic_caffeine'] }];
  raw.session = [
    { id: 'sample-s-1', day: shift(today, -41), start_datetime: iso(shift(today, -41), 21 * 60 + 39), end_datetime: iso(shift(today, -41), 21 * 60 + 45), type: 'meditation', mood: 'good', heart_rate: { interval: 5, items: [58, 57, 56, 55], timestamp: iso(shift(today, -41), 21 * 60 + 39) }, heart_rate_variability: null, motion_count: null },
    { id: 'sample-s-2', day: shift(today, -41), start_datetime: iso(shift(today, -41), 21 * 60 + 46), end_datetime: iso(shift(today, -41), 21 * 60 + 47), type: 'breathing', mood: null, heart_rate: null, heart_rate_variability: null, motion_count: null },
  ];
  raw.battery = [];
  let level = 64;
  for (let h = 7 * 24; h >= 4; h -= 3) {
    const charging = h === 96 || h === 93;
    level = charging ? Math.min(100, level + 40) : Math.max(8, level - 1.4);
    raw.battery.push({ timestamp: new Date(Date.parse(`${today}T10:30:00Z`) - h * 3600000).toISOString(), charging, in_charger: charging, level: Math.round(level) });
  }
  raw.battery.push({ ...raw.battery_latest });
  return raw;
}
