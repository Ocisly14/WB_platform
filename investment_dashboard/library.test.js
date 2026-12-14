import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as uid } from 'node:crypto'
import {
  archives,
  attach,
  normalizeEvent,
  saveCalendar,
  types,
} from './library.js'
import { research, promptFor } from './research.js'
const sample = {
  date: '2026-12-17',
  title: 'FY 2027 Q1',
  url: 'https://example.org/report',
}
function setup() {
  const data = new Map()
  return {
    uid,
    list: (k) =>
      [...data.values()]
        .filter((v) => v.k === k)
        .map((v) => v.o)
        .reverse(),
    get: (k, id) => data.get(id).o,
    put: (k, o) => {
      data.set(o.id, { k, o })
      return o
    },
    db: { exec() {} },
  }
}
test('五种深研只加载对应 Skill，个股与板块模板分开', () => {
  for (const category of types) {
    const s = promptFor({ kind: 'manual', category, subject: 'A' }, [], [], [])
    for (const other of types)
      assert.equal(s.includes('# ' + other + '研究'), category === other)
    assert.equal(
      s.includes('Stock Analysis Output Template'),
      category === '个股',
    )
    assert.equal(
      s.includes('Sector Analysis Output Structure'),
      category === '板块',
    )
  }
})
test('独立档案按类型和对象归并，保留历史', () => {
  const one = { subject: 'nvda', category: '个股', view: 'one' }
  const two = { ...one, subject: 'NVDA', view: 'two' }
  const result = archives(
    [
      { id: '2', profiles: [two, { ...two, category: '主题' }] },
      { id: '1', profiles: [one] },
    ],
    [],
  )
  assert.equal(result.length, 2)
  assert.deepEqual(
    result[0].history.map((h) => h.view),
    ['two', 'one'],
  )
  assert.equal(result[1].history.length, 1)
})
test('过滤无效日期、时间、非原文链接和重复项，保留手动编辑', () => {
  const store = setup()
  const r = { id: '1', sources: [{ url: sample.url }] }
  const bad = [
    { date: '2026-02-29' },
    { time: '24:01' },
    { endDate: '2026-01-01' },
    { url: 'javascript:bad' },
  ].map((x) => ({ ...sample, ...x }))
  for (const e of bad) assert.throws(() => normalizeEvent(e))
  attach(store, r, {
    calendar: [
      ...bad,
      { ...sample, url: 'https://elsewhere.org' },
      sample,
      sample,
    ],
  })
  assert.equal(store.list('calendar').length, 1)
  const event = store.list('calendar')[0]
  saveCalendar(store, { ...event, detail: 'manual' })
  saveCalendar(store, sample, r)
  assert.equal(store.list('calendar')[0].detail, 'manual')
})
test('小时报告的选题触发对应 Skill 并自动更新档案及日历', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-13T20:00:00Z'))
  const store = setup()
  const report = {
    title: 'a',
    summary: 'b',
    body: 'c',
    thesis: [],
    events: [],
    sources: [{ url: sample.url }],
    questions: [],
    calendar: [sample],
    profiles: [{ category: '个股', subject: 'MU' }],
    research: [
      { category: '个股', subject: 'MU', topic: 'MU 业绩', reason: '验证' },
    ],
  }
  const prompts = []
  const r = research({
    ...store,
    run: async ({ prompt }) => {
      prompts.push(prompt)
      return { text: JSON.stringify(report), searches: 1 }
    },
  })
  await r.tick()
  await r.tick()
  assert.match(prompts[1], /# 个股研究/)
  assert.equal(r.state().reports.length, 2)
  assert.equal(store.list('calendar').length, 1)
  assert.equal(archives(store.list('report'), [])[0].history.length, 2)
})
