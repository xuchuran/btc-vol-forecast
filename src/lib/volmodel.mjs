// src/lib/volmodel.mjs
// VOL_V1 — a deliberately small volatility forecaster.
//
// What it predicts:
//   The 24h amplitude of BTCUSDT, defined as
//     A = (max(high) - min(low)) / open_at_window_start
//   over the forecast window. It does NOT predict direction.
//
// Why that target: T593U measured, out of sample on 19951 rows,
//   direction AUC 0.5224 (below trading cost) vs amplitude AUC 0.7080.
//   Amplitude is the part of the problem that has real structure.
//
// How it works:
//   1. Estimate a volatility scale from trailing data. Candidates:
//      vol12 / vol48 / vol96 (fixed-window realised vol) and ewma94
//      (RiskMetrics decay, reacts to regime shifts faster).
//   2. Normalise historical amplitudes by scale * sqrt(windowBars). The ratio
//      distribution is roughly stable, so its quantiles transfer across regimes.
//   3. Select the scale estimator by PINBALL LOSS on a held-out tail — the
//      proper scoring rule for quantile forecasts — and report how much it
//      beats a constant-quantile baseline. If it does not beat the baseline,
//      that fact gets published too.
//
// Everything is causal: a forecast made at time t uses only bars whose
// closeTime <= t.

import { mean, std, quantile, ecdf } from './util.mjs';

export const MODEL_ID = 'VOL_V1';
export const BAR_MS = 300000;

export const SCALE_CANDIDATES = ['vol12', 'vol48', 'vol96', 'ewma94'];
const EWMA_LAMBDA = 0.94;

function logReturns(bars) {
  const r = [0];
  for (let i = 1; i < bars.length; i++) r.push(Math.log(bars[i].close / bars[i - 1].close));
  return r;
}

/** Causal EWMA variance series; index i uses returns up to and including i. */
function ewmaSeries(rets, lambda = EWMA_LAMBDA) {
  const out = new Array(rets.length).fill(NaN);
  const seed = std(rets.slice(1, Math.min(rets.length, 97))) ** 2;
  let v = seed;
  for (let i = 1; i < rets.length; i++) {
    v = lambda * v + (1 - lambda) * rets[i] * rets[i];
    out[i] = Math.sqrt(v);
  }
  return out;
}

function scaleAt(rets, i, win) {
  if (i - win + 1 < 1) return null;
  const s = std(rets.slice(i - win + 1, i + 1));
  return s > 0 ? s : null;
}

function amplitudeAt(bars, i, n) {
  if (i + n > bars.length) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = i; k < i + n; k++) {
    if (bars[k].high > hi) hi = bars[k].high;
    if (bars[k].low < lo) lo = bars[k].low;
  }
  const open = bars[i].open;
  return (hi - lo) / open;
}

/** Pinball loss for a single quantile forecast. */
export function pinball(actual, predicted, q) {
  return actual >= predicted ? q * (actual - predicted) : (1 - q) * (predicted - actual);
}

/**
 * Build the calibration sample.
 * Anchors are spaced `step` bars apart so consecutive windows overlap only
 * partially; this keeps the sample usable without pretending the observations
 * are independent.
 */
export function buildSamples(bars, { windowBars = 288, step = 12 } = {}) {
  const rets = logReturns(bars);
  const ewma = ewmaSeries(rets);
  const samples = [];
  const minHistory = 96;

  for (let i = minHistory; i + windowBars <= bars.length; i += step) {
    const A = amplitudeAt(bars, i, windowBars);
    if (A === null || !(A > 0)) continue;
    const scales = {
      vol12: scaleAt(rets, i, 12),
      vol48: scaleAt(rets, i, 48),
      vol96: scaleAt(rets, i, 96),
      ewma94: Number.isFinite(ewma[i]) && ewma[i] > 0 ? ewma[i] : null,
    };
    if (Object.values(scales).some((v) => v === null)) continue;
    samples.push({ i, openTime: bars[i].openTime, A, scales });
  }
  return samples;
}

const QS = [0.10, 0.50, 0.90];

function quantileForecast(ratios, sqrtN) {
  const qsSorted = [...ratios].sort((a, b) => a - b);
  return {
    q10: quantile(qsSorted, 0.10),
    q50: quantile(qsSorted, 0.50),
    q90: quantile(qsSorted, 0.90),
  };
}

function pinballOf(sampleSet, sqrtN, qs, key) {
  let total = 0;
  for (const s of sampleSet) {
    const base = key === 'constant' ? 1 : s.scales[key] * sqrtN;
    const px = [qs.q10 * base, qs.q50 * base, qs.q90 * base];
    for (let k = 0; k < 3; k++) total += pinball(s.A, px[k], QS[k]);
  }
  return total / sampleSet.length;
}

export function fit(samples, windowBars) {
  if (samples.length < 60) {
    throw new Error(`insufficient calibration samples: ${samples.length}`);
  }
  const sqrtN = Math.sqrt(windowBars);
  const cut = Math.floor(samples.length * 0.7);
  const train = samples.slice(0, cut);
  const holdout = samples.slice(cut);

  // Baseline: ignore the scale entirely, publish constant amplitude quantiles.
  const trainAmps = train.map((s) => s.A).sort((a, b) => a - b);
  const baselineQs = {
    q10: quantile(trainAmps, 0.10),
    q50: quantile(trainAmps, 0.50),
    q90: quantile(trainAmps, 0.90),
  };
  const baselineLoss = pinballOf(holdout, sqrtN, baselineQs, 'constant');

  const selection = [];
  for (const name of SCALE_CANDIDATES) {
    const ratiosTrain = train.map((s) => s.A / (s.scales[name] * sqrtN)).sort((a, b) => a - b);
    const qs = {
      q10: quantile(ratiosTrain, 0.10),
      q50: quantile(ratiosTrain, 0.50),
      q90: quantile(ratiosTrain, 0.90),
    };
    const loss = pinballOf(holdout, sqrtN, qs, name);
    selection.push({
      estimator: name,
      holdoutPinball: loss,
      skillVsBaseline: 1 - loss / baselineLoss,
    });
  }
  selection.sort((a, b) => a.holdoutPinball - b.holdoutPinball);
  const best = selection[0];

  // Refit quantiles on the full sample using the chosen estimator.
  const ratios = samples.map((s) => s.A / (s.scales[best.estimator] * sqrtN)).sort((a, b) => a - b);
  const qs = {
    q10: quantile(ratios, 0.10),
    q50: quantile(ratios, 0.50),
    q90: quantile(ratios, 0.90),
  };

  // Holdout coverage of the 80% band, using train-only quantiles.
  const ratiosTrain = train.map((s) => s.A / (s.scales[best.estimator] * sqrtN)).sort((a, b) => a - b);
  const tq10 = quantile(ratiosTrain, 0.10);
  const tq90 = quantile(ratiosTrain, 0.90);
  let covered = 0;
  let absErrPp = 0;
  const tq50 = quantile(ratiosTrain, 0.50);
  for (const s of holdout) {
    const r = s.A / (s.scales[best.estimator] * sqrtN);
    if (r >= tq10 && r <= tq90) covered++;
    absErrPp += Math.abs(s.scales[best.estimator] * sqrtN * tq50 - s.A) * 100;
  }

  const amplitudes = samples.map((s) => s.A).sort((a, b) => a - b);

  return {
    windowBars,
    estimator: best.estimator,
    sqrtN,
    ratios,
    ...qs,
    selection,
    diagnostics: {
      samples: samples.length,
      trainSamples: train.length,
      holdoutSamples: holdout.length,
      holdoutPinball: best.holdoutPinball,
      baselineHoldoutPinball: baselineLoss,
      skillVsBaseline: best.skillVsBaseline,
      holdoutCoverage80Pct: (covered / holdout.length) * 100,
      holdoutMaePp: absErrPp / holdout.length,
      amplitudeMedianPct: quantile(amplitudes, 0.5) * 100,
      amplitudeP10Pct: quantile(amplitudes, 0.10) * 100,
      amplitudeP90Pct: quantile(amplitudes, 0.90) * 100,
    },
  };
}

/**
 * Produce a forecast for the window starting at the next bar boundary.
 * `bars` must contain only closed bars.
 */
export function forecast(bars, fitted, { largeMoveThresholdPct = 2.0 } = {}) {
  const rets = logReturns(bars);
  const ewma = ewmaSeries(rets);
  const i = bars.length - 1;

  let scale = null;
  if (fitted.estimator === 'ewma94') {
    scale = Number.isFinite(ewma[i]) && ewma[i] > 0 ? ewma[i] : null;
  } else {
    const win = fitted.estimator === 'vol12' ? 12 : fitted.estimator === 'vol48' ? 48 : 96;
    scale = scaleAt(rets, i, win);
  }
  if (scale === null) throw new Error('cannot estimate scale');

  const base = scale * fitted.sqrtN;
  const amp = (q) => base * q;

  const threshold = largeMoveThresholdPct / 100;
  const pLarge = 1 - ecdf(fitted.ratios, threshold / base);

  return {
    estimator: fitted.estimator,
    scale,
    amplitudeMedianPct: amp(fitted.q50) * 100,
    amplitudeP10Pct: amp(fitted.q10) * 100,
    amplitudeP90Pct: amp(fitted.q90) * 100,
    thresholdPct: largeMoveThresholdPct,
    pLargeMove: Math.min(Math.max(pLarge, 0), 1),
  };
}
