# 交易 DSL 条件系统设计：布尔树、锁存、时段门与指标扩展

日期：2026-08-24

## 目标

让策略 DSL 能表达**条件本身复杂**的策略，而不只是"人已经想好的执行方案"的转写。
这些改动共用一套 schema 和一条执行链，因此设计一次做完，实现分批落地：

1. 补齐指标触发器 —— 布林带、ATR、成交量、VWAP，代码已在 `indicators.ts` 里但 DSL 够不着；
2. 时段门；
3. 触发条件的布尔组合与跨时间锁存；
4. 波动率仓位（ATR）—— ATR 管道因第 1 项已要建，顺势用在它价值更大的地方。

范围内另有**四处对现有系统的修复**。它们不是附赠，是前三项的前提 ——
在有缺陷、无覆盖的地基上加表达力，只会让缺陷更难发现：

| 缺陷 | 位置 | 为什么必须现在修 |
| --- | --- | --- |
| 盘外用昨收继续求值 | `strategyMonitor.ts:180-183` | 时段门的第一层就是它的修复 |
| 指标一律在未收盘 bar 上判交叉 | `stockStrategyMarketData.ts:37-40` | 再加四个指标叶子会放大它 |
| 指标触发器毫无回放覆盖 | `scripts/eval/datasets/trigger-replay/` | 它是上一条的验收手段 |
| 克隆策略继承父策略的移动止损锚点 | `strategyStore.ts:105-113` | 与 `ever` 锁存的清除是同一个循环 |

## 现状与限制

`phases[].price_trigger` 是七选一的 union（`priceTrigger.ts`），一个阶段一个触发器。
阶段之间靠 `depends_on` / `activate_on` / `price_anchor` / `cancel_group` 编排，
这一层相当完整：括号单、分批建仓、移动止损跟随实际成交价都能表达。

不能表达的是条件本身：

- **没有布尔组合。** `price_trigger` 只能选一个，"RSI < 30 且 价格在 SMA200 上方"写不出来。
- **绕不过去。** 每个阶段的 `action` 必填（`priceStrategy.ts:26`），没有纯条件节点，
  想用 A→B 串联模拟合取，中间那步就必须真的下一单。
- **一半指标够不着。** `indicators.ts` 实现了 9 个，DSL 只 import 了 4 个
  （`sma` / `ema` / `rsi` / `macd`），布林带、ATR、OBV、VWAP、支撑阻力全部不可达。
- **没有时段与日历条件。** `window_minutes` 是回看窗口，`cooldown_minutes` 是触发冷却，
  都不是交易时段门。

### 一个已存在的缺陷：盘外用昨收继续求值

`realtime/index.ts:65-67` 明确写了盘外要防"拿上一笔收盘价继续求值"，
`currentPrice()` 也确实在行情不新鲜时返回 `undefined`。但监控层把这道防线绕过去了：

```
strategyMonitor.ts:180-183
  currentPrice() → undefined  →  restFallbackPrice()  →  REST 拉价  →  照常求值
```

`REST_FALLBACK_INTERVAL_MS = 7_000`，所以休市期间每个标的每 7 秒会拿到上一个收盘价并求值一次。
一个 `absolute_threshold down @182.40` 的策略，若昨收 180，凌晨两点就会触发。
`mode` 只有 `paper` / `shadow`，没有真钱损失，但行为是错的。

时段门的第一层就是为堵这个洞而设，因此它不是纯增量特性，而是修复。

## 已确定的设计决策

| 决策 | 取值 | 理由 |
| --- | --- | --- |
| 布尔组合的表达力 | 完整布尔树，任意嵌套（深度硬限 4） | 深度限制是审批可读性的闸，不是技术限制 |
| 跨时间"先 A 后 B" | 锁存叶子 `ever`，**不**做纯条件节点 | `action` 保持必填，执行器、审批门、`first_fill` / `phase_completed` 语义全部不动 |
| 求值架构 | 两段式：先收集取数需求，再纯函数求值 | 保住 `evaluatePriceTrigger` 的纯函数边界，eval 回放套件继续可用 |
| 短路求值 | **不做** | 带状态的叶子必须每轮推进，短路会让锁存和抬锚静默失效 |
| 叶子状态存放 | 就地存在节点上，随策略持久化 | 与今天 `trailing_stop` 写回 `reference_price` 一致，无需额外状态表或叶子 id |
| 时段门分层 | 全局不变量 + DSL 可选字段，两层 | 正确性与表达力职责分开，各自可测 |
| 假日日历 | 仓库内静态表 + 到期告警测试 | 零网络、零新主机、完全确定性；eval 套件和 CI 都要求离线 |
| 字段改名 | `price_trigger` → `condition` | 装的是条件树，旧名不再准确；按"测试阶段不写兼容代码"直接改，不留垫片 |
| 指标确认时机 | 新增 `confirm`；交叉类默认 `bar_close`，阈值类默认 `intrabar` | 今天一律在未收盘的 bar 上求值，交叉可能在收盘前消失。业界（TradeStation、NinjaTrader）把它做成显式开关且默认收盘确认 |
| 波动率仓位 | 新增 `size.type: "risk_based_atr"` | ATR 管道因 `atr_threshold` 已经要建，它在仓位上的价值大于在触发上 |
| 锁存的回放语义 | `ever` 只能前向构建，禁止回溯扫描 | 回溯扫描等同 lookahead；Pine 的 `ta.barssince` 因重算历史而失真，是反面教材 |

## 一、条件树 Schema

今天的 `priceTriggerSchema` 原地改名 `conditionLeafSchema`，语义不变，成员从 7 个增至 11 个。
上面加一层递归：

```ts
type Condition =
  | ConditionLeaf
  | { type: "all";  conditions: Condition[] }   // 与，至少 2 个
  | { type: "any";  conditions: Condition[] }   // 或，至少 2 个
  | { type: "not";  condition: Condition }
  | { type: "ever"; condition: Condition; latched_at?: string }
```

**裸叶子本身即合法 `Condition`**，不必包裹。简单策略的写法一字不变，
现有 49 个 multiphase 用例除改名外无需改形状。

用 `all` / `any` 而非 `and` / `or`：渲染成人话更顺，也不像保留字。
锁存叫 `ever`，读作"曾经 RSI 跌破 30"。

### 语义

- `all` —— 全部子条件在**本轮**同时成立。
- `any` —— 任一子条件在本轮成立。
- `not` —— 子条件本轮不成立。
- `ever` —— 子条件**在此阶段激活之后的任一轮**成立过。首次成立时写入 `latched_at`（ISO 时间戳）
  并随策略持久化；此后恒为真，直到该阶段的逐周期状态被清除（见下）。
  - `ever` 与 `not` 的组合语义明确：`not(ever(X))` 是"X 从未成立过"，
    `ever(not(X))` 是"X 曾经不成立过"。两者都合法且不同。

### 逐周期叶子状态的清除

树中有两类随时间演进的叶子状态：`trailing_stop.reference_price`（抬高的锚点）
与 `ever.latched_at`（锁存时刻）。两者的清除时机必须一致，否则同一棵树里
一半重置、一半不重置。清除发生在且仅在两处：

1. **`recurring` 且 `reanchor: true` 的阶段成交后。**
   今天这段逻辑是 `strategyMonitor.ts:308-310`，只处理单个 `trailing_stop`：

   ```ts
   if (recurrence.reanchor && phase.price_trigger.type === "trailing_stop") {
     delete phase.price_trigger.reference_price;
   }
   ```

   改为遍历整棵树，清除**所有** `trailing_stop` 叶子的 `reference_price`
   与**所有** `ever` 叶子的 `latched_at`。语义随之明确为：
   `reanchor: true` 表示"每个循环从零开始"，`false` 表示"跨循环累积"。
   把锁存排除在外会让第二个循环凭一个早已过期的历史条件触发。

2. **`cloneStrategy` 克隆时**（`strategyStore.ts:105-113`）。

   **附带修复一个已存在的缺陷。** 该函数 `structuredClone` 整个 dsl 后，
   只重置了 `status`、`trigger_count`、`last_fill`、`cancel_reason`、`failure_reason`，
   **没有清除 `price_trigger.reference_price`**。因此今天"Duplicate & restart"
   克隆出的策略会继承父策略的移动止损锚点，从上一轮的高水位开始跟踪，
   而不是从新入场价 —— 与该功能宣称的"phase state reset"不符。
   本次连同 `latched_at` 一并在同一个循环里清除。

### 深度与校验

- 嵌套深度上限 4，超出由 `superRefine` 拒绝并指出路径。
- `all` / `any` 的 `conditions` 至少 2 项 —— 单项组合子是写错了，不是简写。
- 现有的 `price_anchor` 约束（只支持 `relative_change` 和 `trailing_stop`）改为：
  树中**至少一个**叶子是这两类之一，且 `reference_price` 不得与 `price_anchor` 并存。
  锚点由 monitor 分发给树中所有接受锚点的叶子。

zod v3 的递归类型需 `z.lazy()` 配显式 `z.ZodType<Condition>` 标注。

## 二、新增指标叶子

四个新叶子全部走**技术取数路径**，与现有 `rsi_threshold` / `macd_cross` /
`moving_average_cross` 一致，各带 `timeframe`。

`DailyBar`（Alpaca 原始 bar）是 `{t,o,h,l,c,v,vw}`，有成交量也有现成的 VWAP。
但 `fetchStockTechnicalStrategySamples` 目前把它窄化成 `OhlcSample`
（`stockStrategyMarketData.ts:56-59`），**`v` 和 `vw` 在映射时就被丢掉了**。
因此 `volume_surge` 与 `vwap_cross` 现在拿不到所需数据。

**引入一个技术路径专用的样本类型**，而不是给 `OhlcSample` 加可选字段：

```ts
interface TechnicalSample extends OhlcSample { volume: number; vwap: number }
```

实时缓冲继续用 `OhlcSample`（它确实没有成交量，且不打算有）。实时缓冲区本身不动。

**实现说明（与本节初稿的差异）**：初稿说这会让"把实时窗口交给 `volume_surge` 编译不过"。
实际做不到 —— `evaluateLeaf` 接收的是整个叶子联合类型和一个样本数组，
TypeScript 无法在这个签名下按叶子类型收窄数组类型。真正成立的保证是**结构性**的：
读成交量的叶子都是技术叶子（`isTechnicalTrigger`），技术需求一律由指标取数满足，
而后者返回 `TechnicalSample`。`withVolume()` 在读取前做一次运行时断言，
使这条不变量一旦被破坏就**当场报错并自陈**，而不是把 `undefined` 读成"条件不成立"。

| 叶子 | 参数 | 数据 | `confirm` 默认 |
| --- | --- | --- | --- |
| `bollinger_band` | `direction: above_upper \| below_lower \| inside`、`period=20`、`std_mult=2` | closes | `intrabar` |
| `atr_threshold` | `direction: above \| below`、`value`、`unit: absolute \| pct_of_price`、`period=14` | high/low/close | `intrabar` |
| `volume_surge` | `multiple`（相对 N 期均量的倍数）、`period=20` | `.volume` | `bar_close` |
| `vwap_cross` | `direction: bullish \| bearish` | `.vwap` | `bar_close` |

`vwap_cross` 直接用 Alpaca 每根 bar 自带的 `vw`，不调用 `indicators.ts` 的 `vwap()` —— 
后者从整段 bars 累积计算，语义是"这段区间的 VWAP"，与"当日 VWAP"不同，容易误用。

**不开放 `obv`**：OBV 是累积量，绝对值无意义，可用的语义是"OBV 背离"，
需要先定义背离的判定窗口与阈值，属于另一个设计。

每个新叶子须在 `technicalTriggerHistoryBars` 中登记回看长度：
`bollinger_band` 取 `max(60, period*3)`，`atr_threshold` 取 `max(60, period*4)`，
`volume_surge` 取 `max(60, period*3)`，`vwap_cross` 取 `max(30, 2)`（只需前后两根判穿越）。

### 确认时机：`bar_close` 与 `intrabar`

**这是修复，不是新增。** 今天所有技术触发器都在未收盘的 bar 上求值 ——
`stockStrategyMarketData.ts:37-40` 明确把最新一根 bar 当作 forming bar，
用当前快照价替换其收盘价、并顺带抬高/压低其 high/low：

```ts
latest.close = currentPrice;
latest.high  = Math.max(latest.high, currentPrice);
latest.low   = Math.min(latest.low,  currentPrice);
```

对**阈值型**条件这是对的：「RSI 现在 > 70」盘中就是有意义的判断。
对**交叉型**条件这是错的：交叉是相对于收盘定义的事件，盘中出现的金叉可能在收盘前反向消失，
而单已经下了。这正是 TradeStation / NinjaTrader 把 intrabar order generation
做成显式开关、且默认按收盘计算的原因。

因此所有技术类叶子新增一个字段：

```ts
confirm?: "bar_close" | "intrabar"
```

默认值按叶子的性质给（见上表）：`macd_cross`、`moving_average_cross`、`vwap_cross`、
`volume_surge` 默认 `bar_close`；`rsi_threshold`、`bollinger_band`、`atr_threshold`
默认 `intrabar`。两者都可显式覆盖。

**实现只是取数的一个开关，不是两次取数。** `fetchStockTechnicalStrategySamples`
拆成"取原始已收盘 bars"与"拼接 forming bar"两步：同一个 timeframe 只取一次，
`intrabar` 叶子拿拼接后的视图，`bar_close` 叶子拿原始视图。
因此 `DataNeed` 的 key 不含 `confirm`，只在取用时选视图。

`bar_close` 的一个后果要写明：**1Day 周期的 `bar_close` 交叉每天最多成立一次**，
且要到收盘后才成立。这是刻意的 —— 想要更快就把 timeframe 调细，而不是回到盘中判交叉。

## 三、波动率仓位

今天 `action.size.type` 的四个取值 —— `pct_of_position`、`pct_of_portfolio`、
`fixed_quote_usd`、`fixed_base_qty` —— **没有一个感知波动率**。同一个"投 5% 组合"
在平静期和恐慌期承担的实际风险相差数倍。

业界标准做法是让仓位随波动率反向缩放：

```text
仓位 = 账户风险金额 / (ATR × 倍数)
```

ATR 的计算管道因 `atr_threshold` 本来就要接进来，所以这里的边际成本只是一个 size 分支。
新增第五种：

```ts
{ type: "risk_based_atr",
  risk_pct: number,        // 每笔愿意承担的组合占比，典型 1–2
  atr_period?: number,     // 默认 14
  atr_multiple?: number,   // 默认 2，即止损距离 = 2×ATR
  timeframe?: string }     // 默认 1Day
```

数量 = `(组合价值 × risk_pct / 100) / (ATR × atr_multiple)`，再向下取整到整股。

三条边界必须显式处理，否则它会在最需要它的时候算出荒唐的数字：

- **ATR 为 0 或不可得**（新上市、长期停牌、历史不足）→ 跳过本次触发并记录原因，
  **不**退回固定仓位。悄悄换一种仓位算法比不下单危险。
- **算出的数量为 0**（波动太大或账户太小）→ 同样跳过并记录，不下 0 股，也不上取整到 1 股。
- **结果仍受 `guardrails` 约束**：`max_notional_usd` / `total_budget_usd` 照常在
  `strategyExecutor.ts:123-149` 拦截。波动率仓位是"算多少"，护栏是"最多多少"，
  两者叠加而非互斥。

审批摘要须把算出的数量和依据一并显示（"按 ATR(14)=2.31、2× 止损、风险 1.5% → 42 股"），
否则人看到的是一个无法复核的数字。

## 四、求值架构

核心难点不是布尔逻辑，是**异构取数**：`RSI(1Day) 且 rolling_change(30min)`
需要两套完全不同的样本，而今天 `evaluatePriceTrigger(trigger, buffer, price)` 只接受单一 buffer。

分三步，I/O 与逻辑严格分离：

```ts
// 1. 遍历树收集取数需求，按 key 去重
type DataNeed =
  | { kind: "realtime";  windowMs: number }
  | { kind: "technical"; timeframe: string; bars: number }

function collectDataNeeds(c: Condition): DataNeed[]

// 2. monitor 一次性取齐；重复的 RSI(14,1Day) 只取一次
type EvalContext = {
  data: Map<string, OhlcSample[] | TechnicalSample[]>   // key 由 DataNeed 规范化而来
  price: number
  now: Date
}

// 3. 纯函数求值，返回与树同构的结果
function evaluateCondition(c: Condition, ctx: EvalContext): ConditionResult

type ConditionResult = {
  met: boolean
  observed: ObservedNode        // 与树同构：哪个叶子成立、观测到什么值
  nextState?: StateNode         // 与树同构：monitor 照此写回并持久化
}
```

**保持纯函数。** 与今天 `nextReferencePrice` 的契约一致，只是变成树形：
evaluate 只算不写，monitor 拿结果树与条件树并行走一遍落状态。
eval 套件的确定性回放因此继续可用。

**Arming。** `collectDataNeeds` 同时产出 arming 需求。任一 `realtime` 叶子未 arm，
整轮跳过，与今天 `rolling_change` 的行为一致。

**不短路。** 全部叶子求值后再折叠。理由是正确性而非性能：
`ever` 的锁存与 `trailing_stop` 的抬锚必须在整体为假时照样推进，短路会让两者静默失效。
方案已把数据一次取齐，短路只省几次算术。

**`observed` 的形状变化。** 今天是扁平 `Record<string, number|string>`，
改为与树同构的节点，使审计与前端能指出"是哪一条成立了"。
单叶子条件的 `observed` 退化为单节点，前端渲染路径不变。

### `ever` 只能前向构建

锁存的实现方式决定它是不是在偷看未来。**唯一允许的实现**是：每一轮求值时判断子条件，
首次为真就写下 `latched_at`；此后读取这个已落盘的事实。

**禁止**的实现是回溯扫描 —— 拿到一段历史序列后问"X 在这段里成立过吗"。
那样得到的答案包含了求值时刻尚不存在的信息，是标准的 lookahead。
Pine Script 的 `ta.barssince` 正因为会随新 bar 重算历史值而被公认为回测失真的来源之一。

这条约束对**回放**的要求最硬：eval 回放必须逐样本前推、让锁存在回放过程中自然形成，
不得先扫全序列再回填。回放与实盘走同一个 `evaluateCondition`，
差别只应在于喂进去的数据，不应在于锁存怎么算。

## 五、时段门

### 第一层：全局不变量（修复）

`src/data/stock/marketHours.ts` 从"仅供展示"升级为执行级：

- 新增 `HOLIDAYS`（NYSE 全休日）与 `EARLY_CLOSES`（半日市及其收盘时间）静态表，
  以及 `VALID_THROUGH` 常量。
- `marketSession()` 变为假日感知，半日市在 `EARLY_CLOSES` 指定时间后返回 `closed`。
  其文件注释中「Used only for display labeling; does not account for holidays」一句随之删除。
- 现有展示调用方自动受益，无需改动。

monitor 的 tick 在进入任何策略之前先过这道闸。休市时 `restFallbackPrice` **根本不会被调用**，
第 0 节的缺陷因此自然堵上，不需要单独改动 REST 回退路径。

### 第二层：DSL 字段

阶段级可选字段：

```ts
session_window?: { from: "HH:MM"; to: "HH:MM" }   // 东部时间，与 marketHours.ts 同源
```

"避开开盘 30 分钟"即 `from: "10:00"`；"尾盘不进场"即 `to: "15:30"`。
校验 `from < to`，且两者都须落在常规时段 09:30–16:00 内 —— 
超出常规时段的窗口是写错了，因为第一层已经不会在那些时刻求值。

### 到期告警测试是有意的定时炸弹

`VALID_THROUGH` 剩余不足 90 天时，测试变红。这意味着**某天 CI 会因日历将过期而失败**。
这是刻意取舍：宁可提前三个月吵一次，也不要某个假日盘中静默做出错误判断。
测试的失败信息须直接给出续表所需的操作。

## 六、改名与迁移

`phases[].price_trigger` → `phases[].condition`。按"测试阶段不写兼容代码"，直接改，不留垫片。
波及面：

- `mcp_tools/trading/strategy/priceStrategy.ts` —— schema、`superRefine`、`normalizePriceStrategyInput`、
  `summarizeTrigger` / `summarizeStrategyPhase`
- `mcp_tools/trading/strategy/priceTrigger.ts` —— union 改名、新叶子、求值
- `src/trading/strategyMonitor.ts` —— `evaluatePhase` 的取数与状态写回
- `client/src/types/core.ts`、`client/src/lib/strategySummary.ts`、`client/src/routes/strategy-detail.tsx`
- `scripts/eval/datasets/nl-dsl.jsonl`、`nl-dsl-multiphase.jsonl`（49 条 gold）
- `scripts/eval/evals/nlDsl.ts` 的字段比对逻辑

`data/` 下已存储的策略是 gitignore 的运行时状态，属预生产数据，不做迁移。

## 七、审批渲染

审批界面依赖 `summarizeTrigger` 产出的人话，前后端各有一份，两处都要改。

- **深度 1（单叶子）**：保持今天的行内句式，一字不变。
- **深度 ≥ 2**：改为缩进树，而非塞进一个句子。

```text
当 AAPL 满足：
  ├ 且 ┬ 1Day RSI(14) < 30
  │    └ 曾经：1Day 收盘 > SMA(200)
  └ 或   30 分钟内回撤 ≥ 5%
→ BUY $25,000（market, one_shot）
```

这是选择完整布尔树时接受的代价的对应措施：深度限 4 加缩进渲染，
使"人能看懂再批"的安全模型在嵌套条件下仍然成立。

**实现落点**：缩进渲染在前端（`client/src/lib/strategySummary.ts` 的 `conditionLines`，
由 `strategy-detail.tsx` 按 `conditionDepth > 1` 切换）。服务端 `summarizeCondition`
保持带括号的单行形式，供日志与工具摘要使用 —— 那些场合本就是一行一条。

## 八、改动清单

| 文件 | 改动 |
| --- | --- |
| `mcp_tools/trading/strategy/priceTrigger.ts` | union 改名为 `conditionLeafSchema`；新增 4 个叶子及其求值分支；`confirm` 字段与 `leafConfirmMode`；`TechnicalSample`；回看/最小 bar 数登记 |
| `mcp_tools/trading/strategy/condition.ts`（**新文件**） | `Condition` 递归 schema、`collectDataNeeds`、`evaluateCondition`、`applyStateUpdates`、`clearPerCycleState`。初稿把这些放进 `priceTrigger.ts`；那个文件已 250 行，再加树的三套逻辑会变成一个什么都管的文件。现在分工是叶子归 `priceTrigger.ts`，树归 `condition.ts` |
| `mcp_tools/trading/strategy/priceStrategy.ts` | `price_trigger` → `condition`；深度与组合子校验；`price_anchor` 约束改为树感知；`summarizeTrigger` 支持树渲染 |
| `src/trading/strategyMonitor.ts` | `evaluatePhase` 改为收集需求→取齐→求值→写回；`reanchor` 分支（308-310 行）改为遍历树清除全部锚点与锁存；接入时段闸与 `session_window` |
| `src/trading/persistence/strategyStore.ts` | `cloneStrategy` 清除 `latched_at`，并附带修复未清除 `reference_price` 的既有缺陷 |
| `src/trading/stockStrategyMarketData.ts` | 返回类型改为 `TechnicalSample`（保留 `v` / `vw`）；拆出"已收盘 bars"与"拼接 forming bar"两个视图，支撑 `confirm` |
| `src/trading/strategyExecutor.ts` | `risk_based_atr` 仓位分支及其三条边界；护栏照常叠加 |
| `scripts/eval/datasets/trigger-replay/` | **新增指标触发器回放数据集**（今天完全没有），且须覆盖两种 `confirm` |
| `src/data/stock/marketHours.ts` | 假日/半日市静态表、`VALID_THROUGH`、`marketSession()` 假日感知 |
| `client/src/lib/strategySummary.ts` | 树渲染（与服务端同形） |
| `client/src/types/core.ts`、`routes/strategy-detail.tsx` | 类型与渲染跟随 |
| `scripts/eval/datasets/*.jsonl` | 字段改名；新增树形与锁存用例 |
| `scripts/eval/evals/nlDsl.ts` | 比对逻辑支持树 |

## 九、测试策略

- **`evaluateCondition` 单测**：4 个新叶子各自的成立/不成立边界；4 个组合子；
  `ever` 跨多轮的锁存与清除后的重新计数；`not(ever(X))` 与 `ever(not(X))` 的区别。
- **证明守卫会失效**（按 `CLAUDE.md` 的要求）：加完"不短路"守卫后，把短路改回去，
  确认测试变红。用例：`all(恒假叶子, trailing_stop)` —— 整体为假，但锚点必须抬高。
  同形用例覆盖 `ever` 的锁存。
- **`collectDataNeeds` 去重**：两个 `RSI(14, 1Day)` 叶子只产生一次取数。
- **逐周期状态清除**：`reanchor: true` 的 recurring 阶段成交后，树中全部 `trailing_stop`
  锚点与全部 `ever` 锁存都被清除（含一棵树里同时有两类叶子的用例）；
  `reanchor: false` 时两者都保留。
- **克隆缺陷回归**：先写一个复现用例证明今天 `cloneStrategy` 会带走
  `reference_price`（应为红），再修，确认转绿；同用例覆盖 `latched_at`。
- **时段门表驱动**：常规日、周末、假日、半日市 13:00 前后、`session_window` 边界（含闭区间语义）。
- **日历到期守卫**：`VALID_THROUGH` 不足 90 天时变红，且失败信息给出续表操作。
- **eval 回放**：数据集加树形用例，其中至少一条跨序列验证锁存 —— 
  条件在序列早段成立、其后不再成立，最终仍因 `ever` 而触发。
- **schema-accepted**：新叶子与树形载荷须通过 `normalizePriceStrategyInput` +
  `tryParsePriceStrategy`，与现有 nl-dsl 评分的第二道关一致。

### 必须先补上的既有缺口：指标触发器毫无回放覆盖

现有 8 个回放数据集是 6 个 `rolling_change`、1 个 `absolute_threshold`、1 个 `trailing_stop`。
**`rsi_threshold` / `macd_cross` / `moving_average_cross` 一个都没有。**
换句话说 eval 报告里那句 "recall 100% · false-trigger 0%" 完全是在价格形态触发器上测出来的，
指标路径至今没有任何回放证据。

在这片没有测试的地面上再加四个叶子是不能接受的。因此本次的顺序是：
**先给现有三个指标触发器补回放数据集，再加新叶子。** 这批数据集同时是 `confirm` 的验收手段：

- 同一段序列、同一个 `macd_cross`，`intrabar` 与 `bar_close` 必须给出**不同**的触发结果；
  构造一段"盘中金叉、收盘前回落"的序列，`intrabar` 触发而 `bar_close` 不触发。
  这条用例若两种模式结果相同，说明 `confirm` 根本没接上。
- 每个新叶子各配一个数据集，含成立与不成立两侧。

### 波动率仓位

- `risk_based_atr` 的数量计算；三条边界各一个用例（ATR 为 0、ATR 不可得、数量算得 0），
  三者都必须是"跳过并记录原因"，不得回退到固定仓位。
- 与 `max_notional_usd` / `total_budget_usd` 叠加：算出的数量超过护栏时仍被拦。

### 前向锁存

- 回放中锁存在序列推进过程中形成：条件在早段成立、其后不再成立，最终仍因 `ever` 触发。
- **反向用例**：若把锁存改成回溯扫描实现，某条用例必须变红 —— 
  构造一段"条件只在**触发点之后**才成立"的序列，前向实现不触发，回溯实现会误触发。

## 不在本次范围内

- **多标的。** `symbol` 仍是策略级单字段。挪到阶段级会牵动持仓、护栏、监控订阅一整条链，
  是独立的一轮。配对交易、价差、轮动、跨标的对冲因此仍不可表达。
- **纯条件节点。** `action` 保持必填。跨时间的门由 `ever` 承担；
  若日后发现 `ever` 不够，再单独设计。
- **求值节奏。** 主循环 500ms、REST 回退 7s 均不改动。
  先测量真实延迟与瓶颈（流 vs REST vs 跨策略串行），再决定调哪个数。
- **`obv` 与 `supportResistance` 叶子。** 需要先定义背离/触及的判定语义。
- **自定义表达式与变量。** 条件树是组合已定义的叶子，不引入算术或表达式层。

### 两个已确认的缺口，各自单独一轮

调研过程中确认了两处现有系统的空缺。两者都真实存在、都值得做，但都与条件树无关，
混进来只会让这一轮的验收面失焦。

- **策略没有任何过期时间。** 全仓库 grep 不到 `expires` / `valid_until` / `good_till`。
  一个 `absolute_threshold` 的策略会无限期等下去；等它某天成交时，当初的判断依据
  可能早已不成立。券商对 GTC 单普遍强制 30–90 天上限正是为此。
  需要的是策略级 `expires_at` 加一个默认最长存活期，牵动生命周期状态机与前端展示。

- **`guardrails` 只管投入，不管亏损。** `strategyExecutor.ts:123-149` 拦的是
  `max_notional_usd`（单次名义金额）与 `total_budget_usd`（累计投入）——
  两个都是"投多少"的闸。没有回撤停止、没有单日亏损上限、没有 kill switch。
  对照 TradingView 的 `strategy.risk.max_drawdown()`：命中即停止交易、撤销挂单、市价平仓。
  这需要接入持仓盈亏与终止流程，是独立的风控层，不是 DSL 字段。
