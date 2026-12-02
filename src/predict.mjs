// src/predict.mjs
// Daily entry point. Fetches public data, fits the calibration, publishes one
// signed-chained forecast for the next 24h window.
//
// Usage:  node src/predict.mjs [--dry-run]
//
// No API key. No account. No orders. Read-only public market data.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

import { fetchKlines } from './lib/klines.mjs';
import { buildSamples, fit, forecast, MODEL_ID, BAR_MS } from './lib/volmodel.mjs';
import { publish, verifyChain } from './lib/ledger.mjs';
import { buildPosts, buildPostFile } from './lib/social.mjs';
import { iso, utc8DateString, mean, std } from './lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'github.com/xuchuran/btc-vol-forecast';

const HISTORY_BARS = Number(process.env.VOL_HISTORY_BARS || 30000); // ~104 days of 5m
const WINDOW_BARS = 288;                                            // 24h
const LARGE_MOVE_THRESHOLD_PCT = Number(process.env.VOL_THRESHOLD_PCT || 2.0);
const DRY_RUN = process.argv.includes('--dry-run');

function logReturns(bars) {
  const r = [];
  for (let i = 1; i < bars.length; i++) r.push(Math.log(bars[i].close / bars[i - 1].close));
  return r;
}

async function main() {
  const now = Date.now();
  console.log(`[predict] model=${MODEL_ID} history=${HISTORY_BARS} bars`);

  const bars = await fetchKlines({ symbol: 'BTCUSDT', interval: '5m', count: HISTORY_BARS });
  if (bars.length < WINDOW_BARS + 500) {
    throw new Error(`not enough history: ${bars.length} bars`);
  }
  const lastBar = bars[bars.length - 1];
  console.log(`[predict] got ${bars.length} bars, last closed bar ${iso(lastBar.openTime)}`);
  console.log(`[predict] last close ${lastBar.close}`);

  const samples = buildSamples(bars, { windowBars: WINDOW_BARS, step: 12 });
  const fitted = fit(samples, WINDOW_BARS, { thresholdPct: LARGE_MOVE_THRESHOLD_PCT });
  const dg = fitted.diagnostics;
  const ev = dg.evaluation;
  console.log(`[predict] samples=${dg.samples}  train=${dg.trainSamples} valid=${dg.validSamples} test=${dg.holdoutSamples}`);
  console.log('[predict] test-slice scores (lower pinball / higher coverage=80 is the target):');
  const fmtSkill = (e) => (typeof e.skillVsBaseline === 'number' ? `${(e.skillVsBaseline * 100).toFixed(1)}%` : '  -  ');
  for (const name of ['har', 'ratio', 'baseline']) {
    const e = ev[name];
    console.log(`[predict]   ${name.padEnd(8)} pinball=${e.pinball.toFixed(6)}  skill=${fmtSkill(e)}  coverage80=${e.coverage80.toFixed(1)}%  MAE=${e.maePp.toFixed(2)}pp`);
  }
  for (const s of fitted.selection) {
    console.log(`[predict]   ratio scale ${s.estimator.padEnd(7)} validPinball=${s.holdoutPinball.toFixed(6)} k=${s.bandMultiplier}`);
  }

  const fc = forecast(bars, fitted, { largeMoveThresholdPct: LARGE_MOVE_THRESHOLD_PCT });

  // Window starts at the next 5m boundary, with at least 60s of lead time.
  const startMs = Math.ceil((now + 60000) / BAR_MS) * BAR_MS;
  const endMs = startMs + WINDOW_BARS * BAR_MS;
  const id = `p-${new Date(startMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`;

  const rets = logReturns(bars);
  const tail = (n) => std(rets.slice(rets.length - n));

  const payload = {
    schema: 'btc-vol-forecast/1',
    model: MODEL_ID,
    id,
    issuedAtIso: iso(now),
    issuedAtMs: now,
    dataCutoffIso: iso(lastBar.closeTime),
    lastClosedBarIso: iso(lastBar.openTime),
    window: {
      startIso: iso(startMs),
      endIso: iso(endMs),
      startMs,
      endMs,
      bars: WINDOW_BARS,
      localDateUtc8: utc8DateString(startMs),
    },
    target: {
      metric: 'amplitude_pct',
      definition: '( max(high) - min(low) ) / open_at_window_start * 100',
      note: 'Direction is NOT predicted. T593U measured direction AUC 0.5224 out of sample, below trading cost.',
    },
    prediction: {
      primary: fc.primary,
      amplitudeMedianPct: +fc.amplitudeMedianPct.toFixed(4),
      amplitudeP10Pct: +fc.amplitudeP10Pct.toFixed(4),
      amplitudeP90Pct: +fc.amplitudeP90Pct.toFixed(4),
      largeMoveThresholdPct: fc.thresholdPct,
      pLargeMove: +fc.pLargeMove.toFixed(4),
      // all three brains, same window, published together so the comparison
      // cannot be made after the fact
      brains: Object.fromEntries(Object.entries(fc.brains).map(([k, v]) => [k, {
        medianPct: v.medianPct,
        p10Pct: v.p10Pct,
        p90Pct: v.p90Pct,
        pLargeMove: v.pLarge,
        bandMultiplier: v.bandMultiplier,
      }])),
    },
    inputs: {
      estimator: fc.estimator,
      scale: fc.scale,
      lastClose: lastBar.close,
      vol12: tail(12),
      vol48: tail(48),
      vol96: tail(96),
      ratioQ10: +fitted.q10.toFixed(6),
      ratioQ50: +fitted.q50.toFixed(6),
      ratioQ90: +fitted.q90.toFixed(6),
    },
    calibration: {
      samples: dg.samples,
      split: ev.split,
      trainSamples: dg.trainSamples,
      validSamples: dg.validSamples,
      holdoutSamples: dg.holdoutSamples,
      holdoutPinball: +dg.holdoutPinball.toFixed(6),
      baselineHoldoutPinball: +dg.baselineHoldoutPinball.toFixed(6),
      skillVsBaseline: +dg.skillVsBaseline.toFixed(4),
      holdoutMaePp: +dg.holdoutMaePp.toFixed(4),
      holdoutCoverage80Pct: +dg.holdoutCoverage80Pct.toFixed(2),
      targetCoverage80Pct: 80,
      test: {
        har: ev.har,
        ratio: ev.ratio,
        baseline: ev.baseline,
      },
      estimatorSelection: fitted.selection.map((s) => ({
        estimator: s.estimator,
        holdoutPinball: +s.holdoutPinball.toFixed(6),
        bandMultiplier: s.bandMultiplier,
      })),
    },
    source: {
      exchange: 'binance',
      endpoint: 'public /api/v3/klines',
      symbol: 'BTCUSDT',
      interval: '5m',
      barsFetched: bars.length,
      readOnly: true,
    },
  };

  console.log('');
  console.log('=== FORECAST ===');
  console.log(`window      ${iso(startMs)}  ->  ${iso(endMs)}`);
  console.log(`primary brain: ${fc.primary}`);
  for (const [name, b] of Object.entries(fc.brains)) {
    console.log(`  ${name.padEnd(8)} median ${b.medianPct}%   band ${b.p10Pct}% .. ${b.p90Pct}%   P(>${fc.thresholdPct}%)=${b.pLarge}`);
  }

  if (DRY_RUN) {
    console.log('\n[dry-run] nothing written.');
    return;
  }

  const { entry, filePath } = publish(ROOT, { type: 'prediction', id, payload });
  console.log('');
  console.log(`[predict] wrote ${filePath}`);
  console.log(`[predict] seq=${entry.seq} sha256=${entry.sha256}`);

  // ---- daily post draft (for X / any public channel) ----
  let lastSettlement = null;
  const scorePath = path.join(ROOT, 'index', 'SCORECARD.json');
  if (fs.existsSync(scorePath)) {
    try {
      const sc = JSON.parse(fs.readFileSync(scorePath, 'utf8').replace(/^\uFEFF/, ''));
      const hist = sc.history || [];
      if (hist.length) lastSettlement = hist[hist.length - 1];
    } catch { /* scorecard is optional */ }
  }

  const posts = buildPosts({ prediction: payload, lastSettlement, digest: entry.sha256, repo: REPO, seq: entry.seq });
  const postFile = path.join(ROOT, 'out', `POST-${id}.md`);
  fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });
  fs.writeFileSync(postFile, buildPostFile({ posts, prediction: payload, digest: entry.sha256 }), 'utf8');

  // plain-text copies: the batch file pipes these straight into the clipboard so
  // the daily post is one paste away, no file hunting.
  fs.writeFileSync(path.join(ROOT, 'out', 'tweet.txt'), posts.en, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'out', 'tweet-zh.txt'), posts.zh, 'utf8');

  console.log('');
  console.log('=== POST (en) ===');
  console.log(posts.en);
  console.log(`--- ${posts.en.length}/280 chars ---`);
  console.log('');
  console.log(`[predict] post draft: ${postFile}`);

  const check = verifyChain(ROOT);
  console.log(`[predict] chain ok=${check.ok} entries=${check.entries}`);
  if (!check.ok) {
    console.error(check.problems.join('\n'));
    process.exitCode = 2;
    return;
  }

  console.log('');
  console.log('--- next ---');
  console.log(`cd "${ROOT}"`);
  console.log(`git add -A && git commit -m "forecast ${payload.window.localDateUtc8} ${id}" && git push`);
  console.log(`(hash ${entry.sha256})`);
}

main().catch((e) => {
  // Re-running inside the same 5m window is not an error: the record for that
  // window already exists and must never be overwritten. Treat as a no-op so a
  // double click does not look like a crash.
  if (/refusing to overwrite existing record/i.test(e.message)) {
    console.log('');
    console.log('[predict] this window is already published - nothing to do (no record touched).');
    return;
  }
  console.error('FATAL:', e.message);
  process.exit(1);
});

