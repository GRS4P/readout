// Builds the static demo into dist/demo: the page, plus the four modules that turn Oura-shaped data into
// the view model. No server and no token: the demo computes its summary in the browser from sample data.
//   node scripts/build-demo.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'dist', 'demo');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const repo = String(pkg.repository?.url ?? '').replace(/^git\+/, '').replace(/\.git$/, '');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.mkdirSync(path.join(out, 'lib'));
for (const file of ['summary.mjs', 'more.mjs', 'util.mjs', 'sample.mjs']) fs.copyFileSync(path.join(root, 'lib', file), path.join(out, 'lib', file));

// The page switches to demo mode on this attribute; nothing else differs from the served app.
const index = path.join(out, 'index.html');
const html = fs.readFileSync(index, 'utf8');
if (!html.includes('<html lang="en">')) throw new Error('index.html changed: the demo flag has nowhere to go');
fs.writeFileSync(index, html.replace('<html lang="en">', `<html lang="en" data-demo data-repo="${repo}">`));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`Demo built in ${path.relative(root, out)}`);
