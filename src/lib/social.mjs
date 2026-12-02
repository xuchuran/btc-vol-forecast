// src/lib/social.mjs
// Builds the daily public post. Two languages, fixed format, always ends with
// the verification path so a reader can check the claim instead of trusting it.

export function shortenHash(h, n = 12) {
  if (!h) return '';
  return `${h.slice(0, n)}…${h.slice(-5)}`;
}

function pct(v) {
  return `${Number(v).toFixed(2)}%`;
}

/**
 * @param {object} prediction  the published prediction payload
 * @param {object|null} lastSettlement  previous closed window, or null
 * @param {string} digest  sha256 of this record
 * @param {string} repo  e.g. "github.com/xuchuran/btc-vol-forecast"
 */
export function buildPosts({ prediction, lastSettlement, digest, repo, seq }) {
  const p = prediction.prediction;
  const d = prediction.window.localDateUtc8;
  const band = `${pct(p.amplitudeP10Pct)}–${pct(p.amplitudeP90Pct)}`;
  const n = Number(seq) || Number(prediction.seq) || 1;

  const settleEn = lastSettlement
    ? `Yesterday ${pct(lastSettlement.forecastMedianPct)}→${pct(lastSettlement.realisedPct)}, ${lastSettlement.inBand80 ? 'in' : 'outside'} band.`
    : (n <= 1 ? 'First entry.' : `Record #${n}, nothing settled yet.`);
  const settleZh = lastSettlement
    ? `昨天 ${pct(lastSettlement.forecastMedianPct)}→${pct(lastSettlement.realisedPct)}，${lastSettlement.inBand80 ? '落在区间内' : '落在区间外'}。`
    : (n <= 1 ? '第一天，暂无历史。' : `第 ${n} 条，还没有走完的窗口可结算。`);

  const en = [
    `BTC 24h vol forecast · ${d}`,
    '',
    'Amplitude (high−low)/open:',
    `median ${pct(p.amplitudeMedianPct)}`,
    `80% band ${band}`,
    `P(>${p.largeMoveThresholdPct}%) ${p.pLargeMove.toFixed(2)}`,
    '',
    settleEn,
    '',
    'No direction call. Hash-chained, verify:',
    repo,
  ].join('\n');

  const zh = [
    `BTC 24 小时波动预测 · ${d}`,
    '',
    '振幅（最高−最低）/开盘：',
    `中位数 ${pct(p.amplitudeMedianPct)}`,
    `80% 区间 ${band}`,
    `P(>${p.largeMoveThresholdPct}%) ${p.pLargeMove.toFixed(2)}`,
    '',
    settleZh,
    '',
    '不预测涨跌。哈希链可离线验证：',
    repo,
  ].join('\n');

  return { en, zh };
}

export function buildPostFile({ posts, prediction, digest, verifyCmd = 'node verify-ledger.mjs' }) {
  const lines = [];
  lines.push(`# 每日发布稿 · ${prediction.id}`);
  lines.push('');
  lines.push(`窗口：${prediction.window.startIso} → ${prediction.window.endIso}`);
  lines.push(`记录哈希：${digest}`);
  lines.push('');
  lines.push('## 英文版（推荐发 X，触达更广）');
  lines.push('');
  lines.push('```text');
  lines.push(posts.en);
  lines.push('```');
  lines.push('');
  lines.push(`字数：${posts.en.length} / 280`);
  lines.push('');
  lines.push('## 中文版');
  lines.push('');
  lines.push('```text');
  lines.push(posts.zh);
  lines.push('```');
  lines.push('');
  lines.push(`字数：${posts.zh.length} / 280`);
  lines.push('');
  lines.push('## 别人怎么验证你');
  lines.push('');
  lines.push('```bash');
  lines.push('git clone https://github.com/xuchuran/btc-vol-forecast.git');
  lines.push('cd btc-vol-forecast');
  lines.push(verifyCmd);
  lines.push('```');
  lines.push('');
  lines.push('输出 `PASS` 即说明整条链未被篡改。');
  lines.push('');
  return lines.join('\n');
}
