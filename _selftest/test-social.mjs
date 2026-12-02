import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPosts, buildPostFile } from '../src/lib/social.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'predictions', 'p-20261202T060500Z.json'), 'utf8'));
const payload = raw.payload ?? raw;

const fakeSettlement = {
  forecastMedianPct: payload.prediction.amplitudeMedianPct,
  realisedPct: 4.8031,
  inBand80: true,
};

// case 1: no history
const a = buildPosts({ prediction: payload, lastSettlement: null, digest: '348802f8e054e8623b63b7017900bfe1799f4fdb97e33b7f51e8f0f5ece3eac5', repo: 'github.com/xuchuran/btc-vol-forecast' });
console.log('--- EN (no history) ---');
console.log(a.en);
console.log(`len=${a.en.length}`);
console.log('--- ZH (no history) ---');
console.log(a.zh);
console.log(`len=${a.zh.length}`);

// case 2: with history
const b = buildPosts({ prediction: payload, lastSettlement: fakeSettlement, digest: '348802f8e054e8623b63b7017900bfe1799f4fdb97e33b7f51e8f0f5ece3eac5', repo: 'github.com/xuchuran/btc-vol-forecast' });
console.log('--- EN (with history) ---');
console.log(b.en);
console.log(`len=${b.en.length}`);
if (b.en.length > 280) { console.error('FAIL: EN over 280 chars'); process.exit(1); }
if (a.en.length > 280) { console.error('FAIL: EN(no history) over 280 chars'); process.exit(1); }

// CJK counts as weight 2 on X; approximate the real weighted length
const weigh = (s) => [...s].reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1), 0);
console.log(`zh weighted=${weigh(b.zh)} (X counts CJK as 2)`);
if (weigh(b.zh) > 280) { console.error('FAIL: ZH over 280 weighted'); process.exit(1); }

// Samples live beside the test, never in out/: that folder only holds real
// records, and a sample carrying a fabricated settlement line must not sit
// where a reader (or the author) could mistake it for today's post.
fs.mkdirSync(path.join(ROOT, '_selftest', 'fixtures'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '_selftest', 'fixtures', 'POST_sample.md'), buildPostFile({ posts: b, prediction: payload, digest: '348802f8e054e8623b63b7017900bfe1799f4fdb97e33b7f51e8f0f5ece3eac5' }), 'utf8');
console.log('OK');
