// Readout: a personal Oura dashboard. Zero dependencies; needs Node 18 or newer.
//   node server.mjs            then open http://localhost:8765
// The Oura token never leaves this process: the browser only ever sees the computed summary.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOura, AuthError } from './lib/oura.mjs';
import { buildSummary } from './lib/summary.mjs';
import { sampleRaw } from './lib/sample.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// Settings may live in a .env file beside this one (see .env.example). Needs Node 20.12; older versions use the real environment only.
try { process.loadEnvFile?.(path.join(ROOT, '.env')); } catch { /* no .env file: fine */ }
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 8765; // matches the registered redirect URI
const HOST = process.env.HOST || '127.0.0.1';
const REDIRECT = process.env.OURA_REDIRECT_URI || `http://localhost:${PORT}/callback`;
const oura = createOura({ dir: process.env.OURA_DIR || path.join(ROOT, 'oura'), redirectUri: REDIRECT });

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

// Local calendar date of this machine: Oura's `day` fields are local dates.
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let cache = null; // { key, at, body }
async function summary(fresh) {
  const today = localToday();
  const st = oura.status();
  const mode = st.hasToken ? 'live' : 'sample';
  const key = `${mode}:${today}`;
  if (!fresh && cache && cache.key === key && Date.now() - cache.at < 5 * 60 * 1000) return cache.body;

  const fetchedAt = new Date().toISOString();
  let body;
  if (mode === 'sample') {
    body = buildSummary(sampleRaw(today), { today, mode, fetchedAt });
  } else {
    const raw = await oura.pull({ today });
    if (raw.authError && !raw.daily_readiness && !raw.daily_sleep) throw new AuthError(raw.authError);
    body = buildSummary(raw, { today, mode, fetchedAt });
  }
  body.meta.connect = { canConnect: st.canConnect, source: st.source };
  cache = { key, at: Date.now(), body };
  return body;
}

function send(res, status, body, type = 'application/json') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
  try {
    if (url.pathname === '/api/summary') {
      return send(res, 200, await summary(url.searchParams.has('fresh')));
    }
    if (url.pathname === '/auth/start') {
      res.writeHead(302, { Location: oura.authorizeUrl() });
      return res.end();
    }
    if (url.pathname === '/callback') {
      if (url.searchParams.get('error')) return send(res, 400, `Oura declined: ${url.searchParams.get('error')}`, 'text/plain');
      await oura.finishAuthorize({ code: url.searchParams.get('code'), state: url.searchParams.get('state') });
      cache = null;
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const base = rel.startsWith('design/') ? ROOT : PUBLIC;
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', 'text/plain');
    return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
  } catch (err) {
    if (err instanceof AuthError) return send(res, 401, { error: 'auth', message: err.message });
    console.error(err);
    return send(res, 502, { error: 'upstream', message: err.message ?? 'Unexpected error' });
  }
});

// Inside the Mac app the window holds this process's stdin open. When the window goes away, so does the server.
if (process.env.READOUT_SHELL) {
  process.stdin.resume();
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('error', () => process.exit(0));
}

server.listen(PORT, HOST, () => {
  const st = oura.status();
  console.log(`Readout on http://localhost:${PORT}  (${st.hasToken ? `live Oura data, token from ${st.source}` : 'sample data: no Oura token found'})`);
});
