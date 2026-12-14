import { liveRows } from './live-bars.js'
import { intervals, ranges, allowed } from './timeframes.js'

const up = '#10856c',
  down = '#d4544d',
  ink = '#364f47',
  grid = '#e9eeeb',
  indigo = '#6554bf',
  blue = '#2971bd',
  gold = '#c47722'
const controls = {
  ma20: 'MA20',
  ma50: 'MA50',
  ma200: 'MA200',
  ema20: 'EMA20',
  boll: '布林带',
  channel: '前20根高低',
  volume: '成交量',
  macd: 'MACD',
  rsi: 'RSI',
}
const shades = {
  ma20: gold,
  ma50: blue,
  ma200: '#9d529b',
  ema20: '#0c9079',
  boll: indigo,
}
const fmt = (v, n = 2) =>
  Number.isFinite(v)
    ? v.toLocaleString('en-US', {
        minimumFractionDigits: n,
        maximumFractionDigits: n,
      })
    : '—'
const short = (n) =>
  n >= 1e9
    ? fmt(n / 1e9, 1) + 'B'
    : n >= 1e6
      ? fmt(n / 1e6, 1) + 'M'
      : n >= 1e3
        ? fmt(n / 1e3, 1) + 'K'
        : fmt(n, 0)
const pt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})
const time = (t) => pt.format(new Date(t))
const clock = (t) =>
  new Date(t).toLocaleTimeString('zh-CN', {
    timeZone: 'America/Los_Angeles',
    hourCycle: 'h23',
  })
function plot(canvas, rows, config) {
  const { overlays, mode, intraday } = config
  const dates = rows.map((r) => (intraday ? time(r.t) : r.t))
  const xLabels = dates.map((s, i) =>
    intraday
      ? i && dates[i - 1].slice(0, 10) === s.slice(0, 10)
        ? s.slice(11)
        : s.slice(5)
      : s,
  )
  const levels20 =
    overlays.has('channel') && rows.length > 20 ? rows.slice(-21, -1) : []
  const wrapper = canvas.parentElement
  const cursor = wrapper.querySelector('.barInfo')
  const overlaysList = ['ma20', 'ma50', 'ma200', 'ema20']
    .filter((k) => overlays.has(k))
    .map((k) => [k, shades[k]])
  if (overlays.has('boll'))
    overlaysList.push(
      ['upper', indigo],
      ['middle', '#9587d4'],
      ['lower', indigo],
    )
  const panels = [
    ['price', 246],
    ['volume', 56],
    ['macd', 92],
    ['rsi', 80],
  ].filter(([k]) => k === 'price' || overlays.has(k))
  const ctx = canvas.getContext('2d')
  let selected = null,
    frame
  function draw() {
    const W = canvas.clientWidth,
      H =
        panels.reduce(
          (sum, [key, h]) => sum + h + (key === 'price' ? 0 : 35),
          0,
        ) + 38
    if (!W) return
    const ratio = window.devicePixelRatio || 1
    if (
      canvas.width !== Math.round(W * ratio) ||
      canvas.height !== Math.round(H * ratio)
    ) {
      canvas.style.height = H + 'px'
      canvas.width = Math.round(W * ratio)
      canvas.height = Math.round(H * ratio)
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const right = W - 65,
      left = 5,
      step = (right - left) / rows.length
    const x = (i) => left + step * (i + 0.5)
    const index = selected ?? rows.length - 1,
      active = rows[index]
    const precision = active.c < 1 ? 4 : 2
    cursor.textContent =
      dates[index] +
      (intraday ? ' PT' : '') +
      '　开 ' +
      fmt(active.o, precision) +
      '　高 ' +
      fmt(active.h, precision) +
      '　低 ' +
      fmt(active.l, precision) +
      '　收 ' +
      fmt(active.c, precision)
    function text(str, px, py, color = ink, align = 'left') {
      ctx.font = '11px "IBM Plex Mono",system-ui,sans-serif'
      ctx.fillStyle = color
      ctx.textAlign = align
      ctx.textBaseline = 'middle'
      ctx.fillText(str, px, py)
    }
    function rule(x1, y1, x2, y2, color, dash = []) {
      ctx.beginPath()
      ctx.strokeStyle = color
      ctx.setLineDash(dash)
      ctx.lineWidth = 1
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.stroke()
      ctx.setLineDash([])
    }
    const ticks = Math.max(
      1,
      Math.min(rows.length - 1, Math.floor((right - left) / 120)),
    )
    let top = 10
    for (const [key, height] of panels) {
      let lines = [],
        label = '',
        levels,
        values = []
      if (key === 'price') {
        lines = mode === 'line' ? [['c', up], ...overlaysList] : overlaysList
        for (const r of rows) {
          values.push(r.h, r.l)
          for (const [k] of overlaysList) if (r[k] != null) values.push(r[k])
        }
      } else if (key === 'macd') {
        lines = [
          ['macd', blue],
          ['signal', gold],
        ]
        label =
          'MACD (12,26,9)　DIF ' +
          fmt(active.macd, 3) +
          '　DEA ' +
          fmt(active.signal, 3) +
          '　柱 ' +
          fmt(active.histogram, 3)
        values = [
          0,
          ...rows
            .flatMap((r) => [r.macd, r.signal, r.histogram])
            .filter(Number.isFinite),
        ]
      } else if (key === 'rsi') {
        lines = [['rsi', indigo]]
        values = [0, 100]
        levels = [30, 50, 70]
        label = 'RSI (14)　' + fmt(active.rsi)
      } else {
        values = [0, ...rows.map((r) => r.v)]
        label = '成交量　' + short(active.v)
      }
      if (label) {
        if (key === 'macd' && W < 420)
          label =
            'DIF ' +
            fmt(active.macd, 3) +
            '  DEA ' +
            fmt(active.signal, 3) +
            '  柱 ' +
            fmt(active.histogram, 3)
        text(label, left, top + 16)
        top += 35
      }
      const min = Math.min(...values),
        max = Math.max(...values),
        pad =
          (max - min || Math.abs(max) * 0.01 || 0.01) *
          (key === 'price' ? 0.07 : 0.08)
      const bottom = top + height,
        lo = key === 'volume' || key === 'rsi' ? 0 : min - pad,
        hi = key === 'rsi' ? 100 : max + pad
      const y = (v) => bottom - ((v - lo) / (hi - lo)) * height
      const count = key === 'price' ? 4 : key === 'volume' ? 1 : 2
      if (!levels)
        levels = Array.from(
          { length: count + 1 },
          (_, i) => lo + ((hi - lo) * i) / count,
        )
      for (const v of levels) {
        rule(
          left,
          y(v),
          right,
          y(v),
          key === 'rsi' ? '#c4c6e2' : grid,
          key === 'rsi' ? [4, 3] : [],
        )
        text(
          key === 'volume'
            ? short(v)
            : fmt(v, key === 'rsi' ? 0 : key === 'price' ? precision : 3),
          right + 6,
          y(v),
          '#687c75',
        )
      }
      for (let i = 1; i < ticks; i++) {
        const xx = left + ((right - left) * i) / ticks
        rule(xx, top, xx, bottom, grid)
      }
      if (key === 'macd') rule(left, y(0), right, y(0), '#91a59f')
      if (key === 'price' && levels20.length) {
        const high = Math.max(...levels20.map((r) => r.h)),
          low = Math.min(...levels20.map((r) => r.l))
        for (const [value, color] of [
          [high, down],
          [low, up],
        ]) {
          rule(left, y(value), right, y(value), color, [5, 4])
          text(fmt(value, precision), left + 3, y(value) - 7, color)
        }
      }
      const barWidth = Math.max(0.6, Math.min(14, step * 0.7))
      if (
        (mode === 'candles' && key === 'price') ||
        key === 'volume' ||
        key === 'macd'
      ) {
        rows.forEach((r, i) => {
          const v = key === 'volume' ? r.v : r.histogram
          const color = (key === 'macd' ? v >= 0 : r.c >= r.o) ? up : down
          if (key === 'price') rule(x(i), y(r.h), x(i), y(r.l), color)
          else if (v == null) return
          const a = y(key === 'price' ? r.o : 0),
            b = y(key === 'price' ? r.c : v)
          ctx.fillStyle = color + (key === 'price' ? '' : 'aa')
          ctx.fillRect(
            x(i) - barWidth / 2,
            Math.min(a, b),
            barWidth,
            Math.max(key === 'price' ? 1 : 0, Math.abs(a - b)),
          )
        })
      }
      for (const [field, color] of lines) {
        ctx.beginPath()
        ctx.strokeStyle = color
        ctx.lineWidth = field === 'c' ? 1.9 : 1.35
        let start = true
        rows.forEach((r, i) => {
          if (r[field] == null) {
            start = true
            return
          }
          if (start) ctx.moveTo(x(i), y(r[field]))
          else ctx.lineTo(x(i), y(r[field]))
          start = false
        })
        ctx.stroke()
        if (active[field] != null) {
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(x(index), y(active[field]), 2.6, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      if (key === 'price') {
        rule(left, y(active.c), right, y(active.c), '#7b9d94', [3, 4])
        ctx.fillStyle = active.c >= active.o ? up : down
        ctx.fillRect(right + 1, y(active.c) - 9, W - right - 1, 18)
        text(fmt(active.c, precision), right + 5, y(active.c), 'white')
      }
      if (selected != null)
        rule(x(index), top, x(index), bottom, '#91a59f', [3, 3])
      top = bottom
    }
    for (let i = 0; i <= ticks && i < rows.length; i++) {
      const j = Math.round(((rows.length - 1) * i) / ticks)
      text(
        xLabels[j],
        left + ((right - left) * i) / ticks,
        H - 10,
        '#667a73',
        i === 0 ? 'left' : i === ticks ? 'right' : 'center',
      )
    }
    for (const el of wrapper.querySelectorAll('[data-series]'))
      el.textContent = fmt(active[el.dataset.series], precision)
  }
  function redraw() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(draw)
  }
  canvas.onpointermove = (e) => {
    const width = canvas.clientWidth - 70
    selected = Math.max(
      0,
      Math.min(
        rows.length - 1,
        Math.floor(((e.offsetX - 5) * rows.length) / width),
      ),
    )
    redraw()
  }
  canvas.onpointerleave = () => {
    selected = null
    redraw()
  }
  canvas.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    e.preventDefault()
    selected = Math.max(
      0,
      Math.min(
        rows.length - 1,
        (selected ?? rows.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1),
      ),
    )
    redraw()
  }
  const observer = new ResizeObserver(redraw)
  observer.observe(canvas)
  draw()
  const dispose = () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    canvas.onpointermove = canvas.onpointerleave = canvas.onkeydown = null
  }
  dispose.redraw = redraw
  return dispose
}

export function mountStock(root, symbol, services) {
  const { call, stock, esc, grid } = services
  const get = (k) => localStorage.getItem('meridian.chart.' + k)
  const set = (k, value) => localStorage.setItem('meridian.chart.' + k, value)
  let period = Object.hasOwn(ranges, get('period')) ? get('period') : '3M'
  let interval = allowed(period, get('interval'))
    ? get('interval')
    : ranges[period][1]
  let mode = get('mode') === 'line' ? 'line' : 'candles'
  const overlays = new Set(
    (get('overlays') ?? 'ma20,ma50,volume,macd')
      .split(',')
      .filter((k) => Object.hasOwn(controls, k)),
  )
  const el = (s) => root.querySelector(s)
  let destroyed = false,
    destroyPlot,
    series,
    serial = 0,
    quoteBusy = false,
    barsBusy = false,
    timer
  root.innerHTML =
    '<div class="row stockHeading"><b>' +
    esc(stock(symbol)) +
    '</b><button class="push" data-refresh>刷新</button></div><div class="quoteInfo">获取报价中…</div><div class="chartRange"></div><div class="chartTools"></div><div class="chartStatus" role="status"></div><div class="chartArea"><div class="barInfo"></div><div class="lineInfo"></div><canvas tabindex="0" aria-label="行情与指标，使用方向键查看每根 K 线"></canvas></div><small class="chartNote"></small><details class="dailyStats"><summary>已收盘日线指标</summary><div></div></details>'
  function compatible(id) {
    const options = Object.keys(ranges).filter((p) => allowed(p, id))
    return options.reduce((best, p) => {
      const order = Object.keys(ranges)
      const distance = (x) => Math.abs(order.indexOf(x) - order.indexOf(period))
      return distance(p) < distance(best) ? p : best
    })
  }
  function controlsUI() {
    const button = (field, key, label, selected) =>
      '<button type="button" data-' +
      field +
      '="' +
      key +
      '" aria-pressed="' +
      selected +
      '">' +
      label +
      '</button>'
    el('.chartRange').innerHTML =
      '<div class="periods" aria-label="时间范围">' +
      Object.entries(ranges)
        .map(([p, [name]]) => button('range', p, name, p === period))
        .join('') +
      '</div><label>周期 <select aria-label="K 线周期">' +
      Object.entries(intervals)

        .map(
          ([id, name]) =>
            '<option value="' +
            id +
            '" ' +
            (id === interval ? 'selected' : '') +
            '>' +
            name +
            (allowed(period, id)
              ? ''
              : ' · 切换至' + ranges[compatible(id)][0]) +
            '</option>',
        )
        .join('') +
      '</select>'
    el('.chartTools').innerHTML =
      button('mode', 'candles', 'K 线', mode === 'candles') +
      button('mode', 'line', '折线', mode === 'line') +
      '<span></span>' +
      Object.entries(controls)
        .map(([id, name]) => button('overlay', id, name, overlays.has(id)))
        .join('')
  }
  function paint() {
    destroyPlot?.()
    const area = el('.chartArea')
    area.hidden = !series
    if (!series) return
    const rows = series.bars
    const legend = []
    for (const [k, color] of Object.entries(shades)) {
      if (!overlays.has(k)) continue
      for (const [key, name] of k === 'boll'
        ? [
            ['upper', '上轨'],
            ['middle', '中轨'],
            ['lower', '下轨'],
          ]
        : [[k, controls[k]]])
        legend.push(
          '<span style="color:' +
            color +
            '">' +
            name +
            ' <b data-series="' +
            key +
            '"></b></span>',
        )
    }
    el('.lineInfo').innerHTML = legend.join('')
    destroyPlot = plot(el('canvas'), rows, {
      overlays,
      mode,
      intraday: series.intraday,
    })
    const stamp = (r) => (series.intraday ? time(r.t) : r.t)
    const missing = [...overlays].filter((k) =>
      k === 'channel'
        ? rows.length <= 20
        : k !== 'volume' &&
          rows.at(-1)[k === 'boll' ? 'middle' : k === 'macd' ? 'signal' : k] ==
            null,
    )
    el('.chartNote').textContent =
      'Alpaca ' +
      series.feed.toUpperCase() +
      ' · 复权价格 · ' +
      stamp(rows[0]) +
      ' 至 ' +
      stamp(rows.at(-1)) +
      (series.intraday ? ' PT' : '') +
      ' · ' +
      rows.length +
      ' 根 · 时间为周期起点，末根为暂估值，订阅前或断线期间的成交可能未计入，每分钟校准。' +
      (overlays.has('channel') && rows.length > 20
        ? '虚线为末根之前 20 根的最高和最低价。'
        : '') +
      (missing.length
        ? ' 历史不足：' + missing.map((k) => controls[k]).join('、') + '。'
        : '') +
      ' 历史数据获取于 ' +
      clock(series.retrievedAt) +
      ' PT'
  }
  async function loadBars(reset = false) {
    if (barsBusy && !reset) return
    barsBusy = true
    const id = ++serial
    if (reset) {
      base = series = null
      paint()
      el('.chartNote').textContent = ''
      el('.chartStatus').textContent = '正在加载' + intervals[interval] + '…'
    }
    try {
      const next = await call('finance', {
        name: 'stock_chart',
        symbol,
        interval,
        period,
      })
      if (destroyed || serial !== id) return
      base = next
      series = {
        ...base,
        bars:
          feedMode === 'live' && minutes.length
            ? liveRows(base, minutes)
            : base.bars.map((b) => ({ ...b })),
      }
      el('.chartStatus').textContent = ''
      paint()
    } catch {
      if (!destroyed && serial === id)
        el('.chartStatus').textContent = series
          ? '图表更新失败，保留上次数据。'
          : '该区间暂无可用行情，请更换周期或稍后重试。'
    } finally {
      if (serial === id) barsBusy = false
    }
  }
  async function quote() {
    if (quoteBusy) return
    quoteBusy = true
    try {
      const d = await call('finance', { name: 'stock_market', symbol })
      if (destroyed) return
      const q = d.quote,
        t = d.technical
      if (
        q &&
        (!snapshot ||
          !q.quoteTimestamp ||
          Date.parse(q.quoteTimestamp) >= Date.parse(snapshot.quoteTimestamp))
      )
        snapshot = q
      session = d.session
      display()
      el('.dailyStats div').innerHTML = t?.asOf
        ? '<small>截至 ' +
          esc(t.asOf) +
          ' · 以下固定使用已收盘日线，不随图表周期变化。VWAP 取最近 20 个交易日。</small>' +
          grid(
            [
              'MA50',
              'MA200',
              'EMA20',
              'RSI14',
              'MACD',
              '信号线',
              'ATR14',
              'VWAP20',
              'OBV',
              'Beta（日 / 周）',
            ],
            [
              [
                ...[
                  t.sma50,
                  t.sma200,
                  t.ema20,
                  t.rsi14,
                  t.macd?.macd,
                  t.macd?.signal,
                  t.atr14,
                  t.vwap20Sessions,
                  t.obv,
                ].map((n) => fmt(n)),
                fmt(t.betaVsSPY?.daily) + ' / ' + fmt(t.betaVsSPY?.weekly),
              ],
            ],
          ) +
          '<small>布林带（下 / 中 / 上） ' +
          [t.bollinger?.lower, t.bollinger?.middle, t.bollinger?.upper]
            .map((n) => fmt(n))
            .join(' / ') +
          '<br>支撑 ' +
          (t.support?.map((n) => fmt(n)).join(' · ') || '—') +
          '　阻力 ' +
          (t.resistance?.map((n) => fmt(n)).join(' · ') || '—') +
          '</small>'
        : '已收盘日线数据不足。'
    } catch {
      if (!destroyed && feedMode !== 'live') {
        reason = '快照获取失败，保留上次报价'
        display()
      }
    } finally {
      quoteBusy = false
    }
  }
  let source,
    base,
    snapshot,
    lastTrade,
    book,
    session,
    minutes = [],
    feedMode = 'connecting',
    messageAt = 0,
    watchdog,
    renderTimer,
    reason = '',
    lastStats = 0
  const sessionNames = {
    closed: '休市',
    regular: '盘中',
    'pre-market': '盘前',
    'after-hours': '盘后',
  }
  function display() {
    const live = feedMode === 'live'
    const trade =
      lastTrade &&
      (!snapshot?.quoteTimestamp ||
        Date.parse(lastTrade.t) >= Date.parse(snapshot.quoteTimestamp))
        ? lastTrade
        : null
    const price = trade?.price ?? snapshot?.price
    const priceAt = trade?.t ?? snapshot?.quoteTimestamp
    const change =
      snapshot?.prevClose && price != null
        ? 100 * (price / snapshot.prevClose - 1)
        : null
    const quote =
      live && book ? book : { bid: snapshot?.bidPrice, ask: snapshot?.askPrice }
    const usd = (v) => (v > 0 ? '$' + fmt(v, v < 1 ? 4 : 2) : '—')
    const stamp = (t) =>
      t ? time(t).slice(5, 10) + ' ' + clock(t) + ' PT' : '—'
    const tag = live
      ? 'IEX · 实时'
      : feedMode === 'connecting'
        ? 'IEX · 连接中'
        : 'REST 备用 · 30 秒'
    const elQuote = el('.quoteInfo')
    elQuote.dataset.mode = feedMode
    elQuote.innerHTML =
      '<div class="row"><strong>' +
      usd(price) +
      '</strong>' +
      (change == null
        ? ''
        : '<b style="color:' +
          (change >= 0 ? up : down) +
          '">' +
          (change >= 0 ? '+' : '') +
          fmt(change) +
          '%</b>') +
      '<small>' +
      esc(sessionNames[session] || '') +
      '</small><span class="feedMode">' +
      tag +
      '</span></div>' +
      '<div class="book"><span>买一 <b>' +
      usd(quote.bid) +
      '</b></span><span>卖一 <b>' +
      usd(quote.ask) +
      '</b></span></div>' +
      '<small>' +
      (trade ? '成交 ' : '快照 ') +
      stamp(priceAt) +
      (live && book ? '　报价 ' + clock(book.t) + ' PT' : '') +
      (feedMode === 'rest' && reason ? ' · ' + esc(reason) : '') +
      (live || snapshot ? '' : ' · 暂无快照') +
      '</small>'
  }
  function merge() {
    if (!base || !minutes.length || destroyed || feedMode !== 'live') return
    const next = liveRows(base, minutes)
    const same =
      series?.bars.length === next.length &&
      series.bars.at(-1).t === next.at(-1).t
    if (!same || series === base) {
      series = { ...base, bars: next }
      paint()
      lastStats = Date.now()
    } else {
      const refreshIndicators = Date.now() - lastStats >= 500
      for (let i = base.bars.length - 1; i < next.length; i++) {
        const { o, h, l, c, v } = next[i]
        Object.assign(
          series.bars[i],
          refreshIndicators ? next[i] : { o, h, l, c, v },
        )
      }
      if (refreshIndicators) lastStats = Date.now()
      destroyPlot?.redraw?.()
    }
  }
  function scheduleRender() {
    if (renderTimer) return
    renderTimer = setTimeout(() => {
      renderTimer = null
      const previous = lastStats
      merge()
      const wait = Math.max(0, 500 - (Date.now() - lastStats))
      if (previous===lastStats && feedMode === 'live' && base)
        renderTimer = setTimeout(() => {
          renderTimer = null
          merge()
        }, wait)
    }, 250)
  }
  function refresh() {
    clearTimeout(timer)
    if (destroyed || document.hidden || !root.isConnected) return
    quote()
    loadBars()
    // Reconcile after the provider closes each minute, even when the UI interval is longer.
    const delay =
      feedMode === 'live' ? 60000 - ((Date.now() + 55000) % 60000) : 30000
    timer = setTimeout(refresh, delay)
  }
  function fallback(message) {
    if (destroyed || document.hidden) return
    const switched = feedMode !== 'rest'
    feedMode = 'rest'
    reason = message
    display()
    if (switched) {
      book = null
      refresh()
    }
  }
  function open() {
    if (destroyed || document.hidden || !root.isConnected) return
    if (!window.EventSource) {
      fallback('浏览器不支持推送')
      return
    }
    const es = (source = new EventSource(
      '/prices?symbol=' + encodeURIComponent(symbol),
    ))
    messageAt = Date.now()
    es.onmessage = (e) => {
      if (es !== source) return
      messageAt = Date.now()
      const msg = JSON.parse(e.data)
      if (msg.mode === 'rest') {
        fallback(msg.reason || '等待重连')
        return
      }
      if (msg.mode !== 'live') return
      const switchBack = feedMode === 'rest',
        first = feedMode !== 'live'
      feedMode = 'live'
      reason = ''
      if (
        msg.trade &&
        (!lastTrade || Date.parse(msg.trade.t) >= Date.parse(lastTrade.t))
      )
        lastTrade = msg.trade
      if (msg.quote && (!book || Date.parse(msg.quote.t) >= Date.parse(book.t)))
        book = msg.quote
      if (msg.session) session = msg.session
      if (msg.minutes) {
        minutes = msg.minutes
        scheduleRender()
      }
      display()
      if (first) {
        if (switchBack) refresh()
        else {
          clearTimeout(timer)
          timer = setTimeout(refresh, 60000 - ((Date.now() + 55000) % 60000))
        }
      }
    }
    es.onerror = () => {
      if (es === source) fallback('本地推送中断')
    }
  }
  function suspend() {
    source?.close()
    source = null
    clearTimeout(timer)
    clearTimeout(renderTimer)
    renderTimer = null
    clearInterval(watchdog)
  }
  function visibility() {
    suspend()
    if (document.hidden || destroyed) return
    book = null
    minutes = []
    feedMode = 'connecting'
    reason = ''
    display()
    refresh()
    open()
    watchdog = setInterval(() => {
      if (Date.now() - messageAt > 25000) {
        fallback('等待推送超时')
        source?.close()
        open()
      }
    }, 5000)
  }
  function changeRange() {
    set('period', period)
    set('interval', interval)
    controlsUI()
    loadBars(true)
  }
  root.onchange = (e) => {
    if (e.target.matches('.chartRange select')) {
      interval = e.target.value
      if (!allowed(period, interval)) period = compatible(interval)
      changeRange()
    }
  }
  root.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const d = b.dataset
    if ('refresh' in d) return refresh()
    if (d.range) {
      if (period === d.range) return
      period = d.range
      if (!allowed(period, interval)) interval = ranges[period][1]
      return changeRange()
    }
    if (d.overlay) {
      if (overlays.has(d.overlay)) overlays.delete(d.overlay)
      else overlays.add(d.overlay)
      set('overlays', [...overlays].join(','))
    } else if (d.mode) {
      mode = d.mode
      set('mode', mode)
    } else return
    controlsUI()
    paint()
  }
  controlsUI()
  paint()
  el('.chartStatus').textContent = '加载行情中…'
  document.addEventListener('visibilitychange', visibility)
  visibility()
  return {
    destroy() {
      destroyed = true
      suspend()
      destroyPlot?.()
      document.removeEventListener('visibilitychange', visibility)
      root.onclick = root.onchange = null
    },
  }
}
