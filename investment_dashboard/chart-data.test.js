import test from 'node:test'
import assert from 'node:assert/strict'
import { priceChart, chartSeries } from './chart-data.js'
import { allowed } from './public/timeframes.js'
import { macd, sma } from '../financial_agent/mcp_tools/technical/indicators.ts'
const bar = (t, c) => ({ t, o: c - 1, c, h: c + 1, l: c - 2, v: 100 })
test('切换时间范围先预热再裁切，MACD、信号线、柱和均线正确对齐', () => {
  const rows = Array.from({ length: 300 }, (_, i) =>
    bar(
      new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      20 + i / 5 + Math.sin(i),
    ),
  )
  const { bars } = chartSeries(rows, '1M', '1Day', rows.at(-1).t)
  assert.equal(bars.length, 31)
  const c = rows.map((b) => b.c),
    m = macd(c)
  for (const k of ['signal', 'macd', 'histogram'])
    assert.ok(Math.abs(bars[0][k] - m[k].at(-bars.length)) < 1e-6)
  assert.ok(Math.abs(bars[0].ma200 - sma(c, 200).at(-bars.length)) < 1e-6)
  assert.equal(bars.at(-1).c, rows.at(-1).c)
})
test('分时按美东交易日截取，不足数据不填零', () => {
  const rows = [
    '2026-12-11T20:00Z',
    '2026-12-14T16:00Z',
    '2026-12-15T00:30Z',
  ].map((t, i) => bar(t, i + 5))
  const { bars } = chartSeries(rows, '1D', '1Min', '2026-12-15')
  assert.equal(bars.length, 2)
  assert.equal(bars[1].signal, null)
  assert.equal(bars[1].rsi, null)
})
test('限制请求跨度并拒绝未知周期，短历史保留真实空值', async () => {
  assert.equal(allowed('5Y', '1Min'), false)
  await assert.rejects(priceChart('NVDA', '1M', 'bad'), /无效/)
  let tf
  const d = await priceChart(
    'NVDA',
    '5Y',
    '1Month',
    new Date('2026-12-14T19:00Z'),
    async (_, interval) => {
      tf = interval
      return [bar('2026-12-01T05:00Z', 13)]
    },
  )
  assert.equal(tf, '1Month')
  assert.equal(d.bars[0].t, '2026-12-01')
  assert.equal(d.bars[0].ma20, null)
})
