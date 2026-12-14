import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collectEvidence,
  excerpts,
  financialFacts,
  indicators,
  periodKind,
  specs,
  ticker,
  toolsForRun,
} from './finance.js'
import { chunkFilingDocument } from '../financial_agent/src/infra/filing-insights/chunker.ts'
const base = {
  start: '2026-07-27',
  end: '2026-10-25',
  form: '10-Q',
  accn: '0001045810-26-000101',
  filed: '2026-12-09',
  val: 10,
}
const concept = (...values) => ({ units: { USD: values } })
test('SEC 期间分类保留累计，修订按 as-of 截断，季度不取累计', () => {
  const results = financialFacts(
    {
      facts: {
        'us-gaap': {
          Revenues: concept(
            { ...base, start: '2026-01-26', val: 30 },
            base,
            { ...base, val: 11, form: '10-Q/A', filed: '2026-12-10' },
            { ...base, val: 99, filed: '2027-01-01' },
          ),
        },
      },
    },
    '1045810',
    'quarterly',
    '2026-12-13',
  )
  const r = results.rows[0]
  assert.equal(r.latest.kind, 'quarter')
  assert.equal(r.latest.value, 11)
  assert.equal(r.otherPeriods[0].kind, 'cumulative')
  assert.equal(periodKind({ end: base.end }), 'instant')
  assert.equal(periodKind({ start: '2025-01-01', end: '2025-12-31' }), 'annual')
})
test('旧 CapEx 字段被排除，生产性资产单列，禁止拼接两种口径', () => {
  const r = financialFacts(
    {
      facts: {
        'us-gaap': {
          PaymentsToAcquirePropertyPlantAndEquipment: concept({
            ...base,
            start: '2020-04-01',
            end: '2020-06-30',
          }),
          PaymentsToAcquireProductiveAssets: concept(base),
        },
      },
    },
    '1045810',
    'quarterly',
    '2026-12-13',
  )
  assert.deepEqual(
    r.rows.map((x) => x.metric),
    ['productive_assets'],
  )
  assert.match(r.warnings[0], /2020-06-30/)
})
test('SEC 主文档检索只返回命中片段', () => {
  const chunks = chunkFilingDocument({
    text: '<p>Excess inventory</p>',
    filing: { accession: '123' },
  })
  assert.equal(excerpts(chunks, 'inventory').length, 1)
  assert.equal(excerpts(chunks, 'guidance').length, 0)
})
test('只允许金融查询，不传递图表原始序列和异常信息', async () => {
  assert.throws(() => ticker('../file'))
  assert.throws(() => ticker('6954.T'))
  assert.equal(specs.length, 7)
  const t = toolsForRun({
    query: async (n) => {
      if (n === 'sec_profile') throw Error('sensitive')
      return { chart: [1], daily: {} }
    },
  })
  assert.equal((await t.call('start_strategy', {})).success, false)
  assert.doesNotMatch(
    (await t.call('stock_market', {})).contentItems[0].text,
    /chart/,
  )
  assert.doesNotMatch(
    (await t.call('sec_profile', {})).contentItems[0].text,
    /sensitive/,
  )
})
test('技术指标不足时降级，日线和基准对齐计算 Beta', () => {
  const bars = Array.from({ length: 260 }, (_, i) => ({
    t: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10),
    c: 12 + (i % 11),
    h: 23,
    l: 11,
    v: 200,
  }))
  assert.ok(indicators([], []).warning)
  const r = indicators(bars, bars)
  assert.equal(r.betaVsSPY.daily, 1)
  assert.ok(Number.isFinite(r.bollinger.middle))
})
test('小时任务跳过暂停个股，SEC 申报跨报告去重，上游部分失败时保留证据', async () => {
  const data = {
    interest: [
      { category: '个股', subject: 'NVDA' },
      { category: '个股', subject: 'MSFT', paused: true },
    ],
    filing: [],
  }
  const store = {
    list: (k) => data[k],
    put: (k, o) => data[k].push(o),
    market: {
      query: async (n) => {
        if (n === 'treasury_curve') throw Error('timeout')
        if (n === 'sec_filings')
          return { filings: [{ accession_number: 'abc' }] }
        return { sectors: [] }
      },
    },
  }
  const collect = () =>
    collectEvidence(store, { kind: 'hourly' }, new AbortController().signal)
  const r = await collect()
  assert.equal(r.filings.length, 1)
  assert.equal(r.filings[0].symbol, 'NVDA')
  assert.equal(r.sources[0].failed, true)
  data.filing[0].reported = true
  assert.equal((await collect()).filings.length, 0)
})
