import { readFileSync, writeFileSync } from 'node:fs'
import { pacific } from './alerts.js'
const read = (name) =>
  readFileSync('data/' + name + '.jsonl', 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
const input = read('news-measure')
const end = pacific('2026-12-13', '00:00')
const start = pacific('2026-12-06', '00:00')
const rows = [...new Map(input.map((x) => [x.id, x])).values()].filter(
  (x) => Date.parse(x.c) >= start && Date.parse(x.c) < end,
)
const daily = [],
  hours = Array(24).fill(0),
  sources = {},
  buckets = Array(10080).fill(0)
for (const x of rows) {
  const minute = Math.floor((Date.parse(x.c) - start) / 60000)
  buckets[minute]++
  sources[x.source] = (sources[x.source] || 0) + 1
  if (minute >= 1440 && minute < 8640) hours[Math.floor(minute / 60) % 24]++
}
const total = (a) => a.reduce((s, x) => s + x, 0)
function stats(arr) {
  const sorted = [...arr].sort((a, b) => a - b)
  return {
    n: total(arr),
    minutes: arr.length,
    perMin: +(total(arr) / arr.length).toFixed(3),
    p95: sorted[Math.floor(arr.length * 0.95)],
    max: sorted.at(-1),
    activeMin: arr.filter((x) => x).length,
  }
}
for (let i = 0; i < 7; i++)
  daily.push(total(buckets.slice(i * 1440, (i + 1) * 1440)))
const session = (a, b) =>
  stats(
    buckets.filter(
      (_, i) => i >= 1440 && i < 8640 && i % 1440 >= a && i % 1440 < b,
    ),
  )
const peak = buckets.indexOf(Math.max(...buckets))
const summary = {
  start: '2026-12-06',
  end: '2026-12-12',
  n: rows.length,
  updated: rows.filter((x) => x.u !== x.c).length,
  sources,
  daily,
  hours,
  workday: session(0, 1440),
  premarket: session(60, 390),
  regular: session(390, 780),
  after: session(780, 1020),
  other: stats(
    buckets.filter(
      (_, i) => i >= 1440 && i < 8640 && (i % 1440 < 60 || i % 1440 >= 1020),
    ),
  ),
  weekend: stats([...buckets.slice(0, 1440), ...buckets.slice(8640)]),
  peakPT: new Date(start + peak * 60000).toLocaleString('sv-SE', {
    timeZone: 'America/Los_Angeles',
  }),
  peak: buckets[peak],
}
console.log(summary)
if (process.argv.includes('--save')) {
  const meta = JSON.parse(readFileSync('data/news-measure-meta.json'))
  if (
    !meta.complete ||
    meta.start !== start ||
    meta.end < end ||
    meta.total !== input.length
  )
    throw Error('样本未完整')
  writeFileSync('data/news-density.json', JSON.stringify(summary))
}
