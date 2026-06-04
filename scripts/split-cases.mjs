// Split cases.json into small batch files so each classifier agent reads one slice.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const OUT = join(process.cwd(), '.e404', 'review');
const BDIR = join(OUT, 'batches');
try { rmSync(BDIR, { recursive: true, force: true }); } catch {}
mkdirSync(BDIR, { recursive: true });
const data = JSON.parse(readFileSync(join(OUT, 'cases.json'), 'utf8'));
const data2 = JSON.parse(readFileSync(join(OUT, 'cases2.json'), 'utf8'));
const data3 = JSON.parse(readFileSync(join(OUT, 'cases3.json'), 'utf8'));
function chunk(arr, n) { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; }
const SPEC_N = 25, INT_N = 33, REQ_N = 25, LONG_N = 15;
const specBatches = chunk(data.specCases, SPEC_N);
const intBatches = chunk(data.interruptCases, INT_N);
const reqBatches = chunk(data2.requestCases, REQ_N);
const longBatches = chunk(data3.longCases, LONG_N);
const manifest = { spec: [], interrupt: [], request: [], long: [] };
specBatches.forEach((b, i) => { const p = join(BDIR, `spec-${String(i).padStart(2, '0')}.json`); writeFileSync(p, JSON.stringify(b)); manifest.spec.push({ path: p, count: b.length }); });
intBatches.forEach((b, i) => { const p = join(BDIR, `int-${String(i).padStart(2, '0')}.json`); writeFileSync(p, JSON.stringify(b)); manifest.interrupt.push({ path: p, count: b.length }); });
reqBatches.forEach((b, i) => { const p = join(BDIR, `req-${String(i).padStart(2, '0')}.json`); writeFileSync(p, JSON.stringify(b)); manifest.request.push({ path: p, count: b.length }); });
longBatches.forEach((b, i) => { const p = join(BDIR, `long-${String(i).padStart(2, '0')}.json`); writeFileSync(p, JSON.stringify(b)); manifest.long.push({ path: p, count: b.length }); });
writeFileSync(join(BDIR, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log('spec', specBatches.length, 'interrupt', intBatches.length, 'request', reqBatches.length, 'long', longBatches.length);
console.log('longPaths', JSON.stringify(manifest.long.map(s => s.path)));
