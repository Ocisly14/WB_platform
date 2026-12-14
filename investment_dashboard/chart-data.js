import { indicatorSeed } from './public/live-bars.js'
import {
  fetchBars,
  resolveFeed,
} from '../financial_agent/src/data/stock/alpacaClient.ts'
import { etDateString } from '../financial_agent/src/data/stock/marketHours.ts'
import {
  sma,
  ema,
  rsi,
  macd,
  bollinger,
} from '../financial_agent/mcp_tools/technical/indicators.ts'
import { allowed } from './public/timeframes.js'

const day = 86400000
const warmDays = {
  '1Min': 6,
  '5Min': 12,
  '15Min': 24,
  '30Min': 40,
  '1Hour': 80,
  '1Day': 420,
  '1Week': 1650,
  '1Month': 6600,
}
function fromMonth(date, months) {
  const d = new Date(date + 'T00:00:00Z'),
    n = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - months + 1)
  d.setUTCDate(0)
  d.setUTCDate(Math.min(n, d.getUTCDate()))
  return d.toISOString().slice(0, 10)
}
export function chartSeries(raw, period, interval, today) {
  if (!allowed(period, interval)) throw Error('无效行情周期')
  const daily = interval === '1Day'
  const intraday = interval.endsWith('Min') || interval === '1Hour'
  const bars = raw
    .filter(
      (b) =>
        Number.isFinite(Date.parse(b.t)) &&
        [b.o, b.h, b.l, b.c, b.v].every(Number.isFinite),
    )
    .map((b) => ({
      ...b,
      date:
        daily || b.t.length === 10
          ? b.t.slice(0, 10)
          : etDateString(new Date(b.t)),
    }))
  const dates = [...new Set(bars.map((b) => b.date))]
  const first = period.endsWith('D')
    ? dates.at(-parseInt(period)) || dates[0]
    : fromMonth(today, parseInt(period) * (period.endsWith('Y') ? 12 : 1))
  const start = bars.findIndex((b) => b.date >= first)
  if (start < 0) throw Error('所选区间无数据')
  const closes = bars.map((b) => b.c)
  const m = macd(closes),
    bands = bollinger(closes)
  const series = {
    ma20: sma(closes, 20),
    ma50: sma(closes, 50),
    ma200: sma(closes, 200),
    ema20: ema(closes, 20),
    upper: bands.upper,
    middle: bands.middle,
    lower: bands.lower,
    rsi: rsi(closes),
    ...m,
  }
  // The indicator library drops the warm-up prefix for each series independently.
  const visible = bars.slice(start).map(({ date, t, o, h, l, c, v }, i) => {
    const row = { t: intraday ? t : date, o, h, l, c, v }
    for (const [key, values] of Object.entries(series)) {
      const n = values[i + start + values.length - bars.length]
      row[key] = Number.isFinite(n) ? Number(n.toFixed(6)) : null
    }
    return row
  })
  return {
    bars: visible,
    period,
    interval,
    intraday,
    seed: indicatorSeed(closes.slice(0, -1)),
  }
}
export async function priceChart(
  symbol,
  period,
  interval,
  now = new Date(),
  load = fetchBars,
) {
  if (!allowed(period, interval)) throw Error('无效行情周期')
  const today = etDateString(now)
  const from = period.endsWith('D')
    ? Date.parse(today) - 14 * day
    : Date.parse(
        fromMonth(today, parseInt(period) * (period.endsWith('Y') ? 12 : 1)),
      )
  const start = new Date(from - warmDays[interval] * day)
    .toISOString()
    .slice(0, 10)
  const data = await load(symbol, interval, start, now.toISOString())
  return {
    symbol,
    feed: resolveFeed(),
    liveFrom: Math.floor(now.getTime() / 60000) * 60000,
    ...chartSeries(data, period, interval, today),
  }
}
