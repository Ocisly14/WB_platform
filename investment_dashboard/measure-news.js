import { loadConfig } from './finance.js'
import { history, connectNews } from './news-source.js'
import { writeFileSync, appendFileSync } from 'node:fs'
import { pacific } from './alerts.js'
loadConfig()
const end = Date.now(),
  start = pacific('2026-12-06', '00:00')
const slim = (m) => ({
  id: m.id,
  c: m.created_at,
  u: m.updated_at,
  source: m.source,
})
const save = (name, o) =>
  appendFileSync('data/' + name + '.jsonl', JSON.stringify(o) + '\n')
const socket = connectNews({
  onState: (status) => save('news-live', { status, t: Date.now() }),
  onStory: (m) => save('news-live', { ...slim(m), t: Date.now() }),
  onClose: () => save('news-live', { status: 'closed', t: Date.now() }),
})
setTimeout(() => socket.close(), 240000).unref()
const file = 'data/news-measure.jsonl'
writeFileSync(file, '')
let total = 0
try {
  const info = await history(
    start,
    end,
    (rows, pages) => {
      total += rows.length
      if (pages === 1 || pages % 30 === 0)
        console.log('pages', pages, 'items', total, rows.at(-1)?.created_at)
      appendFileSync(
        file,
        rows.map((m) => JSON.stringify(slim(m)) + '\n').join(''),
      )
    },
    900,
  )
  console.log({ start, end, total, ...info })
  writeFileSync(
    'data/news-measure-meta.json',
    JSON.stringify({ start, end, total, ...info }),
  )
} catch (e) {
  console.log(e.message)
}
