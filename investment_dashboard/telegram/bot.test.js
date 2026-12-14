import test from 'node:test'
import assert from 'node:assert/strict'
import { telegram } from './bot.js'
import { splitText, telegramRequest } from './transport.js'
import { proposal, extractActions } from './commands.js'

const token = '123456789:' + 'a'.repeat(36)
function setup() {
  let time = Date.parse('2026-12-14T17:00:00Z'),
    secret = '',
    counter = 0
  const rows = new Map(),
    calls = [],
    chats = [],
    actions = [],
    notifications = []
  const put = (k, obj) => {
    rows.set(k + ':' + obj.id, structuredClone(obj))
    return obj
  }
  const list = (k) =>
    Array.from(rows.entries())
      .filter(([key]) => key.startsWith(k + ':'))
      .map(([, o]) => structuredClone(o))
  const store = {
    list,
    put,
    preferences: () => ({ hourlyEnabled: true }),
    alerts: { state: () => ({ notifications, notifyPrefs: { limit: 6 } }) },
  }
  const start = () =>
    telegram(store, {
      now: () => time,
      background: false,
      vault: { read: () => secret, save: (t) => (secret = t) },
      transport: async (t, method, data) => {
        assert.equal(t, token)
        calls.push({ method, data })
        if (method === 'getMe')
          return { is_bot: true, username: 'meridian_test_bot', id: 123456789 }
        if (method === 'getWebhookInfo') return { url: '' }
        return { message_id: calls.length }
      },
      chat: async (b) => {
        chats.push(b)
        put('chat', { id: 't1' })
        return { id: 't1', done: Promise.resolve({ text: '已收到问题' }) }
      },
      api: async (data) => {
        actions.push(data)
        return {}
      },
    })
  const bot = start()
  const user = { id: 345, first_name: 'A' }
  const msg = (text, opts = {}) => ({
    update_id: ++counter,
    message: {
      date: Math.floor(time / 1000),
      chat: { type: 'private', id: 345 },
      from: user,
      text,
      ...opts,
    },
  })
  const click = (data) =>
    bot.handle({
      update_id: ++counter,
      callback_query: {
        id: 'q',
        from: user,
        data,
        message: { chat: { id: 345, type: 'private' } },
      },
    })
  async function pair() {
    const { link } = await bot.admin({ op: 'tgConnect', token })
    await bot.handle(msg('/start ' + new URL(link).searchParams.get('start')))
    assert.equal(calls.filter((x) => x.method === 'sendMessage').length, 0)
    await bot.admin({ op: 'tgConfirm', nonce: bot.state().pending.nonce })
  }
  return {
    bot,
    start,
    actions,
    notifications,
    click,
    msg,
    pair,
    chats,
    calls,
    store,
    advance: (n) => (time += n),
    now: () => time,
  }
}
test('不回显 Token，链接过期，绑定前拒绝读取数据', async () => {
  const s = setup()
  const { link } = await s.bot.admin({ op: 'tgConnect', token })
  assert.ok(!JSON.stringify(s.bot.state()).includes(token))
  await s.bot.handle(s.msg('/reports'))
  s.advance(610000)
  await s.bot.handle(s.msg('/start ' + new URL(link).searchParams.get('start')))
  assert.equal(s.bot.state().pending, null)
  assert.equal(s.calls.length, 2)
  await assert.rejects(s.bot.admin({ op: 'tgConfirm', nonce: 'bad' }))
})
test('只允许本人私聊，去重、恢复和断开', async () => {
  const s = setup()
  await s.pair()
  await s.bot.handle(
    s.msg('foreign', { from: { id: 7 }, chat: { id: 7, type: 'private' } }),
  )
  await s.bot.handle(s.msg('group', { chat: { id: 345, type: 'group' } }))
  const m = s.msg('你好')
  await s.bot.handle(m)
  await s.bot.handle(m)
  await s.start().handle(m)
  assert.equal(s.chats.length, 1)
  await s.bot.handle(s.msg('继续'))
  assert.equal(s.chats.at(-1).id, 't1')
  await s.bot.admin({ op: 'tgDisconnect' })
  assert.equal(s.start().state().configured, false)
})
test('报告回复自动关联，完整文件只发给绑定账号', async () => {
  const s = setup()
  await s.pair()
  s.store.put('report', {
    id: 'r',
    slot: '2026-12-14 07',
    time: s.now(),
    title: '测试',
    summary: '概览',
    body: '完整内容',
    sources: [],
    kind: 'hourly',
  })
  await s.bot.handle(s.msg('/brief'))
  const card = s.calls.at(-1)
  assert.match(card.data.text, /概览/)
  await s.bot.handle(
    s.msg('再分析', { reply_to_message: { message_id: s.calls.length } }),
  )
  assert.equal(s.chats.at(-1).ref, 'r')
  await s.click('doc:r')
  const file = s.calls.at(-1).data
  assert.equal(file.get('chat_id'), '345')
  assert.match(await file.get('document').text(), /完整内容/)
})
test('修改必须显式确认，过期和重复按钮不能再执行', async () => {
  const s = setup()
  await s.pair()
  await s.bot.handle(s.msg('/research 调查电力'))
  const cb =
    s.calls.at(-1).data.reply_markup.inline_keyboard[0][0].callback_data
  assert.ok(cb.length <= 64)
  assert.equal(s.actions.length, 0)
  await s.click(cb)
  await s.click(cb)
  assert.equal(s.actions.length, 1)
  await s.bot.handle(s.msg('/watchlist 商业航天'))
  const again =
    s.calls.at(-1).data.reply_markup.inline_keyboard[0][0].callback_data
  s.advance(601000)
  await s.click(again)
  assert.equal(s.actions.length, 1)
})
test('静默时间、绑定前通知、重启去重、主动推送开关', async () => {
  const s = setup()
  await s.pair()
  const count = () => s.calls.filter((c) => c.method === 'sendMessage').length
  const n = count()
  s.notifications.push({
    id: 'old',
    title: 'old',
    created: s.now() - 1000,
    kind: '推荐',
  })
  s.advance(16 * 3600000)
  s.notifications.push({
    id: 'day',
    title: 'new',
    created: s.now(),
    kind: '日历',
  })
  await s.bot.flush()
  assert.equal(count(), n)
  s.advance(7 * 3600000)
  await s.bot.flush()
  await s.start().flush()
  assert.equal(count(), n + 1)
  await s.bot.admin({
    op: 'tgPrefs',
    alerts: false,
    calendar: false,
    reports: 'off',
  })
  s.notifications.push({
    id: 'next',
    title: 'new',
    created: s.now(),
    kind: '情报',
  })
  await s.bot.flush()
  assert.equal(count(), n + 1)
})
test('拒绝任意操作，分段保留 Unicode', () => {
  const { plain, actions } = extractActions(
    '确认\n```action\n{"op":"tgDisconnect"}\n```',
  )
  assert.equal(plain, '确认')
  assert.equal(proposal(actions[0], {}), undefined)
  const text = 'a'.repeat(3799) + '🚀'.repeat(2300)
  assert.equal(splitText(text).join(''), text)
})
test('二维码只含一次性链接，陌生人不能抢占已发起的配对', async () => {
  const s = setup()
  const invite = await s.bot.admin({ op: 'tgConnect', token })
  assert.ok(invite.qr.startsWith('data:image/png'))
  assert.ok(!invite.link.includes(token))
  const m = '/start ' + new URL(invite.link).searchParams.get('start')
  await s.bot.handle(s.msg(m))
  await s.bot.handle(
    s.msg(m, { from: { id: 1 }, chat: { id: 1, type: 'private' } }),
  )
  assert.equal(s.bot.state().pending.id, 345)
  await assert.rejects(s.bot.admin({ op: 'tgConfirm', nonce: 'wrong' }))
})
test('Codex 设置建议需在白名单内，保留手动优先级和类型', () => {
  const s = setup()
  s.store.put('interest', {
    id: 'x',
    text: 'AI 电力',
    category: '主题',
    subject: 'AI 电力',
    manual: true,
    paused: false,
    priority: '重点关注',
  })
  const v = proposal(
    { op: 'interest', id: 'x', text: 'AI 电力', paused: true },
    s.store,
  )
  assert.equal(v.data.priority, '重点关注')
  assert.equal(v.data.category, '主题')
  assert.equal(v.data.paused, true)
  assert.deepEqual(proposal(v.data, s.store), v)
})
