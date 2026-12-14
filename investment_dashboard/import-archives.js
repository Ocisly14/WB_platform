import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { archives, attach, saveCalendar } from './library.js'
const db = new DatabaseSync(process.env.DB || 'data/dashboard.sqlite')
const store = {
  uid: randomUUID,
  list: (kind) =>
    db
      .prepare('select value from records where kind=? order by rowid desc')
      .all(kind)
      .map((x) => JSON.parse(x.value)),
  put(kind, obj) {
    db.prepare(
      'insert into records values (?,?,?) on conflict(id) do update set value=excluded.value',
    ).run(kind, obj.id, JSON.stringify(obj))
    return obj
  },
}
db.exec('BEGIN IMMEDIATE')
try {
  const old = store.list('report')
  for (const meta of JSON.parse(readFileSync('data/enrichment.json')).reports) {
    const r = old.find((x) => x.id === meta.id)
    if (!r) throw Error('未知报告')
    if (!r.category) attach(store, r, meta)
  }
  for (const item of [
    {
      title: '美光 MU · 2027 财年第一季度财报电话会',
      date: '2026-12-17',
      time: '13:30',
      url: 'https://investors.micron.com/events-and-presentations/event-details/2026/Microns-First-Quarter-2027-Financial-Call/default.aspx',
      detail: '公司投资者关系日程为美东时间 16:30。关注存储需求与业绩指引。',
      subjects: ['MU'],
    },
    {
      title: '美联储 FOMC 议息会议',
      date: '2027-01-26',
      endDate: '2027-01-27',
      url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
      detail: '美联储公布的两天会议计划，日程以官方最新确认为准。',
    },
  ])
    if (!store.list('calendar').some((e) => e.url === item.url))
      saveCalendar(store, item)
  console.log(
    '档案数',
    archives(store.list('report'), []).length,
    '日程',
    store.list('calendar').map((e) => e.title),
  )
  db.exec('COMMIT')
} catch (e) {
  db.exec('ROLLBACK')
  throw e
}
