// src/gallery.mjs
// Builds out/gallery.html AFTER the PNGs exist.
//
// Why base64: on a file:// page Chrome ignores <a download> for a relative
// href and simply navigates to the image. Inlining each PNG as a data: URI
// makes the download attribute work, so the button really saves a file.
// Each image is embedded once, shared by the <img> and the button via JS.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}

function utc8(ms) {
  const iso = new Date(ms + 8 * 3600 * 1000).toISOString();
  return iso.slice(0, 10);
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

const items = [
  { k: 1, file: 'card-1.png', name: 'BTC-1-今天.png', label: '1/3 今天：哪个市场、多少' },
  { k: 2, file: 'card-2.png', name: 'BTC-2-过去30天.png', label: '2/3 过去 30 天，每天晃多少' },
  { k: 3, file: 'card-3.png', name: 'BTC-3-怎么算的.png', label: '3/3 这个数怎么算、怎么复核' },
  { k: 4, file: 'card-stack.png', name: 'BTC-X长图.png', label: 'X 用：三张连成一张（1080×5760）', wide: true },
];

const pair = {};
for (const it of items) {
  const p = path.join(OUT, it.file);
  if (!fs.existsSync(p)) {
    console.error(`[gallery] missing ${it.file} - render the cards first`);
    process.exit(1);
  }
  pair[it.k] = 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
}

const tiles = items.filter((i) => !i.wide).map((it) => `
    <div class="card">
      <img data-k="${it.k}" alt="${it.label}">
      <div class="cap"><span>${it.label}</span>
        <a class="dl" href="#" data-k="${it.k}" data-name="${it.name}">下载 PNG</a></div>
    </div>`).join('');

const stack = items.find((i) => i.wide);

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>BTC 波动预报 · ${day}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f4f6fa;font-family:"Microsoft YaHei","Segoe UI",sans-serif;color:#0f172a}
  .wrap{max-width:1580px;margin:0 auto;padding:34px 24px 90px}
  h1{font-size:29px;margin:0 0 8px}
  .meta{color:#667085;font-size:16px;margin-bottom:24px}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;align-items:start}
  .card,.stack{background:#fff;border-radius:14px;box-shadow:0 6px 22px rgba(15,23,42,.08);overflow:hidden}
  .card img{display:block;width:100%}
  .cap{padding:13px 16px;display:flex;justify-content:space-between;align-items:center;gap:10px;
       font-size:15px;color:#475467;border-top:1px solid #eef1f6}
  .dl{flex:none;background:#0f172a;color:#fff;text-decoration:none;padding:9px 15px;border-radius:8px;font-size:14px}
  .dl:active{transform:translateY(1px)}
  .stack{margin-top:32px}
  .stack img{display:block;width:100%}
  .hint{color:#98a2b3;font-size:14px;line-height:1.7;margin-top:14px}
  code{background:#eef1f6;border-radius:4px;padding:2px 6px;font-size:13px}
</style></head><body><div class="wrap">
  <h1>BTC 波动预报 · ${day}</h1>
  <div class="meta">中位数 ${f2(pr.amplitudeMedianPct)}% · 80% 区间 ${f2(pr.amplitudeP10Pct)}–${f2(pr.amplitudeP90Pct)}% · 三张竖图 + 一张 X 长图</div>
  <div class="grid">${tiles}
  </div>
  <div class="stack">
    <img data-k="${stack.k}" alt="${stack.label}">
    <div class="cap"><span>${stack.label}</span>
      <a class="dl" href="#" data-k="${stack.k}" data-name="${stack.name}">下载长图</a></div>
  </div>
  <div class="hint">点「下载」会直接存进浏览器的下载目录（一般是 <code>下载</code> 文件夹），之后拖到桌面即可。<br>
  同样的四张图已经被复制到 <code>桌面\\btc-vol-forecast\\${day}\\</code>，直接从文件夹拿也行。</div>
</div>
<script>
var IMG = {
${Object.entries(pair).map(([k, v]) => `  ${k}: "${v}"`).join(',\n')}
};
document.querySelectorAll('img[data-k]').forEach(function (el) {
  el.src = IMG[el.dataset.k];
});
document.querySelectorAll('a.dl').forEach(function (a) {
  a.addEventListener('click', function (e) {
    e.preventDefault();
    var blob = dataUriToBlob(IMG[a.dataset.k]);
    var url = URL.createObjectURL(blob);
    var t = document.createElement('a');
    t.href = url; t.download = a.dataset.name;
    document.body.appendChild(t); t.click(); t.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    a.textContent = '已保存 ✓';
    setTimeout(function () { a.textContent = a.dataset.name.indexOf('长图') > -1 ? '下载长图' : '下载 PNG'; }, 1600);
  });
});
function dataUriToBlob(uri) {
  var parts = uri.split(',');
  var bin = atob(parts[1]);
  var arr = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: 'image/png' });
}
</script>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'gallery.html'), html, 'utf8');
const mb = (Buffer.byteLength(html, 'utf8') / 1048576).toFixed(1);
console.log(`[gallery] wrote out/gallery.html  ${items.length} images embedded  ${mb} MB`);
