import { ticker } from './finance.js'
import {
  etDateString,
  marketSession,
} from '../financial_agent/src/data/stock/marketHours.ts'

const validPrice = (v) => Number.isFinite(v) && v > 0
const minute = 60000
function keys(ms) {
  const date = etDateString(new Date(ms))
  const monday = new Date(date + 'T00:00:00Z')
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  return {
    date,
    week: monday.toISOString().slice(0, 10),
    month: date.slice(0, 7) + '-01',
  }
}
export function recordTick(s, m, now) {
  const ms = Date.parse(m.t)
  if (!Number.isFinite(ms) || ms > now + minute || ms < now - 5 * minute) return
  if (m.T === 'q') {
    if (s.quote && m.t < s.quote.t) return
    s.quote = {
      t: m.t,
      bid: validPrice(m.bp) ? m.bp : null,
      ask: validPrice(m.ap) ? m.ap : null,
    }
    s.dirty = true
    return
  }
  if (m.T !== 't' || !validPrice(m.p) || !Number.isFinite(m.s) || m.s <= 0)
    return
  const start = Math.floor(ms / minute) * minute
  const id = m.i == null ? null : [m.x, m.i, m.t].join(':')
  if (id && s.seen.has(id)) return
  if (id) {
    s.seen.add(id)
    if (s.seen.size > 10000) s.seen.delete(s.seen.values().next().value)
  }
  if (!s.trade || m.t >= s.trade.t) s.trade = { price: m.p, t: m.t }
  let b = s.minutes.get(start)
  if (!b) {
    b = {
      start,
      ...keys(ms),
      first: m.t,
      last: m.t,
      o: m.p,
      h: m.p,
      l: m.p,
      c: m.p,
      v: 0,
    }
    s.minutes.set(start, b)
  }
  if (m.t < b.first) {
    b.first = m.t
    b.o = m.p
  }
  if (m.t >= b.last) {
    b.last = m.t
    b.c = m.p
  }
  b.h = Math.max(b.h, m.p)
  b.l = Math.min(b.l, m.p)
  b.v += m.s
  for (const t of s.minutes.keys())
    if (t < now - 5 * minute) s.minutes.delete(t)
  s.changed = true
  s.dirty = true
}

// One authenticated socket for all tabs. Only public market fields cross the local SSE boundary.
export function iexHub({
  open = () => new WebSocket('wss://stream.data.alpaca.markets/v2/iex'),
  now = Date.now,
  env = process.env,
  random = Math.random,
} = {}) {
  const entries = new Map()
  let probe = 0,
    socket,
    auth = false,
    attempts = 0,
    retry,
    watch,
    lastPacket = 0,
    lastPing = 0,
    stopTimer
  function send(action, names) {
    if (auth && names.length)
      socket.send(JSON.stringify({ action, trades: names, quotes: names }))
  }
  function emit(s, data) {
    for (const fn of s.clients) fn(data)
  }
  function status(s, mode, reason = '') {
    if (s.mode === mode && s.reason === reason) return
    s.mode = mode
    s.reason = reason
    emit(s, { mode, reason })
  }
  function disconnect(reason) {
    const old = socket
    socket = null
    auth = false
    try {
      old?.close()
    } catch {}
    for (const s of entries.values()) status(s, 'rest', reason)
    if (entries.size && !retry) {
      const delay =
        Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5)) + random() * 500
      retry = setTimeout(() => {
        retry = null
        connect()
      }, delay)
    }
  }
  function connect() {
    if (!entries.size || socket || retry) return
    if (!env.ALPACA_API_KEY_ID || !env.ALPACA_API_SECRET_KEY)
      return disconnect('缺少行情配置')
    try {
      const ws = (socket = open())
      lastPacket = now()
      ws.onmessage = (e) => {
        if (ws !== socket) return
        try {
          for (const m of JSON.parse(e.data)) {
            lastPacket = now()
            if (m.T === 'success' && m.msg === 'connected')
              ws.send(
                JSON.stringify({
                  action: 'auth',
                  key: env.ALPACA_API_KEY_ID,
                  secret: env.ALPACA_API_SECRET_KEY,
                }),
              )
            else if (m.T === 'success' && m.msg === 'authenticated') {
              auth = true
              send('subscribe', [...entries.keys()])
            } else if (m.T === 'subscription') {
              for (const [name, s] of entries)
                if (m.trades?.includes(name) && m.quotes?.includes(name)) {
                  attempts = 0
                  status(s, 'live')
                }
            } else if (m.T === 'error')
              return disconnect('IEX ' + Number(m.code))
            else if (entries.has(m.S))
              recordTick(entries.get(m.S), m, lastPacket)
          }
        } catch {
          disconnect('行情数据异常')
        }
      }
      ws.onerror = ws.onclose = () => {
        if (ws === socket) disconnect('连接中断')
      }
    } catch {
      disconnect('连接失败')
    }
  }
  function flush() {
    const t = now()
    if (auth && t - lastPacket > 45000 && t - probe > 45000) {
      probe = t
      try {
        send('subscribe', [...entries.keys()])
      } catch {
        disconnect('连接中断')
      }
    }
    if (
      socket &&
      ((!auth && t - lastPacket > 12000) ||
        [...entries.values()].some(
          (s) => s.mode === 'connecting' && t - s.started > 15000,
        ) ||
        t - lastPacket > 90000)
    )
      disconnect('等待数据超时')
    const ping = t - lastPing >= 10000
    if (ping) lastPing = t
    for (const s of entries.values()) {
      if (s.mode === 'live' && (s.dirty || ping)) {
        const data = { mode: 'live', trade: s.trade, quote: s.quote }
        if (ping) data.session = marketSession(new Date(t))
        if (s.changed || ping) data.minutes = [...s.minutes.values()]
        emit(s, data)
        s.changed = s.dirty = false
      } else if (ping) emit(s, { mode: s.mode, reason: s.reason })
    }
  }
  function subscribe(raw, write) {
    const symbol = ticker(raw)
    if (!entries.has(symbol) && entries.size >= 30) throw Error('实时订阅已满')
    clearTimeout(stopTimer)
    let s = entries.get(symbol)
    if (!s) {
      s = {
        clients: new Set(),
        minutes: new Map(),
        seen: new Set(),
        mode: 'connecting',
        started: now(),
      }
      entries.set(symbol, s)
      if (auth)
        try {
          send('subscribe', [symbol])
        } catch {
          disconnect('订阅失败')
        }
    }
    s.clients.add(write)
    write({
      mode: s.mode,
      reason: s.reason,
      trade: s.trade,
      quote: s.quote,
      minutes: [...s.minutes.values()],
    })
    if (!watch) watch = setInterval(flush, 100)
    connect()
    return () => {
      if (!s.clients.delete(write) || s.clients.size) return
      entries.delete(symbol)
      if (auth)
        try {
          send('unsubscribe', [symbol])
        } catch {
          disconnect('连接中断')
        }
      if (!entries.size) {
        clearInterval(watch)
        watch = null
        clearTimeout(retry)
        retry = null
        stopTimer = setTimeout(() => {
          if (!entries.size) {
            attempts = 0
            disconnect('空闲')
          }
        }, 1200).unref()
      }
    }
  }
  return { subscribe, flush }
}
