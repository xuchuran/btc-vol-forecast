// src/report.mjs
// Builds out/dashboard.html - one self-contained page, no external assets.
// Deliberately avoids CSS variables, grid and modern-only syntax: the file is
// opened by double click and may land in an old HTML host. Every colour is a
// literal hex, layout is table/flex with block fallback.
//
// Source of truth is the on-disk ledger, never a cached summary.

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

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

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
const stamp = utc8(Date.now());

const latest = predictions[0] || null;
const settledCount = predictions.filter((p) => settlements.has(p.id)).length;
const m = scorecard.metrics || null;

// ---- band gauge geometry ----
let gauge = '';
if (latest) {
  const pr = latest.prediction;
  const axisMax = Math.max(10, Math.ceil((pr.amplitudeP90Pct || 10) / 2) * 2);
  const px = (v) => clamp((v / axisMax) * 100, 0, 100);
  const left = px(pr.amplitudeP10Pct);
  const right = px(pr.amplitudeP90Pct);
  const width = Math.max(right - left, 0.8);
  const med = px(pr.amplitudeMedianPct);

  const ticks = [];
  for (let i = 0; i <= 5; i++) {
    const val = (axisMax / 5) * i;
    ticks.push(
      `<span class="tick" style="left:${px(val)}%">${val % 1 === 0 ? val : val.toFixed(1)}%</span>`,
    );
  }

  gauge = `
    <div class="gauge">
      <div class="axis"></div>
      <div class="band" style="left:${left}%;width:${width}%"></div>
      <div class="med" style="left:${med}%"></div>
      <div class="medlbl" style="left:${med}%">中位数 ${n2(pr.amplitudeMedianPct)}%</div>
      <div class="ticks">${ticks.join('')}</div>
    </div>`;
}

const latestCard = latest
  ? `
  <div class="hero">
    <div class="heroL">
      <div class="eyebrow">最新一条 · ${esc(latest.window.localDateUtc8)}</div>
      <div class="bignum">${n2(latest.prediction.amplitudeMedianPct)}<span class="pct">%</span></div>
      <div class="capt">未来 24 小时振幅中位数</div>
    </div>
    <div class="heroR">
      ${gauge}
      <table class="mini"><tr>
        <td><div class="mk">80% 区间</div><div class="mv">${n2(latest.prediction.amplitudeP10Pct)}–${n2(latest.prediction.amplitudeP90Pct)}%</div></td>
        <td><div class="mk">P(&gt;${n2(latest.prediction.largeMoveThresholdPct)}%)</div><div class="mv">${n2(latest.prediction.pLargeMove)}</div></td>
        <td><div class="mk">区间起</div><div class="mv">${esc(utc8(latest.window.startMs).date)} ${esc(utc8(latest.window.startMs).time)}</div></td>
      </tr></table>
    </div>
  </div>`
  : `
  <div class="hero"><div class="heroL">
    <div class="eyebrow">还没有记录</div>
    <div class="capt">跑一次 run-daily.cmd 就会生成第一条。</div>
  </div></div>`;

const rows = predictions
  .slice(0, 40)
  .map((p) => {
    const s = settlements.get(p.id);
    const w = utc8(p.window.startMs);
    const pr = p.prediction;
    const pill = s
      ? `<span class="pill ${s.scoring.inBand80 ? 'good' : 'bad'}">${s.scoring.inBand80 ? '命中' : '落空'}</span>`
      : '<span class="pill wait">待结算</span>';
    return `<tr>
      <td class="mono">${esc(w.date)} ${esc(w.time)}</td>
      <td class="mono r">${n2(pr.amplitudeMedianPct)}%</td>
      <td class="mono r dim">${n2(pr.amplitudeP10Pct)}–${n2(pr.amplitudeP90Pct)}%</td>
      <td class="mono r dim">${n2(pr.pLargeMove)}</td>
      <td>${pill}</td>
      <td class="mono r">${s ? n2(s.realised.amplitudePct) + '%' : '—'}</td>
      <td class="mono r dim">${s ? n2(s.scoring.absoluteErrorPct) + 'pp' : '—'}</td>
    </tr>`;
  })
  .join('\n');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BTC 波动预测 · 每日记录</title>
<style>
  *{box-sizing:border-box}
  body{
    margin:0; background:#f3f4f6; color:#0f1116;
    font-family:"Segoe UI","Microsoft YaHei",-apple-system,sans-serif;
    font-size:15px; line-height:1.55;
  }
  .mono{font-family:Consolas,"Cascadia Mono",monospace}
  .r{text-align:right}
  .dim{color:#6b7280}
  .wrap{max-width:980px; margin:0 auto; padding:44px 24px 72px}

  .top{border-bottom:1px solid #dfe3e8; padding-bottom:12px; margin-bottom:0}
  .top .brand{font-size:11px; letter-spacing:3px; color:#8b93a1; text-transform:uppercase}
  .top .when{float:right; font-size:11px; color:#8b93a1; letter-spacing:1px}

  h1{font-size:34px; line-height:1.2; margin:26px 0 8px; letter-spacing:-.5px; font-weight:700}
  .lede{color:#5b6270; margin:0 0 30px; max-width:620px}

  .hero{background:#fff; border:1px solid #e2e5ea; padding:0; margin-bottom:22px}
  .hero:after{content:""; display:table; clear:both}
  .heroL{float:left; width:38%; padding:28px 26px; border-right:1px solid #eef0f3}
  .heroR{float:left; width:62%; padding:28px 26px}
  .eyebrow{font-size:11px; letter-spacing:2px; color:#8b93a1; text-transform:uppercase; margin-bottom:14px}
  .bignum{font-size:62px; line-height:1; font-weight:700; letter-spacing:-2px; color:#0f1116}
  .bignum .pct{font-size:24px; font-weight:600; color:#9aa1ad; margin-left:4px; letter-spacing:0}
  .capt{font-size:13px; color:#6b7280; margin-top:10px}

  /* band gauge */
  .gauge{position:relative; height:74px; margin:4px 0 6px}
  .gauge .axis{position:absolute; left:0; right:0; bottom:26px; height:1px; background:#d7dbe1}
  .gauge .band{position:absolute; bottom:20px; height:12px; background:#d6e2fb; border-left:2px solid #1f5ae0; border-right:2px solid #1f5ae0}
  .gauge .med{position:absolute; bottom:16px; width:2px; height:20px; background:#1f5ae0}
  .gauge .medlbl{position:absolute; top:2px; margin-left:-40px; width:80px; text-align:center; font-size:11px; color:#1f5ae0; font-family:Consolas,monospace}
  .gauge .ticks{position:absolute; left:0; right:0; bottom:0; height:18px}
  .gauge .tick{position:absolute; margin-left:-18px; width:36px; text-align:center; font-size:11px; color:#9aa1ad; font-family:Consolas,monospace}

  table.mini{width:100%; border-collapse:collapse; margin-top:6px}
  table.mini td{padding:10px 12px 0 0; vertical-align:top}
  .mk{font-size:11px; color:#8b93a1; letter-spacing:.5px; margin-bottom:3px}
  .mv{font-size:15px; font-family:Consolas,monospace; color:#0f1116}

  table.kpis{width:100%; border-collapse:collapse; margin-bottom:26px; background:#fff; border:1px solid #e2e5ea}
  table.kpis td{padding:16px 18px; border-right:1px solid #eef0f3; width:25%}
  table.kpis td.last{border-right:0}
  .kk{font-size:11px; color:#8b93a1; letter-spacing:1px; text-transform:uppercase; margin-bottom:6px}
  .kv{font-size:26px; font-weight:600; letter-spacing:-.5px; font-family:Consolas,monospace}
  .kv.ok{color:#0b7a4b}
  .kv.no{color:#b3261e}

  h2{font-size:13px; letter-spacing:2px; color:#6b7280; text-transform:uppercase; margin:34px 0 10px; font-weight:600}
  table.rec{width:100%; border-collapse:collapse; background:#fff; border:1px solid #e2e5ea}
  table.rec th{
    text-align:left; font-size:11px; letter-spacing:1px; text-transform:uppercase;
    color:#8b93a1; font-weight:600; padding:11px 12px; border-bottom:1px solid #dfe3e8; white-space:nowrap;
  }
  table.rec td{padding:11px 12px; border-bottom:1px solid #eef0f3; white-space:nowrap; font-size:14px}
  table.rec tr:last-child td{border-bottom:0}
  .pill{display:inline-block; font-size:11px; padding:2px 8px; border:1px solid currentColor; letter-spacing:.5px}
  .pill.good{color:#0b7a4b}
  .pill.bad{color:#b3261e}
  .pill.wait{color:#8b93a1}

  .foot{margin-top:30px; padding-top:18px; border-top:1px solid #dfe3e8; color:#6b7280; font-size:13px}
  .foot p{margin:0 0 7px}
  .foot b{color:#0f1116}
  code{font-family:Consolas,monospace; background:#eceef2; padding:1px 6px; color:#0f1116}

  @media (max-width:760px){
    .heroL,.heroR{float:none; width:100%; border-right:0; border-bottom:1px solid #eef0f3}
    table.kpis td{width:50%; display:block; float:left; border-bottom:1px solid #eef0f3}
    h1{font-size:26px}
    .bignum{font-size:46px}
    .wrap{padding:26px 14px 48px}
  }
</style>
</head>
<body>
<div class="wrap">

  <div class="top">
    <span class="when">${esc(stamp.date)} ${esc(stamp.time)} UTC+8</span>
    <span class="brand">BTC Vol Forecast · Public Ledger</span>
  </div>

  <h1>BTC 24 小时波动预测</h1>
  <p class="lede">只预测未来 24 小时的振幅，不预测涨跌。每条记录发布前锁定哈希，任何人都能离线复算验证。</p>

  <table class="kpis"><tr>
    <td><div class="kk">已发布</div><div class="kv">${predictions.length}</div></td>
    <td><div class="kk">已结算</div><div class="kv">${settledCount}</div></td>
    <td><div class="kk">80% 覆盖率</div><div class="kv">${m ? n2(m.coverage80Pct) + '%' : '—'}</div></td>
    <td class="last"><div class="kk">哈希链</div><div class="kv ${chain.ok ? 'ok' : 'no'}">${chain.ok ? 'PASS' : 'FAIL'}</div></td>
  </tr></table>

  ${latestCard}

  <h2>每日记录${predictions.length > 40 ? ' · 最近 40 条' : ''}</h2>
  <table class="rec">
    <tr>
      <th>窗口开始 UTC+8</th>
      <th class="r">振幅中位数</th>
      <th class="r">80% 区间</th>
      <th class="r">P(大波动)</th>
      <th>结果</th>
      <th class="r">实际振幅</th>
      <th class="r">误差</th>
    </tr>
    ${rows || '<tr><td colspan="7" class="dim">还没有记录。</td></tr>'}
  </table>

  <div class="foot">
    <p><b>平均绝对误差</b> ${m ? n2(m.maePct) + ' 个百分点' : '待积累'}　·　<b>大波动 Brier</b> ${m ? n2(m.brierLargeMove) : '待积累'}　·　<b>预测与实际相关</b> ${m ? n2(m.correlationPredictedVsActual) : '待积累'}</p>
    <p>链上 ${chain.entries} 条记录，头部哈希 <code>${esc(String(chain.head || '').slice(0, 16))}…</code>。窗口没走完不算成绩，不做任何回填。</p>
    <p>自己验证：<code>node verify-ledger.mjs</code>　仓库 github.com/xuchuran/btc-vol-forecast</p>
    <p>研究记录，不是投资建议，不预测方向，不承诺收益。</p>
  </div>

</div>
</body>
</html>
`;

// ---------- share card: fixed 1600x900 canvas, bilingual, built for X ----------
// Type is deliberately large: X shows this at roughly a third of its pixel size,
// so anything under 26px here turns to mush on a phone.
const X0 = 90;
const AX = 1420;
const RX = 990;
const GY = 556;

let cardGauge = '';
let bigNum = '—';
let cardWindow = '';
let cardRows = '';
let cardProof = '';

if (latest) {
  const pr = latest.prediction;
  const cal = latest.calibration || {};
  const inp = latest.inputs || {};
  const w0 = utc8(latest.window.startMs);
  const w1 = utc8(latest.window.endMs);

  const axisMax = Math.max(10, Math.ceil((pr.amplitudeP90Pct || 10) / 2) * 2);
  const cx = (v) => clamp((v / axisMax) * 100, 0, 100) * (AX / 100) + X0;
  const lx = cx(pr.amplitudeP10Pct);
  const rx = cx(pr.amplitudeP90Pct);
  const md = cx(pr.amplitudeMedianPct);

  let ticks = '';
  for (let i = 0; i <= 5; i++) {
    const v = (axisMax / 5) * i;
    ticks += `<div style="position:absolute;left:${cx(v) - 40}px;top:${GY + 62}px;width:80px;text-align:center;font-size:27px;color:#7b8598">${v % 1 === 0 ? v : v.toFixed(1)}%</div>`;
  }

  cardGauge = `
    <div style="position:absolute;left:${X0}px;top:${GY - 46}px;font-size:26px;color:#8b95a7">振幅分布 · 80% 区间与中位数</div>
    <div style="position:absolute;left:${X0}px;top:${GY + 34}px;width:${AX}px;height:1px;background:#2b3448"></div>
    <div style="position:absolute;left:${lx}px;top:${GY + 20}px;width:${Math.max(rx - lx, 4)}px;height:30px;background:#1d3054;border-left:3px solid #5b8dff;border-right:3px solid #5b8dff"></div>
    <div style="position:absolute;left:${md - 2}px;top:${GY + 12}px;width:4px;height:46px;background:#5b8dff"></div>
    ${ticks}`;

  bigNum = n2(pr.amplitudeMedianPct) + '<span style="position:relative;top:-58px;font-size:84px;color:#6f7a8c">%</span>';

  cardWindow = `${esc(w0.date)} ${esc(w0.time)} → ${esc(w1.date)} ${esc(w1.time)}`;

  const rows = [
    ['80% 可信区间', `${n2(pr.amplitudeP10Pct)}% – ${n2(pr.amplitudeP90Pct)}%`],
    [`振幅 &gt; ${pr.largeMoveThresholdPct}% 的几率`, n2(pr.pLargeMove)],
    ['链条状态', `${chain.ok ? 'PASS' : 'FAIL'} · 第 ${chain.entries} 条`],
    ['窗口起点 BTC 价格', inp.lastClose ? Number(inp.lastClose).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'],
  ];

  // once a window closes, its outcome is the most convincing line on the card
  const hist = scorecard.history || [];
  const lastS = hist.length ? hist[hist.length - 1] : null;
  if (lastS) {
    rows.push([
      '上一条已结算',
      `${n2(lastS.forecastMedianPct)}% → ${n2(lastS.realisedPct)}% ${lastS.inBand80 ? '命中' : '落空'}`,
    ]);
  }
  const rowH = lastS ? 60 : 64;

  cardRows = rows
    .map((r, i) => {
      const y = 168 + i * rowH;
      return `
    <div style="position:absolute;left:${RX}px;top:${y}px;width:${X0 + AX - RX}px;height:1px;background:#222b3b"></div>
    <div style="position:absolute;left:${RX}px;top:${y + 20}px;font-size:26px;color:#8b95a7">${r[0]}</div>
    <div style="position:absolute;right:${X0}px;top:${y + 12}px;font-size:34px;color:#f4f7fc;text-align:right">${r[1]}</div>`;
    })
    .join('');

  const proof = [
    ['模型', `VOL_V1 · ${esc(inp.estimator || 'vol96')}`],
    ['样本外平均误差', cal.holdoutMaePp ? `${n2(cal.holdoutMaePp)} 个百分点` : '—'],
    ['80% 区间覆盖率', cal.holdoutCoverage80Pct ? `${n2(cal.holdoutCoverage80Pct)}%` : '—'],
    ['比基线好', cal.skillVsBaseline ? `+${(cal.skillVsBaseline * 100).toFixed(1)}%` : '—'],
  ];
  cardProof = proof
    .map((p, i) => {
      const x = X0 + i * 358;
      return `
    <div style="position:absolute;left:${x}px;top:700px;font-size:24px;color:#7b8598">${p[0]}</div>
    <div style="position:absolute;left:${x}px;top:734px;font-size:38px;color:#f4f7fc">${p[1]}</div>`;
    })
    .join('');
}

const cardHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>BTC 波动预报卡片</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  html{width:1600px;height:900px;overflow:hidden;background:#0a0e15}
  body{width:1600px;height:900px;overflow:hidden}
  body{
    background:#0a0e15;
    background:radial-gradient(1180px 620px at 14% -12%, #182741 0%, #0a0e15 62%);
    color:#f4f7fc;
    font-family:"Microsoft YaHei UI","Microsoft YaHei","Segoe UI",sans-serif;
    -webkit-font-smoothing:antialiased;
  }
  .mono{font-family:Consolas,"Cascadia Mono",monospace}
</style>
</head>
<body>
  <div style="position:absolute;left:${X0}px;top:52px;width:6px;height:28px;background:#5b8dff"></div>
  <div style="position:absolute;left:${X0 + 22}px;top:48px;font-size:25px;letter-spacing:4px;color:#dce4f2">BTC 波动预报</div>
  <div style="position:absolute;left:${X0 + 22}px;top:82px;font-size:19px;letter-spacing:3px;color:#6e7a8e">PUBLIC LEDGER · 公开可验证记录</div>
  <div style="position:absolute;right:${X0}px;top:52px;font-size:23px;color:#8b95a7;letter-spacing:1px;text-align:right" class="mono">生成于 ${esc(stamp.date)} ${esc(stamp.time)}<br><span style="font-size:17px;color:#5f6a7d">UTC+8</span></div>

  <div style="position:absolute;left:${X0}px;top:104px;width:${AX}px;height:1px;background:#2b3448"></div>

  <div style="position:absolute;left:${X0}px;top:158px;font-size:32px;color:#9aa6ba">未来 24 小时振幅中位数　<span style="font-size:19px;letter-spacing:4px;color:#5f6a7d">24H MEDIAN</span></div>
  <div style="position:absolute;left:${X0 - 6}px;top:200px;font-size:206px;line-height:1;font-weight:700;letter-spacing:-6px">${bigNum}</div>
  <div style="position:absolute;left:${X0}px;top:432px;font-size:27px;color:#8b95a7" class="mono">${cardWindow}</div>

  ${cardRows}

  ${cardGauge}

  <div style="position:absolute;left:${X0}px;top:684px;width:${AX}px;height:1px;background:#1e2634"></div>
  ${cardProof}

  <div style="position:absolute;left:${X0}px;top:806px;width:${AX}px;height:1px;background:#1e2634"></div>
  <div style="position:absolute;left:${X0}px;top:826px;font-size:24px;color:#8b95a7" class="mono">github.com/xuchuran/btc-vol-forecast</div>
  <div style="position:absolute;left:${X0}px;top:858px;font-size:19px;color:#5f6a7d">验证：node verify-ledger.mjs　·　记录发布后不可修改</div>

  <div style="position:absolute;right:${X0}px;top:828px;text-align:right">
    <div style="font-size:23px;color:#8b95a7">只预测振幅，不预测方向</div>
    <div style="font-size:18px;color:#5f6a7d;margin-top:5px">研究记录 · 不构成投资建议</div>
  </div>
</body>
</html>
`;

fs.mkdirSync(OUT, { recursive: true });
const file = path.join(OUT, 'dashboard.html');
fs.writeFileSync(file, html, 'utf8');
fs.writeFileSync(path.join(OUT, 'card.html'), cardHtml, 'utf8');
console.log(`[report] wrote ${file}`);
console.log(`[report] wrote ${path.join(OUT, 'card.html')}`);
console.log(`[report] predictions=${predictions.length} settled=${settledCount} pending=${predictions.length - settledCount} chain=${chain.ok ? 'PASS' : 'FAIL'}`);
