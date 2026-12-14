import { native } from './native.js'
import { key, types } from './library.js'
const hour = 3600000,
  day = 24 * hour
const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const stamp = (t) => local.format(t)
const date = (t) => stamp(t).slice(0, 10)
const quiet = (t) => Number(stamp(t).slice(11, 13)) < 7
// Convert civil PT times using the actual offset on that date, including DST.
export function pacific(d, t) {
  const civil = Date.parse(d + 'T' + t + ':00Z')
  let utc = civil + 8 * hour
  for (let i = 0; i < 3; i++) {
    const wall = Date.parse(stamp(utc).replace(' ', 'T') + ':00Z')
    utc += civil - wall
  }
  return utc
}
function schedule(e) {
  const start = pacific(e.date, e.time || '00:00')
  const prevDay = date(pacific(e.date, '12:00') - day)
  if (!e.time)
    return [{ stage: '前一天', due: pacific(prevDay, '18:00'), expires: start }]
  const early = quiet(start - hour)
  return [
    {
      stage: '提前一天',
      due: quiet(start) ? pacific(prevDay, '09:00') : pacific(prevDay, e.time),
      expires: early ? pacific(prevDay, '21:00') : start - hour,
    },
    {
      stage: early ? '前一晚' : '即将开始',
      due: early ? pacific(prevDay, '21:00') : start - hour,
      expires: start,
    },
  ]
}
const normalize = (t) =>
  t
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\s]/gu, '')
export function alerts(store, send = native, now = Date.now) {
  const { list, put, get, uid } = store
  const settings = () => ({
    desktop: true,
    calendar: true,
    limit: 6,
    ...list('notifyPrefs')[0],
  })
  const notices = () => list('notification')
  const interests = () =>
    new Set(list('interest').map((i) => key(i.category, i.subject || i.text)))
  const recs = () => notices().filter((n) => n.kind === '推荐')
  const prefs = (patch) =>
    put('notifyPrefs', { ...settings(), id: 'notifyPrefs', ...patch })
  function add(n, historical = false) {
    const t = now()
    return put('notification', {
      id: uid(),
      created: t,
      read: historical,
      delivery: historical || !settings().desktop ? '仅站内' : '待发送',
      ...n,
    })
  }
  function publish(r, historical = false) {
    const prior = notices()
    for (const e of r.events || []) {
      if (!['重大', '重要'].includes(e.level)) continue
      const same = prior.find(
        (n) =>
          n.kind === '情报' &&
          normalize(n.title) === normalize(e.title) &&
          Math.abs(n.created - r.time) < day,
      )
      if (same && (e.level !== '重大' || same.level === '重大')) continue
      prior.unshift(
        add(
          {
            created: r.time,
            kind: '情报',
            level: e.level,
            title: e.title,
            body: e.impact,
            url: e.url,
            reportId: r.id,
          },
          historical,
        ),
      )
    }
    for (const rec of (r.recommendations || []).slice(0, 2)) {
      if (
        !/^https?:\/\//i.test(rec.url) ||
        !types.includes(rec.category) ||
        !rec.subject?.trim() ||
        !rec.reason?.trim() ||
        !rec.verify?.trim() ||
        !r.sources.some((s) => s.url === rec.url)
      )
        continue
      const ref = key(rec.category, rec.subject)
      if (
        interests().has(ref) ||
        recs().some(
          (n) =>
            n.ref === ref &&
            (n.status === '待审' ||
              n.status === '观察中' ||
              now() - (n.decided || n.created) < 30 * day),
        )
      )
        continue
      add(
        {
          kind: '推荐',
          status: '待审',
          ref,
          subject: rec.subject,
          category: rec.category,
          title: rec.subject,
          body: rec.reason,
          verify: rec.verify,
          url: rec.url,
          reportId: r.id,
        },
        historical,
      )
    }
  }
  function publishNews(n) {
    if (quiet(now())) return false
    const level = n.score >= 90 ? '重大' : '重要'
    const related = n.symbols.slice(0, 3).join(', ')
    if (
      notices().some(
        (x) =>
          x.newsId &&
          (x.newsId === n.id ||
            x.url === n.url ||
            normalize(n.title) === normalize(x.title) ||
            (related &&
              x.related === related &&
              now() - x.created < 15 * 60000)) &&
          now() - x.created < day &&
          (x.level === '重大' || level === '重要'),
      )
    )
      return false
    add({
      kind: '快讯',
      level,
      related,
      title: n.title,
      body: [n.method, n.reason, related, '单一快讯，待核实']
        .filter(Boolean)
        .join(' · '),
      newsId: n.id,
      url: n.url,
      expires: now() + 30 * 60000,
    })
    return true
  }
  function reviewContext() {
    const recent = recs().filter(
      (n) =>
        n.status === '待审' ||
        n.status === '观察中' ||
        now() - (n.decided || n.created) < 30 * day,
    )
    return JSON.stringify(
      recent
        .slice(0, 60)
        .map((n) => [
          n.category,
          n.subject,
          n.status,
          n.status === '观察中' ? n.verify : '',
        ]),
    )
  }
  const calendarBody = (e) =>
    e.date + ' ' + (e.time || '时间待定') + ' PT · ' + e.detail
  function reminders() {
    const t = now()
    const events = list('calendar')
    const existing = notices().filter((n) => n.kind === '日历')
    for (const n of existing) {
      if (n.cancelled) continue
      const e = events.find((x) => x.id === n.eventId)
      if (!e || n.scheduleKey !== e.date + ' ' + e.time)
        put('notification', {
          ...n,
          cancelled: true,
          read: true,
          delivery: '已失效',
        })
      else if (
        n.title !== e.title ||
        n.url !== e.url ||
        n.body !== calendarBody(e)
      )
        put('notification', {
          ...n,
          title: e.title,
          url: e.url,
          body: calendarBody(e),
        })
    }
    if (!settings().calendar || quiet(t)) return
    for (const e of events) {
      if (e.date < date(t) || e.date > date(t + 2 * day)) continue
      for (const s of schedule(e)) {
        if (t < s.due || t >= s.expires) continue
        const scheduleKey = e.date + ' ' + e.time
        if (
          existing.some(
            (n) =>
              n.eventId === e.id &&
              n.scheduleKey === scheduleKey &&
              n.stage === s.stage &&
              !n.cancelled,
          )
        )
          continue
        add({
          kind: '日历',
          eventId: e.id,
          scheduleKey,
          stage: s.stage,
          expires: s.expires,
          title: e.title,
          body: calendarBody(e),
          url: e.url,
          reportId: e.reportId,
        })
      }
    }
  }
  let busy = false
  async function tick() {
    if (busy) return
    busy = true
    try {
      reminders()
      if (quiet(now())) return
      const priority = (n) =>
        n.level === '重大'
          ? 0
          : n.kind === '日历'
            ? 1
            : n.level === '重要'
              ? 2
              : 3
      let count = notices().filter(
        (n) => n.sentAt && date(n.sentAt) === date(now()),
      ).length
      const pending = notices()
        .filter((n) => n.delivery === '待发送')
        .sort((a, b) => priority(a) - priority(b))
      for (const item of pending) {
        if (quiet(now())) break
        const n = get('notification', item.id)
        const config = settings()
        if (n.read || n.cancelled || n.delivery !== '待发送') continue
        if (
          !config.desktop ||
          count >= config.limit ||
          now() >= (n.expires || n.created + 12 * hour) ||
          (n.kind === '日历' && !config.calendar)
        ) {
          put('notification', { ...n, delivery: '仅站内' })
          continue
        }
        // Claim before submission so a restart cannot duplicate a native alert.
        put('notification', { ...n, delivery: '已提交', sentAt: now() })
        const result = await send('send', {
          ...n,
          title: 'Meridian · ' + (n.level || n.kind) + '｜' + n.title,
        })
        const ok = result === 'sent'
        put('notification', {
          ...get('notification', n.id),
          delivery: ok ? '已提交' : '仅站内',
          sentAt: ok ? now() : null,
        })
        if (ok) count++
        else prefs({ permission: result })
      }
    } finally {
      busy = false
    }
  }
  function mark(n) {
    if (!n.read)
      put('notification', {
        ...n,
        read: true,
        delivery: n.delivery === '待发送' ? '仅站内' : n.delivery,
      })
  }
  async function action(b) {
    if (b.op === 'notifySettings') {
      if (!Number.isInteger(b.limit) || b.limit < 1 || b.limit > 50)
        throw Error('每日上限为 1–50 条')
      prefs({ desktop: !!b.desktop, calendar: !!b.calendar, limit: b.limit })
    } else if (b.op === 'notifyPermission' || b.op === 'notifyTest') {
      const test = b.op === 'notifyTest'
      const result = await send(test ? 'send' : 'request', {
        id: uid(),
        title: 'Meridian · 通知测试',
        body: '点击打开研究通知中心。',
      })
      if (result !== 'sent') prefs({ permission: result })
      else prefs({ permission: await send('status') })
      return { result }
    } else if (b.op === 'markAll') notices().forEach(mark)
    else if (b.op === 'markRead') mark(get('notification', b.id))
    else if (b.op === 'decide') {
      const n = get('notification', b.id)
      if (
        n.kind !== '推荐' ||
        !['待审', '观察中'].includes(n.status) ||
        !['观察中', '已关注', '已忽略'].includes(b.status)
      )
        throw Error('推荐已处理或操作无效')
      store.db.exec('BEGIN')
      try {
        if (b.status === '已关注' && !interests().has(n.ref))
          put('interest', {
            id: uid(),
            subject: n.subject,
            category: n.category,
            text: n.subject + '。持续验证：' + n.verify,
            manual: true,
            priority: '常规关注',
            paused: false,
          })
        put('notification', {
          ...n,
          status: b.status,
          decided: now(),
          read: true,
          delivery: n.delivery === '待发送' ? '仅站内' : n.delivery,
        })
        store.db.exec('COMMIT')
      } catch (e) {
        store.db.exec('ROLLBACK')
        throw e
      }
    } else throw Error('无效通知操作')
    return {}
  }
  function start() {
    if (!settings().initialized) {
      for (const report of list('report').reverse()) publish(report, true)
      prefs({ initialized: true })
    }
    send('status')
      .then((permission) => prefs({ permission }))
      .catch(() => prefs({ permission: 'error' }))
    const run = () => tick().catch(() => console.error('通知检查失败'))
    run()
    setInterval(run, 30000)
  }
  return {
    start,
    publish,
    publishNews,
    tick,
    action,
    reviewContext,
    state: () => ({
      notifications: notices().filter((n) => !n.cancelled),
      notifyPrefs: settings(),
    }),
  }
}
