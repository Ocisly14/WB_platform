import test from 'node:test'
import assert from 'node:assert/strict'
import { alerts, pacific } from './alerts.js'
const url = 'https://example.org/news'
const rec = {
  subject: 'Example',
  category: '主题',
  reason: 'R',
  verify: 'V',
  url,
}
const report = {
  id: 'abc',
  events: [{ level: '重要', title: '重点', url, impact: 'A' }],
  sources: [{ url }],
  recommendations: [rec],
}
function setup() {
  let time = pacific('2026-12-13', '09:00')
  const data = new Map(),
    sent = []
  let seq = 0
  const store = {
    uid: () => String(++seq),
    get: (k, id) => data.get(k + id),
    list: (k) =>
      [...data]
        .filter(([x]) => x.startsWith(k + ':'))
        .map(([, v]) => v)
        .reverse(),
    put(k, v) {
      data.set(k + ':' + v.id, v)
      return v
    },
    db: { exec() {} },
  }
  store.get = (k, id) => data.get(k + ':' + id)
  const build = () =>
    alerts(
      store,
      async (mode, n) => {
        sent.push(n)
        return 'sent'
      },
      () => time,
    )
  const a = build()
  return {
    a,
    store,
    sent,
    build,
    at: (d, t) => (time = pacific(d, t)),
    publish: (r = report) => a.publish({ ...r, time }),
  }
}
test('同一事件和推荐去重，重启不重复发送，已读持久化', async () => {
  const s = setup()
  s.publish()
  s.publish()
  await s.a.tick()
  await s.build().tick()
  assert.equal(s.sent.length, 2)
  await s.a.action({ op: 'markAll' })
  assert.ok(
    s
      .build()
      .state()
      .notifications.every((n) => n.read),
  )
})
test('确认前不改关注，观察、接受、忽略冷却和来源校验', async () => {
  const s = setup()
  s.publish({
    ...report,
    recommendations: [{ ...rec, url: 'https://other.org' }],
  })
  assert.equal(s.a.state().notifications.length, 1)
  s.publish()
  const n = s.a.state().notifications[0]
  await s.a.action({ op: 'decide', id: n.id, status: '观察中' })
  assert.equal(s.store.list('interest').length, 0)
  assert.match(s.a.reviewContext(), /观察中/)
  await s.a.action({ op: 'decide', id: n.id, status: '已关注' })
  assert.equal(s.store.list('interest').length, 1)
  await assert.rejects(s.a.action({ op: 'decide', id: n.id, status: '已关注' }))
  const q = setup()
  q.publish()
  await q.a.action({
    op: 'decide',
    id: q.a.state().notifications[0].id,
    status: '已忽略',
  })
  q.publish()
  assert.equal(q.a.state().notifications.length, 2)
  q.at('2027-01-14', '13:40')
  q.publish()
  assert.equal(
    q.a.state().notifications.filter((n) => n.kind === '推荐').length,
    2,
  )
})
test('静默期、每日上限及重大优先，超额仍有未读', async () => {
  const s = setup()
  await s.a.action({
    op: 'notifySettings',
    limit: 1,
    desktop: true,
    calendar: true,
  })
  s.at('2026-12-13', '01:10')
  s.publish()
  s.publish({ ...report, events: [{ level: '重大', title: '重大事件' }] })
  await s.a.tick()
  assert.equal(s.sent.length, 0)
  s.at('2026-12-13', '07:00')
  await s.a.tick()
  assert.equal(s.sent.length, 1)
  assert.match(s.sent[0].title, /重大事件/)
  assert.equal(s.a.state().notifications.filter((n) => !n.read).length, 3)
})
test('跨夏令时提前一天和一小时，各一次；改期使旧提醒失效', async () => {
  const s = setup()
  assert.equal(
    new Date(pacific('2027-03-14', '12:00')).toISOString(),
    '2027-03-14T19:00:00.000Z',
  )
  const event = {
    id: '1',
    title: '财报',
    date: '2027-03-14',
    time: '13:30',
    url,
    detail: '',
  }
  s.store.put('calendar', event)
  s.at('2027-03-13', '13:29')
  await s.a.tick()
  assert.equal(s.sent.length, 0)
  s.at('2027-03-13', '13:30')
  await s.a.tick()
  assert.equal(s.sent.length, 1)
  s.at('2027-03-14', '12:30')
  await s.a.tick()
  await s.build().tick()
  assert.equal(s.sent.length, 2)
  s.store.put('calendar', { ...event, date: '2027-04-14' })
  await s.a.tick()
  assert.equal(s.a.state().notifications.length, 0)
})
test('仅日期事件和清晨事件，过期不补发', async () => {
  const s = setup()
  for (const time of ['', '06:30'])
    s.store.put('calendar', {
      id: 'e' + time,
      title: '日历',
      time,
      date: '2026-12-14',
      detail: '',
      url,
    })
  s.at('2026-12-13', '18:00')
  await s.a.tick()
  s.at('2026-12-13', '21:00')
  await s.a.tick()
  assert.equal(s.sent.length, 3)
  s.at('2026-12-14', '07:00')
  await s.a.tick()
  assert.equal(s.sent.length, 3)
})
test('日程提醒与研究计划独立，禁用后不再发送', async () => {
  const s = setup()
  s.store.put('settings', { id: 'settings', paused: true })
  s.store.put('calendar', {
    id: 'evt',
    title: '发布会',
    date: '2026-12-14',
    time: '13:00',
    url,
    detail: '',
  })
  s.at('2026-12-13', '14:00')
  await s.a.tick()
  assert.equal(s.sent.length, 1)
  await s.a.action({
    op: 'notifySettings',
    limit: 6,
    desktop: true,
    calendar: false,
  })
  s.at('2026-12-14', '12:10')
  await s.a.tick()
  assert.equal(s.sent.length, 1)
})
test('首次导入的历史记录不触发桌面通知，未授权时保留新消息', async () => {
  const s = setup()
  s.a.publish({ ...report, time: pacific('2026-12-11', '10:00') }, true)
  await s.a.tick()
  assert.equal(s.sent.length, 0)
  s.publish()
  const noPermission = alerts(
    s.store,
    async () => 'denied',
    () => pacific('2026-12-13', '09:01'),
  )
  await noPermission.tick()
  assert.equal(s.a.state().notifyPrefs.permission, 'denied')
  assert.equal(s.a.state().notifications[0].delivery, '仅站内')
  assert.equal(s.a.state().notifications[0].read, false)
})
