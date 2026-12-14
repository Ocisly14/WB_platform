// One-time enrichment. Keep original report text and IDs; review staging data before import.
import { ask } from './codex.js'
import { archiveRules, obj, arr, str, metadata } from './library.js'
import { DatabaseSync } from 'node:sqlite'
import { writeFileSync } from 'node:fs'
const db = new DatabaseSync('data/dashboard.sqlite', { readOnly: true })
const reports = db
  .prepare("SELECT value FROM records WHERE kind='report'")
  .all()
  .map((x) => JSON.parse(x.value))
  .filter((r) => !r.category)
if (reports.length) {
  const result = await ask({
    signal: AbortSignal.timeout(180000),
    schema: obj({ reports: arr(obj({ id: str, ...metadata })) }),
    prompt:
      archiveRules +
      '\n仅整理下列已发表报告，每个 id 对应一个结果。不要联网或增加其他事实。不同报告对同一对象用相同命名。仅收录报告明确写出的日程。' +
      JSON.stringify(reports),
  })
  const data = JSON.parse(result.text)
  writeFileSync('data/enrichment.json', JSON.stringify(data, null, 2))
  console.log(
    data.reports.map((r) => [
      r.category,
      r.profiles.map((p) => p.subject),
      r.calendar.map((e) => e.title),
    ]),
  )
}
