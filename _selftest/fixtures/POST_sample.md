# 每日发布稿 · p-20261202T060500Z

窗口：2026-12-02T06:05:00.000Z → 2026-12-03T06:05:00.000Z
记录哈希：348802f8e054e8623b63b7017900bfe1799f4fdb97e33b7f51e8f0f5ece3eac5

## 英文版（推荐发 X，触达更广）

```text
BTC 24h vol forecast · 2026-12-02

Amplitude (high−low)/open:
median 4.28%
80% band 1.95%–8.42%
P(>2%) 0.90

Yesterday 4.28%→4.80%, in band.

No direction call. Hash-chained, verify:
github.com/xuchuran/btc-vol-forecast
```

字数：219 / 280

## 中文版

```text
BTC 24 小时波动预测 · 2026-12-02

振幅（最高−最低）/开盘：
中位数 4.28%
80% 区间 1.95%–8.42%
P(>2%) 0.90

昨天 4.28%→4.80%，落在区间内。

不预测涨跌。哈希链可离线验证：
github.com/xuchuran/btc-vol-forecast
```

字数：159 / 280

## 别人怎么验证你

```bash
git clone https://github.com/xuchuran/btc-vol-forecast.git
cd btc-vol-forecast
node verify-ledger.mjs
```

输出 `PASS` 即说明整条链未被篡改。
