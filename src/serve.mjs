// src/serve.mjs
// Local gallery server: http://127.0.0.1:<port>/
//
// Why a server at all: a page opened as file:// cannot start a download in a
// reliable way. Chrome ignores <a download> there (it just shows the picture),
// and some built-in viewers never run the page's JavaScript. Over http both
// work: /dl/<file> answers with Content-Disposition: attachment, so a plain
// link is a real download - no script needed.
//
// The process exits by itself after 30 idle minutes; closing its window also
// stops it.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');
const IDLE_MS = 30 * 60 * 1000;
// BTC_QUIET=1 -> run as a background service: no console, no auto-opened tab,
// no idle exit. Started at logon so 127.0.0.1:8791 is always answering.
const QUIET = process.env.BTC_QUIET === '1';

function readJson(p, f) { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return f; } }
function utc8(ms) { return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10); }

const predDir = path.join(ROOT, 'predictions');
const latest = fs.readdirSync(predDir).filter((f) => f.endsWith('.json'))
  .map((f) => readJson(path.join(predDir, f), null)).filter((p) => p?.window)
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
// X rejects (or crops) anything taller than 4096px, so the tall stack is split in
// two: A = cards 1+2 (3840), B = card 3 (1920, just use card-3.png).
const xA = { file: 'card-x-1.png', name: 'BTC-X-A.png', label: 'X 用 A：1/3 + 2/3（1080×3840，在上限内）' };

const page = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>BTC 波动预报 · ${day}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f4f6fa;font-family:"Microsoft YaHei","Segoe UI",sans-serif;color:#0f172a}
  .wrap{max-width:1580px;margin:0 auto;padding:34px 24px 90px}
  h1{font-size:29px;margin:0 0 8px}
  .meta{color:#667085;font-size:16px;margin-bottom:22px}
  .grid{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start}
  .card{flex:1 1 30%;min-width:280px;background:#fff;border-radius:14px;box-shadow:0 6px 22px rgba(15,23,42,.08);overflow:hidden}
  .card img,.stack img{display:block;width:100%;height:auto;background:#f8fafc}
  .stack{flex:1 1 100%;background:#fff;border-radius:14px;box-shadow:0 6px 22px rgba(15,23,42,.08);overflow:hidden}
  .cap{padding:12px 15px;display:flex;justify-content:space-between;align-items:center;gap:10px;
       font-size:15px;color:#475467;border-top:1px solid #eef1f6}
  .dl{flex:none;background:#0f172a;color:#fff;text-decoration:none;padding:9px 16px;border-radius:8px;font-size:14px}
  .hint{color:#98a2b3;font-size:14px;line-height:1.8;margin-top:16px}
  code{background:#eef1f6;border-radius:4px;padding:2px 6px;font-size:13px}
</style></head><body><div class="wrap">
  <h1>BTC 波动预报 · ${day}</h1>
  <div class="meta">中位数 ${f2(pr.amplitudeMedianPct)}% · 80% 区间 ${f2(pr.amplitudeP10Pct)}–${f2(pr.amplitudeP90Pct)}%</div>
  <div class="grid">
    ${cards.map((c) => `<div class="card">
      <img src="/img/${c.file}" alt="${c.label}">
      <div class="cap"><span>${c.label}</span><a class="dl" href="/dl/${c.file}">下载</a></div>
    </div>`).join('')}
    <div class="stack">
      <img src="/img/${xA.file}" alt="${xA.label}">
      <div class="cap"><span>${xA.label}</span><a class="dl" href="/dl/${xA.file}">下载 A</a></div>
    </div>
    <div class="stack">
      <img src="/img/${stack.file}" alt="${stack.label}">
      <div class="cap"><span>${stack.label}</span><a class="dl" href="/dl/${stack.file}">下载长图</a></div>
    </div>
  </div>
  <div class="hint">
    点「下载」直接存进默认下载目录（一般是 <code>下载</code> 文件夹）。<br>
    四张原图同时已经在 <code>桌面\\btc-vol-forecast\\${day}\\</code>，不下载也能直接拿。<br>
    后台服务常驻，不用开任何窗口；真连不上就双击一次桌面的 BTC波动预测-每日三张。
  </div>
</div></body></html>`;

const ALLOWED = new Set([...cards.map((c) => c.file), stack.file, xA.file]);

function handler(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = decodeURIComponent(url.pathname);

  if (p === '/' || p === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page);
  }

  const dl = p.startsWith('/dl/') ? p.slice(4) : null;
  const img = p.startsWith('/img/') ? p.slice(5) : null;
  const file = dl || img;
  if (file && ALLOWED.has(file)) {
    const abs = path.join(OUT, file);
    if (!fs.existsSync(abs)) { res.writeHead(404); return res.end('missing ' + file); }
    const head = { 'Content-Type': 'image/png', 'Content-Length': fs.statSync(abs).size, 'Cache-Control': 'no-store' };
    if (dl) head['Content-Disposition'] = `attachment; filename="${file}"`;
    res.writeHead(200, head);
    return fs.createReadStream(abs).pipe(res);
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404');
}

function open(url) {
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function listen(port) {
  const srv = http.createServer(handler);
  srv.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      // an earlier gallery service is still alive - it serves the same out/
      // folder, so just reuse it instead of opening a second port
      console.log(`[serve] port ${port} busy, reusing the running gallery`);
      if (!QUIET) open(`http://127.0.0.1:${port}/`);
      setTimeout(() => process.exit(0), 600);
      return;
    }
    console.error('[serve] ' + e.message);
    process.exit(1);
  });
  srv.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/`;
    console.log(`[serve] ${url}  cards for ${day}`);

    // QUIET: background service started at logon. Nobody is watching a console,
    // so it must not open tabs and must not exit while the machine is idle -
    // otherwise a Download click later in the day hits ERR_CONNECTION_REFUSED.
    if (!QUIET) open(url);

    let last = Date.now();
    srv.on('request', () => { last = Date.now(); });
    setInterval(() => {
      if (!QUIET && Date.now() - last > IDLE_MS) { console.log('[serve] idle 30 min, bye'); process.exit(0); }
    }, 60000);
    process.on('SIGINT', () => process.exit(0));
  });
}

listen(8791);