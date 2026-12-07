// The server's own guards: files stay inside their folders, and only local names are answered.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 18765 + (process.pid % 1000);

// fetch would normalise the path and refuse a custom Host, so speak HTTP directly.
const get = (pathname, host = `127.0.0.1:${PORT}`) =>
  new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: pathname, headers: { Host: host } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });

test('static files stay in their folders and foreign hosts are refused', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'readout-test-'));
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', OURA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('server exited'))); });

  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/design/sheet.html')).status, 200);
  for (const p of ['/design/..%2fpackage.json', '/design/..%2f.env.example', '/design/%2e%2e%2fserver.mjs', '/..%2fpackage.json', '/design/..%5cpackage.json']) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal((await get('/%E0')).status, 400);

  assert.equal((await get('/', `localhost:${PORT}`)).status, 200);
  assert.equal((await get('/', `[::1]:${PORT}`)).status, 200);
  assert.equal((await get('/', 'evil.example')).status, 403);
  assert.equal((await get('/', 'machine.local')).status, 403); // only answered on a shared bind
  assert.equal((await get('/', 'not a host')).status, 403);
});
