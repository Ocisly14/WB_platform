import { marketOf } from './public/stocks.js'
import { readFileSync } from 'node:fs'

import { createHash } from 'node:crypto'
import { connectNews, history } from './news-source.js'
import { clock } from './research.js'
const minute = 60000,
  hour = 60 * minute,
  day = 24 * hour
const pt = (t) => clock(t).slot.slice(0, 10)
const oneLine = (v, n) =>
  String(v ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n)
import { classifyBatch } from './luna.js'
export function normalizeNews(m) {
  const title = oneLine(m.headline, 550),
    created = Date.parse(m.created_at),
    updated = Date.parse(m.updated_at) || created
  if (!Number.isSafeInteger(m.id) || !title || !Number.isFinite(created))
    return null
  const hash = createHash('sha256')
    .update(
      title
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}+%.-]/gu, ''),
    )
    .digest('hex')
  return {
    id: String(m.id),
    hash,
    title,
    created,
    updated,
    summary: oneLine(m.summary, 420),
    url: /^https?:\/\//i.test(m.url) && URL.canParse(m.url) ? m.url : '',
    symbols: Array.isArray(m.symbols)
      ? m.symbols.slice(0, 40).map((x) => oneLine(x, 20))
      : [],
    source: oneLine(m.source || 'Alpaca', 60),
  }
}
export function decisionContext(store) {
  const interests = store.list('interest').filter((i) => !i.paused)
  const observed = store
    .list('notification')
    .filter((n) => n.status === '观察中')
  return {
    marketPreference: marketOf(store.list('settings')[0]),
    interests: interests.map((i) => ({
      priority: i.priority,
      category: i.category,
      subject: i.subject,
      instructions: i.text?.slice(0, 250),
    })),
    observed: observed.map((n) => ({
      subject: n.subject,
      verify: n.verify?.slice(0, 100),
    })),
    theses: store
      .list('report')
      .flatMap((r) => r.profiles || [])
      .filter((p) => interests.some((i) => i.subject === p.subject))
      .filter(
        (p, i, arr) => arr.findIndex((x) => x.subject === p.subject) === i,
      )
      .slice(0, 12)
      .map((p) => ({
        subject: p.subject,
        view: p.view?.slice(0, 100),
        verify: p.verify?.slice(0, 100),
      })),
  }
}
export function newsService(store, engine, options = {}) {
  const { db, list, put } = store,
    now = options.now || Date.now

  let sample
  try {
    sample = JSON.parse(readFileSync('data/news-density.json'))
  } catch {}
  db.exec(`CREATE TABLE IF NOT EXISTS news(id TEXT PRIMARY KEY,created INTEGER,updated INTEGER,hash TEXT,score INTEGER,body TEXT);
 CREATE INDEX IF NOT EXISTS news_dates ON news(created);
 CREATE INDEX IF NOT EXISTS news_titles ON news(hash,created);
 CREATE TABLE IF NOT EXISTS luna_usage(day TEXT PRIMARY KEY,requests INTEGER,stories INTEGER);
 CREATE INDEX IF NOT EXISTS luna_pending ON news(json_extract(body,'$.lunaPending'));`)
  const prefs = () => ({
    enabled: false,
    decision: false,
    maxCalls: 3000,
    auto: false,
    ...list('newsPrefs')[0],
  })
  const query = (sql, ...args) =>
    db
      .prepare(sql)
      .all(...args)
      .map((x) => JSON.parse(x.body))
  const usage = () =>
    db
      .prepare('SELECT requests,stories FROM luna_usage WHERE day=?')
      .get(pt(now())) || { requests: 0, stories: 0 }
  let status = '未连接',
    lastLive = 0,
    failUntil = 0,
    apiError = '',
    socket,
    timer,
    tries = 0,
    stopped = true,
    connectingAt = 0,
    restError = '',
    syncing = false,
    liveCount = 0
  const save = (n) =>
    db
      .prepare('INSERT OR REPLACE INTO news VALUES(?,?,?,?,?,?)')
      .run(n.id, n.created, n.updated, n.hash, n.score, JSON.stringify(n))
  const queued = () =>
    query(
      "SELECT body FROM news WHERE json_extract(body,'$.lunaPending')=1 ORDER BY rowid",
    )
  let batchTimer, running
  function cancel() {
    clearTimeout(batchTimer)
    running?.abort()
    for (const n of queued()) save({ ...n, lunaPending: false })
  }
  function schedule() {
    clearTimeout(batchTimer)
    if (running || stopped || !prefs().decision) return
    const rows = queued()
    if (!rows.length) return
    const due = rows.length >= 15 ? now() : rows[0].received + minute
    batchTimer = setTimeout(
      () =>
        flush().catch(() => {
          apiError = '批处理异常'
        }),
      Math.max(0, due - now(), failUntil - now()),
    ).unref()
  }
  async function flush() {
    const cfg = prefs()
    if (
      running ||
      stopped ||
      !cfg.enabled ||
      !cfg.decision ||
      now() < failUntil
    )
      return
    const rows = queued()
    if (!rows.length) return
    if (usage().requests >= cfg.maxCalls) {
      apiError = '今日批次已达上限'
      cancel()
      return
    }
    const batch = rows.slice(0, 15)
    const controller = new AbortController()
    running = controller
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(90000),
    ])
    try {
      db.prepare(
        'INSERT INTO luna_usage VALUES(?,1,0) ON CONFLICT(day) DO UPDATE SET requests=requests+1',
      ).run(pt(now()))
      const results = await classifyBatch(
        batch,
        decisionContext(store),
        signal,
        options.run,
      )
      signal.throwIfAborted()
      apiError = ''
      const done = []
      for (const result of results) {
        const n = query('SELECT body FROM news WHERE id=?', result.id)[0]
        if (
          !n?.lunaPending ||
          n.hash !== batch.find((r) => r.id === result.id).hash
        )
          continue
        Object.assign(n, result, { lunaPending: false, judged: now() })
        save(n)
        done.push(n)
      }
      db.prepare('UPDATE luna_usage SET stories=stories+? WHERE day=?').run(
        done.length,
        pt(now()),
      )
      for (const n of done.sort((a, b) => b.score - a.score)) finish(n)
    } catch (e) {
      if (!controller.signal.aborted) {
        failUntil = now() + minute
        apiError = signal.aborted
          ? 'Luna 响应超时'
          : 'Luna 批次失败，请检查 Codex 登录和额度'
        for (const row of batch) {
          const n = query('SELECT body FROM news WHERE id=?', row.id)[0]
          if (n?.lunaPending && row.hash === n.hash) {
            n.attempts = (n.attempts || 0) + 1
            n.lunaPending = n.attempts < 3
            save(n)
          }
        }
      }
    } finally {
      running = null
      schedule()
    }
  }
  function finish(n) {
    if (
      n.preview ||
      n.method !== 'Luna Low' ||
      !prefs().enabled ||
      !prefs().decision ||
      n.score < 75 ||
      !n.url ||
      now() - n.created > 15 * minute ||
      n.created > now() + minute
    )
      return
    const current = clock(now())
    if (current.quiet || engine.preferences().paused) return
    const alerted = store.alerts.publishNews(n)
    if (!alerted) return
    store.alerts.tick().catch(() => {})
    if (n.score >= 90 && prefs().auto) engine.newsEvent(n)
  }
  function ingest(raw, mode = 'live') {
    const n = normalizeNews(raw)
    if (!n || n.created > now() + 5 * minute || n.created < now() - 30 * day)
      return
    if (mode === 'live') {
      lastLive = now()
      liveCount++
    }
    const old = query('SELECT body FROM news WHERE id=?', n.id)[0]
    if (old && old.updated >= n.updated) return
    const duplicate = db
      .prepare(
        'SELECT id FROM news WHERE hash=? AND id!=? AND created BETWEEN ? AND ? LIMIT 1',
      )
      .get(n.hash, n.id, n.created - day, n.created + day)
    Object.assign(n, {
      score: null,
      method: '未判断',
      mode,
      received: now(),
      duplicate: !!duplicate,
    })
    if (old?.hash === n.hash) {
      save({
        ...old,
        updated: n.updated,
        summary: n.summary,
        url: n.url || old.url,
      })
      return
    }
    n.lunaPending =
      !duplicate &&
      mode !== 'history' &&
      prefs().enabled &&
      prefs().decision &&
      now() - n.created <= 15 * minute
    save(n)
    if (n.lunaPending) schedule()
  }
  const newsRows = (since, limit = 100) =>
    query(
      'SELECT body FROM news WHERE created>=? ORDER BY created DESC LIMIT ?',
      since,
      limit,
    )
  async function sync(initial = false) {
    if (syncing || stopped) return
    syncing = true
    try {
      const until = now()
      const last = db.prepare('SELECT MAX(updated) t FROM news').get().t
      const start = last
        ? Math.max(until - day, last - 5 * minute)
        : until - day
      const { complete } = await history(
        start,
        until,
        (items, page) => {
          if (stopped) return
          db.exec('BEGIN')
          try {
            for (const [index, row] of items.entries())
              ingest(
                row,
                initial && !last && (page !== 1 || index !== 0)
                  ? 'history'
                  : 'catchup',
              )
            db.exec('COMMIT')
          } catch (e) {
            db.exec('ROLLBACK')
            throw e
          }
        },
        100,
      )
      restError = complete ? '' : '补录已达到分页上限'
      db.prepare('DELETE FROM news WHERE created<?').run(until - 30 * day)
    } catch {
      restError = '历史补录暂不可用'
    } finally {
      syncing = false
    }
  }
  function connect() {
    if (stopped) return
    status = '连接中'
    connectingAt = now()
    try {
      const s = (options.connect || connectNews)({
        onState: (value) => {
          if (socket === s) {
            status = value
            if (value === '已订阅') {
              tries = 0
              sync(true)
            }
          }
        },
        onStory: (m) => {
          if (socket === s && !stopped) ingest(m)
        },
        onClose: () => {
          if (socket === s && !stopped) {
            status = '重连中'
            reconnect()
          }
        },
      })
      socket = s
    } catch {
      status = '配置或连接异常'
      reconnect()
    }
  }
  function reconnect() {
    clearTimeout(timer)
    timer = setTimeout(
      connect,
      Math.min(120000, 2000 * 2 ** Math.min(tries++, 6)),
    )
  }
  function stop() {
    stopped = true
    cancel()
    clearTimeout(timer)
    socket?.close()
    socket = null
    status = '已暂停'
  }
  function start() {
    if (!prefs().enabled) {
      stop()
      return
    }
    stopped = false
    schedule()
    connect()
  }
  function monitor() {
    start()
    let previous = now()
    setInterval(() => {
      const gap = now() - previous
      previous = now()
      if (stopped) return
      if (
        gap > 90000 ||
        now() - Math.max(lastLive, connectingAt) > 30 * minute
      ) {
        clearTimeout(timer)
        socket?.close()
        connect()
      }
    }, 30000)
    setInterval(() => sync(), 5 * minute)
  }
  function state() {
    const t = now()
    const stats = db
      .prepare(
        "SELECT count(*) total, sum(created>=?) lastHour,sum(created>=?) last5,sum(score>=75 AND json_extract(body,'$.duplicate')=0) important,min(created) first FROM news WHERE created>=?",
      )
      .get(t - hour, t - 5 * minute, t - day)
    const bins = db
      .prepare(
        'SELECT cast(created/3600000 as integer) h,count(*) n FROM news WHERE created>=? GROUP BY h',
      )
      .all((Math.floor(t / hour) - 23) * hour)
    return {
      status,
      lastLive,
      liveCount,
      restError,
      syncing,
      apiError,
      model: 'gpt-6-luna',
      effort: 'low',
      pending: queued().length,
      running: !!running,
      judged: query(
        "SELECT body FROM news WHERE json_extract(body,'$.model')='gpt-6-luna' ORDER BY created DESC LIMIT 100",
      ),
      usage: usage(),
      prefs: prefs(),
      stats,
      bins,
      sample,
      rows: newsRows(t - 7 * day, 160),
      important: query(
        "SELECT body FROM news WHERE score>=75 AND created>=? AND json_extract(body,'$.duplicate')=0 ORDER BY created DESC LIMIT 80",
        t - 7 * day,
      ),
    }
  }
  function context(since) {
    const t = now()
    if (!prefs().enabled || !prefs().decision) return []
    return query(
      "SELECT body FROM news WHERE score >= 50 AND created>=? AND created<=? AND json_extract(body,'$.duplicate')=0 ORDER BY score DESC,created DESC LIMIT 18",
      Math.max(t - day, since || t - hour),
      t,
    ).map((n) => ({
      title: n.title,
      source: n.source,
      url: n.url,
      time: new Date(n.created),
      symbols: n.symbols.slice(0, 6),
      method: n.method,
      impact: n.impact,
      relevance: n.relevance,
      score: n.score,
      reason: n.reason,
      direction: n.direction,
    }))
  }
  function configure(b) {
    if (!Number.isInteger(b.maxCalls) || b.maxCalls < 1 || b.maxCalls > 20000)
      throw Error('每日次数需在 1–20000 之间')
    const enabled = !!b.enabled,
      changed = enabled !== prefs().enabled
    put('newsPrefs', {
      id: 'newsPrefs',
      enabled,
      decision: !!b.decision,
      auto: !!b.auto,
      maxCalls: b.maxCalls,
    })
    if (!b.decision) cancel()
    if (enabled && b.decision && b.preview && !running) {
      for (const row of newsRows(now() - day)
        .filter((n) => !n.duplicate && n.score === null && !n.lunaPending)
        .slice(0, 3)) {
        save({ ...row, preview: true, lunaPending: true })
      }
    }
    if (changed) {
      if (enabled) start()
      else stop()
    }
    if (enabled && b.decision) schedule()
    return {}
  }
  return { monitor, stop, ingest, state, context, configure, flush }
}
