// src/history.mjs
// Last N daily amplitudes, from the same public klines endpoint the model uses.
// amplitude = (day high - day low) / day open * 100, the same definition as the
// forecast target, so the chart and the prediction are on one scale.
//
// Read-only. No key, no orders.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchKlines } from './lib/klines.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = Number(process.env.VOL_HISTORY_DAYS || 30);

async function main() {
  const bars = await fetchKlines({ symbol: 'BTCUSDT', interval: '1d', count: DAYS + 3 });
  if (!bars.length) throw new Error('no daily bars returned');

  const days = bars.map((b) => ({
    d: new Date(b.openTime + 8 * 3600 * 1000).toISOString().slice(5, 10),
    amp: +(((b.high - b.low) / b.open) * 100).toFixed(2),
    close: b.close,
  })).slice(-DAYS);

  const amps = days.map((x) => x.amp);
  const summary = {
    generatedAtIso: new Date().toISOString(),
    days: DAYS,
    avg: +(amps.reduce((a, b) => a + b, 0) / amps.length).toFixed(2),
    max: +Math.max(...amps).toFixed(2),
    min: +Math.min(...amps).toFixed(2),
    points: days,
  };

  fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'out', 'history-30d.json'), JSON.stringify(summary, null, 1), 'utf8');
  console.log(`[history] ${days.length} days  avg ${summary.avg}%  max ${summary.max}%  min ${summary.min}%`);
}

main().catch((e) => {
  console.error('[history] failed:', e.message);
  process.exit(1);
});
