import { ask } from './codex.js'
import { finance } from './finance.js'
import assert from 'node:assert/strict'
const market = finance()
const r = await ask({
  market,
  prompt: '仅调用 sec_profile 核对 NVDA 的 CIK，回复 CIK 即可，不搜索网页。',
  signal: AbortSignal.timeout(90000),
})
console.log(r.finance?.map((x) => [x.name, x.failed]))
assert.ok(r.finance.some((t) => t.name === 'sec_profile' && !t.failed))
assert.match(r.text, /1045810/)
const next = await ask({
  market,
  threadId: r.threadId,
  prompt: '仅用 treasury_curve 查询最新可用曲线，仅回复数据日期，不搜索网页。',
  signal: AbortSignal.timeout(90000),
})
console.log(next.finance?.map((x) => [x.name, x.failed]))
assert.ok(next.finance.some((t) => t.name === 'treasury_curve' && !t.failed))
