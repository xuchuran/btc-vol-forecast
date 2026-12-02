// src/settle.mjs
// Closes every forecast whose window has ended: fetches the realised bars from
// the same public endpoint, measures the realised amplitude, records the
// outcome in the hash chain, and refreshes the running scorecard.
//
// Usage: node src/settle.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchWindowBars } from './lib/klines.mjs';
import { publish, readIndex, verifyChain } from './lib/ledger.mjs';
import { iso, mean, median } from './lib/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SETTLE_GRACE_MS = 5 * 60 * 1000;
const MIN_BARS_EXPECTED = 280;

function listPredictions() {
  const dir = path.join(ROOT, 'predictions');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const p = path.join(dir, f);
      return { file: f, path: p, body: JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) };
    })
    .sort((a, b) => a.body.window.startMs - b.body.window.startMs);
}

function settledIds() {
  return new Set(readIndex(ROOT).filter((e) => e.type === 'settlement').map((e) => e.id));
}

function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 3) return null;
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  if (da === 0 || db === 0) return null;
  return num / Math.sqrt(da * db);
}

async function main() {
  const now = Date.now();
  const preds = listPredictions();
  const done = settledIds();
  let closed = 0;

  for (const p of preds) {
    const w = p.body.window;
    if (done.has(p.body.id)) continue;
    if (w.endMs + SETTLE_GRACE_MS > now) continue;

    const bars = await fetchWindowBars(w.startMs, w.endMs, '5m', 'BTCUSDT');
    if (bars.length < MIN_BARS_EXPECTED) {
      console.log(`[settle] ${p.body.id}: only ${bars.length} bars, skipping this round`);
      continue;
    }

    let hi = -Infinity;
    let lo = Infinity;
    for (const b of bars) {
      if (b.high > hi) hi = b.high;
      if (b.low < lo) lo = b.low;
    }
    const open = bars[0].open;
    const amplitudePct = ((hi - lo) / open) * 100;
    const pr = p.body.prediction;

    const inBand = amplitudePct >= pr.amplitudeP10Pct && amplitudePct <= pr.amplitudeP90Pct;
    const wasLarge = amplitudePct > pr.largeMoveThresholdPct;

    // Every brain the forecast published is scored on this same realised number,
    // so "which brain is better" is a paired comparison, not two datasets.
    const brainEntries = pr.brains && Object.keys(pr.brains).length
      ? Object.entries(pr.brains)
      : [['primary', {
        medianPct: pr.amplitudeMedianPct,
        p10Pct: pr.amplitudeP10Pct,
        p90Pct: pr.amplitudeP90Pct,
        pLargeMove: pr.pLargeMove,
      }]];
    const pin = (x, p, q) => (x >= p ? q * (x - p) : (1 - q) * (p - x));
    const brainScores = {};
    for (const [name, b] of brainEntries) {
      brainScores[name] = {
        inBand80: amplitudePct >= b.p10Pct && amplitudePct <= b.p90Pct,
        absoluteErrorPct: +Math.abs(amplitudePct - b.medianPct).toFixed(4),
        pinball: +(pin(amplitudePct, b.p10Pct, 0.10) + pin(amplitudePct, b.medianPct, 0.50) + pin(amplitudePct, b.p90Pct, 0.90)).toFixed(6),
        brierLargeMove: +((b.pLargeMove - (wasLarge ? 1 : 0)) ** 2).toFixed(6),
        forecast: b,
      };
    }

    const payload = {
      schema: 'btc-vol-forecast/1',
      type: 'settlement',
      model: p.body.model,
      id: p.body.id,
      forecastId: p.body.id,
      forecastFile: `predictions/${p.file}`,
      forecastSha256: readIndex(ROOT).find((e) => e.id === p.body.id && e.type === 'prediction')?.sha256 || null,
      window: w,
      forecast: pr,
      realised: {
        amplitudePct: +amplitudePct.toFixed(4),
        high: hi,
        low: lo,
        open,
        barsObserved: bars.length,
        firstBarIso: iso(bars[0].openTime),
        lastBarIso: iso(bars[bars.length - 1].openTime),
      },
      scoring: {
        inBand80: inBand,
        absoluteErrorPct: +Math.abs(amplitudePct - pr.amplitudeMedianPct).toFixed(4),
        brierLargeMove: +((pr.pLargeMove - (wasLarge ? 1 : 0)) ** 2).toFixed(6),
        wasLargeMove: wasLarge,
        brains: brainScores,
      },
      settledAtIso: iso(now),
      source: {
        exchange: 'binance',
        endpoint: 'public /api/v3/klines',
        symbol: 'BTCUSDT',
        interval: '5m',
        readOnly: true,
      },
    };

    publish(ROOT, { type: 'settlement', id: p.body.id, payload });
    console.log(`[settle] ${p.body.id}: actual=${amplitudePct.toFixed(3)}% forecast=${pr.amplitudeMedianPct}% inBand=${inBand} large=${wasLarge}`);
    closed++;
  }

  // Rebuild the scorecard from disk.
  const allPred = new Map(preds.map((p) => [p.body.id, p.body]));
  const settlements = readIndex(ROOT)
    .filter((e) => e.type === 'settlement')
    .map((e) => {
      const fp = path.join(ROOT, e.file);
      return fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, 'utf8').replace(/^\uFEFF/, '')) : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.window.startMs - b.window.startMs);

  const n = settlements.length;

  // Per-brain scores over the settled windows, plus the paired difference that
  // actually answers "is the main brain better than the baseline brain".
  const brainNames = [...new Set(settlements.flatMap((s) => Object.keys(s.scoring.brains || {})))];
  const brainMetrics = {};
  for (const name of brainNames) {
    const rows = settlements.map((s) => s.scoring.brains?.[name]).filter(Boolean);
    if (!rows.length) continue;
    brainMetrics[name] = {
      n: rows.length,
      coverage80Pct: +((rows.filter((r) => r.inBand80).length / rows.length) * 100).toFixed(2),
      maePct: +mean(rows.map((r) => r.absoluteErrorPct)).toFixed(4),
      pinball: +mean(rows.map((r) => r.pinball)).toFixed(6),
      brierLargeMove: +mean(rows.map((r) => r.brierLargeMove)).toFixed(6),
    };
  }
  const paired = settlements.filter((s) => s.scoring.brains?.har && s.scoring.brains?.baseline);
  if (paired.length) {
    const gain = paired.map((s) => s.scoring.brains.baseline.pinball - s.scoring.brains.har.pinball);
    brainMetrics.pairedVsBaseline = {
      windows: paired.length,
      meanPinballGain: +mean(gain).toFixed(6),
      harWins: gain.filter((d) => d > 0).length,
      note: 'positive gain = the main brain beat the constant-quantile brain on that window',
    };
  }

  const scorecard = {
    generatedAtIso: iso(now),
    model: 'VOL_V2',
    settled: n,
    pending: preds.filter((p) => !settlements.some((s) => s.id === p.body.id)).length,
    metrics: n ? {
      coverage80Pct: +(settlements.filter((s) => s.scoring.inBand80).length / n * 100).toFixed(2),
      targetCoverage80Pct: 80,
      maePct: +mean(settlements.map((s) => s.scoring.absoluteErrorPct)).toFixed(4),
      medianAePct: +median(settlements.map((s) => s.scoring.absoluteErrorPct)).toFixed(4),
      brierLargeMove: +mean(settlements.map((s) => s.scoring.brierLargeMove)).toFixed(6),
      correlationPredictedVsActual: (() => {
        const c = pearson(
          settlements.map((s) => s.forecast.amplitudeMedianPct),
          settlements.map((s) => s.realised.amplitudePct),
        );
        return c === null ? null : +c.toFixed(4);
      })(),
    } : null,
    brains: brainMetrics,
    note: 'A forecast is only counted once its window has fully closed. No backfilling, ever.',
    history: settlements.map((s) => ({
      id: s.id,
      windowStartIso: s.window.startIso,
      forecastMedianPct: s.forecast.amplitudeMedianPct,
      realisedPct: s.realised.amplitudePct,
      inBand80: s.scoring.inBand80,
      absoluteErrorPct: s.scoring.absoluteErrorPct,
    })),
  };

  const outFile = path.join(ROOT, 'index', 'SCORECARD.json');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(scorecard, null, 2) + '\n', 'utf8');

  const check = verifyChain(ROOT);
  console.log('');
  console.log(`[settle] newly closed=${closed} total settled=${n} pending=${scorecard.pending}`);
  if (n) {
    console.log(`[settle] coverage80=${scorecard.metrics.coverage80Pct}%  MAE=${scorecard.metrics.maePct}pp  Brier=${scorecard.metrics.brierLargeMove}  corr=${scorecard.metrics.correlationPredictedVsActual}`);
    for (const [name, m] of Object.entries(brainMetrics)) {
      if (name === 'pairedVsBaseline') continue;
      console.log(`[settle] brain ${name.padEnd(8)} n=${m.n}  pinball=${m.pinball}  coverage80=${m.coverage80Pct}%  MAE=${m.maePct}pp`);
    }
    const pv = brainMetrics.pairedVsBaseline;
    if (pv) console.log(`[settle] paired har vs baseline: ${pv.harWins}/${pv.windows} windows won, mean pinball gain ${pv.meanPinballGain}`);
  }
  console.log(`[settle] chain ok=${check.ok} entries=${check.entries}`);
  if (!check.ok) check.problems.forEach((p) => console.error('  ' + p));

  console.log('');
  console.log('--- next ---');
  console.log(`cd "${ROOT}"`);
  console.log(`git add -A && git commit -m "settle ${new Date(now).toISOString().slice(0, 10)} (+${closed})" && git push`);
}

main().catch((e) => {
  console.error('FATAL:', e.message);
  process.exit(1);
});
