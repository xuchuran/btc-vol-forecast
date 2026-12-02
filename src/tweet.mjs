// src/tweet.mjs
// Materialises the day's post from the newest record on disk - always, whether
// or not a new forecast was published this run. Publishing and text generation
// used to be the same code path, which meant a second double-click in the same
// window produced no tweet text at all. This script is idempotent.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPosts, buildPostFile } from './lib/social.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'github.com/xuchuran/btc-vol-forecast';
const OUT = path.join(ROOT, 'out');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

const pdir = path.join(ROOT, 'predictions');
if (!fs.existsSync(pdir)) {
  console.error('[tweet] no predictions directory - run predict.mjs first');
  process.exit(1);
}

const preds = fs
  .readdirSync(pdir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => readJson(path.join(pdir, f)))
  .filter((p) => p && p.window && p.prediction);

if (!preds.length) {
  console.error('[tweet] no prediction records yet');
  process.exit(1);
}

preds.sort((a, b) => b.window.startMs - a.window.startMs);
const latest = preds[0];

const ledgerPath = path.join(ROOT, 'index', 'LEDGER.jsonl');
const ledger = fs
  .readFileSync(ledgerPath, 'utf8')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const entry = ledger.filter((e) => e.id === latest.id).pop() || ledger[ledger.length - 1];

let lastSettlement = null;
const scorePath = path.join(ROOT, 'index', 'SCORECARD.json');
if (fs.existsSync(scorePath)) {
  const sc = readJson(scorePath);
  const hist = sc.history || [];
  if (hist.length) lastSettlement = hist[hist.length - 1];
}

const posts = buildPosts({
  prediction: latest,
  lastSettlement,
  digest: entry.sha256,
  repo: REPO,
  seq: entry.seq,
});

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'tweet.txt'), posts.en, 'utf8');
fs.writeFileSync(path.join(OUT, 'tweet-zh.txt'), posts.zh, 'utf8');
fs.writeFileSync(
  path.join(OUT, `POST-${latest.id}.md`),
  buildPostFile({ posts, prediction: latest, digest: entry.sha256 }),
  'utf8',
);

console.log(`[tweet] record ${latest.id} seq=${entry.seq}`);
console.log(`[tweet] en ${posts.en.length}/280 chars · zh ${posts.zh.length}/280 chars`);
console.log(`[tweet] wrote out/tweet.txt, out/tweet-zh.txt, out/POST-${latest.id}.md`);
