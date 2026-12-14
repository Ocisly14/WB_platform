import test from 'node:test'
import assert from 'node:assert/strict'
import { iexHub, recordTick } from './iex-stream.js'
import { chartSeries } from './chart-data.js'
import { liveRows } from './public/live-bars.js'
const start = Date.parse('2026-12-14T19:10:00Z')
const trade = (i, p = 101, delta = 100) => ({
  T: 't',
  i,
  S: 'NVDA',
  p,
  s: 10,
  t: new Date(start + delta).toISOString(),
})
test('IEX 多页面共用连接、快照隔离、断线降级和自动恢复', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const sockets = []
  const hub = iexHub({
    env: { ALPACA_API_KEY_ID: 'local', ALPACA_API_SECRET_KEY: 'private' },
    now: () => start + 5000,
    random: () => 0,
    open() {
      const s = {
        send: (raw) => s.sent.push(JSON.parse(raw)),
        sent: [],
        close() {},
        receive(...frames) {
          s.onmessage({ data: JSON.stringify(frames) })
        },
      }
      sockets.push(s)
      return s
    },
  })
  const a = [],
    b = []
  const off = hub.subscribe('NVDA', (d) => a.push(d))
  const off2 = hub.subscribe('NVDA', (d) => b.push(d))
  const auth = (ws) =>
    ws.receive(
      { T: 'success', msg: 'connected' },
      { T: 'success', msg: 'authenticated' },
      { T: 'subscription', trades: ['NVDA'], quotes: ['NVDA'] },
    )
  const ws = sockets[0]
  auth(ws)
  assert.equal(sockets.length, 1)
  assert.deepEqual(ws.sent[1].trades, ['NVDA'])
  ws.receive(
    trade(1),
    trade(1),
    trade(2, 102, 300),
    trade(3, 99, 200),
    { T: 'q', S: 'NVDA', bp: 101, ap: 103, t: trade(1).t },
    { ...trade(4), S: 'MSFT' },
  )
  hub.flush()
  assert.equal(a.at(-1).trade.price, 102)
  assert.equal(a.at(-1).quote.ask, 103)
  assert.equal(a.at(-1).minutes[0].v, 30)
  assert.equal(a.at(-1).minutes[0].l, 99)
  assert.deepEqual(a, b)
  assert.ok(!JSON.stringify(a).includes('private'))
  off()
  assert.equal(ws.sent.length, 2)
  ws.onclose()
  assert.equal(b.at(-1).mode, 'rest')
  t.mock.timers.tick(1100)
  auth(sockets[1])
  assert.equal(b.at(-1).mode, 'live')
  ws.receive(trade(6, 150, 400))
  sockets[1].receive(trade(2, 102, 300), trade(7, 103, 350))
  hub.flush()
  assert.equal(b.at(-1).minutes[0].v, 40)
  assert.equal(b.at(-1).trade.price, 103)
  off2()
  assert.equal(sockets[1].sent.at(-1).action, 'unsubscribe')
  assert.throws(() => hub.subscribe('*', () => {}))
})
test('实时更新与完整计算结果一致；快照校准不重复累计成交量', () => {
  const bars = Array.from({ length: 230 }, (_, i) => ({
    t: new Date(start - (230 - i) * 60000).toISOString(),
    c: 95 + Math.sin(i),
    o: 95,
    h: 98,
    l: 92,
    v: 30,
  }))
  const base = {
    ...chartSeries(bars, '1D', '1Min', '2026-12-14'),
    liveFrom: start,
    feed: 'iex',
  }
  const state = { minutes: new Map(), seen: new Set() }
  recordTick(state, trade(1), start + 500)
  const m = [...state.minutes.values()]
  const next = liveRows(base, m)
  const last = next.at(-1)
  const compare = chartSeries(
    [...bars, last],
    '1D',
    '1Min',
    '2026-12-14',
  ).bars.at(-1)
  for (const k of [
    'ma20',
    'ma50',
    'ma200',
    'ema20',
    'macd',
    'signal',
    'histogram',
    'rsi',
    'upper',
    'lower',
  ])
    assert.ok(Math.abs(last[k] - compare[k]) < 1e-6, k)
  assert.equal(next.length, 231)
  assert.equal(last.v, 10)
  assert.deepEqual(liveRows(base, m), next)
  const synced = {
    ...chartSeries([...bars, last], '1D', '1Min', '2026-12-14'),
    liveFrom: start + 60000,
    feed: 'iex',
  }
  assert.equal(liveRows(synced, m).at(-1).v, 10)
})
test('按纽约日历归入当前日、周、月，聚合分钟量而非重复相加', () => {
  const s = { minutes: new Map(), seen: new Set() }
  recordTick(s, trade(1), start + 100)
  recordTick(s, trade(2, 99, 60100), start + 60100)
  for (const [interval, t] of [
    ['1Day', '2026-12-14'],
    ['1Week', '2026-12-14'],
    ['1Month', '2026-12-01'],
    ['5Min', '2026-12-14T19:10:00Z'],
  ]) {
    const base = {
      ...chartSeries(
        [{ t, o: 100, h: 100, l: 100, c: 100, v: 44 }],
        interval === '5Min' ? '1M' : '6M',
        interval,
        '2026-12-14',
      ),
      feed: 'iex',
      liveFrom: start,
      interval,
    }
    const bars = liveRows(base, [...s.minutes.values()])
    assert.equal(bars.length, 1)
    assert.equal(bars[0].v, 64)
    assert.equal(bars[0].c, 99)
    assert.equal(bars[0].h, 101)
    assert.equal(base.bars[0].v, 44)
  }
})
test('切分钟时旧分时成交以 REST 定稿替换，新分钟只合并一次', () => {
  const state = { minutes: new Map(), seen: new Set() }
  const raw = [{ t: '2026-12-14T19:09:00Z', o: 90, h: 90, l: 90, c: 90, v: 20 }]
  const snapshot = (bars, cut) => ({
    ...chartSeries(bars, '1D', '1Min', '2026-12-14'),
    liveFrom: cut,
    feed: 'iex',
  })
  recordTick(state, trade(1, 103, 100), start + 100)
  recordTick(state, trade(2, 105, 60200), start + 60200)
  const minutes = [...state.minutes.values()]
  const before = liveRows(snapshot(raw, start), minutes)
  assert.deepEqual(
    before.map((x) => x.v),
    [20, 10, 10],
  )
  const final = { ...before[1], h: 104, l: 91, c: 102, v: 500 }
  const after = liveRows(snapshot([...raw, final], start + 60000), minutes)
  assert.deepEqual(
    after.map((x) => x.v),
    [20, 500, 10],
  )
  assert.deepEqual(
    after.map((x) => x.c),
    [90, 102, 105],
  )
})
