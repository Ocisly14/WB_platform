# 前端视觉设计语言 v2 —— 仪器级动效与状态系统

日期：2026-08-21
前置：`docs/2026-07-30-visual-design-language.md`（v1，全部继续有效）
范围：`client/` 全部界面 —— 动效原语、状态/身份色收编、旧词汇清理

## 1. 结论

v1 解决了**光学一致性**：一个光源、四级高度、材质、圆角嵌套、token 收权。
但它对两块地盘没有立法，而这两块正是这个产品最常被盯着看的地方：

1. **Agent 工作界面没有进系统。** 进度 pill、委派拓扑面板 —— 用户看 agent 干活的唯一窗口 ——
   用的是裸 `blue-500` / `green-500` / `red-500`，六个 agent 的身份色是随手挑的 Tailwind 色，
   不随主题重取值（v1 §4 明确要求语义色深色下重新取值，这些全部违反）。
   工作指示是 lucide 的通用圆圈 `Loader2 animate-spin` —— 任何一个 AI demo 都长这样。
2. **没有动效语言。** v1 §11 只有一句"浮层从触发点生长"。其余动效各自发明：
   `animate-pulse`、`animate-spin`、SVG 弹跳圆点 —— 三种"正在工作"，互不相认。

v2 的核心主张：**动效和颜色一样，是从 token 层引用的，不是组件自己发明的。**
组件只被允许引用原语（`.fin-working`、`.fin-draw`、`text-up`），不允许写 keyframes、不允许挑色号。

美学方向一句话：**仪器，不是玩具。** 动作是机械的 —— 步进、分度、笔画自绘 ——
不是弹跳、不是果冻。所有几何来自 app 已有的词汇：图纸网格、标尺线、菱形 ◇、方框。

**不做**：自定义字体（v1 §12 的中英混排论证依然成立）；消息/图表入场动画（流式输出本身已是运动，v1 §11）。

## 2. 状态色：三个含义，三个已有 token

Agent 工作状态在裸色时代是 blue/green/red。这三个含义 app 里早就有主了：

| 状态 | token | 为什么 |
| --- | --- | --- |
| 运行中 | `--brand` | "正在进行"和"可交互"是同一种蓝的两个时态 —— 都在说"这里是活的"。第二种蓝只会稀释两者。 |
| 完成 | `--up` | 语义色本来就是"数据的好坏"，任务结果是数据。 |
| 失败 | `--down` | 同上。 |

推论：**全 app 不再有任何裸 `text-blue-500` / `text-green-500` / `text-red-500`。**
录音红点、涨跌数字、订单状态徽章同理，全部接到 `--up` / `--down` / `--hold` / `--brand`。

## 3. Agent 身份色：接到分类色带

六个 agent 需要一眼分得开 —— 这正是 `--series-1..6` 分类色带的定义（v1 已为 overlay 图表建好，
两套主题独立取值）。Agent 身份就是分类数据，直接用：

| agent | slot |
| --- | --- |
| market_data | `--series-1`（蓝） |
| trading_operations | `--series-2`（橙） |
| financial_modeling | `--series-3`（青） |
| market_research | `--series-4`（紫） |
| statement_unification | `--series-5`（粉） |
| spine_mapping | `--series-6`（橄榄） |

拓扑面板与进度 pill 共用 `agentPresentation`，所以改一处两处生效。
深色模式的重取值不用再做 —— 色带建的时候就做完了。

## 4. 动效原语

时长与曲线 token（`index.css`）：

```css
--t-quick: 140ms;  /* 状态变化：悬停、选中 */
--t-move:  240ms;  /* 位移与生长：浮层、入场 */
--t-draw:  600ms;  /* 自绘：笔画、标尺线 */
--ease-out-quick: cubic-bezier(0.2, 0.7, 0.3, 1);  /* v1 已有：生长、入场 */
--ease-mech:      cubic-bezier(0.7, 0, 0.3, 1);    /* 机械：快起硬停，用于分度 */
```

六个原语。每个都回答"这个动作在说什么"，说不出的不进来。

| 原语 | 动作 | 说的是 | 用在 |
| --- | --- | --- | --- |
| `.fin-working` | 方框里的实心方块以 90° 为分度步进旋转，转 300ms、停 200ms | "机器在做功" —— 擒纵轮，不是转菊花 | `WorkingMark`：进度 pill、拓扑面板、消息加载、一切"运行中" |
| `.fin-draw` | SVG 笔画沿 `stroke-dashoffset` 自绘 | "这个结果刚刚发生" | `StatusMark` 的勾/叉；拓扑树新边 |
| `.fin-pip`（echo） | 实心 pip 外一圈同形描边放大消散，1.6s 循环 | "这个点是活的" | 直播圆点：feed 最新行、录音中 |
| `.fin-sweep` | 表头底边的标尺线从左侧扫入一次 | "这块面板刚刚立起来" | 面板级表头：图表区、拓扑面板 |
| `.fin-rise` | 4px 上移 + 淡入，`--fin-i` 每档 30ms 级联 | "这组东西按顺序就位" | 展开进度 pill 的任务列表；**不用于消息流** |
| `.fin-window-open` | 96%→100% 原位生长（v1 已有） | "在这里打开" | 浮动图表窗 |

全部收进一个 `@media (prefers-reduced-motion: reduce)` 块关停。

### 4.1 工作标记的家族性

`WorkingMark` / `StatusMark` 是同一个 14×14 方框，框恒定、内容变：

- 运行中：框 + 步进菱形（`text-brand`）
- 完成：框 + 自绘勾（`text-up`）
- 失败：框 + 自绘叉（`text-down`）

框不动、芯在换 —— "仪器是稳的，读数在变"。这一对组件是全 app 唯一合法的状态图标来源，
`Loader2` / `CheckCircle` / `XCircle` 在状态语境里全部退役。

### 4.2 制图角标

浮在工作区上的仪器窗（拓扑面板、浮动图表窗）在对角带两枚 7px 制图角标（`.fin-corners`，
`--sep-strong` 强度）—— 图纸上的裁切标记，说"这是工作区上的一件仪器"，齐平面板不带。

## 5. 逐组件决策

| 组件 | 动作 |
| --- | --- |
| `ChatProgressPill` | `Loader2`→`WorkingMark`，勾/叉→`StatusMark`；agent 色→series；`muted` 词汇→`fill`/`label`；feed 最新行圆点→`fin-pip`；展开面板任务行 `fin-rise` 级联 |
| `DelegationTopologyPanel` | 状态字形：运行→SVG 内步进方块、勾/叉→`fin-draw` 自绘；新边 `pathLength` 自绘；agent 色已走 `agentPresentation`，自动跟随；面板加 `.fin-corners`，表头 `.fin-sweep` |
| `MessageLoading` | 弹跳圆点→`WorkingMark`（同一个"在做功"标记，不再有第二种） |
| `ChartPane` 表头 | 视图切换钮 `muted`→`fill`/`label`；两个视图图标裸色→`series-1`/`series-3`；表头 `.fin-sweep` |
| `ChartTabBar` / model chips | `muted`/`border-border` 词汇→token（激活态的墨色反白保留 —— 那是设计，不是漏网） |
| `ModelPane` | sheet 条 `muted`→`surface`/`fill`；激活 sheet `shadow-sm`→`e1`；改动点 `amber-500`→`hold`；表头 border→`sep` |
| `WorkbookCell` / `WaccSheetView` | 假设单元格蓝 = 银行家惯例，接 `series-1`（随主题重取值）；公式高亮/诊断点 amber→`hold` |
| `SourceStatementSheet` | 提示条 amber→`hold` 基（`--hold` 上盖 `--brand-sub` 式低透明度填充） |
| `StockChart` | 涨跌 green/red→`up`/`down` —— 这两个 token 生来就是干这个的 |
| `FinancialChartRenderer` | 标注 amber→`hold` |
| `MarkdownRenderer` 订单徽章 | BUY/FILLED→`up`、SELL/REJECTED→`down`、PARTIAL→`hold`、NEW/PENDING→`brand`，统一低透明度填充式徽章 |
| `StrategyApprovalDialog` | emerald/rose/sky→`up`/`down`/`brand` |
| `audio-recorder` | 录音红点→`down` + `fin-pip` 回波 |
| `ThinkingBubble` 小节标签 | 四个裸色→`fin-label text-label-3`（章节标签是 chrome，不该有色） |
| `marks/SemanticMarks`、`charts/candleTheme` | **不动**（v1 §10 的既定契约） |

## 7. 表现层：五个一眼可见的决定

§2–§5 是地基（收编与原语），感知上是"变整洁"而不是"变了"。这一节是脸。

1. **数字字体 = IBM Plex Mono。** `.fin-figure`、`.fin-label`、一切 `font-mono` 全部换上。
   这个产品满屏是数字 —— 工作簿、行情、ticker、rev 徽章 —— 字体一换，终端感立现。
   **对 v1 §12 的修正而不是推翻**：v1 反对的是拉丁*正文*字体在中文段落里退化；
   数字与标签是独立排版层，CJK 标签沿 fallback 栈落回系统中文字体，混排问题不存在。
   正文仍然是系统字体。
2. **墨色 masthead。** 顶栏在两种主题下都是近黑终端条（`--mast` 四阶自带前景/填充，
   因为主题相对的 label/fill 阶梯在恒定表面上会失效），左端品牌色 FA 方块，
   底边一条从 FA 起、向右衰减到无的品牌发丝线（`.fin-mast-rule`）。
   主题换的是工作区，不换仪器的边框 —— 这就是"仪器感"的锚。
   侧栏原来的 FA 方块删除：一个框架只有一个铭牌。
3. **品牌色贯穿"你的动作"。** 选中的 Topic/Research = 品牌边条 + 品牌淡底（v1 §9 补完）；
   用户气泡 = 品牌淡底（"你说的"和"你选的"同一种标记）；发送按钮 = 实心品牌蓝；
   运行中的进度 pill = 品牌描边 + 品牌淡底，完成后退回 chrome。
4. **Composer 聚焦辉光。** `--glow`：品牌 ring + 微光晕，浅色下几乎只剩 ring，
   深色下允许真正发光。
5. **开屏编排。** 侧栏分组 `.fin-rise` 级联就位，面板表头 `.fin-sweep` 标尺线扫入
   （key 稳定，轮询/重排不会重播）。深色下图纸网格 alpha 0.022→0.035 ——
   白底上的耳语级别在墨底上是不存在。

## 8. 验收标准

- `grep -rE 'text-(blue|green|red)-[45]00' client/src/components` 在状态语境为空
- `grep -rn 'animate-spin\|animate-pulse' client/src` 只应剩非状态用途（无）
- `grep -rn 'Loader2' client/src` 为空
- 两套主题下：agent 身份色、状态色全部随主题重取值（series/up/down 本来就是双份）
- 系统"减弱动态效果"打开时，所有 `fin-*` 动效静止且界面仍完整可读
- `pnpm build`（tsc -b + vite）全绿
