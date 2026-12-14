import QRCode from 'qrcode'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { clock } from '../research.js'
import { telegramRequest, splitText, tokenFile } from './transport.js'
import {
  commands,
  help,
  reportFile,
  proposal,
  extractActions,
} from './commands.js'

const code = () => randomBytes(18).toString('base64url')
const short = (s, n = 60) => String(s || '').slice(0, n)
const button = (text, callback_data) => ({
  text: short(text, 55),
  callback_data,
})
const time = (t) =>
  new Date(t).toLocaleString('zh-CN', {
    timeZone: 'America/Los_Angeles',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
const prefs = { alerts: true, calendar: true, reports: 'morning' }
const networkErrors = [
  'Bot Token 无效或已撤销',
  '机器人已被阻止',
  '该机器人正在被其他服务使用',
  'Telegram 请求过于频繁',
  'Telegram API 请求失败',
  'Telegram 网络连接失败',
]
const safeError = (e) =>
  networkErrors.includes(e.message) ? e.message : 'Telegram 暂时不可用'
export function telegram(
  store,
  {
    api,
    chat,
    transport = telegramRequest,
    vault = tokenFile,
    now = Date.now,
    background = true,
  },
) {
  const { list, put } = store
  let config = list('telegram')[0] || { id: 'telegram' }
  let token = vault.read(),
    ctrl = new AbortController(),
    online = false,
    problem = '',
    pair = null,
    candidate = null
  let sending = Promise.resolve(),
    busy = false,
    setup = false
  const confirmations = new Map()
  const save = (patch) => {
    config = put('telegram', { ...config, ...patch })
  }
  function state() {
    const pending = candidate?.expires > now() ? candidate : null
    return {
      configured: !!token,
      online,
      problem,
      username: config.username,
      owner: config.owner,
      displayName: config.displayName,
      pending,
      pairUntil: pair?.expires > now() ? pair.expires : null,
      prefs: config.prefs || prefs,
    }
  }
  function request(method, data) {
    return transport(token, method, data, ctrl.signal)
  }
  function restart() {
    ctrl.abort()
    ctrl = new AbortController()
    online = false
    problem = ''
    pair = null
    candidate = null
    confirmations.clear()
    if (token && background) poll(ctrl.signal)
  }
  function send(method, data) {
    const run = ctrl.signal,
      recipient = config.owner
    if (!recipient) return Promise.reject(Error('尚未绑定'))
    const job = sending.then(async () => {
      if (run.aborted || recipient !== config.owner) throw Error('绑定已变更')
      if (data instanceof FormData) data.set('chat_id', String(recipient))
      else data = { ...data, chat_id: recipient }
      try {
        return await request(method, data)
      } finally {
        if (background) await wait(1000)
      }
    })
    sending = job.catch(() => {})
    return job
  }
  async function say(text, keyboard = [], ref) {
    const session = ctrl.signal
    const parts = splitText(text)
    for (let i = 0; i < parts.length; i++) {
      if (session.aborted) return
      const m = await send('sendMessage', {
        text: parts[i],
        link_preview_options: { is_disabled: true },
        ...(keyboard.length && i === parts.length - 1
          ? { reply_markup: { inline_keyboard: keyboard } }
          : {}),
      })
      if (ref && m?.message_id)
        save({ refs: [...(config.refs || []).slice(-99), [m.message_id, ref]] })
    }
  }
  async function pairCode() {
    pair = { value: code(), expires: now() + 10 * 60000 }
    candidate = null
    save({})
    const link = 'https://t.me/' + config.username + '?start=' + pair.value
    return {
      link,
      expires: pair.expires,
      qr: await QRCode.toDataURL(link, { width: 240, margin: 3 }),
    }
  }
  async function admin(b) {
    if (setup) throw Error('正在配置 Telegram')
    setup = true
    try {
      if (b.op === 'tgConnect') {
        if (token) throw Error('请先断开已配置的机器人')
        const secret = String(b.token || '').trim()
        if (!/^\d{5,16}:[A-Za-z0-9_-]{25,100}$/.test(secret))
          throw Error('请检查 BotFather 提供的 Token 格式')
        let me, webhook
        try {
          me = await transport(secret, 'getMe', {}, ctrl.signal)
          webhook = await transport(secret, 'getWebhookInfo', {}, ctrl.signal)
        } catch (e) {
          throw Error(safeError(e))
        }
        if (!me?.is_bot || !/^\w+$/.test(me.username))
          throw Error('未能确认机器人身份')
        if (webhook.url) throw Error('该机器人已绑定 Webhook，请使用独立机器人')
        vault.save(secret)
        token = secret
        config = { id: 'telegram', username: me.username, botId: me.id, prefs }
        save({})
        restart()
        return await pairCode()
      }
      if (b.op === 'tgDisconnect') {
        vault.save('')
        token = ''
        config = { id: 'telegram' }
        save({})
        restart()
        return {}
      }
      if (!token) throw Error('请先连接 BotFather 创建的机器人')
      if (b.op === 'tgPair' && !config.owner) return await pairCode()
      if (b.op === 'tgConfirm' && !config.owner) {
        if (
          !candidate ||
          candidate.expires <= now() ||
          candidate.nonce !== b.nonce
        )
          throw Error('配对已失效，请重新生成链接')
        save({
          owner: candidate.id,
          displayName: candidate.name,
          bound: now(),
          refs: [],
          delivered: [],
        })
        pair = null
        candidate = null
        request('setMyCommands', {
          commands,
          scope: { type: 'chat', chat_id: config.owner },
        }).catch(() => {})
        await say('Meridian 已绑定。\n' + help).catch((e) => {
          problem = safeError(e)
        })
        return {}
      }
      if (!config.owner) throw Error('请先完成配对')
      if (b.op === 'tgTest') {
        try {
          await say('Meridian · 连接测试成功。发送 /brief 查看最新简报。')
        } catch (e) {
          throw Error(safeError(e))
        }
        return {}
      }
      if (b.op === 'tgPrefs' && ['off', 'morning', 'all'].includes(b.reports)) {
        save({
          prefs: {
            alerts: !!b.alerts,
            calendar: !!b.calendar,
            reports: b.reports,
          },
        })
        return {}
      }
      throw Error('无效操作')
    } finally {
      setup = false
    }
  }
  const reports = () => list('report')
  const findReport = (id) => reports().find((r) => r.id === id)
  function reportKeys(r) {
    return [
      [
        button('下载完整报告', 'doc:' + r.id),
        button('继续追问', 'ref:' + r.id),
      ],
      [button('深入研究', 'more:' + r.id)],
    ]
  }
  async function report(r) {
    if (!r) return say('暂无对应报告。')
    return say(
      'Meridian · ' + time(r.time) + ' PT\n' + r.title + '\n\n' + r.summary,
      reportKeys(r),
      r.id,
    )
  }
  async function document(r) {
    if (!r) return say('报告已不存在。')
    const body = new FormData()
    body.set(
      'document',
      new Blob([reportFile(r)], { type: 'text/markdown' }),
      'Meridian-' +
        r.slot.replaceAll(' ', '-') +
        '-' +
        r.id.slice(0, 6) +
        '.md',
    )
    body.set('caption', short(r.title, 500))
    const msg = await send('sendDocument', body)
    if (msg?.message_id)
      save({
        refs: [...(config.refs || []).slice(-99), [msg.message_id, r.id]],
      })
  }
  async function review(raw) {
    let action
    try {
      action = proposal(raw, store)
    } catch {}
    if (!action || action.detail.length > 3300)
      return say('操作无法确认，请重新描述或在 Dashboard 中处理。')
    const nonce = code()
    for (const [k, v] of confirmations)
      if (v.expires < now()) confirmations.delete(k)
    confirmations.set(nonce, { action, expires: now() + 10 * 60000 })
    return say(
      '待确认 · ' + action.label + '\n' + action.detail + '\n\n10 分钟内有效。',
      [[button('确认', 'yes:' + nonce), button('取消', 'no:' + nonce)]],
    )
  }
  async function callback(q) {
    const session = ctrl.signal
    await request('answerCallbackQuery', { callback_query_id: q.id }).catch(
      () => {},
    )
    if (session.aborted) return
    const [op, id] = String(q.data || '').split(':')
    const r = findReport(id)
    if (op === 'show') return report(r)
    if (op === 'doc') return document(r)
    if (op === 'more' && r)
      return review({
        op: 'run',
        text: '继续调查：' + r.title + '。重点核实最新变化和反证。',
      })
    if (op === 'ref' && r) {
      save({ ref: id })
      return say('下一条问题将引用《' + r.title + '》。')
    }
    if (op === 'yes' || op === 'no') {
      const pending = confirmations.get(id)
      confirmations.delete(id)
      if (!pending || pending.expires < now())
        return say('确认已过期或已处理。')
      if (op === 'no') return say('已取消。')
      const current = proposal(pending.action.data, store)
      if (JSON.stringify(current) !== JSON.stringify(pending.action))
        return say('资料已变化，请重新确认。')
      const data = current.data
      if (data.op === 'run' && clock(now()).quiet)
        return say('当前为静默时段，07:00 PT 后可发起研究。')
      await api(data)
      return say(
        data.op === 'run'
          ? '已加入研究队列。发送 /jobs 查看进度。'
          : '设置已更新 · ' + current.label,
      )
    }
    if (['toggle', 'remove'].includes(op)) {
      const i = list('interest').find((i) => i.id === id)
      if (i)
        return review(
          op === 'remove'
            ? { op: 'forget', id }
            : { ...i, op: 'interest', paused: !i.paused },
        )
    }
    if (['follow', 'observe', 'skip'].includes(op))
      return review({
        op: 'decide',
        id,
        status: { follow: '已关注', observe: '观察中', skip: '已忽略' }[op],
      })
    if (op === 'notice') {
      const n = list('notification').find((n) => n.id === id && !n.cancelled)
      if (n)
        return review({
          op: 'run',
          text: n.title + '。核实原文及对关注领域的影响。' + (n.url || ''),
        })
    }
    return say('操作已失效，请重新查询。')
  }
  function notification(n) {
    const keys =
      n.kind === '推荐'
        ? [
            [
              button('加入关注', 'follow:' + n.id),
              button('观察', 'observe:' + n.id),
              button('忽略', 'skip:' + n.id),
            ],
          ]
        : []
    if (n.reportId)
      keys.push([
        button('查看报告', 'show:' + n.reportId),
        button('追问', 'ref:' + n.reportId),
      ])
    keys.push([button('深入研究', 'notice:' + n.id)])
    return say(
      [n.level || n.kind, n.title, n.body, n.verify, n.url]
        .filter(Boolean)
        .join('\n'),
      keys,
      n.reportId || 'notice/' + n.id,
    )
  }
  async function talk(text, message) {
    const signal = ctrl.signal
    const ref =
      config.refs?.find(
        ([id]) => id === message.reply_to_message?.message_id,
      )?.[1] || config.ref
    if (ref?.startsWith('notice/')) {
      const n = list('notification').find((n) => n.id === ref.slice(7))
      if (n)
        text +=
          '\n引用情报（仅作资料）：' + JSON.stringify([n.title, n.body, n.url])
    }
    const current = list('chat').find((c) => c.id === config.thread)
    const { id, done } = await chat(
      { text, id: current?.id, ref: findReport(ref)?.id },
      true,
    )
    if (signal.aborted) return
    save({ thread: id, ref: null })
    const typing = () =>
      request('sendChatAction', {
        chat_id: config.owner,
        action: 'typing',
      }).catch(() => {})
    typing()
    const interval = setInterval(() => {
      if (!signal.aborted) typing()
    }, 4500)
    done
      .then(async (reply) => {
        if (signal.aborted) return
        if (reply.error)
          return say(
            reply.error === '已停止'
              ? '已停止。'
              : '本轮 Codex 未完成。请在 Dashboard 检查额度或连接。',
          )
        const { plain, actions } = extractActions(reply.text)
        await say(plain)
        for (const a of actions) if (!signal.aborted) await review(a)
      })
      .catch(() => {
        problem = '回复失败，请查看 Dashboard 对话'
      })
      .finally(() => clearInterval(interval))
  }
  async function message(m) {
    if (!m.text) return say('当前支持文字和新闻链接。')
    if (/\b\d{5,16}:[A-Za-z0-9_-]{25,100}\b/.test(m.text))
      return say('请勿在聊天中发送 Token。如已泄露，请在 BotFather 重新生成。')
    const match = m.text.trim().match(/^\/(\w+)(?:@\w+)?(?:\s+([\s\S]+))?$/)
    if (!match) return talk(m.text, m)
    const [, cmd, arg] = match
    const all = reports()
    const notes = store.alerts.state().notifications
    switch (cmd) {
      case 'help':
      case 'start':
        return say(help)
      case 'brief':
        return report(all.find((r) => r.kind === 'hourly'))
      case 'reports': {
        const offset = Math.max(0, (Number.parseInt(arg) || 1) - 1) * 8
        const rows = all.slice(offset, offset + 8)
        if (!rows.length) return say('暂无报告。')
        return say(
          rows
            .map((r, i) => i + 1 + '. ' + time(r.time) + ' ' + r.title)
            .join('\n') +
            (all.length > offset + 8
              ? '\n下一页 /reports ' + (offset / 8 + 2)
              : ''),
          rows.map((r, i) => [button(i + 1 + ' · ' + r.title, 'show:' + r.id)]),
        )
      }
      case 'research':
        return arg
          ? review({ op: 'run', text: arg })
          : say('用法 /research 研究问题')
      case 'jobs':
        return say(
          list('job')
            .slice(0, 8)
            .map((j) => j.status + ' · ' + short(j.topic, 180))
            .join('\n') || '暂无任务。',
        )
      case 'watchlist': {
        const items = list('interest')
        if (arg) return review({ op: 'interest', text: arg })
        return say(
          items
            .map(
              (i, j) =>
                j +
                1 +
                '. ' +
                (i.paused ? '已暂停' : i.priority) +
                ' · ' +
                i.text,
            )
            .join('\n') || '还没有关注。用 /watchlist 领域名称 添加。',
          items
            .slice(0, 12)
            .map((i, j) => [
              button(
                (i.paused ? '恢复' : '暂停') + ' ' + (j + 1),
                'toggle:' + i.id,
              ),
              button('移除 ' + (j + 1), 'remove:' + i.id),
            ]),
        )
      }
      case 'calendar':
        return say(
          list('calendar')
            .filter((e) => e.endDate >= clock(now()).slot.slice(0, 10))
            .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
            .slice(0, 12)
            .map(
              (e) =>
                e.date +
                (e.endDate !== e.date ? ' 至 ' + e.endDate : '') +
                ' ' +
                e.time +
                ' PT · ' +
                e.title +
                '\n' +
                e.url,
            )
            .join('\n\n') || '近期没有日程。',
        )
      case 'news':
      case 'discover': {
        const selected = notes
          .filter((n) =>
            cmd === 'discover'
              ? n.status === '待审'
              : ['情报', '快讯'].includes(n.kind),
          )
          .slice(0, 3)
        if (!selected.length) return say('暂无相关消息。')
        for (const n of selected) await notification(n)
        return
      }
      case 'thesis':
        return say(
          all
            .flatMap((r) => r.thesis || [])
            .slice(0, 6)
            .map((t) => t.topic + '\n' + t.view + '\n验证 · ' + t.verify)
            .join('\n\n') || '暂无研究观点。',
        )
      case 'market':
        return talk(
          '使用行情和美债工具概述最新美股板块和收益率曲线，注明数据日期。',
          m,
        )
      case 'settings': {
        const s = store.alerts.state()
        const pref = store.preferences()
        return say(
          '每小时报告 ' +
            (pref.hourlyEnabled ? '开启' : '关闭') +
            '\n自动研究 ' +
            (pref.paused ? '暂停' : '运行') +
            '\n静默时间 00:00–07:00 PT\n桌面每日上限 ' +
            s.notifyPrefs.limit +
            '\nTelegram 推送偏好请在本机设置。',
        )
      }
      case 'new':
        save({ thread: null, ref: null })
        return say('已开启新对话。')
      case 'stop':
        if (config.thread) await api({ op: 'stop', id: config.thread })
        return say('已请求停止当前回答。')
      default:
        return say(help)
    }
  }
  async function handle(update) {
    if (
      !token ||
      !Number.isSafeInteger(update.update_id) ||
      update.update_id < (config.offset || 0)
    )
      return
    save({ offset: update.update_id + 1 })
    const q = update.callback_query,
      m = q ? q.message : update.message
    const sender = q ? q.from : m?.from
    if (
      !m ||
      m.chat?.type !== 'private' ||
      sender?.is_bot ||
      !Number.isSafeInteger(sender?.id) ||
      m.chat.id !== sender.id
    )
      return
    if (!config.owner) {
      if (
        !q &&
        pair &&
        pair.expires > now() &&
        m.text === '/start ' + pair.value
      ) {
        candidate = {
          id: sender.id,
          name: short(
            [
              sender.first_name,
              sender.last_name,
              sender.username && '@' + sender.username,
            ]
              .filter(Boolean)
              .join(' ') || String(sender.id),
            120,
          ),
          nonce: code(),
          expires: pair.expires,
        }
        pair = null
        save({})
      }
      return
    }
    if (
      sender.id !== config.owner ||
      (!q && m.date * 1000 < config.bound - 1000)
    )
      return
    const session = ctrl.signal
    try {
      if (q) await callback(q)
      else await message(m)
    } catch (e) {
      if (session.aborted) return
      if (networkErrors.includes(e.message)) {
        problem = e.message
        return
      }
      await say(
        e.message === '请等待当前回答完成'
          ? '请等待当前回答完成，或发送 /stop。'
          : '本次操作未完成，请在 Dashboard 检查记录。',
      ).catch(() => {})
    }
  }
  async function poll(signal) {
    let retry = 1000
    while (!signal.aborted) {
      try {
        const updates = await request('getUpdates', {
          offset: config.offset || 0,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        })
        if (signal.aborted) return
        if (!online || problem) {
          online = true
          problem = ''
          save({})
        }
        retry = 1000
        for (const update of updates) {
          if (signal.aborted) return
          await handle(update)
        }
      } catch (e) {
        if (signal.aborted) return
        online = false
        problem = safeError(e)
        save({})
        await wait(retry, undefined, { signal }).catch(() => {})
        retry = Math.min(60000, retry * 2)
      }
    }
  }
  async function flush() {
    if (busy || !config.owner || !token || clock(now()).quiet) return
    const session = ctrl.signal
    busy = true
    try {
      const seen = new Set(config.delivered || [])
      const cutoff = Math.max(now() - 12 * 3600000, config.bound)
      const cfg = config.prefs || prefs
      const notices = store.alerts
        .state()
        .notifications.filter(
          (n) =>
            n.created >= cutoff &&
            !n.read &&
            (!n.expires || n.expires > now()) &&
            (n.kind === '日历' ? cfg.calendar : cfg.alerts),
        )
      const freshReports = reports().filter(
        (r) =>
          r.time >= cutoff &&
          cfg.reports !== 'off' &&
          (r.kind !== 'hourly' ||
            cfg.reports === 'all' ||
            r.slot.endsWith(' 07')),
      )
      for (const item of [...notices, ...freshReports]) {
        if (session.aborted || clock(now()).quiet) return
        if (seen.has(item.id)) continue
        if (item.created) await notification(item)
        else await report(item)
        if (session.aborted) return
        seen.add(item.id)
        save({ delivered: [...seen].slice(-500) })
      }
    } catch (e) {
      if (!session.aborted) problem = safeError(e)
    } finally {
      busy = false
    }
  }
  function start() {
    if (token) restart()
    if (background) setInterval(() => flush().catch(() => {}), 15000).unref()
  }
  return { admin, state, start, handle, flush }
}
