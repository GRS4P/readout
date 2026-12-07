// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary } from '../lib/summary.mjs';
import { sampleRaw } from '../lib/sample.mjs';

const TODAY = '2026-12-04';
const build = (raw, today = TODAY) => buildSummary(raw, { today, mode: 'sample' });
const text = (card) => card.value.map((p) => p.t + (p.u ?? '')).join(' ');
const plain = (cards) => cards.filter((c) => c.kind !== 'list');

test('the hand-written sample day reads through to every headline number', () => {
  const s = build(sampleRaw(TODAY));
  const [ready, hrv, rhr] = s.tabs.ready.hero;
  assert.deepEqual(s.tabs.today.hero.map((p) => p.name), ['Readiness', 'Sleep score']); // the overview leads with Oura's scores
  assert.equal(ready.readout, '71');
  assert.equal(ready.tone, 'good'); // 70 to 84
  assert.equal(hrv.readout, '68');
  assert.equal(rhr.readout, '57');
  assert.equal(s.tabs.sleep.hero[0].readout, '70');
  assert.equal(s.tabs.body.hero[0].readout, '96.4');
  assert.equal(s.tabs.body.hero[1].readout, '+0.46');
});

test('an 11 minute doze at 41% efficiency is not counted as sleep', () => {
  const s = build(sampleRaw(TODAY));
  assert.equal(s.tabs.sleep.hero[1].readout, '8:35'); // main night only
  const main = sampleRaw(TODAY).sleep.filter((p) => p.type === 'long_sleep').at(-1);
  assert.equal(main.total_sleep_duration, 8 * 3600 + 35 * 60);
  assert.equal(text(s.tabs.today.cards.find((c) => c.glyph?.type === 'hypno')), '8h 35m');
});

test('the main cause is traced from readiness to the sleep contributor behind it', () => {
  const s = build(sampleRaw(TODAY));
  assert.deepEqual(s.tabs.today.cards.find((c) => c.glyph?.type === 'hypno').chip, { text: 'Main cause', alert: true });
  assert.match(s.tabs.ready.sub, /00:41 bedtime/);
  assert.match(s.tabs.today.sub, /00:41 bedtime dragged sleep timing to 31/);
  assert.equal(s.tabs.sleep.headline, 'Lights out came late');
  assert.match(s.tabs.sleep.sub, /midpoint at 05:15/);
});

test('an open rest mode period changes the verdict and pauses goals', () => {
  const s = build(sampleRaw(TODAY));
  assert.equal(s.tabs.today.headline, 'Rest today');
  assert.match(s.tabs.today.sub, /since 07:45, tagged flu/);
  assert.equal(s.tabs.move.headline, 'Goals are paused');
  const raw = sampleRaw(TODAY);
  raw.rest_mode_period = raw.rest_mode_period.filter((r) => r.end_day);
  for (const d of raw.daily_readiness) d.temperature_deviation = 0.05; // a calm baseline, so the radar stays quiet
  for (const p of raw.sleep) if (p.type === 'long_sleep') Object.assign(p, { lowest_heart_rate: 52, average_hrv: 86, average_breath: 15.6 });
  assert.equal(build(raw).tabs.today.headline, 'Train as planned');
});

test('the Today verdict yields to the symptom radar', () => {
  const quiet = (raw) => { for (const p of raw.sleep) if (p.type === 'long_sleep') Object.assign(p, { lowest_heart_rate: 52, average_hrv: 86, average_breath: 15.6 }); for (const d of raw.daily_readiness) d.temperature_deviation = 0.05; return raw; };
  const open = (raw) => { raw.rest_mode_period = raw.rest_mode_period.filter((r) => r.end_day); return raw; };
  const lastNight = (raw) => raw.sleep.filter((p) => p.type === 'long_sleep').at(-1);
  const radarOf = (s) => s.tabs.today.cards.find((c) => c.chip.text === 'Symptom radar').title;

  // Major signs: rest, whatever the score says.
  const major = open(quiet(sampleRaw(TODAY)));
  major.daily_readiness.at(-1).temperature_deviation = 0.9;
  Object.assign(lastNight(major), { lowest_heart_rate: 63, average_hrv: 55 });
  const m = build(major);
  assert.equal(radarOf(m), 'Major signs');
  assert.equal(m.tabs.today.headline, 'Rest and recover');
  assert.match(m.tabs.today.sub, /^Symptom radar: 3 of 4 signals are off your baseline\.$/);
  assert.match(m.tabs.ready.headline, /readiness|attention/i); // the Readiness screen still describes Oura's score

  // Minor signs: a good score is capped at an easy day.
  const minor = open(quiet(sampleRaw(TODAY)));
  minor.daily_readiness.at(-1).temperature_deviation = 0.9;
  const n = build(minor);
  assert.equal(radarOf(n), 'Minor signs');
  assert.equal(n.tabs.today.headline, 'Train easy today');
  assert.match(n.tabs.today.sub, /1 of 4 signals is off/);

  // Rest mode still wins over both.
  const resting = quiet(sampleRaw(TODAY));
  resting.daily_readiness.at(-1).temperature_deviation = 0.9;
  assert.equal(build(resting).tabs.today.headline, 'Rest today');
});

test('null cardio age and missing VO2 max become one explained note, not empty tiles', () => {
  const raw = sampleRaw(TODAY);
  raw.personal_info.age = 14; // Oura gives no cardio age under 15
  for (const c of raw.daily_cardiovascular_age) c.vascular_age = null;
  const s = build(raw);
  const note = s.tabs.body.cards.find((c) => c.notes);
  assert.equal(note.notes.length, 2);
  assert.match(note.notes[0].v, /profile age of 15\. Yours is 14/);
  assert.ok(!s.tabs.body.cards.some((c) => c.caption?.includes('Cardio age')));
  // With a cardio age the card is shown and only VO2 max is left to explain.
  const full = build(sampleRaw(TODAY));
  assert.ok(full.tabs.body.cards.some((c) => c.caption === 'Cardio age, you are 31'));
  assert.equal(full.tabs.body.cards.find((c) => c.notes).notes.length, 1);
});

test('every half-width caption fits one line', () => {
  const s = build(sampleRaw(TODAY));
  for (const tab of Object.values(s.tabs)) for (const c of tab.cards) if (!c.span) assert.ok(c.caption.length <= 22, c.caption);

  // Wordings the sample never produces: a long workout name, a bedtime window, a three-digit age.
  const raw = sampleRaw(TODAY);
  raw.workout.at(-1).activity = 'strength_training';
  raw.workout.at(-1).day = '2026-12-03';
  raw.sleep_time.at(-1).optimal_bedtime = { day_tz: 3600, start_offset: -5400, end_offset: -1800 };
  raw.personal_info.age = 101;
  const long = build(raw);
  for (const tab of Object.values(long.tabs)) for (const c of tab.cards) if (!c.span) assert.ok(c.caption.length <= 22, c.caption);
  assert.ok(long.tabs.sleep.cards.some((c) => c.caption === 'Bedtime from 22:30'));
});

test('a scrubbed night is compared with the usual of the nights before it', () => {
  const s = build(sampleRaw(TODAY));
  const hist = s.tabs.ready.hero[0].history;
  assert.equal(hist.length, 30);
  // Sixteenth night of wear: its usual is the median of the fifteen before it, not of the nights that followed.
  const raw = sampleRaw(TODAY);
  const scores = raw.daily_readiness.map((d) => d.score);
  const j = scores.length - 30;
  const prior = scores.slice(0, j).sort((a, b) => a - b);
  const med = prior.length % 2 ? prior[prior.length >> 1] : (prior[prior.length / 2 - 1] + prior[prior.length / 2]) / 2;
  assert.match(hist[0].sub, new RegExp(`your usual ${Math.round(med)}$`));
});

test('scales stay inside physical limits and contain the reading', () => {
  const s = build(sampleRaw(TODAY));
  for (const tab of Object.values(s.tabs)) {
    for (const h of tab.hero) {
      assert.ok(h.scale.min <= h.scale.value && h.scale.value <= h.scale.max, h.label);
      if (/score|Readiness|efficiency|oxygen/i.test(h.label)) assert.ok(h.scale.max <= 100, h.label);
      if (!/temperature/i.test(h.label)) assert.ok(h.scale.min >= 0, h.label);
    }
  }
});

test('an unsynced morning shows the last night and says which day it is', () => {
  const raw = sampleRaw(TODAY);
  for (const k of ['daily_readiness', 'daily_sleep', 'sleep']) raw[k] = raw[k].filter((d) => d.day !== TODAY);
  const s = build(raw);
  assert.equal(s.meta.stale, true);
  assert.equal(s.meta.day, '2026-12-03');
  assert.match(s.tabs.today.hero[0].label, /yesterday/);
});

test('missing feeds and an empty account never throw', () => {
  const raw = sampleRaw(TODAY);
  for (const k of ['daily_spo2', 'daily_stress', 'daily_resilience', 'workout', 'sleep_time', 'daily_activity', 'battery_latest', 'personal_info']) raw[k] = null;
  const s = build(raw);
  assert.equal(s.tabs.move.headline, 'No activity yet');
  assert.ok(s.tabs.ready.hero.length === 3);
  const empty = build({ errors: {} });
  assert.equal(empty.tabs, null);
  assert.match(empty.empty, /No nights yet/);
});

test('first days of wear: null contributors and no baseline', () => {
  const raw = sampleRaw(TODAY);
  const first = raw.daily_readiness[1].day;
  const s = build(raw, first);
  assert.equal(s.meta.day, first);
  assert.equal(s.tabs.today.hero[0].sub, 'Still learning your usual');
});

test('every hero page carries a nightly history that ends on its own reading', () => {
  const s = build(sampleRaw(TODAY));
  for (const tab of Object.values(s.tabs)) {
    for (const page of tab.hero) {
      assert.ok(page.name, `${page.label} has a name`);
      assert.ok(page.history.length >= 2 && page.history.length <= 30, `${page.label} history length`);
      const last = page.history.at(-1);
      assert.equal(last.readout, page.readout, `${page.label} last entry is the current reading`);
      assert.equal(last.tone, page.tone);
      for (const h of page.history) {
        assert.match(h.date, /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2} [A-Z][a-z]{2}$/);
        if (h.v !== null) assert.ok(h.readout && h.sub && h.tone, `${page.label} ${h.day} is complete`);
      }
    }
  }
});

test('nights with no reading stay in the history as gaps', () => {
  const raw = sampleRaw(TODAY);
  const gap = raw.daily_readiness.at(-5).day;
  raw.daily_readiness = raw.daily_readiness.filter((d) => d.day !== gap);
  const ready = build(raw).tabs.today.hero[0];
  const entry = ready.history.find((h) => h.day === gap);
  if (entry) assert.equal(entry.v, null);
  assert.equal(ready.history.at(-1).readout, ready.readout);
});

test('card status follows the chip: off target, on target, or no judgement', () => {
  const s = build(sampleRaw(TODAY));
  const cards = Object.values(s.tabs).flatMap((t) => t.cards);
  for (const c of cards) {
    assert.ok([null, 'on', 'off'].includes(c.status), `${c.caption ?? 'notes'} status`);
    if (c.chip.alert) assert.equal(c.status, 'off');
    if (c.notes) assert.equal(c.status, null);
  }
  assert.ok(cards.some((c) => c.status === 'on') && cards.some((c) => c.status === 'off') && cards.some((c) => c.status === null));
  const sleepStages = s.tabs.sleep.cards[0];
  assert.equal(sleepStages.status, null); // a time range is a fact, not a judgement
});

test('readiness, sleep and activity each list every Oura contributor with its band', () => {
  const s = build(sampleRaw(TODAY));
  const contrib = (tab) => s.tabs[tab].cards.find((c) => c.kind === 'list' && c.chip.text.startsWith('Contributors'));
  const scored = (card) => card.rows.filter((r) => r.bar != null);
  assert.equal(scored(contrib('ready')).length, 9);
  assert.equal(scored(contrib('sleep')).length, 7);
  assert.equal(scored(contrib('move')).length, 6);
  const timing = contrib('sleep').rows.find((r) => r.k === 'Timing');
  assert.equal(timing.v, 'Pay attention'); // 24 is under 60
  assert.equal(timing.status, 'off');
  assert.match(contrib('move').chip.text, /yesterday/); // today's activity contributors are null until the day has run
});

test('symptom radar grades the night against the last 30 and says it is an estimate', () => {
  const s = build(sampleRaw(TODAY));
  const radar = s.tabs.today.cards.find((c) => c.chip.text === 'Symptom radar');
  assert.ok(['No signs', 'Minor signs', 'Major signs'].includes(radar.title));
  assert.notEqual(radar.title, 'No signs'); // the sample's last night runs warm with a raised heart rate
  assert.equal(radar.rows.length, 4);
  assert.match(radar.foot, /not in the API/);
  assert.equal(radar.glyph.levels.length, 14);
  // A flat history reads as no signs.
  const calm = sampleRaw(TODAY);
  for (const d of calm.daily_readiness) d.temperature_deviation = 0.05;
  for (const p of calm.sleep) if (p.type === 'long_sleep') Object.assign(p, { lowest_heart_rate: 52, average_hrv: 86, average_breath: 15.6 });
  assert.equal(build(calm).tabs.today.cards.find((c) => c.chip.text === 'Symptom radar').title, 'No signs');
  // Too few nights: it says so instead of guessing.
  const early = build(sampleRaw(TODAY), sampleRaw(TODAY).daily_readiness[3].day);
  assert.equal(early.tabs.today.cards.find((c) => c.chip.text === 'Symptom radar').title, 'Still learning');
});

test('rest mode shows on Today and in the history, and vanishes from Today when closed', () => {
  const s = build(sampleRaw(TODAY));
  assert.equal(s.tabs.today.cards[0].title, 'Rest mode is on');
  const history = s.tabs.body.cards.find((c) => c.chip.text === 'Rest mode');
  assert.equal(history.title, 'On');
  assert.equal(history.rows.length, 2);
  const raw = sampleRaw(TODAY);
  raw.rest_mode_period = raw.rest_mode_period.filter((r) => r.end_day);
  const off = build(raw);
  assert.ok(!off.tabs.today.cards.some((c) => c.title === 'Rest mode is on'));
  assert.equal(off.tabs.body.cards.find((c) => c.chip.text === 'Rest mode').title, 'Off');
});

test('heart rate through the day is bucketed in local time and workouts get zones', () => {
  const s = build(sampleRaw(TODAY));
  const hr = s.tabs.today.cards.find((c) => c.glyph?.type === 'hrday');
  assert.equal(hr.glyph.values.length, 288);
  assert.equal(hr.glyph.kinds.length, 288);
  assert.equal(hr.glyph.values[287], null); // nothing after the last sample at 14:15 local
  assert.ok(hr.glyph.values[170] > 0); // 14:10 local is 10:10 UTC
  const zones = s.tabs.move.cards.find((c) => c.chip.text === 'Heart rate zones');
  assert.match(zones.sub, /189 bpm/); // 220 minus an age of 31
  assert.ok(zones.rows.length >= 1 && zones.rows.every((r) => /^Zone \d/.test(r.k)));
});

test('the new feeds can all be missing without breaking a screen', () => {
  const raw = sampleRaw(TODAY);
  for (const k of ['heartrate', 'enhanced_tag', 'tag', 'session', 'battery', 'ring_configuration', 'rest_mode_period']) raw[k] = null;
  for (const p of raw.sleep) { delete p.hrv; delete p.movement_30_sec; }
  const s = build(raw);
  const hr = s.tabs.today.cards.find((c) => c.glyph?.type === 'hrday');
  assert.ok(!hr || /^[s ]+$/.test(hr.glyph.kinds)); // without daytime samples only the night's own readings remain
  assert.ok(s.tabs.body.cards.some((c) => c.chip.text === 'Only in the Oura app'));
  for (const tab of Object.values(s.tabs)) for (const c of tab.cards) assert.ok(c.chip?.text, 'every card keeps a chip');
});
