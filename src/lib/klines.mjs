// src/lib/klines.mjs
// Public, read-only OHLCV. No API key, no account, no orders.
// Only documented public endpoints are touched.

import { sleep } from './util.mjs';

const HOSTS = [
  'https://api.binance.com',
  'https://data-api.binance.vision',
];

let hostCursor = 0;

async function getJson(pathAndQuery, tries = 4) {
  let lastErr = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    const host = HOSTS[hostCursor % HOSTS.length];
    try {
      const res = await fetch(host + pathAndQuery, {
        headers: { 'user-agent': 'btc-vol-forecast/1.0 (public read-only research)' },
      });
      if (res.status === 429 || res.status === 418) {
        const wait = Number(res.headers.get('retry-after') || 5);
        await sleep(Math.min(wait, 30) * 1000);
        throw new Error(`rate limited HTTP ${res.status}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      hostCursor++;
      await sleep(500 * (attempt + 1));
    }
  }
  throw new Error(`fetch failed after ${tries} tries: ${lastErr && lastErr.message}`);
}

export function normalizeKline(row) {
  return {
    openTime: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    closeTime: Number(row[6]),
  };
}

/**
 * Fetch the most recent `count` bars ending at or before `endTime`.
 * Returns ascending by openTime. Deduplicated by openTime.
 */
export async function fetchKlines({ symbol = 'BTCUSDT', interval = '5m', count = 1000, endTime = null } = {}) {
  const byTime = new Map();
  let cursor = endTime;
  const maxRounds = Math.ceil(count / 1000) + 2;

  for (let round = 0; round < maxRounds && byTime.size < count; round++) {
    const q = `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=1000`
      + (cursor ? `&endTime=${cursor}` : '');
    const rows = await getJson(q);
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      const k = normalizeKline(r);
      byTime.set(k.openTime, k);
    }
    cursor = Number(rows[0][0]) - 1;
    if (rows.length < 1000) break;
    await sleep(200);
  }

  let bars = [...byTime.values()].sort((a, b) => a.openTime - b.openTime);
  if (bars.length > count) bars = bars.slice(bars.length - count);

  // Drop the still-forming last bar: only closed bars may be used as inputs.
  if (bars.length && bars[bars.length - 1].closeTime > Date.now()) {
    bars = bars.slice(0, -1);
  }
  return bars;
}

/** Fetch bars strictly inside [startMs, endMs). Used for settlement. */
export async function fetchWindowBars(startMs, endMs, interval = '5m', symbol = 'BTCUSDT') {
  const want = Math.ceil((endMs - startMs) / (interval === '5m' ? 300000 : 60000)) + 2;
  const bars = await fetchKlines({ symbol, interval, count: Math.min(want, 1000), endTime: endMs - 1 });
  return bars.filter((b) => b.openTime >= startMs && b.openTime < endMs);
}
