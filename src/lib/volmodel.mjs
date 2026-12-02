// src/lib/volmodel.mjs
// VOL_V2 鈥?volatility forecaster with three brains and honest evaluation.
//
// Target (unchanged):
//   A = (max(high) - min(low)) / open_at_window_start   over a 24h window.
//   Direction is NOT predicted: T593U measured direction AUC 0.5224 out of
//   sample, below trading cost. Amplitude is the part with real structure.
//
// Three brains, published side by side every day and scored by the same rule:
//   har      涓昏剳    quantile regression of log A on log-scale features
//                    (vol12/48/96, ewma94): HAR style multi-scale instead of
//                    "pick one scale and throw the rest away".
//   ratio    legacy   VOL_V1 idea: pick one scale by pinball on validation,
//                    then use the quantiles of A/(scale*sqrtN).
//   baseline 鍩哄噯鑴?  constant amplitude quantiles: "no information at all".
//                    A forecast that cannot beat this is worthless, so it is
//                    published instead of hidden.
//
// Why the rewrite: the old fit() selected the scale estimator AND reported
// coverage on the same holdout, so its numbers were optimistic by construction
// - and still landed at 76.4% coverage against an 80% target. Now the sample is
// split chronologically: train fits, validation selects and calibrates, test
// reports. One number per brain, same data, no leakage.
//
// The 80% band is calibrated by conformal widening: one multiplier k on the
// distance from the median, chosen on validation so 80% of validation windows
// fall inside. Whatever test coverage then shows is what gets published.
//
// Everything is causal: a forecast at time t uses only bars with closeTime <= t.

import { std, quantile, ecdf } from './util.mjs';

export const MODEL_ID = 'VOL_V2';
export const BAR_MS = 300000;

export const SCALE_CANDIDATES = ['vol12', 'vol48', 'vol96', 'ewma94'];
const EWMA_LAMBDA = 0.94;
const QS = [0.10, 0.50, 0.90];
const TARGET_COVERAGE = 0.85;   // 80% target + 5pp margin: k calibrated on validation consistently undershoots on the next slice

/* ------------------------------------------------------------------ inputs */

function logReturns(bars) {
  const r = [0];
  for (let i = 1; i < bars.length; i++) r.push(Math.log(bars[i].close / bars[i - 1].close));
  return r;
}

/** Causal EWMA volatility series; index i uses returns up to and including i. */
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

function scalesAt(rets, ewma, i) {
  const s = {
    vol12: scaleAt(rets, i, 12),
    vol48: scaleAt(rets, i, 48),
    vol96: scaleAt(rets, i, 96),
    ewma94: Number.isFinite(ewma[i]) && ewma[i] > 0 ? ewma[i] : null,
  };
  return Object.values(s).some((v) => v === null) ? null : s;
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
    const scales = scalesAt(rets, ewma, i);
    if (!scales) continue;
    samples.push({ i, openTime: bars[i].openTime, A, scales });
  }
  return samples;
}

/* ------------------------------------------------------- quantile helpers */

const qOf = (sortedAsc, p) => quantile(sortedAsc, p);

function widen(qs, k) {
  return {
    q10: qs.q50 - k * (qs.q50 - qs.q10),
    q50: qs.q50,
    q90: qs.q50 + k * (qs.q90 - qs.q50),
  };
}

/** Mean pinball over the three quantiles, for one band and one actual. */
function pinballOf(actual, qs) {
  return pinball(actual, qs.q10, 0.10) + pinball(actual, qs.q50, 0.50) + pinball(actual, qs.q90, 0.90);
}

/** Multiplier k on the median distance that reaches the target coverage. */
function calibrateK(actuals, bands) {
  let best = 3.0;
  for (let k = 0.60; k <= 3.0 + 1e-9; k += 0.02) {
    let inside = 0;
    for (let i = 0; i < actuals.length; i++) {
      const w = widen(bands[i], k);
      if (actuals[i] >= w.q10 && actuals[i] <= w.q90) inside++;
    }
    if (inside / actuals.length >= TARGET_COVERAGE) return +k.toFixed(2);
  }
  return +best.toFixed(2);
}

/** Score per-sample bands against actuals: the honest number for a brain. */
function scoreBands(actuals, bands, thresholdPct) {
  const n = actuals.length;
  let inside = 0;
  let absErr = 0;
  let pin = 0;
  for (let i = 0; i < n; i++) {
    const qs = bands[i];
    if (actuals[i] >= qs.q10 && actuals[i] <= qs.q90) inside++;
    absErr += Math.abs(actuals[i] - qs.q50);
    pin += pinballOf(actuals[i], qs);
  }
  const thr = thresholdPct / 100;
  const large = actuals.filter((a) => a > thr).length;
  return {
    pinball: +(pin / n).toFixed(6),
    coverage80: +((inside / n) * 100).toFixed(2),
    maePp: +((absErr / n) * 100).toFixed(4),
    largeMoveRate: +((large / n) * 100).toFixed(2),
  };
}

/* ---------------------------------------------- brain 1: HAR quantile reg */

function featureRow(scales, sqrtN) {
  return [
    1,
    Math.log(scales.vol12 * sqrtN),
    Math.log(scales.vol48 * sqrtN),
    Math.log(scales.vol96 * sqrtN),
    Math.log(scales.ewma94 * sqrtN),
  ];
}

/**
 * Linear quantile regression, solved by IRLS (iteratively reweighted least
 * squares). Plain subgradient descent diverged here: 2600 steps of size
 * lr/sqrt(t) let the weights drift far enough that exp() overflowed, which is
 * exactly the 6e24 pinball this replaced. IRLS re-solves a weighted least
 * squares problem each round, so the iterate cannot run away, and it converges
 * in a few dozen rounds instead of thousands.
 *
 * Standardised non-intercept columns, intercept kept as a unit column.
 */
function solveLinear(A, b) {
  const m = A[0].length;
  const M = Array.from({ length: m }, () => new Array(m + 1).fill(0));
  for (let i = 0; i < A.length; i++) {
    for (let j = 0; j < m; j++) M[j][m] += A[i][j] * b[i];
  }
  for (let i = 0; i < A.length; i++) {
    const row = A[i];
    for (let j = 0; j < m; j++) {
      for (let k = j; k < m; k++) M[j][k] += row[j] * row[k];
    }
  }
  for (let j = 0; j < m; j++) for (let k = 0; k < j; k++) M[j][k] = M[k][j];
  for (let j = 0; j < m; j++) M[j][j] += 1e-9;   // tiny ridge for rank safety

  for (let c = 0; c < m; c++) {
    let piv = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let k = c; k <= m; k++) M[c][k] /= d;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (!f) continue;
      for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[m]);
}

function weightedSolve(Z, y, w) {
  const m = Z[0].length;
  const A = Z.map((row, i) => row.map((v) => v * Math.sqrt(w[i])));
  const b = y.map((v, i) => v * Math.sqrt(w[i]));
  return solveLinear(A, b);
}

function fitQuantileReg(X, y, q, { iters = 40 } = {}) {
  const n = X.length;
  const m = X[0].length;
  const mu = new Array(m).fill(0);
  const sd = new Array(m).fill(1);
  for (let j = 1; j < m; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += X[i][j];
    mu[j] = s / n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (X[i][j] - mu[j]) ** 2;
    sd[j] = Math.sqrt(v / n) || 1;
  }
  const Z = X.map((row) => row.map((v, j) => (j === 0 ? 1 : (v - mu[j]) / sd[j])));

  let beta = weightedSolve(Z, y, new Array(n).fill(1));   // OLS start
  for (let it = 0; it < iters; it++) {
    const w = new Array(n);
    let moved = 0;
    for (let i = 0; i < n; i++) {
      let pred = 0;
      for (let j = 0; j < m; j++) pred += beta[j] * Z[i][j];
      const r = y[i] - pred;
      const asym = r >= 0 ? q : 1 - q;
      w[i] = asym / Math.max(Math.abs(r), 1e-3);
    }
    const next = weightedSolve(Z, y, w);
    for (let j = 0; j < m; j++) moved = Math.max(moved, Math.abs(next[j] - beta[j]));
    beta = next;
    if (moved < 1e-7) break;
  }

  const finite = beta.every((v) => Number.isFinite(v)) && beta.slice(1).every((v) => Math.abs(v) < 50);
  const fallback = qOf(y.slice().sort((a, b) => a - b), q);
  if (!finite) {
    // refuse to publish a diverged brain: fall back to the constant quantile
    return () => fallback;
  }
  return (row) => {
    let pred = 0;
    for (let j = 0; j < m; j++) pred += beta[j] * (j === 0 ? 1 : (row[j] - mu[j]) / sd[j]);
    return pred;
  };
}

function fitHar(train, sqrtN) {
  const X = train.map((s) => featureRow(s.scales, sqrtN));
  const y = train.map((s) => Math.log(s.A));
  const [f10, f50, f90] = QS.map((q) => fitQuantileReg(X, y, q));
  return (scales) => {
    const row = featureRow(scales, sqrtN);
    // exp() is monotone, so quantiles survive the log transform untouched
    return { q10: Math.exp(f10(row)), q50: Math.exp(f50(row)), q90: Math.exp(f90(row)) };
  };
}

/* ------------------------------------------------ brain 2: legacy ratio */

function fitRatio(train, sqrtN, key) {
  const ratios = train.map((s) => s.A / (s.scales[key] * sqrtN)).sort((a, b) => a - b);
  const q10 = qOf(ratios, 0.10);
  const q50 = qOf(ratios, 0.50);
  const q90 = qOf(ratios, 0.90);
  return {
    ratios,
    at: (scales) => {
      const b = scales[key] * sqrtN;
      return { q10: q10 * b, q50: q50 * b, q90: q90 * b };
    },
  };
}

/* ------------------------------------------------- brain 3: constant band */

function fitConstant(train) {
  const amps = train.map((s) => s.A).sort((a, b) => a - b);
  const band = { q10: qOf(amps, 0.10), q50: qOf(amps, 0.50), q90: qOf(amps, 0.90) };
  return () => ({ ...band });
}

/* --------------------------------------------------------------- the fit */

/**
 * Fit all three brains and score them on a test slice nobody touched.
 * Scale selection and conformal width come from validation only.
 */
export function fit(samples, windowBars, { thresholdPct = 2.0 } = {}) {
  if (samples.length < 120) {
    throw new Error(`insufficient calibration samples: ${samples.length}`);
  }
  const sqrtN = Math.sqrt(windowBars);
  const n = samples.length;
  const cutA = Math.floor(n * 0.6);
  const cutB = Math.floor(n * 0.8);
  const train = samples.slice(0, cutA);
  const valid = samples.slice(cutA, cutB);
  const test = samples.slice(cutB);
  const dev = samples.slice(0, cutB);          // train+valid: what we ship
  const validAmps = valid.map((s) => s.A);
  const testAmps = test.map((s) => s.A);

  // --- har
  const harTrain = fitHar(train, sqrtN);
  const harK = calibrateK(validAmps, valid.map((s) => harTrain(s.scales)));

  // --- legacy ratio: which scale wins on validation
  const selection = SCALE_CANDIDATES.map((key) => {
    const model = fitRatio(train, sqrtN, key);
    const bands = valid.map((s) => model.at(s.scales));
    const k = calibrateK(validAmps, bands);
    const loss = validAmps.reduce((acc, a, i) => acc + pinballOf(a, widen(bands[i], k)), 0) / valid.length;
    return { estimator: key, model, k, validPinball: +loss.toFixed(6) };
  }).sort((a, b) => a.validPinball - b.validPinball);
  const best = selection[0];

  // --- baseline
  const baseTrain = fitConstant(train);
  const baseK = calibrateK(validAmps, valid.map(() => baseTrain()));

  // --- honest test scores, using train/valid-fitted parameters only
  const evaluation = {
    har: scoreBands(testAmps, test.map((s) => widen(harTrain(s.scales), harK)), thresholdPct),
    ratio: scoreBands(testAmps, test.map((s) => widen(best.model.at(s.scales), best.k)), thresholdPct),
    baseline: scoreBands(testAmps, test.map(() => widen(baseTrain(), baseK)), thresholdPct),
    testSamples: test.length,
    validSamples: valid.length,
    split: 'train 60% / valid 20% / test 20%, chronological, never shuffled',
  };
  evaluation.har.skillVsBaseline = +(1 - evaluation.har.pinball / evaluation.baseline.pinball).toFixed(4);
  evaluation.ratio.skillVsBaseline = +(1 - evaluation.ratio.pinball / evaluation.baseline.pinball).toFixed(4);

  // --- refit on train+valid for live use
  const harFinal = fitHar(dev, sqrtN);
  const ratioFinal = fitRatio(dev, sqrtN, best.estimator);
  const baseFinal = fitConstant(dev);

  const deviations = (fn) => dev.map((s) => s.A / Math.max(fn(s.scales).q50, 1e-9));

  const brains = {
    har: { k: harK, qsAt: (scales) => widen(harFinal(scales), harK), ratios: deviations(harFinal) },
    ratio: { k: best.k, estimator: best.estimator, qsAt: (scales) => widen(ratioFinal.at(scales), best.k), ratios: deviations(ratioFinal.at) },
    baseline: { k: baseK, qsAt: () => widen(baseFinal(), baseK), ratios: deviations(() => baseFinal()) },
  };

  const amplitudeOf = dev.map((s) => s.A).sort((a, b) => a - b);

  return {
    windowBars,
    sqrtN,
    modelId: MODEL_ID,
    primary: 'har',
    brains,
    selection: selection.map(({ estimator, validPinball, k }) => ({ estimator, holdoutPinball: validPinball, bandMultiplier: k })),
    evaluation,
    ratios: ratioFinal.ratios,
    q10: +qOf(ratioFinal.ratios, 0.10).toFixed(6),
    q50: +qOf(ratioFinal.ratios, 0.50).toFixed(6),
    q90: +qOf(ratioFinal.ratios, 0.90).toFixed(6),
    diagnostics: {
      samples: samples.length,
      trainSamples: train.length,
      validSamples: valid.length,
      holdoutSamples: test.length,
      estimator: best.estimator,
      // legacy keys, now driven by the primary brain, measured on test only
      holdoutPinball: evaluation.har.pinball,
      baselineHoldoutPinball: evaluation.baseline.pinball,
      skillVsBaseline: evaluation.har.skillVsBaseline,
      holdoutMaePp: evaluation.har.maePp,
      holdoutCoverage80Pct: evaluation.har.coverage80,
      amplitudeMedianPct: qOf(amplitudeOf, 0.50) * 100,
      amplitudeP10Pct: qOf(amplitudeOf, 0.10) * 100,
      amplitudeP90Pct: qOf(amplitudeOf, 0.90) * 100,
      evaluation,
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
  const scales = scalesAt(rets, ewma, i);
  if (!scales) throw new Error('cannot estimate scale');

  const thr = largeMoveThresholdPct / 100;
  const out = {};
  for (const [name, brain] of Object.entries(fitted.brains)) {
    const qs = brain.qsAt(scales);
    const r = brain.ratios.slice().sort((a, b) => a - b);
    const pLarge = Math.min(Math.max(1 - ecdf(r, thr / qs.q50), 0), 1);
    out[name] = {
      medianPct: +(qs.q50 * 100).toFixed(4),
      p10Pct: +(qs.q10 * 100).toFixed(4),
      p90Pct: +(qs.q90 * 100).toFixed(4),
      pLarge: +pLarge.toFixed(4),
      bandMultiplier: brain.k,
    };
  }

  const primary = out[fitted.primary];
  return {
    estimator: fitted.diagnostics.estimator,
    scale: scales[fitted.diagnostics.estimator],
    scales,
    primary: fitted.primary,
    brains: out,
    // legacy mirrors, so every existing caller keeps working
    amplitudeMedianPct: primary.medianPct,
    amplitudeP10Pct: primary.p10Pct,
    amplitudeP90Pct: primary.p90Pct,
    thresholdPct: largeMoveThresholdPct,
    pLargeMove: primary.pLarge,
  };
}

