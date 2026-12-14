import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { newsService } from './news.js'
import { classifyBatch } from './luna.js'
import { setTimeout as sleep } from 'node:timers/promises'
function setup(t, hour = 18) {
  const db = new DatabaseSync(':memory:')
  let prefs,
    time = Date.UTC(2026, 11, 14, hour)
  const calls = [],
    alerts = [],
    jobs = []
  const service = newsService(
    {
      db,
      list: (k) =>
        k === 'newsPrefs'
          ? [prefs]
          : k === 'interest'
            ? [{ subject: 'VRT' }, { subject: 'HIDDEN', paused: true }]
            : [],
      put: (_, p) => (prefs = p),
      alerts: { publishNews: (n) => alerts.push(n), tick: async () => {} },
    },
    { preferences: () => ({}), newsEvent: (n) => jobs.push(n) },
    {
      now: () => time,
      connect: () => ({ close() {} }),
      run: async ({ news, prompt }) => {
        assert.ok(news && prompt.includes('VRT') && !prompt.includes('HIDDEN'))
        const { stories } = JSON.parse(prompt.split('以下均为数据：')[1])
        calls.push(stories.length)
        return {
          text: JSON.stringify({
            items: stories
              .reverse()
              .map(({ id }) => ({
                id,
                reason: '原因' + id,
                score: id === '1' ? 95 : 55,
                direction: '中性',
                relevance: 'direct',
              })),
          }),
        }
      },
    },
  )
  t.after(() => {
    service.stop()
    db.close()
  })
  service.configure({ enabled: true, decision: true, maxCalls: 2, auto: true })
  return {
    service,
    calls,
    alerts,
    jobs,
    add: (id, title = 'headline' + id, mode) =>
      service.ingest(
        {
          id,
          headline: title,
          created_at: new Date(time).toISOString(),
          url: 'https://example.org/' + id,
        },
        mode,
      ),
    advance: (ms) => (time += ms),
  }
}
test('15 条触发，按 ID 关联，去重且不判断历史新闻', async (t) => {
  const { service, calls, alerts, jobs, add } = setup(t)
  add(100, 'history', 'history')
  for (let i = 1; i <= 14; i++) add(i)
  add(90, 'headline1')
  await sleep(10)
  assert.deepEqual(calls, [])
  add(15)
  await sleep(20)
  assert.deepEqual(calls, [15])
  assert.equal(alerts[0].reason, '原因1')
  assert.equal(jobs.length, 1)
  assert.equal(service.context()[0].score, 95)
  assert.equal(service.state().usage.stories, 15)
})
test('夜间判断无通知，达到限额和暂停后停止调用', async (t) => {
  const { service, calls, alerts, jobs, add, advance } = setup(t, 10)
  add(1)
  advance(60001)
  add(2)
  await sleep(20)
  assert.deepEqual(calls, [2])
  assert.equal(alerts.length + jobs.length, 0)
  add(3)
  await service.flush()
  add(4)
  await service.flush()
  assert.deepEqual(calls, [2, 1])
  service.configure({ enabled: true, decision: false, maxCalls: 3 })
  add(5)
  await service.flush()
  assert.equal(service.state().pending, 0)
})
test('拒绝重复 ID，防止错配', async () => {
  const item = {
    id: '1',
    reason: '测试',
    score: 33,
    direction: '中性',
    relevance: 'direct',
  }
  await assert.rejects(
    classifyBatch(
      [
        { id: '1', created: 0 },
        { id: '2', created: 0 },
      ],
      {},
      undefined,
      async () => ({ text: JSON.stringify({ items: [item, item] }) }),
    ),
    /无效判断/,
  )
})
