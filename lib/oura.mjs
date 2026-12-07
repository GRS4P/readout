// Oura API v2 client: token handling and one batched pull of everything the app shows.
// Follows conventions checked against the live API: date semantics, pagination, field trimming.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const API = 'https://api.ouraring.com';
const AUTHORIZE = 'https://cloud.ouraring.com/oauth/authorize';
const TOKEN_URL = `${API}/oauth/token`;
const UA = 'Readout/1.0';
const SCOPES = 'email personal daily heartrate workout tag session spo2 heart_health';
const OWNER = 'readout';

export class AuthError extends Error {}

const readTrim = (file) => {
  try {
    return fs.readFileSync(file, 'utf8').trim() || null;
  } catch {
    return null;
  }
};

export function createOura({ dir, redirectUri }) {
  const tokensFile = path.join(dir, 'tokens.json');
  const pending = new Map(); // state -> code_verifier

  const client = () => ({
    id: process.env.OURA_CLIENT_ID || readTrim(path.join(dir, 'client_id')),
    secret: process.env.OURA_CLIENT_SECRET || readTrim(path.join(dir, 'client_secret')),
  });

  function readTokens() {
    try {
      return JSON.parse(fs.readFileSync(tokensFile, 'utf8'));
    } catch {
      return null;
    }
  }

  // Persist atomically before the new pair is used: refresh tokens are single-use.
  function writeTokens(tokens) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${tokensFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(tokens, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, tokensFile);
  }

  function status() {
    const t = readTokens();
    const c = client();
    return {
      hasToken: !!(process.env.OURA_ACCESS_TOKEN || t?.access_token),
      source: process.env.OURA_ACCESS_TOKEN ? 'env' : t?.access_token ? 'tokens.json' : null,
      canConnect: !!(c.id && c.secret),
      ownsRefresh: t?.owner === OWNER,
    };
  }

  function accessToken() {
    return process.env.OURA_ACCESS_TOKEN || readTokens()?.access_token || null;
  }

  async function tokenRequest(form) {
    const c = client();
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
      body: new URLSearchParams({ ...form, client_id: c.id, client_secret: c.secret }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) throw new AuthError(`Token request failed (${res.status}): ${body.error ?? body.detail ?? 'unknown'}`);
    return body;
  }

  let refreshing = null;
  // Only refresh a token pair this app obtained itself. A tokens.json copied from elsewhere
  // has another owner, and spending its refresh token would lock that owner out.
  async function refresh(rejected) {
    const t = readTokens();
    if (!t?.refresh_token || t.owner !== OWNER || process.env.OURA_ACCESS_TOKEN) {
      throw new AuthError('The access token was rejected and this app does not own its refresh token. Put a fresh access token in place, or connect through /auth/start.');
    }
    // A slower request that failed on the old token must not spend the new pair's refresh token.
    if (!refreshing && rejected && t.access_token && t.access_token !== rejected) return;
    refreshing ??= (async () => {
      try {
        const next = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
        writeTokens({ ...next, owner: OWNER, obtained_at: new Date().toISOString() });
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  function authorizeUrl() {
    const c = client();
    if (!c.id || !c.secret) throw new AuthError('No client_id / client_secret configured.');
    const verifier = crypto.randomBytes(48).toString('base64url');
    const state = crypto.randomBytes(16).toString('base64url');
    pending.set(state, verifier);
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: c.id,
      redirect_uri: redirectUri,
      scope: SCOPES,
      state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    return `${AUTHORIZE}?${q}`;
  }

  async function finishAuthorize({ code, state }) {
    const verifier = pending.get(state);
    if (!verifier) throw new AuthError('Unknown or expired authorization state.');
    pending.delete(state);
    const tokens = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier });
    writeTokens({ ...tokens, owner: OWNER, obtained_at: new Date().toISOString() });
  }

  async function get(pathname, params = {}, retried = false) {
    const token = accessToken();
    if (!token) throw new AuthError('No access token.');
    const url = new URL(API + pathname);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': UA, Accept: 'application/json' } });
    if (res.status === 401 && !retried) {
      await refresh(token);
      return get(pathname, params, true);
    }
    if (res.status === 429 && !retried) {
      const wait = Math.min(30, Number(res.headers.get('retry-after')) || 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      return get(pathname, params, true);
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const detail = typeof body.detail === 'string' ? body.detail : res.statusText;
      const err = res.status === 401 ? new AuthError(detail) : new Error(`${res.status} ${detail}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  // Follow next_token, re-sending the same date params (required by the API).
  async function listAll(collection, params) {
    const out = [];
    let next = null;
    for (let page = 0; page < 40; page++) {
      const body = await get(`/v2/usercollection/${collection}`, next ? { ...params, next_token: next } : params);
      out.push(...(body.data ?? []));
      next = body.next_token;
      if (!next) break;
    }
    return out;
  }

  const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  async function pull({ today, days = 90 }) {
    const start = shift(today, -days);
    const daily = { start_date: start, end_date: today }; // filtered on `day`, end inclusive
    const events = { start_date: shift(start, -1), end_date: shift(today, 2) }; // start timestamp, end exclusive: pad
    const sleepFields =
      'id,day,type,bedtime_start,bedtime_end,total_sleep_duration,deep_sleep_duration,rem_sleep_duration,light_sleep_duration,awake_time,time_in_bed,efficiency,latency,average_hrv,average_heart_rate,lowest_heart_rate,average_breath,restless_periods,sleep_phase_5_min,heart_rate,hrv,movement_30_sec';
    const activityFields =
      'id,day,score,steps,active_calories,total_calories,target_calories,target_meters,meters_to_target,equivalent_walking_distance,high_activity_time,medium_activity_time,low_activity_time,sedentary_time,resting_time,non_wear_time,inactivity_alerts,medium_activity_met_minutes,high_activity_met_minutes,low_activity_met_minutes,average_met_minutes,class_5_min,contributors,timestamp';

    const jobs = {
      personal_info: () => get('/v2/usercollection/personal_info'),
      ring_configuration: () => listAll('ring_configuration', {}),
      daily_readiness: () => listAll('daily_readiness', daily),
      daily_sleep: () => listAll('daily_sleep', daily),
      daily_activity: () => listAll('daily_activity', { ...daily, fields: activityFields }),
      daily_spo2: () => listAll('daily_spo2', daily),
      daily_stress: () => listAll('daily_stress', daily),
      daily_resilience: () => listAll('daily_resilience', daily),
      daily_cardiovascular_age: () => listAll('daily_cardiovascular_age', daily),
      vO2_max: () => listAll('vO2_max', daily),
      sleep_time: () => listAll('sleep_time', daily),
      sleep: () => listAll('sleep', { ...events, fields: sleepFields }),
      workout: () => listAll('workout', { start_date: shift(today, -15), end_date: shift(today, 2) }),
      rest_mode_period: () => listAll('rest_mode_period', events),
      battery_latest: async () => (await get('/v2/usercollection/ring_battery_level', { latest: 'true' })).data?.[0] ?? null,
      // Heart rate samples for yesterday and today, local days. Spacing varies by source (rest 5 min, workout 5 s).
      heartrate: () => listAll('heartrate', { start_datetime: new Date(`${shift(today, -1)}T00:00:00`).toISOString(), end_datetime: new Date(`${shift(today, 1)}T00:00:00`).toISOString() }),
      enhanced_tag: () => listAll('enhanced_tag', events),
      tag: () => listAll('tag', events),
      session: () => listAll('session', events),
      battery: () => listAll('ring_battery_level', { start_datetime: new Date(`${shift(today, -6)}T00:00:00`).toISOString(), end_datetime: new Date(`${shift(today, 1)}T00:00:00`).toISOString() }),
    };

    const raw = { errors: {} };
    const names = Object.keys(jobs);
    const results = await Promise.allSettled(names.map((n) => jobs[n]()));
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') raw[names[i]] = r.value;
      else {
        raw[names[i]] = null;
        raw.errors[names[i]] = r.reason?.message ?? 'failed';
        if (r.reason instanceof AuthError) raw.authError = r.reason.message;
      }
    });
    // personal_info has no data envelope; strip identifiers the app never shows.
    if (raw.personal_info) raw.personal_info = { age: raw.personal_info.age ?? null };
    return raw;
  }

  return { status, pull, authorizeUrl, finishAuthorize };
}
