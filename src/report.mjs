// src/report.mjs
// Builds out/dashboard.html - a single self-contained page, no external assets,
// that opens by itself after each daily run. Source of truth is the on-disk
// ledger, never a cached summary.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyChain } from './lib/ledger.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

function readDirJson(dir) {
  const d = path.join(ROOT, dir);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try { return readJson(path.join(d, f)); } catch { return null; }
    })
    .filter(Boolean);
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function n2(v) {
  return v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toFixed(2);
}

// UTC+8 wall clock, formatted by hand so the page does not depend on locale.
function utc8(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, '0');
  return {
    date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
  };
}

const predictions = readDirJson('predictions')
  .filter((p) => p && p.window && p.prediction)
  .sort((a, b) => b.window.startMs - a.window.startMs);

const settlements = new Map(
  readDirJson('settlements')
    .filter((s) => s && s.id)
    .map((s) => [s.id, s]),
);

const scorePath = path.join(ROOT, 'index', 'SCORECARD.json');
const scorecard = fs.existsSync(scorePath)
  ? readJson(scorePath)
  : { settled: 0, pending: predictions.length, metrics: null, history: [] };

const chain = verifyChain(ROOT);
const now = Date.now();
const stamp = utc8(now);

const latest = predictions[0] || null;
const settledCount = predictions.filter((p) => settlements.has(p.id)).length;
const pendingCount = predictions.length - settledCount;
const m = scorecard.metrics || null;

const rows = predictions
  .slice(0, 40)
  .map((p) => {
    const s = settlements.get(p.id);
    const w = utc8(p.window.startMs);
    const pr = p.prediction;
    const state = s ? 'settled' : 'pending';
    const inBand = s ? s.scoring.inBand80 : null;
    const pill = s
      ? `<span class="pill ${inBand ? 'good' : 'bad'}">${inBand ? '命中' : '落空'}</span>`
      : '<span class="pill wait">待结算</span>';
    return `<tr>
      <td class="mono">${esc(w.date)} ${esc(w.time)}</td>
      <td class="mono num">${n2(pr.amplitudeMedianPct)}%</td>
      <td class="mono num soft">${n2(pr.amplitudeP10Pct)}–${n2(pr.amplitudeP90Pct)}%</td>
      <td class="mono num soft">${n2(pr.pLargeMove)}</td>
      <td>${pill}</td>
      <td class="mono num">${s ? n2(s.realised.amplitudePct) + '%' : '—'}</td>
      <td class="mono num soft">${s ? n2(s.scoring.absoluteErrorPct) + 'pp' : '—'}</td>
    </tr>`;
  })
  .join('\n');

const latestBlock = latest
  ? `
    <section class="latest">
      <div class="lab">最新一条 · ${esc(latest.window.localDateUtc8)} 窗口</div>
      <div class="big">${n2(latest.prediction.amplitudeMedianPct)}<span class="unit">%</span></div>
      <div class="sub">振幅中位数预测</div>
      <div class="grid3">
        <div><div class="k">80% 区间</div><div class="v mono">${n2(latest.prediction.amplitudeP10Pct)}–${n2(latest.prediction.amplitudeP90Pct)}%</div></div>
        <div><div class="k">P(振幅 &gt; ${n2(latest.prediction.largeMoveThresholdPct)}%)</div><div class="v mono">${n2(latest.prediction.pLargeMove)}</div></div>
        <div><div class="k">窗口</div><div class="v mono">${esc(utc8(latest.window.startMs).date)} ${esc(utc8(latest.window.startMs).time)} 起 24 小时</div></div>
      </div>
    </section>`
  : '<section class="latest"><div class="lab">还没有任何记录</div><div class="sub">跑一次 run-daily.cmd 就会出现第一条。</div></section>';

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BTC 波动预测 · 每日记录</title>
<style>
  :root{
    --ink:#12141a; --muted:#5b6270; --faint:#8b93a1; --line:#e3e6ec;
    --accent:#1f5ae0; --soft:#f7f8fa; --good:#0f7a4a; --bad:#b3261e;
  }
  *{box-sizing:border-box}
  body{
    margin:0; background:#fff; color:var(--ink);
    font-family:-apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;
    -webkit-font-smoothing:antialiased;
  }
  .wrap{max-width:1000px; margin:0 auto; padding:40px 28px 64px}
  .mono{font-family:"Cascadia Mono",Consolas,ui-monospace,monospace; font-variant-numeric:tabular-nums}
  header{display:flex; justify-content:space-between; align-items:baseline; gap:16px; border-bottom:1px solid var(--line); padding-bottom:14px}
  .brand{font-size:12px; letter-spacing:.14em; color:var(--faint)}
  .stamp{font-size:12px; color:var(--faint)}
  h1{font-size:30px; line-height:1.25; margin:26px 0 6px; letter-spacing:-.01em}
  .lede{color:var(--muted); font-size:15px; margin:0 0 28px}
  .kpis{display:grid; grid-template-columns:repeat(4,1fr); gap:1px; background:var(--line); border:1px solid var(--line); margin-bottom:28px}
  .kpi{background:#fff; padding:16px 18px}
  .kpi .k{font-size:12px; color:var(--muted); margin-bottom:8px}
  .kpi .v{font-size:26px; font-weight:600; letter-spacing:-.01em}
  .kpi .v.ok{color:var(--good)}
  .kpi .v.no{color:var(--bad)}
  .latest{border:1px solid var(--line); background:var(--soft); padding:22px 24px; margin-bottom:28px}
  .latest .lab{font-size:12px; letter-spacing:.1em; color:var(--faint)}
  .latest .big{font-size:56px; font-weight:700; line-height:1.05; letter-spacing:-.02em; margin:10px 0 2px; color:var(--accent); font-variant-numeric:tabular-nums}
  .latest .unit{font-size:26px; font-weight:600; margin-left:2px}
  .latest .sub{color:var(--muted); font-size:14px}
  .grid3{display:grid; grid-template-columns:repeat(3,1fr); gap:18px; margin-top:20px; border-top:1px solid var(--line); padding-top:16px}
  .grid3 .k{font-size:12px; color:var(--muted); margin-bottom:6px}
  .grid3 .v{font-size:15px}
  h2{font-size:16px; margin:34px 0 12px; letter-spacing:.02em}
  table{width:100%; border-collapse:collapse; font-size:14px}
  thead th{
    text-align:left; font-size:12px; font-weight:500; color:var(--muted);
    padding:10px 10px; border-bottom:1px solid var(--ink); white-space:nowrap;
  }
  tbody td{padding:11px 10px; border-bottom:1px solid var(--line); white-space:nowrap}
  tbody tr:hover{background:var(--soft)}
  .num{text-align:right}
  .soft{color:var(--muted)}
  .pill{display:inline-block; font-size:12px; padding:2px 8px; border:1px solid currentColor}
  .pill.good{color:var(--good)}
  .pill.bad{color:var(--bad)}
  .pill.wait{color:var(--faint)}
  .note{margin-top:26px; padding-top:16px; border-top:1px solid var(--line); color:var(--muted); font-size:13px; line-height:1.8}
  .note b{color:var(--ink); font-weight:600}
  .chain{display:inline-flex; align-items:center; gap:6px}
  .dot{width:8px; height:8px; border-radius:50%; display:inline-block}
  .dot.ok{background:var(--good)}
  .dot.no{background:var(--bad)}
  code{font-family:"Cascadia Mono",Consolas,monospace; background:var(--soft); padding:1px 6px; border:1px solid var(--line)}
  @media (max-width:760px){
    .kpis{grid-template-columns:repeat(2,1fr)}
    .grid3{grid-template-columns:1fr}
    h1{font-size:24px}
    .latest .big{font-size:44px}
    .wrap{padding:24px 16px 48px}
  }
</style>
</head>
<body>
<div class="wrap">

  <header>
    <div class="brand">BTC VOL FORECAST · 公开可验证记录</div>
    <div class="stamp">生成于 ${esc(stamp.date)} ${esc(stamp.time)}（UTC+8）</div>
  </header>

  <h1>BTC 24 小时波动预测</h1>
  <p class="lede">只预测未来 24 小时的振幅，不预测涨跌。每条记录发布前锁定哈希，任何人都能离线验证。</p>

  <div class="kpis">
    <div class="kpi"><div class="k">已发布</div><div class="v mono">${predictions.length}</div></div>
    <div class="kpi"><div class="k">已结算</div><div class="v mono">${settledCount}</div></div>
    <div class="kpi"><div class="k">80% 区间覆盖率</div><div class="v mono">${m ? n2(m.coverage80Pct) + '%' : '—'}</div></div>
    <div class="kpi"><div class="k">哈希链</div><div class="v ${chain.ok ? 'ok' : 'no'}"><span class="chain"><span class="dot ${chain.ok ? 'ok' : 'no'}"></span>${chain.ok ? 'PASS' : 'FAIL'}</span></div></div>
  </div>

  ${latestBlock}

  <h2>每日记录${predictions.length > 40 ? '（最近 40 条）' : ''}</h2>
  <table>
    <thead>
      <tr>
        <th>窗口开始（UTC+8）</th>
        <th class="num">振幅中位数</th>
        <th class="num">80% 区间</th>
        <th class="num">P(大波动)</th>
        <th>结果</th>
        <th class="num">实际振幅</th>
        <th class="num">误差</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="7" class="soft">还没有记录。</td></tr>'}
    </tbody>
  </table>

  <div class="note">
    <p><b>平均绝对误差</b> ${m ? n2(m.maePct) + ' 个百分点' : '待积累'}　·　<b>大波动 Brier</b> ${m ? n2(m.brierLargeMove) : '待积累'}　·　<b>预测与实际相关</b> ${m ? n2(m.correlationPredictedVsActual) : '待积累'}</p>
    <p>链上共 ${chain.entries} 条记录，头部哈希 <code>${esc(String(chain.head || '').slice(0, 16))}…</code>。窗口没走完不算成绩，不做任何回填。</p>
    <p>自己验证：<code>node verify-ledger.mjs</code>　·　仓库 github.com/xuchuran/btc-vol-forecast</p>
    <p>这不是投资建议，不预测方向，不承诺收益。</p>
  </div>

</div>
</body>
</html>
`;

fs.mkdirSync(OUT, { recursive: true });
const file = path.join(OUT, 'dashboard.html');
fs.writeFileSync(file, html, 'utf8');
console.log(`[report] wrote ${file}`);
console.log(`[report] predictions=${predictions.length} settled=${settledCount} pending=${pendingCount} chain=${chain.ok ? 'PASS' : 'FAIL'}`);
