# btc-vol-forecast

**Daily, publicly verifiable 24-hour volatility forecasts for BTCUSDT.**

No direction calls. No API keys. No dependencies. No account. Read-only public data.

Every forecast is written into an append-only hash chain, so the record cannot be
edited after the fact. Anybody can clone this repository and check it offline:

```bash
node verify-ledger.mjs
```

---

## 这个仓库在做什么

每天发布一条预测：**BTCUSDT 在接下来 24 小时内的振幅会是多少。**

振幅的定义是

```
A = ( max(high) - min(low) ) / open_at_window_start × 100 %
```

覆盖整个预测窗口内的最高价与最低价。

**它不预测涨还是跌。**

## 为什么不预测方向

这不是取舍，是测量结果。

在一份 19,951 个样本、69 天、18 个公开特征的严格样本外检验里（见 `docs/METHOD.md`）：

| 预测对象 | 样本外 AUC | 95% 置信区间 | 判定 |
|---|---|---|---|
| 5 分钟后涨还是跌 | 0.5224 | [0.5133, 0.5327] | 统计上真实，经济上为零 |
| 接下来会不会大波动 | **0.7080** | [0.6993, 0.7175] | 强、稳、有机制支撑 |

方向上的 0.5224，命中率 51.82%，扣掉 1–3% 的合约价差后每笔期望收益是 **−0.25%**。
也就是说：它比硬币略准，但准得不够付手续费。

波动不一样。单用「过去 12 根 5 分钟收益率的标准差」一个特征，样本外 AUC 就有 0.6932——
不用调参、不用选模型。这说明底层机制是真的：**波动率聚集**（大波动后面跟大波动），
而涨跌方向几乎无记忆（收益率一阶自相关 −0.0235，绝对收益率一阶自相关 +0.2970）。

所以这个仓库只做有结构的那一半。

## 每天发布什么

```json
{
  "window":     { "startIso": "...", "endIso": "...", "bars": 288 },
  "prediction": {
    "amplitudeMedianPct": 3.42,
    "amplitudeP10Pct": 1.71,
    "amplitudeP90Pct": 6.08,
    "largeMoveThresholdPct": 2.0,
    "pLargeMove": 0.71
  },
  "prevFileSha256": "..."
}
```

三个数：**振幅中位数预测**、**80% 可信区间**、**振幅超过阈值的概率**。

## 每天怎么发到 X

每天的固定动作只有三步：

1. 双击 `run-daily.cmd`（或桌面上的「BTC波动预测-每日」快捷方式）。它会发一条预测、结算所有已结束窗口、验证整条链、生成日报表、分享卡片和推文文本，最后把仓库推上去。
2. 脚本已经把英文推文放进**剪贴板**了。打开 X，点「发帖」，`Ctrl+V`。控制台最末尾也会再打印一遍同样的文字，方便核对。
3. 把 `out/card.png` 拖进推文的配图位置。这是脚本用无头 Chrome 渲染的 1600×900 卡片，和推文数字同源，不用手工截图。跑完时资源管理器会自动选中这张图。

中文版在 `out/tweet-zh.txt`，完整两版对照在 `out/POST-<id>.md`。文本生成和发布是两条独立的路径：同一天双击两次，第二次不会重复发布预测，但推文文本照样会重新生成，不会出现"没东西可发"。

如果 `card.png` 没生成，说明这台机器上找不到 Chrome。手动打开 `out/card.html`，截图也得到同样的画面。

推文正文会自动带上**昨天的成绩**（预测多少、实际多少、有没有落在区间内），
所以从第二天开始，每条推文都是自带结算的。这就是这个记录跟"喊单号"的区别：
喊错了下一条没法改口，因为前一条还在链上。

## 怎么验证我没有事后改数

1. 克隆仓库
2. 跑 `node verify-ledger.mjs`
3. 它会逐个重算每条记录的 SHA256，并检查每条记录是否指向前一条

任何一条被修改、插入、删除或调换顺序，验证都会失败并指出位置。

规则写在 `docs/METHOD.md` 里，包括规范化 JSON 的哈希方式——换一种实现也能复现同样的哈希。

**注意一个细节：** 预测文件和结算文件是分开的。结算文件里引用了预测文件的哈希，
所以「先发预测、事后结算」这个顺序也是被密码学钉死的。

## 记分卡

`index/SCORECARD.json` 会随着结算自动更新，包含：

| 指标 | 含义 |
|---|---|
| `coverage80Pct` | 实际振幅落在 80% 区间内的比例，目标 80 |
| `maePct` | 中位数预测的平均绝对误差（百分点） |
| `brierLargeMove` | 「大波动」概率预测的 Brier 分数 |
| `correlationPredictedVsActual` | 预测值与实际值的相关系数 |

**只有窗口完全结束后才结算。不做任何回填。** 未结算的一律算 pending，不计入统计。

## 目录结构

```
predictions/     每天的预测，一条一个文件，永不覆写
settlements/     窗口结束后的结算，与预测一一对应
index/LEDGER.jsonl   追加式哈希链索引
index/SCORECARD.json 自动生成的记分卡
src/predict.mjs  每日入口
src/settle.mjs   结算入口
verify-ledger.mjs    独立验证器，零依赖，可单独拷走
docs/METHOD.md   方法、哈希规则、局限性
```

## 本地跑

```bash
node src/predict.mjs --dry-run   # 只算不写
node src/predict.mjs             # 发布一条
node src/settle.mjs              # 结算所有已结束窗口
node verify-ledger.mjs           # 验证整条链
```

只需要 Node 20 以上。没有 `npm install` 这一步，因为没有任何依赖。

## 已知局限

- **换了跑道，不是变强了。** 这个模型证明的是「波动可预测」，不是「我能战胜市场」。
- **AUC 0.708 是二分类的 AUC，不是收益。** 它对应的是「判断接下来是大波动还是小波动」的排序能力，不是赚钱能力。
- **振幅预测对方向一无所知。** 一个 5% 的振幅，可能是涨 5%，也可能是跌 5%。
- **样本仍在积累。** 每日一条，三个月 90 条。90 条样本的覆盖率估计本身有 ±5 个百分点的噪声。
- **数据源单一。** 只用 Binance 现货公开 K 线。交易所自身风险、数据中断风险都没有对冲。

## 免责

研究用途。不是投资建议。不构成任何形式的收益承诺。
本项目不接任何交易接口，不下单，不持有资金。

---

## English summary

This repository publishes one forecast per day: the 24-hour amplitude (high−low
over open) of BTCUSDT, with an 80% band and a probability of exceeding a fixed
threshold. It deliberately makes **no directional calls**, because an out-of-sample
test on 19,951 bars measured direction AUC at 0.5224 — real but smaller than
transaction costs — while amplitude AUC reached 0.7080.

Every record is chained by SHA256 to the previous one. Clone the repo and run
`node verify-ledger.mjs` to confirm nothing was edited after publication.
