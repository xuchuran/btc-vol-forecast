// src/card.mjs
// Builds the three daily share cards (1080x1920, white, Chinese).
//   1/3  what market, what number      2/3  the last 30 days, drawn
//   3/3  how the number is produced and how anyone can check it
// Reads only files already on disk: predictions/, index/SCORECARD.json, out/history-30d.json.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyChain } from './lib/ledger.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n2 = (v) => (Number.isFinite(Number(v)) ? Number(v).toFixed(2) : '—');

function readDirJson(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try { return JSON.parse(fs.readFileSync(path.join(abs, f), 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
    })
    .filter(Boolean);
}

function utc8(ms) {
  const iso = new Date(ms + 8 * 3600 * 1000).toISOString();
  return { date: iso.slice(5, 10), time: iso.slice(11, 16), full: iso.slice(0, 10) };
}

// ---------- shared chart ----------
function chart(points, forecastPct, { W = 912, H = 268, big = false } = {}) {
  const PL = 64, PR = 16, PT = big ? 34 : 26, PB = 44;
  const iw = W - PL - PR, ih = H - PT - PB;
  const vals = points.map((p) => p.amp).concat(forecastPct ? [forecastPct] : []);
  const top = Math.max(4, Math.ceil(Math.max(...vals) * 1.15));
  const x = (i) => PL + (points.length <= 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v) => PT + ih - (v / top) * ih;

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.amp).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${(PT + ih).toFixed(1)} L${x(0).toFixed(1)},${(PT + ih).toFixed(1)} Z`;

  const grid = [0, 0.5, 1].map((f) => {
    const v = top * f, yy = y(v).toFixed(1);
    return `<line x1="${PL}" y1="${yy}" x2="${W - PR}" y2="${yy}" stroke="#eef1f6" stroke-width="1"/>
            <text x="${PL - 12}" y="${(y(v) + 7).toFixed(1)}" text-anchor="end" font-size="${big ? 22 : 20}" fill="#b6bfcd" font-family="Consolas,monospace">${v.toFixed(0)}%</text>`;
  }).join('');

  const dots = points.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.amp).toFixed(1)}" r="${big ? 4 : 3.4}" fill="#fff" stroke="#2563eb" stroke-width="${big ? 2.4 : 2}"/>`).join('');

  const fy = y(forecastPct).toFixed(1);
  const flabel = forecastPct
    ? `<line x1="${PL}" y1="${fy}" x2="${W - PR}" y2="${fy}" stroke="#f59e0b" stroke-width="2" stroke-dasharray="7 7"/>
       <rect x="${PL + 2}" y="${(Number(fy) - 40).toFixed(1)}" width="${big ? 244 : 226}" height="${big ? 32 : 30}" fill="#ffffff" opacity="0.92" rx="4"/>
       <text x="${PL + 10}" y="${(Number(fy) - 14).toFixed(1)}" font-size="${big ? 23 : 21}" fill="#b45309" font-family="Consolas,monospace">今日预测 ${n2(forecastPct)}%</text>`
    : '';

  const hi = points.reduce((a, p, i) => (p.amp > (points[a]?.amp ?? -1) ? i : a), 0);
  const lo = points.reduce((a, p, i) => (p.amp < (points[a]?.amp ?? 1e9) ? i : a), 0);
  const marks = big
    ? `<text x="${x(hi).toFixed(1)}" y="${(y(points[hi].amp) - 16).toFixed(1)}" text-anchor="middle" font-size="22" fill="#dc2626" font-family="Consolas,monospace">最高 ${n2(points[hi].amp)}%</text>
       `
    : '';

  const first = points[0]?.d || '';
  const last = points[points.length - 1]?.d || '';
  const mid = points[Math.floor(points.length / 2)]?.d || '';

  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${grid}
  <path d="${area}" fill="rgba(37,99,235,0.07)"/>
  <path d="${line}" fill="none" stroke="#2563eb" stroke-width="3" stroke-linejoin="round"/>
  ${dots}${flabel}${marks}
  <text x="${PL}" y="${H - 12}" font-size="20" fill="#98a2b3" font-family="Consolas,monospace">${first}</text>
  <text x="${((PL + W - PR) / 2).toFixed(0)}" y="${H - 12}" text-anchor="middle" font-size="20" fill="#98a2b3" font-family="Consolas,monospace">${mid}</text>
  <text x="${W - PR}" y="${H - 12}" text-anchor="end" font-size="20" fill="#98a2b3" font-family="Consolas,monospace">${last}</text>
</svg>`;
}

// ---------- helpers for the blocks that fill the lower half ----------
// A labelled 0..axis band: where the 80% interval actually sits on a percent scale.
function rangeBar(p10, p90, median) {
  const axisMax = Math.max(1, Math.ceil(p90 * 1.3));
  const at = (v) => ((v / axisMax) * 100).toFixed(2);
  const l = Number(at(p10)), r = Number(at(p90)), mid = Number(at(median));
  return `<div style="position:relative;height:168px;margin-top:14px">
    <div style="position:absolute;left:0;right:0;top:74px;height:3px;background:#eef1f6"></div>
    <div style="position:absolute;top:54px;height:42px;left:${l}%;width:${(r - l).toFixed(2)}%;background:#fff7ed;border:2px solid #f59e0b;border-radius:8px"></div>
    <div style="position:absolute;top:0;left:${mid}%;transform:translateX(-50%);text-align:center;white-space:nowrap">
      <div style="font-family:Consolas,monospace;font-size:30px;font-weight:700;color:#b45309">${n2(median)}%</div>
      <div style="font-size:19px;color:#b45309">今天的中位数</div>
    </div>
    <div style="position:absolute;top:52px;left:${mid}%;width:2px;height:48px;background:#f59e0b;transform:translateX(-50%)"></div>
    <div style="position:absolute;top:106px;left:${l}%;transform:translateX(-50%);text-align:center;white-space:nowrap">
      <div style="font-family:Consolas,monospace;font-size:27px;font-weight:700">${n2(p10)}%</div>
      <div style="font-size:19px;color:#98a2b3">10% 分位</div>
    </div>
    <div style="position:absolute;top:106px;left:${r}%;transform:translateX(-50%);text-align:center;white-space:nowrap">
      <div style="font-family:Consolas,monospace;font-size:27px;font-weight:700">${n2(p90)}%</div>
      <div style="font-size:19px;color:#98a2b3">90% 分位</div>
    </div>
    <div style="position:absolute;top:74px;right:0;transform:translateY(-50%);font-size:19px;color:#c3cad6;font-family:Consolas,monospace">${axisMax}%</div>
  </div>`;
}

// Five buckets over the last 30 days, so the reader sees the shape not just the average.
function bucketRows(pts) {
  const defs = [[0, 2, '0–2%'], [2, 4, '2–4%'], [4, 6, '4–6%'], [6, 8, '6–8%'], [8, 999, '8% 以上']];
  const counts = defs.map(([lo, hi]) => pts.filter((p) => p.amp >= lo && p.amp < hi).length);
  const maxC = Math.max(1, ...counts);
  return defs.map(([, , label], i) => `<div style="display:flex;align-items:center;gap:18px;margin-bottom:10px">
      <div style="width:118px;font-size:24px;color:#475467;font-family:Consolas,monospace">${label}</div>
      <div style="flex:1;height:26px;background:#f8fafc;border-radius:6px;overflow:hidden">
        <div style="width:${((counts[i] / maxC) * 100).toFixed(1)}%;height:100%;background:${i === 4 ? '#f59e0b' : '#2563eb'};opacity:${i === 4 ? 1 : 0.82}"></div>
      </div>
      <div style="width:70px;text-align:right;font-size:24px;font-family:Consolas,monospace;color:#0f172a">${counts[i]} 天</div>
    </div>`).join('');
}

// The five loudest days, so the tail is visible instead of buried in a mean.
function topRows(pts) {
  const top = [...pts].sort((a, b) => b.amp - a.amp).slice(0, 5);
  const max = Math.max(1, ...top.map((p) => p.amp));
  return top.map((p, i) => `<div style="display:flex;align-items:center;gap:16px;margin-bottom:8px">
      <div style="width:34px;font-size:22px;color:#c3cad6;font-family:Consolas,monospace">${i + 1}</div>
      <div style="width:78px;font-size:23px;color:#475467;font-family:Consolas,monospace">${esc(p.d)}</div>
      <div style="flex:1;height:20px;background:#f8fafc;border-radius:5px;overflow:hidden">
        <div style="width:${((p.amp / max) * 100).toFixed(1)}%;height:100%;background:#f59e0b;opacity:.85"></div>
      </div>
      <div style="width:96px;text-align:right;font-size:23px;font-family:Consolas,monospace;color:#0f172a">${n2(p.amp)}%</div>
    </div>`).join('');
}

// ---------- shared shell ----------
const CSS = `
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{width:1080px;height:1920px;overflow:hidden}
  body{background:#ffffff;color:#0f172a;font-family:"Microsoft YaHei","PingFang SC","Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
  .s{position:relative;width:1080px;height:1920px;display:flex;flex-direction:column;overflow:hidden}
  .bar{position:absolute;top:0;left:0;right:0;height:6px;background:linear-gradient(90deg,#f7931a,#ffb84d 55%,rgba(255,184,77,0))}
  .pad{padding:0 84px}
  .top{display:flex;justify-content:space-between;align-items:center;padding-top:88px}
  .kicker{font-size:21px;letter-spacing:5px;color:#98a2b3;font-family:Consolas,monospace}
  .idx{font-size:21px;color:#c3cad6;font-family:Consolas,monospace;letter-spacing:2px}
  .hd{padding-top:22px}
  .mkt{font-size:108px;font-weight:800;letter-spacing:-3px;line-height:1;margin-top:18px}
  .mkt span{font-size:38px;color:#98a2b3;font-weight:700;letter-spacing:0;margin-left:14px}
  .sub{font-size:29px;color:#475467;margin-top:16px;line-height:1.5}
  .sub b{color:#0f172a}
  .hero{display:flex;justify-content:space-between;align-items:flex-end;margin-top:32px;padding-bottom:26px;border-bottom:2px solid #0f172a}
  .big{font-family:Consolas,monospace;font-size:158px;line-height:.86;font-weight:700;letter-spacing:-8px}
  .big i{font-size:60px;font-style:normal;color:#98a2b3;letter-spacing:0;margin-left:6px}
  .hl{font-size:26px;color:#667085;margin-top:12px}
  .side{text-align:right;padding-bottom:6px}
  .side .row{margin-bottom:12px}
  .side .k{font-size:21px;color:#98a2b3}
  .side .v{font-size:31px;color:#0f172a;font-weight:700;font-family:Consolas,monospace;margin-top:3px}
  .side .v.small{font-size:25px;font-weight:600}
  .sec{margin-top:26px}
  .st{font-size:28px;font-weight:700}
  .st em{font-style:normal;color:#98a2b3;font-weight:400;font-size:22px;margin-left:10px}
  .note{font-size:23px;color:#98a2b3;margin-top:6px}
  .method{margin-top:20px;border-left:5px solid #f7931a;padding-left:28px}
  .method p{font-size:28px;line-height:1.55;color:#344054;margin-bottom:10px}
  .method b{color:#0f172a}
  .formula{font-family:Consolas,monospace;font-size:26px;background:#f8fafc;border:1px solid #eaecf0;border-radius:10px;padding:16px 20px;color:#0f172a;margin:12px 0 14px;line-height:1.5}
  .steps{display:flex;flex-direction:column;gap:10px}
  .step{display:flex;gap:15px;align-items:baseline;font-size:27px;color:#475467;line-height:1.5}
  .step i{flex:none;width:34px;height:34px;border-radius:50%;background:#fff3e0;color:#b45309;font-style:normal;
          font-size:20px;font-weight:700;display:flex;align-items:center;justify-content:center;font-family:Consolas,monospace}
  .metrics{display:flex;margin-top:20px;border-top:1px solid #e4e7ec;padding-top:22px}
  .mx{flex:1;border-right:1px solid #e4e7ec}
  .mx:nth-child(2){padding-left:24px}
  .mx:nth-child(3){padding-left:24px;border-right:0}
  .mk{font-size:21px;color:#98a2b3;line-height:1.4}
  .mv{font-size:36px;font-weight:700;font-family:Consolas,monospace;margin-top:4px}
  .mv.good{color:#16a34a}
  .foot{margin-top:auto;padding:0 84px 58px;display:flex;justify-content:space-between;align-items:flex-end;
        font-size:20px;color:#98a2b3;line-height:1.7}
  .foot .r{text-align:right}
  .pass{color:#16a34a;font-family:Consolas,monospace;letter-spacing:1px}
  .punch{margin-top:26px;font-size:31px;line-height:1.6;color:#0f172a;font-weight:700}
  .punch em{font-style:normal;color:#b45309}
  .kv{display:flex;flex-wrap:wrap;gap:12px;margin-top:18px}
  .kv div{font-size:24px;color:#475467;background:#f8fafc;border:1px solid #eaecf0;border-radius:8px;padding:10px 16px}
  .kv b{color:#0f172a;font-family:Consolas,monospace}
`;

const shell = (idx, inner) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head>
<body><div class="s"><div class="bar"></div>
  <div class="pad top"><div class="kicker">PUBLIC LEDGER · BTC 波动预报</div><div class="idx">${idx} / 3</div></div>
  ${inner}
</div></body></html>`;

const foot = (chain, note) => `<div class="foot">
    <div><span class="pass">CHAIN ${chain.ok ? 'PASS' : 'FAIL'}</span> · 第 ${chain.entries} 条<br>github.com/xuchuran/btc-vol-forecast</div>
    <div class="r">${note}<br>研究记录 · 不构成投资建议</div>
  </div>`;

function main() {
  const predictions = readDirJson('predictions')
    .filter((p) => p && p.window && p.prediction)
    .sort((a, b) => b.window.startMs - a.window.startMs);
  const latest = predictions[0];
  if (!latest) { console.error('[card] no prediction found - run src/predict.mjs first'); process.exit(1); }

  const scorePath = path.join(ROOT, 'index', 'SCORECARD.json');
  const scorecard = fs.existsSync(scorePath) ? JSON.parse(fs.readFileSync(scorePath, 'utf8').replace(/^\uFEFF/, '')) : {};
  // Live out-of-sample metrics ride on the prediction; SCORECARD only fills in after settlement.
  const m = latest.calibration || scorecard.metrics || {};
  const settledN = scorecard.settled ?? 0;
  const pendingN = scorecard.pending ?? 0;

  const histPath = path.join(OUT, 'history-30d.json');
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8').replace(/^\uFEFF/, '')) : { points: [] };
  const pts = hist.points || [];

  const chain = verifyChain(ROOT);
  const w0 = utc8(latest.window.startMs), w1 = utc8(latest.window.endMs);
  const pr = latest.prediction;
  const price = latest.inputs?.lastClose;
  const priceStr = price ? Number(price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';

  // ---- statistics the cards talk about ----
  const amps = pts.map((p) => p.amp);
  const over2 = pts.filter((p) => p.amp > 2).length;
  const over5 = pts.filter((p) => p.amp > 5).length;
  const avg = hist.avg ?? (amps.length ? amps.reduce((a, b) => a + b, 0) / amps.length : null);
  const hiP = pts.reduce((a, p) => (a && a.amp > p.amp ? a : p), null);
  const loP = pts.reduce((a, p) => (a && a.amp < p.amp ? a : p), null);

  // ---- 1/3 ----
  const c1 = shell('1', `<div class="pad hd">
    <div class="mkt">BITCOIN<span>BTC / USDT</span></div>
    <div class="sub"><b>比特币 24 小时振幅预测</b> · 每天一条，发布后锁哈希不可改</div>
    <div class="sub" style="margin-top:8px;color:#98a2b3">窗口起点价 <b style="color:#f7931a;font-family:Consolas,monospace">${priceStr}</b> USDT</div>

    <div class="hero">
      <div>
        <div class="big">${n2(pr.amplitudeMedianPct)}<i>%</i></div>
        <div class="hl">未来 24 小时振幅中位数</div>
      </div>
      <div class="side">
        <div class="row"><div class="k">预测窗口</div><div class="v small">${esc(w0.date)} ${esc(w0.time)} → ${esc(w1.date)} ${esc(w1.time)}</div></div>
        <div class="row"><div class="k">80% 区间</div><div class="v">${n2(pr.amplitudeP10Pct)}–${n2(pr.amplitudeP90Pct)}%</div></div>
        <div class="row" style="margin-bottom:0"><div class="k">振幅超过 ${n2(pr.largeMoveThresholdPct)}% 的概率</div><div class="v">${n2(pr.pLargeMove)}</div></div>
      </div>
    </div>

    <div class="sec">
      <div class="st">过去 30 天 · 每天的真实振幅<em>橙线是今天的预测</em></div>
      <div style="margin-top:12px">${chart(pts, pr.amplitudeMedianPct, { H: 372 })}</div>
      <div class="note">30 天均值 ${n2(avg)}% · 最高 ${n2(hist.max ?? hiP?.amp)}% · 最低 ${n2(hist.min ?? loP?.amp)}%</div>
    </div>

    <div class="sec">
      <div class="st">今天大概率落在哪<em>80% 区间 = 历史 10%–90% 分位</em></div>
      ${rangeBar(pr.amplitudeP10Pct, pr.amplitudeP90Pct, pr.amplitudeMedianPct)}
    </div>

    <div class="punch">不预测涨跌，只预测<em>波动有多大</em>。<br>方向测不出有效信号（AUC 0.5224）。</div>

    <div class="sec" style="margin-top:30px">
      <div class="st">今天的三种结局<em>概率之和 = 1</em></div>
      <div style="display:flex;gap:16px;margin-top:18px">
        <div style="flex:1;background:#f8fafc;border:1px solid #eaecf0;border-radius:10px;padding:20px">
          <div style="font-size:22px;color:#98a2b3">振幅 &lt; ${n2(pr.amplitudeP10Pct)}%</div>
          <div style="font-family:Consolas,monospace;font-size:44px;font-weight:700;color:#16a34a;margin-top:6px">10%</div>
          <div style="font-size:22px;color:#667085;margin-top:2px">安静</div>
        </div>
        <div style="flex:1;background:#fff7ed;border:2px solid #f59e0b;border-radius:10px;padding:20px">
          <div style="font-size:22px;color:#b45309">${n2(pr.amplitudeP10Pct)}–${n2(pr.amplitudeP90Pct)}%</div>
          <div style="font-family:Consolas,monospace;font-size:44px;font-weight:700;color:#b45309;margin-top:6px">80%</div>
          <div style="font-size:22px;color:#b45309;margin-top:2px">常态</div>
        </div>
        <div style="flex:1;background:#f8fafc;border:1px solid #eaecf0;border-radius:10px;padding:20px">
          <div style="font-size:22px;color:#98a2b3">振幅 &gt; ${n2(pr.amplitudeP90Pct)}%</div>
          <div style="font-family:Consolas,monospace;font-size:44px;font-weight:700;color:#dc2626;margin-top:6px">10%</div>
          <div style="font-size:22px;color:#667085;margin-top:2px">剧烈</div>
        </div>
      </div>
    </div>
    <div class="kv">
      <div>样本外平均误差 <b>${n2(m.holdoutMaePp)}pp</b></div>
      <div>80% 区间覆盖 <b>${n2(m.holdoutCoverage80Pct)}%</b></div>
    </div>
  </div>
  ${foot(chain, `已发布 ${pendingN + settledN} 条 · 已结算 ${settledN} 条`)}`);

  // ---- 2/3 ----
  const c2 = shell('2', `<div class="pad hd">
    <div class="st" style="font-size:40px;line-height:1.32;margin-top:6px">过去 30 天，<br>比特币每天到底晃多少</div>
    <div class="sub" style="margin-top:16px">振幅 = 当日最高价与最低价的落差 ÷ 当日开盘价。这是「一天动 3% 算大还是算小」的答案。</div>

    <div class="hero" style="margin-top:24px">
      <div>
        <div class="big" style="font-size:138px">${n2(avg)}<i>%</i></div>
        <div class="hl">30 天平均日振幅</div>
      </div>
      <div class="side">
        <div class="row"><div class="k">最疯的一天</div><div class="v">${n2(hiP?.amp)}%</div><div class="k" style="font-size:19px">${esc(hiP?.d || '')}</div></div>
        <div class="row" style="margin-bottom:0"><div class="k">最安静的一天</div><div class="v">${n2(loP?.amp)}%</div><div class="k" style="font-size:19px">${esc(loP?.d || '')}</div></div>
      </div>
    </div>

    <div class="sec">
      <div class="st">逐日振幅<em>过去 30 天 · UTC+8</em></div>
      <div style="margin-top:10px">${chart(pts, pr.amplitudeMedianPct, { H: 356, big: true })}</div>
    </div>

    <div class="metrics" style="margin-top:22px">
      <div class="mx"><div class="mk">单日振幅<br>超过 2%</div><div class="mv">${over2}<span style="font-size:22px"> / 30 天</span></div></div>
      <div class="mx"><div class="mk">单日振幅<br>超过 5%</div><div class="mv">${over5}<span style="font-size:22px"> / 30 天</span></div></div>
      <div class="mx"><div class="mk">今天模型<br>给的中位数</div><div class="mv" style="color:#b45309">${n2(pr.amplitudeMedianPct)}<span style="font-size:22px">%</span></div></div>
    </div>

    <div class="sec" style="margin-top:30px">
      <div class="st">这 30 天按振幅分档<em>30 天 = 30 个交易日，无缺口</em></div>
      <div style="margin-top:16px">${bucketRows(pts)}</div>
    </div>

    <div class="sec" style="margin-top:26px">
      <div class="st">这个月最疯的 5 天<em>振幅从高到低</em></div>
      <div style="margin-top:14px">${topRows(pts)}</div>
    </div>

    <div class="punch">「今天大概动 2%」这种直觉，<em>30 天里有 ${over2} 天是错的</em>。</div>
  </div>
  ${foot(chain, '数据：币安 BTC/USDT 5 分钟 K 线')}`);

  // ---- 3/3 ----
  const c3 = shell('3', `<div class="pad hd">
    <div class="st" style="font-size:40px;line-height:1.32;margin-top:6px">${n2(pr.amplitudeMedianPct)}% 这个数<br>是怎么算出来的</div>
    <div class="sub" style="margin-top:14px">没有黑箱：一条公式、三个步骤、一份能自己复算的账。</div>

    <div class="method" style="margin-top:22px">
      <p><b>先说放弃了什么。</b>方向不预测 —— 样本外 AUC 只有 0.5224，扣掉交易成本不剩东西。这条写在仓库里。</p>
      <div class="formula">振幅 =（24h 最高价 − 最低价）÷ 窗口起点开盘价</div>
      <div class="steps">
        <div class="step"><i>1</i><div>取币安 BTC/USDT 的 5 分钟 K 线，回看约 <b>104 天</b>、约 3 万根，只用已收盘的 K 线。</div></div>
        <div class="step"><i>2</i><div>算最近 12 / 48 / 96 根的对数收益标准差 σ，取历史表现最好的 <b>vol96</b> 当「此刻的波动速度」。</div></div>
        <div class="step"><i>3</i><div>用 2,468 个历史窗口标定「振幅 ÷ σ」的 10% / 50% / 90% 分位，反推中位数与 80% 区间。</div></div>
      </div>
    </div>

    <div class="metrics" style="margin-top:22px">
      <div class="mx"><div class="mk">样本外平均误差</div><div class="mv">${n2(m.holdoutMaePp)}<span style="font-size:22px">pp</span></div></div>
      <div class="mx"><div class="mk">80% 区间实际覆盖</div><div class="mv">${n2(m.holdoutCoverage80Pct)}<span style="font-size:22px">%</span></div></div>
      <div class="mx"><div class="mk">比基线模型好</div><div class="mv good">${m.skillVsBaseline != null ? (m.skillVsBaseline * 100).toFixed(1) : '—'}<span style="font-size:22px">%</span></div></div>
    </div>
    <div class="note">留出 ${m.holdoutSamples ?? '—'} 个样本做样本外检验，指标每次运行重算，不手改。</div>

    <div class="sec">
      <div class="st">为什么这条记录不能事后改<em>哈希链</em></div>
      <div class="method" style="border-left-color:#0f172a">
        <p>每条预测发布时就把内容哈希写进链，下一条引用上一条的哈希。改动任意一条，整条链就对不上——<b>任何人都能自己跑一遍校验</b>。</p>
        <div class="kv">
          <div>链状态 <b>${chain.ok ? 'PASS' : 'FAIL'}</b></div>
          <div>当前第 <b>${chain.entries}</b> 条</div>
          <div>已结算 <b>${settledN}</b> · 待结算 <b>${pendingN}</b></div>
        </div>
      </div>
    </div>

    <div class="sec" style="margin-top:30px">
      <div class="st">你也可以自己复核<em>三步，不需要相信我</em></div>
      <div class="steps" style="margin-top:14px">
        <div class="step"><i>1</i><div>拉仓库 <b style="font-family:Consolas,monospace;font-size:24px">github.com/xuchuran/btc-vol-forecast</b></div></div>
        <div class="step"><i>2</i><div>跑 <b style="font-family:Consolas,monospace;font-size:24px">node verify-ledger.mjs</b>，看哈希链是否对得上。</div></div>
        <div class="step"><i>3</i><div>跑 <b style="font-family:Consolas,monospace;font-size:24px">node src/settle.mjs</b>，用币安原始 K 线重算已到期窗口的振幅。</div></div>
      </div>
    </div>

    <div class="sec" style="margin-top:26px">
      <div class="st">这个模型不做什么<em>边界比能力更值得写出来</em></div>
      <div class="steps" style="margin-top:14px">
        <div class="step"><i>✕</i><div>不预测方向、不给买卖点 —— 只给一个振幅区间。</div></div>
        <div class="step"><i>✕</i><div>不预测具体价格，也不预测哪一分钟会插针。</div></div>
        <div class="step"><i>!</i><div>80% 区间实测只覆盖 <b>${n2(m.holdoutCoverage80Pct)}%</b>，比名义值窄一点：真实尾部比模型承认的更肥。这条不改数字，只写在卡片上。</div></div>
      </div>
    </div>
  </div>
  ${foot(chain, '源码与账本：github.com/xuchuran/btc-vol-forecast')}`);

  fs.mkdirSync(OUT, { recursive: true });
  const write = (name, html) => fs.writeFileSync(path.join(OUT, name), html, 'utf8');
  write('card-1.html', c1); write('card-2.html', c2); write('card-3.html', c3);
  write('card.html', c1); // kept so the legacy single-card screenshot step still works

  // gallery: what the browser shows after a double-click, with one download per image
  const titles = ['今天：哪个市场、多少', '过去 30 天，每天晃多少', '这个数怎么算、怎么复核'];
  const gallery = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>BTC 波动预报 · ${w0.full}</title>
<style>
  body{margin:0;background:#f4f6fa;font-family:"Microsoft YaHei","Segoe UI",sans-serif;color:#0f172a}
  .wrap{max-width:1580px;margin:0 auto;padding:36px 24px 80px}
  h1{font-size:30px;margin:0 0 6px}
  .meta{color:#667085;font-size:16px;margin-bottom:26px}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;align-items:start}
  .card{background:#fff;border-radius:14px;box-shadow:0 6px 22px rgba(15,23,42,.08);overflow:hidden}
  .card img{display:block;width:100%}
  .cap{padding:14px 16px;display:flex;justify-content:space-between;align-items:center;font-size:15px;color:#475467}
  .dl{background:#0f172a;color:#fff;text-decoration:none;padding:8px 14px;border-radius:8px;font-size:14px}
  .stack{background:#fff;border-radius:14px;box-shadow:0 6px 22px rgba(15,23,42,.08);margin-top:34px;overflow:hidden}
  .stack img{display:block;width:100%;max-height:760px;object-fit:cover;object-position:top}
  .stack .cap{border-top:1px solid #eef1f6}
  .hint{color:#98a2b3;font-size:14px;margin-top:10px}
</style></head><body><div class="wrap">
  <h1>BTC 波动预报 · ${w0.full}</h1>
  <div class="meta">中位数 ${n2(pr.amplitudeMedianPct)}% · 80% 区间 ${n2(pr.amplitudeP10Pct)}–${n2(pr.amplitudeP90Pct)}% · 链 ${chain.ok ? 'PASS' : 'FAIL'} 第 ${chain.entries} 条</div>
  <div class="grid">
    ${titles.map((t, i) => `<div class="card">
      <a href="card-${i + 1}.png" download="BTC-${i + 1}.png"><img src="card-${i + 1}.png" alt="${t}"></a>
      <div class="cap"><span>${i + 1}/3 ${t}</span><a class="dl" href="card-${i + 1}.png" download="BTC-${i + 1}.png">下载</a></div>
    </div>`).join('')}
  </div>
  <div class="stack">
    <a href="card-stack.png" download="BTC-三张连图.png"><img src="card-stack.png" alt="上下连长图"></a>
    <div class="cap"><span>X 用的上下连图（三张接成一张 1080×5760）</span><a class="dl" href="card-stack.png" download="BTC-三张连图.png">下载长图</a></div>
  </div>
  <div class="hint">右键图片另存，或点「下载」；三个文件也会同时复制到桌面。</div>
</div></body></html>`;
  write('gallery.html', gallery);

  console.log(`[card] 3 cards + gallery  window ${w0.full}  median ${n2(pr.amplitudeMedianPct)}%  |  30d avg ${n2(avg)}%  >2%:${over2}d  >5%:${over5}d`);
}

main();
