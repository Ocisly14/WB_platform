import test from 'node:test'
import assert from 'node:assert/strict'
import { clock, research, parse, promptFor } from './research.js'
import { randomUUID as uid } from 'node:crypto'
const time = (h) => Date.parse('2026-12-13T' + h + ':00-08:00')
const result = {
  searches: 1,
  text: JSON.stringify({
    title: 'test',
    events: [],
    summary: 'brief',
    questions: [],
    thesis: [],
    body: 'test',
    sources: [{ url: 'https://example.org' }],
    research: [{ topic: 'one' }, { topic: 'one' }],
  }),
}
function setup(run = async () => result) {
  const data = {}
  return research({
    run,
    identify: async (topic) => ({ category: '主题', subject: topic }),
    uid,
    db: { exec() {} },
    put: (k, j) => ((data[k] ??= {})[j.id] = j),
    list: (k) => Object.values(data[k] || {}),
  })
}
test('洛杉矶静默窗口及夏令时', () => {
  for (const t of ['00:00', '06:59']) assert.equal(clock(time(t)).quiet, true)
  for (const t of ['07:00', '23:59']) assert.equal(clock(time(t)).quiet, false)
  assert.equal(clock(Date.parse('2026-07-01T14:00Z')).slot, '2026-07-01 07')
  assert.equal(clock(time('23:00')).next, '07:00')
})
test('静默阻止手动与自动，早晨恢复，小时去重，深研不递归', async (t) => {
  let now = time('06:59')
  t.mock.method(Date, 'now', () => now)
  const r = setup()
  await r.tick(true)
  assert.throws(() => r.action({ op: 'run', text: 'test' }))
  assert.equal(r.state().jobs.length, 0)
  now = time('07:00')
  await r.tick()
  assert.deepEqual(
    r.state().jobs.map((j) => j.kind),
    ['hourly', 'auto'],
  )
  await r.tick()
  await r.tick()
  assert.equal(r.state().reports.length, 2)
  assert.equal(r.state().jobs.length, 2)
})
test('跨午夜丢弃结果', async (t) => {
  let now = time('23:59')
  t.mock.method(Date, 'now', () => now)
  const r = setup(async () => {
    now = time('00:00')
    return result
  })
  await r.tick(true)
  assert.equal(r.state().reports.length, 0)
  assert.equal(r.state().jobs[0].status, '未完成')
})
test('缺少搜索记录或有效来源不发布', () => {
  assert.throws(() => parse({ ...result, searches: 0 }))
  assert.throws(() =>
    parse({ ...result, text: result.text.replace('https:', 'javascript:') }),
  )
})
test('暂停阻止自动扫描，手动任务仍可运行', async (t) => {
  t.mock.method(Date, 'now', () => time('10:00'))
  const r = setup()
  r.action({ op: 'pause', paused: true })
  await r.tick(true)
  assert.equal(r.state().jobs.length, 0)
  r.action({ op: 'run', text: 'manual' })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    r.state().reports.map((r) => r.kind),
    ['manual'],
  )
})
test('多小时休眠后只补当前时段', async (t) => {
  let now = time('08:01')
  t.mock.method(Date, 'now', () => now)
  const r = setup()
  await r.tick(true)
  now = time('12:14')
  await r.tick()
  assert.equal(r.state().reports.at(-1).slot, '2026-12-13 12')
  assert.equal(r.state().reports.length, 2)
})
test('单独关闭小时报告，手动研究保留，重新开启不补当前小时', async (t) => {
  let now = time('10:23')
  t.mock.method(Date, 'now', () => now)
  const r = setup()
  r.action({ op: 'hourly', enabled: false })
  r.action({ op: 'pause', paused: true })
  r.action({ op: 'pause', paused: false })
  await r.tick(true)
  assert.equal(r.state().hourlyEnabled, false)
  assert.equal(r.state().jobs.length, 0)
  r.action({ op: 'run', text: '手动测试' })
  await new Promise((resolve) => setImmediate(resolve))
  r.action({ op: 'hourly', enabled: true })
  await r.tick(true)
  assert.deepEqual(
    r.state().reports.map((x) => x.kind),
    ['manual'],
  )
  now = time('11:00')
  await r.tick()
  assert.deepEqual(
    r.state().reports.map((x) => x.kind),
    ['manual', 'hourly'],
  )
  r.action({ op: 'hourly', enabled: false })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(r.state().reports.at(-1).kind, 'auto')
})
test('关闭正在生成的简报会中止，预览不会触发研究', async (t) => {
  t.mock.method(Date, 'now', () => time('09:00'))
  const r = setup(
    ({ signal }) =>
      new Promise((resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      ),
  )
  assert.match(r.action({ op: 'previewHourly' }).prompt, /生成本小时简报/)
  assert.equal(r.state().jobs.length, 0)
  const running = r.tick()
  r.action({ op: 'hourly', enabled: false })
  await running
  assert.equal(r.state().reports.length, 0)
  assert.equal(r.state().jobs[0].status, '已取消')
})
test('简报按上次研究截止时间扫描，过滤暂停关注和无关任务', () => {
  const asOf = time('09:01')
  const prompt = promptFor(
    { kind: 'hourly' },
    [
      { text: '机器人', priority: '重点关注' },
      { text: '暂停样本', paused: true },
    ],
    [{ kind: 'hourly', asOf, time: time('09:12'), thesis: [] }],
    [
      { kind: 'hourly', topic: '小时标题', status: '已完成', id: 'old' },
      { kind: 'auto', topic: '检验需求', status: '已完成', id: 'done' },
    ],
    time('10:00'),
  )
  assert.ok(prompt.includes(new Date(asOf).toISOString()))
  assert.match(prompt, /重点关注/)
  assert.match(prompt, /检验需求/)
  assert.match(prompt, /独立可靠来源/)
  assert.doesNotMatch(
    prompt,
    /暂停样本|小时标题|Stock Analysis Output Template/,
  )
})
test('深研保留问题、触发依据、双期限与原版参考模板，不触发下一层', () => {
  const prompt = promptFor(
    {
      kind: 'auto',
      category: '个股',
      subject: '示例',
      topic: '需求是否持续',
      reason: '订单修订',
    },
    [],
    [],
    [],
  )
  for (const term of [
    '需求是否持续',
    '订单修订',
    '1–3 个月',
    '6–12 个月',
    'Stock Analysis',

    'research 必须为空',
  ])
    assert.ok(prompt.includes(term), term)
  assert.doesNotMatch(prompt, /生成本小时简报/)
})
