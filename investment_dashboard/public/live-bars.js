// The REST snapshot provides the closed minutes. Rebuild from that immutable base
// on every tick: minute volumes are cumulative, never extra deltas.
const mean = (a) => a.reduce((a, b) => a + b, 0) / a.length
const advance = (prev, value, n) => prev + ((value - prev) * 2) / (n + 1)
export function indicatorSeed(closes) {
  const s = { tail: closes.slice(-199), count: closes.length }
  for (const n of [12, 20, 26]) {
    if (closes.length < n) continue
    s[n] = closes
      .slice(n)
      .reduce((v, c) => advance(v, c, n), mean(closes.slice(0, n)))
  }
  let fast,
    slow,
    signal,
    sum = 0,
    gain = 0,
    loss = 0
  for (let i = 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1],
      g = Math.max(delta, 0),
      l = Math.max(-delta, 0)
    gain = i <= 14 ? gain + g / 14 : (13 * gain + g) / 14
    loss = i <= 14 ? loss + l / 14 : (13 * loss + l) / 14
    if (i === 11) fast = mean(closes.slice(0, 12))
    else if (i > 11) fast = advance(fast, closes[i], 12)
    if (i === 25) slow = mean(closes.slice(0, 26))
    else if (i > 25) slow = advance(slow, closes[i], 26)
    if (i >= 25 && i <= 33) sum += fast - slow
    if (i === 33) signal = sum / 9
    if (i > 33) signal = advance(signal, fast - slow, 9)
  }
  return { ...s, gain, loss, signal, sum }
}
function step(state, row) {
  const { c } = row,
    tail = state.tail.slice(),
    count = state.count + 1,
    delta = c - tail.at(-1)
  tail.push(c)
  for (const n of [12, 20, 26]) {
    if (count === n) state[n] = mean(tail.slice(-n))
    if (count > n) state[n] = advance(state[n], c, n)
  }
  for (const n of [20, 50, 200])
    row['ma' + n] = count < n ? null : mean(tail.slice(-n))
  row.ema20 = state[20] ?? null
  row.middle = row.ma20
  row.lower = row.upper = null
  if (count >= 20) {
    const dev = Math.sqrt(
      mean(tail.slice(-20).map((x) => (x - row.middle) ** 2)),
    )
    row.lower = row.middle - 2 * dev
    row.upper = row.middle + 2 * dev
  }
  if (count > 1) {
    state.gain =
      (count <= 15 ? state.gain * 14 : state.gain * 13) / 14 +
      Math.max(delta, 0) / 14
    state.loss =
      (count <= 15 ? state.loss * 14 : state.loss * 13) / 14 +
      Math.max(-delta, 0) / 14
  }
  row.rsi =
    count < 15
      ? null
      : state.loss === 0
        ? 100
        : 100 - 100 / (1 + state.gain / state.loss)
  row.macd = count < 26 ? null : state[12] - state[26]
  if (count >= 26 && count <= 34) state.sum += row.macd
  if (count === 34) state.signal = state.sum / 9
  if (count > 34) state.signal = advance(state.signal, row.macd, 9)
  row.signal = state.signal ?? null
  row.histogram = row.signal == null ? null : row.macd - row.signal
  state.tail = tail.slice(-199)
  state.count = count
}
export function liveRows(base, minutes) {
  if (!base?.seed || !minutes?.length || base.feed !== 'iex') return base?.bars
  const { interval } = base
  const tail = [{ ...base.bars.at(-1) }]
  const size = interval === '1Hour' ? 3600000 : parseInt(interval) * 60000
  for (const m of minutes
    .filter((m) => m.start >= base.liveFrom)
    .sort((a, b) => a.start - b.start)) {
    const t = base.intraday
      ? new Date(Math.floor(m.start / size) * size)
          .toISOString()
          .replace('.000Z', 'Z')
      : interval === '1Day'
        ? m.date
        : interval === '1Week'
          ? m.week
          : m.month
    const current = tail.at(-1)
    if (Date.parse(t) < Date.parse(current.t)) continue
    if (Date.parse(t) > Date.parse(current.t))
      tail.push({ t, o: m.o, h: m.h, l: m.l, c: m.c, v: m.v })
    else {
      current.h = Math.max(m.h, current.h)
      current.l = Math.min(m.l, current.l)
      current.c = m.c
      current.v += m.v
    }
  }
  const seed = { ...base.seed }
  for (const row of tail) step(seed, row)
  return [...base.bars.slice(0, -1), ...tail]
}
