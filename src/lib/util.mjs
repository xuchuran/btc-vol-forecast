// src/lib/util.mjs
// Small dependency-free helpers. No npm packages anywhere in this project.

import crypto from 'node:crypto';

export const DAY_MS = 86400000;
export const HOUR_MS = 3600000;
export const UTC8_OFFSET_MS = 8 * HOUR_MS;

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Deterministic JSON: keys sorted recursively, no insignificant whitespace.
 * Two machines serialising the same object must produce byte-identical output,
 * otherwise the hash chain is meaningless across implementations.
 */
export function canonicalJson(value) {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortDeep(v[k]);
    return out;
  }
  return v;
}

export function mean(a) {
  let s = 0;
  for (const v of a) s += v;
  return a.length ? s / a.length : 0;
}

export function std(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  let s = 0;
  for (const v of a) s += (v - m) ** 2;
  return Math.sqrt(s / a.length);
}

export function quantile(sortedAsc, p) {
  if (!sortedAsc.length) return 0;
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

export function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return quantile(s, 0.5);
}

/** Empirical CDF: fraction of samples <= x. */
export function ecdf(sortedAsc, x) {
  if (!sortedAsc.length) return NaN;
  let lo = 0;
  let hi = sortedAsc.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedAsc[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo / sortedAsc.length;
}

/** Start of the next UTC+8 calendar day, at least `leadMs` in the future. */
export function nextUtc8DayStart(nowMs, leadMs = 30 * 60 * 1000) {
  const local = nowMs + UTC8_OFFSET_MS;
  let dayStartLocal = Math.floor(local / DAY_MS) * DAY_MS;
  let startUtc = dayStartLocal - UTC8_OFFSET_MS;
  if (startUtc <= nowMs + leadMs) {
    dayStartLocal += DAY_MS;
    startUtc = dayStartLocal - UTC8_OFFSET_MS;
  }
  return startUtc;
}

/** YYYY-MM-DD in UTC+8 for a given epoch ms. */
export function utc8DateString(ms) {
  const d = new Date(ms + UTC8_OFFSET_MS);
  return d.toISOString().slice(0, 10);
}

export function iso(ms) {
  return new Date(ms).toISOString();
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
