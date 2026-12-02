// _selftest/selftest.mjs
// Proves that settle.mjs can actually close a window and that the chain stays
// intact afterwards. Creates a synthetic prediction whose window already ended,
// settles it against real public data, then verifies the ledger.
//
// Run inside a throwaway copy of the repo:
//     node _selftest/selftest.mjs
//
// It refuses to run if the copy already contains published records, so it can
// never pollute the real history.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE = process.execPath;

function fail(msg) {
  console.error('SELFTEST FAIL: ' + msg);
  process.exit(1);
}

const idxPath = path.join(ROOT, 'index', 'LEDGER.jsonl');
if (fs.existsSync(idxPath) && fs.readFileSync(idxPath, 'utf8').trim().length > 0) {
  fail('refusing to run: this copy already has published records. Use a throwaway copy.');
}

const { publish } = await import(pathToFileURL(path.join(ROOT, 'src', 'lib', 'ledger.mjs')).href);
const { iso } = await import(pathToFileURL(path.join(ROOT, 'src', 'lib', 'util.mjs')).href);

// Window that ended 24h ago: settles immediately, uses real market data.
const now = Date.now();
const BAR = 300000;
const startMs = Math.floor((now - 48 * 3600 * 1000) / BAR) * BAR;
const endMs = startMs + 288 * BAR;
const id = `p-selftest-${new Date(startMs).toISOString().slice(0, 10)}`;

const payload = {
  schema: 'btc-vol-forecast/1',
  model: 'VOL_V1-SELFTEST',
  id,
  issuedAtIso: iso(startMs - 60000),
  issuedAtMs: startMs - 60000,
  dataCutoffIso: iso(startMs - BAR),
  lastClosedBarIso: iso(startMs - BAR),
  window: { startIso: iso(startMs), endIso: iso(endMs), startMs, endMs, bars: 288 },
  target: { metric: 'amplitude_pct' },
  prediction: {
    amplitudeMedianPct: 4.0,
    amplitudeP10Pct: 1.8,
    amplitudeP90Pct: 8.0,
    largeMoveThresholdPct: 2.0,
    pLargeMove: 0.7,
  },
  inputs: { estimator: 'vol96', scale: 0.001 },
  calibration: { samples: 1, holdoutSamples: 1 },
  source: { exchange: 'binance', endpoint: 'public /api/v3/klines', symbol: 'BTCUSDT', interval: '5m', readOnly: true },
};

publish(ROOT, { type: 'prediction', id, payload });
console.log(`[selftest] synthetic prediction published: ${id}`);
console.log(`[selftest] window ${iso(startMs)} -> ${iso(endMs)} (already closed)`);

console.log('[selftest] running settle.mjs ...');
const settle = spawnSync(NODE, [path.join(ROOT, 'src', 'settle.mjs')], { cwd: ROOT, encoding: 'utf8' });
process.stdout.write(settle.stdout || '');
process.stderr.write(settle.stderr || '');
if (settle.status !== 0) fail(`settle.mjs exited ${settle.status}`);

const settleFiles = fs.existsSync(path.join(ROOT, 'settlements'))
  ? fs.readdirSync(path.join(ROOT, 'settlements')).filter((f) => f.endsWith('.json'))
  : [];
if (settleFiles.length !== 1) fail(`expected 1 settlement, found ${settleFiles.length}`);
const st = JSON.parse(fs.readFileSync(path.join(ROOT, 'settlements', settleFiles[0]), 'utf8'));
if (!(st.realised.amplitudePct > 0)) fail('realised amplitude is not positive');
if (!st.scoring || typeof st.scoring.inBand80 !== 'boolean') fail('scoring block missing');
if (st.realised.barsObserved < 280) fail(`too few bars observed: ${st.realised.barsObserved}`);

console.log(`[selftest] realised amplitude ${st.realised.amplitudePct}% over ${st.realised.barsObserved} bars`);
console.log(`[selftest] inBand80=${st.scoring.inBand80} absErr=${st.scoring.absoluteErrorPct}pp brier=${st.scoring.brierLargeMove}`);
console.log(`[selftest] forecastSha256 linked: ${!!st.forecastSha256}`);

console.log('[selftest] running verify-ledger.mjs ...');
const verify = spawnSync(NODE, [path.join(ROOT, 'verify-ledger.mjs')], { cwd: ROOT, encoding: 'utf8' });
process.stdout.write(verify.stdout || '');
if (verify.status !== 0) fail('verify-ledger.mjs rejected the chain');

console.log('SELFTEST PASS');
