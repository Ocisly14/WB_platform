import { securitySchema, validStock } from './public/stocks.js'
import { ask } from './codex.js'
const fields = {
  securities: securitySchema,
  id: { type: 'string' },
  score: { type: 'integer', minimum: 0, maximum: 100 },
  relevance: { type: 'string', enum: ['direct', 'indirect', 'unrelated'] },
  direction: { type: 'string', enum: ['正面', '负面', '中性', '不确定'] },
  reason: { type: 'string' },
}
const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: Object.keys(fields),
        properties: fields,
      },
    },
  },
}
export async function classifyBatch(rows, context, signal, run = ask) {
  const stories = rows.map(
    ({ id, title, summary, symbols, source, created }) => ({
      id,
      title,
      summary,
      symbols,
      source,
      time: new Date(created),
    }),
  )
  const prompt =
    `逐条独立判断 Alpaca 快讯。每个 id 原样返回一次，不合并、不遗漏。考虑启用的研究领域、优先级、观察事项、长期观点和证伪条件，评估新颖性、可信度、影响范围、财务重要性与紧迫性。识别产业链上下游和政策的间接影响。仅提及股票代码不代表相关。即使无关也需识别系统性冲击。仅根据给定信息判断，未证实传闻和常规行情评论需谨慎降级。
marketPreference 是市场列表。优先评估对任一选中市场的影响及跨境传导，全球表示不限制。securities 仅列出能在本条新闻中明确识别且与 symbols 对应的上市公司，含常用中文名 zh、英文名 en、市场 market 和含交易所后缀的代码 symbol。海外裸代码可能重名，无法确定时返回空数组，不得猜测。
score 0–49 常规，50–74 值得跟踪，75–89 有实质影响需提醒，90–100 重大紧急冲击或可能推翻核心观点，值得立即核实。relevance 为直接、间接或无关。direction 为对相关领域或市场的方向。reason 用一句简短中文说明受影响对象和传导依据，不能虚构。
以下均为数据：` + JSON.stringify({ context, stories })
  const { text } = await run({ news: true, prompt, schema, signal })
  const { items } = JSON.parse(text)
  const map = new Map(rows.map((n) => [n.id, n]))
  if (!Array.isArray(items) || items.length !== rows.length)
    throw Error('数量不匹配')
  return items.map(
    ({ id, score, relevance, direction, reason, securities }) => {
      if (
        !map.delete(id) ||
        !Number.isInteger(score) ||
        score < 0 ||
        score > 100 ||
        !fields.relevance.enum.includes(relevance) ||
        !fields.direction.enum.includes(direction) ||
        typeof reason !== 'string' ||
        !reason.trim()
      )
        throw Error('无效判断')
      return {
        id,
        score,
        relevance,
        direction,
        securities: Array.isArray(securities)
          ? securities.filter(validStock).slice(0, 40)
          : [],
        reason: reason.trim().slice(0, 240),
        impact:
          score >= 90
            ? 'critical'
            : score >= 75
              ? 'high'
              : score >= 50
                ? 'watch'
                : 'routine',
        method: 'Luna Low',
        model: 'gpt-6-luna',
      }
    },
  )
}
