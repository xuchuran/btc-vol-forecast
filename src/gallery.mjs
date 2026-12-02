// src/gallery.mjs
// Builds the gallery shown after a double-click.
//
// Two hard-won rules for a page opened straight off the disk (file://):
//   1. <img src="card-1.png"> with a relative path always renders; inlining the
//      PNG as a data: URI does not survive every viewer and stalls big pages.
//   2. <a download href="card-1.png"> is ignored by Chrome on file:// - it just
//      navigates to the picture. So the download button builds a Blob from an
//      embedded copy of the bytes (kept in gallery-data.js, loaded on demand).
//
// Output: out/gallery.html (small) + out/gallery-data.js (the payload).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');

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
  { k: 1, file: 'card-1.png', name: 'BTC-1-今天.png', label: '1/3 今天：哪个市场、多少' },
  { k: 2, file: 'card-2.png', name: 'BTC-2-过去30天.png', label: '2/3 过去 30 天，每天晃多少' },
  { k: 3, file: 'card-3.png', name: 'BTC-3-怎么算的.png', label: '3/3 这个数怎么算、怎么复核' },
];
const stack = { k: 4, file: 'card-stack.png', name: 'BTC-X长图.png', label: 'X 用：三张连成一张（1080×5760）' };

for (const it of [...cards, stack]) {
  if (!fs.existsSync(path.join(OUT, it.file))) {
    console.error(`[gallery] missing ${it.file} - render the cards first`);
    process.exit(1);
  }
}

// payload for the buttons only; the page itself stays tiny
const payload = {};
for (const it of [...cards, stack]) {
  payload[it.k] = 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, it.file)).toString('base64');
}
fs.writeFileSync(path.join(OUT, 'gallery-data.js'),
  'window.BTC_IMG = ' + JSON.stringify(payload) + ';\n', 'utf8');

const tile = (it) => `
      <div class="card">
        <img src="${it.file}" alt="${it.label}">
        <div class="cap"><span>${it.label}</span>
          <a class="dl" href="${it.file}" data-k="${it.k}" data-name="${it.name}">下载</a></div>
      </div>`;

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
  .hint{color:#98a2b3;font-size:14px;line-height:1.8;margin-top:16px}
  code{background:#eef1f6;border-radius:4px;padding:2px 6px;font-size:13px}
</style></head><body><div class="wrap">
  <h1>BTC 波动预报 · ${day}</h1>
  <div class="meta">中位数 ${f2(pr.amplitudeMedianPct)}% · 80% 区间 ${f2(pr.amplitudeP10Pct)}–${f2(pr.amplitudeP90Pct)}% · 三张竖图 + 一张 X 长图</div>
  <div class="grid">${cards.map(tile).join('')}
    <div class="stack">
      <img src="${stack.file}" alt="${stack.label}">
      <div class="cap"><span>${stack.label}</span>
        <a class="dl" href="${stack.file}" data-k="${stack.k}" data-name="${stack.name}">下载长图</a></div>
    </div>
  </div>
  <div class="hint">
    点「下载」→ 存进浏览器的下载目录（一般是 <code>下载</code> 文件夹），再拖到桌面。<br>
    按钮没反应就用右键「图片另存为」。四张原图也已经复制到 <code>桌面\\btc-vol-forecast\\${day}\\</code>。
  </div>
</div>
<script defer src="gallery-data.js"></script>
<script>
// Delegated and always preventDefault: the old href="#" is what made a click
// scroll the page back to the top before the payload had even loaded.
document.addEventListener('click', function (e) {
  var a = e.target.closest ? e.target.closest('a.dl') : null;
  if (!a) return;
  e.preventDefault();
  save(a);
});

function save(a) {
  var label = a.dataset.name;
  var uri = (window.BTC_IMG || {})[a.dataset.k];
  if (!uri) { a.textContent = '准备中…'; waitForPayload(a, 0); return; }
  var bin = atob(uri.split(',')[1]);
  var arr = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  var url = URL.createObjectURL(new Blob([arr], { type: 'image/png' }));
  var t = document.createElement('a');
  t.href = url; t.download = label;
  document.body.appendChild(t); t.click(); t.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 8000);
  var old = a.textContent;
  a.textContent = '已保存 ✓';
  setTimeout(function () { a.textContent = old; }, 1600);
}

function waitForPayload(a, n) {
  if ((window.BTC_IMG || {})[a.dataset.k]) { save(a); return; }
  if (n > 30) { a.textContent = '请右键另存'; return; }
  setTimeout(function () { waitForPayload(a, n + 1); }, 300);
}
</script>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'gallery.html'), html, 'utf8');
console.log(`[gallery] gallery.html ${(Buffer.byteLength(html) / 1024).toFixed(0)} KB + gallery-data.js ${(fs.statSync(path.join(OUT, 'gallery-data.js')).size / 1048576).toFixed(1)} MB`);
