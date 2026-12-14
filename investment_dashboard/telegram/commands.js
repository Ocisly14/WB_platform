import { normalizeEvent, types } from '../library.js'
export const commands = [
  ['brief', '最新小时简报'],
  ['reports', '浏览与下载报告'],
  ['news', '重点情报和快讯'],
  ['research', '启动深研，后接问题'],
  ['jobs', '查看研究进度'],
  ['watchlist', '管理关注领域'],
  ['calendar', '未来日程'],
  ['discover', '推荐关注'],
  ['thesis', '投资观点'],
  ['market', '市场概览'],
  ['settings', '查看研究及推送设置'],
  ['new', '开始新对话'],
  ['stop', '停止当前回答'],
  ['help', '帮助'],
].map(([command, description]) => ({ command, description }))
export const help =
  'Meridian · 私人投资研究\n直接发送问题，或回复一条简报继续追问。修改设置需点确认。\n\n' +
  commands.map((c) => '/' + c.command + '  ' + c.description).join('\n')
export function reportFile(r) {
  return [
    '# ' + r.title,
    r.summary,
    r.body,
    '## 来源',
    ...r.sources.map((s) => '- [' + s.title + '](' + s.url + ')'),
  ].join('\n\n')
}
export function extractActions(text) {
  const actions = []
  const plain = text.replace(/```action\s*\n([\s\S]*?)```/gi, (_, json) => {
    try {
      actions.push(JSON.parse(json))
    } catch {}
    return ''
  })
  return { plain: plain.trim(), actions: actions.slice(0, 6) }
}
// Rebuild approved payloads. A model response must never select an arbitrary local API.
export function proposal(raw, store) {
  if (!raw || typeof raw !== 'object') return
  const { op, id, category, subject, paused, enabled } = raw
  const text = typeof raw.text === 'string' ? raw.text.trim() : ''
  const route = types.includes(category)
    ? { category, subject: String(subject || text).trim() }
    : {}
  if (op === 'run' && text)
    return {
      label:
        '启动深度研究' +
        (route.category ? ' · ' + category + ' ' + route.subject : ''),
      detail: text,
      data: { op, text, ...route },
    }
  if (op === 'hourly' && typeof enabled === 'boolean')
    return {
      label: enabled ? '开启每小时报告' : '关闭每小时报告',
      detail: enabled
        ? '按洛杉矶时间整点运行。'
        : '当前和排队的小时简报将停止。',
      data: { op, enabled },
    }
  if (op === 'pause' && typeof paused === 'boolean')
    return {
      label: paused ? '暂停自动研究' : '恢复自动研究',
      detail: paused
        ? '中止正在执行的自动研究，不影响手动研究。'
        : '继续处理排队的自动研究。',
      data: { op, paused },
    }
  if (op === 'calendar') {
    const event = normalizeEvent(raw)
    return {
      label: '添加日程 · ' + event.title,
      detail: [
        event.date,
        event.endDate === event.date ? '' : event.endDate,
        event.time,
        'PT',
        event.detail,
        event.subjects.join('、'),
        event.url,
      ]
        .filter(Boolean)
        .join(' '),
      data: { op, ...event },
    }
  }
  if (op === 'decide' && ['已关注', '观察中', '已忽略'].includes(raw.status)) {
    const n = store
      .list('notification')
      .find(
        (x) =>
          x.id === id &&
          x.kind === '推荐' &&
          ['待审', '观察中'].includes(x.status),
      )
    if (n)
      return {
        label: '处理推荐 · ' + n.subject,
        detail: raw.status === '已关注' ? '加入正式关注' : raw.status,
        data: { op, id, status: raw.status },
      }
  }
  if (op !== 'interest' && op !== 'forget') return
  const existing = store.list('interest').find((i) => i.id === id)
  if (id && !existing) return
  if (op === 'forget')
    return existing
      ? { label: '移除关注', detail: existing.text, data: { op, id } }
      : undefined
  if (!text) return
  if (!id && store.list('interest').some((i) => i.text === text)) return
  const next = {
    op,
    id: existing?.id,
    text,
    priority: ['常规关注', '重点关注'].includes(raw.priority)
      ? raw.priority
      : existing?.priority || '常规关注',
    paused: typeof paused === 'boolean' ? paused : !!existing?.paused,
    ...(existing?.manual && !route.category
      ? { category: existing.category, subject: existing.subject }
      : route),
  }
  return {
    label: existing ? '修改关注' : '新增关注',
    detail: [
      next.priority,
      next.paused ? '暂停' : '启用',
      next.category || '自动分类',
      next.subject,
      text,
    ]
      .filter(Boolean)
      .join(' · '),
    data: next,
    previous: existing,
  }
}
