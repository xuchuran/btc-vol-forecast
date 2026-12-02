// src/gallery.mjs
// Builds the gallery page that gets copied next to the PNGs.
//
// Hard-won rules for a page that may be opened straight off the disk (file://):
//   1. <img src="card-1.png"> with a relative path always renders; inlining the
//      bytes as a data: URI does not survive every viewer and stalls big pages.
//   2. <a download> is ignored by Chrome on file:// - it just navigates to the
//      picture. Page scripts are not run at all by some viewers, so no Blob
//      trick either.
//
// So the download buttons point at the loopback gallery instead:
//   http://127.0.0.1:8791/dl/card-1.png
// that URL answers with Content-Disposition: attachment, which is a real
// download in every browser and needs no script whatsoever. The only condition
// is that the little command window from 每日三张.cmd is still open.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');
const PORT = 8791;

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}

function utc8(ms) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

const predDir = path.join(ROOT, 'predictions');
const latest = fs.readdirSync(predDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => readJson(path.join(predDir, f), null))
  .filter((p) => p && p.window)
  .sort((a, b) => b.window.startMs - a.window.startMs)[0];

const day = latest ? utc8(latest.window.startMs) : new Date().toISOString().slice(0, 10);
const pr = latest?.prediction || {};
const f2 = (v) => (Number.isFinite(Number(v)) ? Number(v).toFixed(2) : '—');

const cards = [
  { file: 'card-1.png', name: 'BTC-1-今天.png', label: '1/3 今天：哪个市场、多少' },
  { file: 'card-2.png', name: 'BTC-2-过去30天.png', label: '2/3 过去 30 天，每天晃多少' },
  { file: 'card-3.png', name: 'BTC-3-怎么算的.png', label: '3/3 这个数怎么算、怎么复核' },
];
const stack = { file: 'card-stack.png', name: 'BTC-X长图.png', label: '三张连成一张（1080×5760，超过 X 的 4096 高度上限）' };
const xA = { file: 'card-x-1.png', name: 'BTC-X-A.png', label: 'X 用 A：1/3 + 2/3（1080×3840，在上限内）' };

for (const it of [...cards, xA, stack]) {
  if (!fs.existsSync(path.join(OUT, it.file))) {
    console.error(`[gallery] missing ${it.file} - render the cards first`);
    process.exit(1);
  }
}

const dl = (it) => `http://127.0.0.1:${PORT}/dl/${it.file}`;

const tile = (it) => `
      <div class="card">
        <img src="${it.file}" alt="${it.label}">
        <div class="cap"><span>${it.label}</span>
          <a class="dl" href="${dl(it)}" download="${it.name}">下载</a></div>
      </div>`;

const folderUrl = 'file:///' + encodeURI(
  path.join(process.env.USERPROFILE || 'C:\\Users\\Administrator', 'Desktop',
    'btc-vol-forecast', day).replace(/\\/g, '/'),
) + '/';

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>BTC 波动预报 · ${day}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f4f6fa;font-family:"Microsoft YaHei","Segoe UI",sans-serif;color:#0f172a}
  .wrap{max-width:1580px;margin:0 auto;padding:34px 24px 90px}
  h1{font-size:29px;margin:0 0 8px}
  .meta{color:#667085;font-size:16px;margin-bottom:24px}
  .grid{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start}
  .card{flex:1 1 30%;min-width:280px;background:#fff;border-radius:14px;box-shadow:0 6px 22px rgba(15,23,42,.08);overflow:hidden}
  .card img{display:block;width:100%;height:auto;background:#f8fafc}
  .cap{padding:12px 15px;display:flex;justify-content:space-between;align-items:center;gap:10px;
       font-size:15px;color:#475467;border-top:1px solid #eef1f6}
  .dl{flex:none;background:#0f172a;color:#fff;text-decoration:none;padding:8px 14px;border-radius:8px;font-size:14px}
  .dl:active{transform:translateY(1px)}
  .stack{flex:1 1 100%;background:#fff;border-radius:14px;box-shadow:0 6px 22px rgba(15,23,42,.08);overflow:hidden}
  .stack img{display:block;width:100%;height:auto;background:#f8fafc}
  .hint{color:#475467;font-size:14px;line-height:1.9;margin-top:18px;background:#fff;border-radius:12px;
        padding:16px 18px;box-shadow:0 6px 22px rgba(15,23,42,.06)}
  .hint b{color:#0f172a}
  code{background:#eef1f6;border-radius:4px;padding:2px 6px;font-size:13px}
</style></head><body><div class="wrap">
  <h1>BTC 波动预报 · ${day}</h1>
  <div class="meta">中位数 ${f2(pr.amplitudeMedianPct)}% · 80% 区间 ${f2(pr.amplitudeP10Pct)}–${f2(pr.amplitudeP90Pct)}% · 三张竖图 + 一张 X 长图</div>
  <div class="grid">${cards.map(tile).join('')}
    <div class="stack">
      <img src="${xA.file}" alt="${xA.label}">
      <div class="cap"><span>${xA.label}</span>
        <a class="dl" href="${dl(xA)}" download="${xA.name}">下载 A</a></div>
    </div>
    <div class="stack">
      <img src="${stack.file}" alt="${stack.label}">
      <div class="cap"><span>${stack.label}</span>
        <a class="dl" href="${dl(stack)}" download="${stack.name}">下载长图</a></div>
    </div>
  </div>
  <div class="hint">
    <b>下载</b>：按钮指向 <code>http://127.0.0.1:${PORT}/dl/…</code>，那是真下载（不是打开图片），
    用的是本地后台服务，<b>不需要开着任何窗口</b>，开机后一直在跑。<br>
    万一提示“无法访问此网站”：双击一次桌面的 <b>BTC波动预测-每日三张</b> 就会把它拉起来。<br>
    <b>不等下载也行</b>：四张原图已经在 <a href="${folderUrl}">桌面\\btc-vol-forecast\\${day}</a> 里，直接拿去发就行。
  </div>
</div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'gallery.html'), html, 'utf8');
console.log(`[gallery] gallery.html ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB (downloads go through http://127.0.0.1:${PORT})`);
