// src/paper.mjs
// Paper-only position sizing. No exchange, no keys, no orders, no money.
//
// Why it exists: "does the model make money" is a different question from "is
// the model calibrated", and the only way to answer it honestly is to write
// down a stake BEFORE the outcome is known. This logs those stakes against a
// market price you provide by hand, so the record cannot be massaged later.
//
// Input (optional): market/<YYYY-MM-DD>.json
//   {
//     "venue": "polymarket",
//     "question": "Will BTC 24h amplitude exceed 2%?",
//     "priceYes": 0.62,          // what one YES share costs right now
//     "brain": "har",            // which brain's probability to use
//     "bankrollUnits": 100,      // nominal, paper only
//     "kellyFraction": 0.25
//   }
//
// Output: paper/ledger.jsonl, one line per decision, plus a console summary.
// A missing market file is normal - it just means no price to compare against.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { iso, utc8DateString } from './lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

function latestPrediction() {
  const dir = path.join(ROOT, 'predictions');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const all = files.map((f) => readJson(path.join(dir, f)))
    .filter((p) => p?.window)
    .sort((a, b) => b.window.startMs - a.window.startMs);
  return all[0];
}

const now = Date.now();
const day = utc8DateString(now);
const pred = latestPrediction();
if (!pred) {
  console.log('[paper] no prediction yet - run src/predict.mjs first');
  process.exit(0);
}

const brainName = 'har';
const modelP = pred.prediction?.brains?.[brainName]?.pLargeMove ?? pred.prediction?.pLargeMove;
const marketFile = path.join(ROOT, 'market', `${day}.json`);

if (!fs.existsSync(marketFile)) {
  console.log(`[paper] no market/${day}.json - nothing to price against.`);
  console.log(`[paper] model says P(>${pred.prediction.largeMoveThresholdPct}%) = ${modelP} for ${pred.window.startIso} .. ${pred.window.endIso}`);
  process.exit(0);
}

const m = readJson(marketFile);
const p = Number(m.priceYes);
if (!(p > 0 && p < 1)) {
  console.error('[paper] priceYes must be between 0 and 1');
  process.exit(1);
}

const edge = modelP - p;
const kelly = (modelP - p) / (1 - p);           // full Kelly on a binary at price p
const frac = Math.max(0, Math.min(kelly * (m.kellyFraction ?? 0.25), 0.02));  // never above 2% of bankroll
const stake = +(frac * (m.bankrollUnits ?? 100)).toFixed(4);

const decision = {
  ts: iso(now),
  id: pred.id,
  windowStartIso: pred.window.startIso,
  question: m.question || null,
  venue: m.venue || null,
  modelProbability: +Number(modelP).toFixed(4),
  marketPrice: p,
  edge: +edge.toFixed(4),
  kellyFull: +kelly.toFixed(4),
  stakedFractionOfBankroll: +frac.toFixed(4),
  stakeUnits: stake,
  paperOnly: true,
  note: stake > 0 ? 'would buy YES at this price' : 'no edge, stand down',
};

const dir = path.join(ROOT, 'paper');
fs.mkdirSync(dir, { recursive: true });
fs.appendFileSync(path.join(dir, 'ledger.jsonl'), JSON.stringify(decision) + '\n', 'utf8');

console.log(`[paper] ${decision.question || pred.id}`);
console.log(`[paper] model ${decision.modelProbability} vs market ${decision.marketPrice}  edge ${decision.edge}`);
console.log(`[paper] ${stake > 0 ? `WOULD BUY ${stake}u (${(frac * 100).toFixed(2)}% of bankroll)` : 'no edge - stand down'}`);
console.log('[paper] logged, no order placed anywhere.');
