import { mountStock } from './stock-view.js'
import {
  catalog,
  code,
  markets,
  marketOf,
  listing,
  fullName,
  stockName,
  newsName,
  permitted,
} from './stocks.js'
let stocks = catalog()
const stock = (s) => stockName(s, stocks)
const subjectName = (p) =>
  p.category === '个股' ? stock(p.subject) : p.subject
const symbolPattern =
  /(?<![A-Za-z0-9_.-])(?:[0-9]{4,6}\.[A-Z]{1,3}|[A-Z]{2,6}(?:[.-][A-Z]{1,3})?)(?![A-Za-z0-9_]|\.[A-Za-z])/g
function headline(text) {
  return String(text ?? '').replace(symbolPattern, (m, i, s) => {
    const item = stocks.get(code(m))
    if (!item || s.slice(i + m.length).startsWith(' · ' + item.market)) return m
    return fullName(item)
  })
}
function identities(text, extra = []) {
  const names = new Set(extra.filter(Boolean))
  for (const m of String(text).match(symbolPattern) || []) {
    const found = stocks.get(code(m))
    if (found) names.add(fullName(found))
  }
  return [...names].join('　/　')
}
function stockLine(text, extra) {
  const names = identities(text, extra)
  return names ? '<div class="stockLine">' + esc(names) + '</div>' : ''
}
const reportNames = (r) =>
  identities(
    [r.title, r.summary, r.body].join(' '),
    [
      ...(r.securities || []).map((s) => ({
        category: '个股',
        subject: s.symbol,
      })),
      ...(r.profiles || []),
      ...(r.recommendations || []),
      ...(r.subject ? [r] : []),
    ]
      .filter((p) => p.category === '个股')
      .map(subjectName),
  )
const noticeName = (n) =>
  n.category === '个股' && n.subject ? subjectName(n) : headline(n.title)
function marketSettings() {
  const selected = marketOf(state)
  const choices = markets
    .map(
      (m) =>
        '<button type="button" data-act="marketChoice" data-id="' +
        m +
        '" aria-pressed="' +
        selected.includes(m) +
        '">' +
        (selected.includes(m) ? icon('check') : '') +
        m +
        '</button>',
    )
    .join('')
  return (
    '<div class="card notice-config" id="marketSettings"><h3>市场偏好</h3><p>可多选，点击即保存。再次点击可取消，选择「全球」或取消全部可恢复全球范围。仅限制新个股推荐和自主选股，保留已有关注和跨市场消息。</p><div class="markets">' +
    choices +
    '</div></div>'
  )
}
function newsPreferences() {
  const p = state.newsPreferences || {}
  return (
    '<div class="card notice-config"><h3>实时快讯 · Luna Low</h3>' +
    [
      ['newsEnabled', '接收 Alpaca 新闻', p.enabled],
      ['newsDecision', '使用 Codex 额度批量判断', p.decision],
      ['newsAuto', '重大快讯自动启动深研', p.auto],
    ]
      .map(
        ([id, text, on]) =>
          '<label><input type="checkbox" id="' +
          id +
          '" ' +
          (on ? 'checked' : '') +
          '> ' +
          text +
          '</label>',
      )
      .join('') +
    '<label>每日判断批次上限 <input type="number" id="batchLimit" min="1" max="20000" value="' +
    (p.maxCalls || 3000) +
    '"></label><p>每 60 秒或满 15 条触发。75 分起提醒，90 分起可启动深研，每天最多 3 次。夜间只判断。</p><div class="row">' +
    btn('saveNews', 'check', '保存快讯设置', '', 'primary') +
    btn('page', 'newspaper', '查看快讯', 'news') +
    '</div></div>'
  )
}
function stockSettings() {
  return (
    '<details class="card notice-config"><summary>补充或更正个股名称</summary><p>输入交易代码，可修改本机显示名和所属市场。非美股请保留交易所后缀。</p><form id="stockForm"><label>股票代码<input required maxlength="20" name="symbol" placeholder="6857.T"></label><label>中文名称<input required maxlength="100" name="zh" placeholder="爱德万"></label><label>英文名称<input required maxlength="100" name="en" placeholder="Advantest"></label><label>所属市场<select name="market">' +
    [...markets.slice(1), '其他市场']
      .map((x) => '<option>' + x + '</option>')
      .join('') +
    '</select></label><button class="primary">保存个股资料</button></form></details>'
  )
}
document.addEventListener('change', (e) => {
  if (e.target.closest('#stockForm') && e.target.name === 'symbol') {
    const form = e.target.form.elements
    const item = stocks.get(code(e.target.value))
    form.zh.value = item?.zh || ''
    form.en.value = item?.en || ''
    form.market.value = item?.market || '美股'
  }
})
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'stockForm') return
  e.preventDefault()
  try {
    await call('saveStock', Object.fromEntries(new FormData(e.target)))
    await refresh()
    toast('个股资料已保存')
  } catch (err) {
    toast(err.message)
  }
})
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
const md = window.markdownit({ breaks: true, linkify: true })
md.disable('image')
md.validateLink = (url) => /^https?:\/\//i.test(url)
md.renderer.rules.link_open = (tokens, i) =>
  '<a target="_blank" rel="noopener noreferrer" href="' +
  esc(tokens[i].attrGet('href')) +
  '">'
const icon = (n) => '<i data-lucide="' + n + '"></i>'
const btn = (a, i, label = '', id = '', cls = '') =>
  '<button class="' +
  cls +
  '" data-act="' +
  a +
  '" data-id="' +
  esc(id) +
  '" title="' +
  esc(
    label ||
      {
        history: '历史对话',
        new: '新建对话',
        expand: '切换全屏',
        close: '关闭对话',
        rename: '重命名',
        delete: '删除对话',
        menu: '菜单',
      }[a] ||
      a,
  ) +
  '">' +
  (i ? icon(i) : '') +
  esc(label) +
  '</button>'
const pages = {
  home: ['概览', 'layout-dashboard'],
  inbox: ['通知中心', 'bell'],
  discover: ['推荐发现', 'telescope'],
  finance: ['金融数据', 'chart-candlestick'],
  reports: ['研究报告', 'files'],
  news: ['实时快讯', 'newspaper'],
  events: ['重要情报', 'radio'],
  jobs: ['研究任务', 'list-checks'],
  interests: ['关注列表', 'layers'],
  archive: ['研究档案', 'folders'],
  calendar: ['日历', 'calendar-days'],
  thesis: ['观点追踪', 'git-branch'],
  chat: ['对话', 'messages-square'],
  telegram: ['Telegram', 'send'],
  settings: ['常规', 'settings'],
  market: ['市场偏好', 'globe'],
  automation: ['研究设置', 'sliders-horizontal'],
  notifications: ['消息通知', 'bell'],
  watching: ['观察名单', 'eye'],
  agenda: ['近期事件', 'list'],
}
const date = (t) =>
  new Date(t).toLocaleString('zh-CN', {
    timeZone: 'America/Los_Angeles',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
let state,
  chatId = localStorage.chatId || '',
  page = Object.hasOwn(pages, location.hash.slice(1))
    ? location.hash.slice(1)
    : 'home',
  ref = '',
  files = [],
  panel = innerWidth > 1040,
  last = '',
  view = '',
  sending = false,
  seq = 0
const article = $('article'),
  input = $('#input'),
  history = $('#history'),
  dialog = $('dialog')
const sections = {
  home: ['概览', 'layout-dashboard', ['home']],
  intelligence: ['市场情报', 'radio', ['events', 'news', 'inbox']],
  research: ['研究中心', 'book-open', ['reports', 'archive', 'thesis', 'jobs']],
  following: ['我的关注', 'layers', ['interests', 'discover', 'watching']],
  finance: ['金融数据', 'chart-candlestick', ['finance']],
  calendar: ['事件日历', 'calendar-days', ['calendar', 'agenda']],
  settings: [
    '偏好设置',
    'settings-2',
    ['settings', 'market', 'automation', 'notifications', 'telegram'],
  ],
}
const groupOf = (route) =>
  Object.keys(sections).find((k) => sections[k][2].includes(route))
const remember = (key) => localStorage.getItem('meridian.' + key)
const saveChoice = (key, value) =>
  localStorage.setItem('meridian.' + key, value)
const rememberedPage = (k) =>
  sections[k][2].includes(remember(k)) ? remember(k) : sections[k][2][0]
let collapsed = remember('compact') === 'true',
  previousPage = '',
  beforeChat = 'home',
  interestTab = '',
  reportQuery = '',
  levelTab = '',
  eventScope = '',
  eventInterest = ''
const tabs = document.createElement('div')
tabs.id = 'subnav'
$('header').after(tabs)
const veil = document.createElement('button')
veil.id = 'veil'
veil.setAttribute('aria-label', '关闭菜单')
veil.dataset.act = 'menu'
$('nav').after(veil)
function sidebar() {
  const group = groupOf(page)
  const taskCount = state.jobs.filter((j) =>
    ['研究中', '排队中'].includes(j.status),
  ).length
  const counts = {
    intelligence: countFor('inbox'),
    following: countFor('discover'),
    research: taskCount,
  }
  const navItem = ([k, [name, glyph]]) => {
    const count = counts[k]
    return (
      '<button data-act="group" data-id="' +
      k +
      '" title="' +
      name +
      '" aria-label="' +
      name +
      '" ' +
      (group === k ? 'class="selected" aria-current="page"' : '') +
      '>' +
      icon(glyph) +
      '<span>' +
      name +
      '</span>' +
      (count ? '<span class="counter">' + count + '</span>' : '') +
      '</button>'
    )
  }
  $('nav').innerHTML =
    '<div class="brand">' +
    icon('orbit') +
    '<span>Meridian</span>' +
    btn('menu', 'x', '', '', 'navClose').replace(
      'title="菜单"',
      'title="关闭菜单"',
    ) +
    '</div>' +
    '<div class="navMain">' +
    Object.entries(sections).slice(0, -1).map(navItem).join('') +
    '</div><div class="navEnd">' +
    navItem(['settings', sections.settings]) +
    '<div class="connection" title="' +
    esc(state.connection) +
    '"><i class="' +
    (state.connection.includes('已登录') ? 'online' : '') +
    '"></i><span>Codex · ' +
    esc(state.connection.replace('ChatGPT ', '')) +
    '</span></div></div>'
  document.documentElement.classList.toggle('compact', collapsed)
  $('header').innerHTML =
    btn('menu', 'menu') +
    btn(
      'collapse',
      collapsed ? 'panel-left-open' : 'panel-left-close',
      '',
      '',
      'compactToggle',
    ).replace(
      'title="collapse"',
      'title="' + (collapsed ? '展开导航' : '折叠导航') + '"',
    ) +
    '<b>' +
    esc(sections[group]?.[0] || 'Codex') +
    '</b>' +
    '<button class="searchTrigger" data-act="globalSearch" title="全局搜索">' +
    icon('search') +
    '<span>搜索公司、报告或功能</span><kbd>⌘ K</kbd></button>' +
    btn('page', 'bell', '', 'inbox', 'notice-bell')
      .replace('title="page"', 'title="通知中心"')
      .replace('</button>', badge('inbox') + '</button>') +
    '<button class="codexToggle" data-act="panel" aria-expanded="' +
    panel +
    '" title="' +
    (panel ? '收起对话' : '打开对话') +
    ' · ⌘ J">' +
    icon('messages-square') +
    '<span>Codex</span></button>'
  const routes = sections[group]?.[2] || []
  if (group && page !== previousPage) saveChoice(group, page)
  if (previousPage !== page) {
    if (page === 'chat' && previousPage) beforeChat = previousPage
    $('section').scrollTop = 0
    $('nav').classList.remove('open')
    previousPage = page
  }
  tabs.hidden = routes.length < 2
  tabs.innerHTML = routes
    .map((id) =>
      btn('page', '', pages[id][0], id, id === page ? 'current' : '')
        .replace('</button>', badge(id) + '</button>')
        .replace(
          'title=',
          (id === page ? 'aria-current="page" ' : '') + 'title=',
        ),
    )
    .join('')
  if (!tabs.hidden) {
    const current = tabs.querySelector('.current')
    if (
      current.offsetLeft < tabs.scrollLeft ||
      current.offsetLeft + current.offsetWidth >
        tabs.clientWidth + tabs.scrollLeft
    )
      tabs.scrollLeft = Math.max(0, current.offsetLeft - 16)
  }
}
function navigate(id) {
  if (!Object.hasOwn(pages, id)) return
  if (innerWidth <= 1040) panel = false
  page = id
  archiveId = ''
  $('nav').classList.remove('open')
}
const palette = document.createElement('dialog')
palette.id = 'palette'
palette.setAttribute('aria-label', '全局搜索')
palette.addEventListener('close', () => {
  if (!palette.open) palette.remove()
})
let choice = 0,
  results = []
function searchIndex() {
  const items = []
  const add = (name, category, glyph, op, id, more = '') =>
    items.push({
      name,
      category,
      glyph,
      op,
      id,
      haystack: normalizedName(name + ' ' + category + ' ' + more),
    })
  for (const [k, [name, glyph, links]] of Object.entries(sections)) {
    add(name, '导航', glyph, 'group', k)
    if (links.length > 1)
      for (const id of links) add(pages[id][0], name, pages[id][1], 'page', id)
  }
  add('新建研究', '操作', 'plus', 'run', '')
  add('添加关注', '操作', 'layers', 'edit', '')
  add('Codex 对话', '操作', 'messages-square', 'page', 'chat')
  for (const a of state.archives)
    add(subjectName(a), '研究档案', 'folder', 'archiveOpen', a.id)
  for (const i of state.interests)
    add(subjectName(i) || i.text, '关注', 'layers', 'edit', i.id, i.text)
  for (const r of state.reports)
    add(
      headline(r.title),
      '报告',
      'file-text',
      'read',
      r.id,
      r.summary + ' ' + r.body + ' ' + reportNames(r),
    )
  for (const n of state.notifications.filter((n) => n.kind === '推荐'))
    add(noticeName(n), '推荐', 'telescope', 'read', n.reportId, n.body)
  for (const e of state.calendar)
    add(
      headline(e.title),
      e.date,
      'calendar-days',
      'jumpDay',
      e.date,
      e.subjects.join(' '),
    )
  for (const s of stocks.values())
    add(
      fullName(s),
      '公司',
      'building-2',
      s.market === '美股' ? 'marketSymbol' : 'retry',
      s.market === '美股' ? s.symbol : fullName(s),
    )
  return items
}
function openSearch() {
  if (dialog.open || !state) return
  if (palette.open) {
    palette.close()
    return
  }
  $('nav').classList.remove('open')
  palette.innerHTML =
    '<div class="row">' +
    icon('search') +
    '<input type="search" autocomplete="off" placeholder="搜索公司、报告、档案或功能" aria-label="全局搜索"><kbd>Esc</kbd></div><div id="paletteResults"></div><small>↑ ↓ 选择　↵ 打开</small>'
  palette.onclick = (e) => {
    if (
      e.target === palette &&
      e.target.getBoundingClientRect().top > e.clientY
    )
      palette.close()
  }
  const field = palette.querySelector('input'),
    list = palette.querySelector('#paletteResults'),
    items = searchIndex()
  function render() {
    const q = normalizedName(field.value)
    results = q
      ? items
          .filter((i) => i.haystack.includes(q))
          .sort(
            (a, b) =>
              Number(normalizedName(b.name).includes(q)) -
              Number(normalizedName(a.name).includes(q)),
          )
          .slice(0, 40)
      : items.filter((i) => i.category === '导航' || i.category === '操作')
    choice = 0
    list.innerHTML =
      results
        .map(
          (i, n) =>
            '<button data-result="' +
            n +
            '" class="' +
            (n === 0 ? 'focused' : '') +
            '">' +
            icon(i.glyph) +
            '<span>' +
            esc(i.name) +
            '</span><small>' +
            esc(i.category) +
            '</small></button>',
        )
        .join('') || empty('没有匹配项')
    list.scrollTop = 0
    lucide.createIcons()
  }
  function choose(n) {
    const hit = results[n]
    if (!hit) return
    palette.close()
    if (innerWidth <= 1040 && hit.op !== 'panel') panel = false
    act(hit.op, hit.id).catch((e) => toast(e.message))
  }
  field.oninput = render
  field.onkeydown = (e) => {
    if (e.isComposing || !results.length) return
    if (e.key === 'Enter') {
      e.preventDefault()
      choose(choice)
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      choice =
        (choice + (e.key === 'ArrowDown' ? 1 : -1) + results.length) %
        results.length
      list.querySelector('.focused')?.classList.remove('focused')
      const row = list.children[choice]
      row.classList.add('focused')
      row.scrollIntoView({ block: 'nearest' })
    }
  }
  list.onclick = (e) => {
    const hit = e.target.closest('button')
    if (hit) choose(+hit.dataset.result)
  }
  render()
  document.body.append(palette)
  palette.showModal()
  field.focus()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('nav').classList.remove('open')
  if (
    !state ||
    dialog.open ||
    e.isComposing ||
    e.repeat ||
    (!e.metaKey && !e.ctrlKey) ||
    e.shiftKey ||
    e.altKey
  )
    return
  const key = e.key.toLowerCase()
  if (key === 'k') {
    e.preventDefault()
    openSearch()
  }
  if (key === 'j') {
    e.preventDefault()
    palette.close()
    act('panel').catch((e) => toast(e.message))
  }
})

let todayOnly = false,
  importantOnly = false
let timer
function toast(s) {
  $('output').textContent = s
  $('output').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => ($('output').hidden = true), 5000)
}
async function call(op, data = {}) {
  const r = await fetch('/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, ...data }),
  })
  const result = await r.json()
  if (result.error) throw Error(result.error)
  return result
}
let etag = ''
async function refresh() {
  const id = ++seq
  const response = await fetch('/state', { headers: { 'If-None-Match': etag } })
  if (response.status === 304) return
  const s = await response.json()
  if (id !== seq) return
  const fresh =
    state &&
    s.notifications?.find(
      (n) => !n.read && !state.notifications?.some((x) => x.id === n.id),
    )
  state = s
  stocks = catalog(s.securities)
  if (fresh && !s.quiet && page !== 'inbox')
    toast((fresh.level || fresh.kind) + ' · ' + noticeName(fresh))
  draw()
  etag = response.headers.get('etag') || ''
}
const current = () => state?.chats.find((c) => c.id === chatId)
function draw() {
  const c = current(),
    busy = c?.messages.at(-1)?.status
  const key = JSON.stringify([
    page,
    archiveId,
    collapsed,
    interestTab,
    eventInterest,
    eventScope,
    levelTab,
    todayOnly,
    importantOnly,
    inboxTab,
    discoverTab,
    archiveTab,
    month,
    day,
    reportTab,
    panel,
    ref,
    ...Object.entries(state).filter(([k]) => k !== 'chats'),
  ])
  if (key !== view) {
    view = key
    if (location.hash.slice(1) !== page)
      window.history.replaceState(null, '', '#' + page)
    document.body.className = page === 'chat' ? 'full' : panel ? 'split' : ''
    sidebar()
    const keepPreferences =
      ['market', 'notifications', 'automation'].includes(page) &&
      $('section').dataset.route === page &&
      $('section').dataset.preferences ===
        JSON.stringify([
          state.marketPreference,
          state.newsPreferences,
          state.notifyPrefs,
          state.paused,
          state.hourlyEnabled,
          state.connection,
          state.telegram?.owner,
          state.securities,
        ])
    const financialView =
      page === 'finance' && $('#financialView') && financeTab !== '申报追踪'
    const keepTelegram =
      page === 'telegram' &&
      $('#tgPanel')?.dataset.state === JSON.stringify(state.telegram)
    if (
      !financialView &&
      !keepTelegram &&
      !keepPreferences &&
      !(page === 'news' && $('#newsPanel'))
    ) {
      if (finChart) {
        finChart.destroy()
        finChart = null
      }
      $('section').innerHTML = content()
      $('section').dataset.route = page
      if (page === 'reports' && reportQuery)
        $('#search').dispatchEvent(new Event('input', { bubbles: true }))
      if (['market', 'notifications', 'automation', 'settings'].includes(page))
        $('section').dataset.preferences = JSON.stringify([
          state.marketPreference,
          state.newsPreferences,
          state.notifyPrefs,
          state.paused,
          state.hourlyEnabled,
          state.connection,
          state.telegram?.owner,
          state.securities,
        ])
      if (page === 'finance') loadFinancialView()
      if (page === 'news') loadNews()
    }
    $('#model').textContent = state.model + ' · medium'
  }
  const k = JSON.stringify([
    c,
    state.interests,
    state.securities,
    state.hourlyEnabled,
    state.paused,
    files.map((f) => f.name),
    ref,
    page,
    sending,
    state.chats.map((t) => [t.id, t.title]),
  ])
  if (last !== k) {
    last = k
    $('#bar').innerHTML =
      btn('history', 'history') +
      '<b>' +
      esc(c?.title || 'Codex 对话') +
      '</b>' +
      btn('new', 'square-pen', '', '', 'push') +
      btn('expand', page === 'chat' ? 'minimize-2' : 'maximize-2') +
      btn('close', 'x')
    history.innerHTML =
      '<small>历史对话</small>' +
      state.chats
        .map(
          (t) =>
            '<div class="row">' +
            btn('select', 'message-square', t.title, t.id) +
            btn('rename', 'pencil', '', t.id, 'push') +
            btn('delete', 'trash-2', '', t.id) +
            '</div>',
        )
        .join('')
    const down =
      article.scrollHeight - article.scrollTop - article.clientHeight < 100 ||
      article.dataset.chat !== chatId
    article.dataset.chat = chatId
    article
      .querySelectorAll('canvas')
      .forEach((el) => Chart.getChart(el)?.destroy())
    article.innerHTML = c
      ? c.messages
          .map((m) =>
            m.user
              ? '<div class="user">' +
                esc(m.text) +
                '<small>' +
                esc([m.ref, ...m.names].filter(Boolean).join(' · ')) +
                '</small></div>'
              : '<div class="answer"><b>' +
                icon('orbit') +
                ' Codex</b>' +
                md.render(m.text) +
                (m.status ? '' : stockLine(m.text)) +
                financeTrace(m.finance) +
                (m.status
                  ? '<small class="live">' + esc(m.status) + '…</small>'
                  : '') +
                (m.error ? '<p class="error">' + esc(m.error) + '</p>' : '') +
                '</div>',
          )
          .join('')
      : '<div class="welcome">' +
        icon('orbit') +
        '<h2>想研究什么？</h2><p>从一个问题出发，或选一篇报告继续追问。</p>' +
        [
          '今天有哪些值得跟踪的变化？',
          '寻找最新报告中的反面证据',
          '分析一个行业的上下游机会',
        ]
          .map((q) => btn('suggest', 'arrow-up-right', q, q))
          .join('') +
        '</div>'
    if (!busy) charts()
    if (down) article.scrollTop = article.scrollHeight
    $('#send').dataset.act = busy ? 'stop' : 'send'
    $('#send').title = busy ? '停止' : '发送'
    $('#send').innerHTML = icon(busy ? 'square' : 'arrow-up')
    $('#send').disabled = sending
    $('#files').innerHTML =
      (ref
        ? btn(
            'unref',
            'x',
            state.reports.find((r) => r.id === ref)?.title || '当前报告',
          )
        : '') + files.map((f, i) => btn('detach', 'x', f.name, i)).join('')
  }
  lucide.createIcons()
}
// Only explicit, reviewed operations can leave the chat window.
function proposalFor(data) {
  const { op, id, text, enabled, paused, priority } = data
  if (op === 'run' && typeof text === 'string' && text.trim())
    return {
      label: '审阅深研任务 · ' + text,
      review: () => researchAction('retry', text, data),
    }
  if (op === 'calendar' && data.title && data.date && data.url) {
    if (
      state.calendar.some((e) => e.date === data.date && e.title === data.title)
    )
      return
    return {
      label: '审阅日程 · ' + data.date + ' ' + data.title,
      review: () => calendarForm({ ...data, id: undefined }),
    }
  }
  const interest = state.interests.find((x) => x.id === id)
  if (op === 'interest' && typeof text === 'string' && text.trim()) {
    if (id && !interest) return
    if (paused !== undefined && typeof paused !== 'boolean') return
    if (priority !== undefined && !['重点关注', '常规关注'].includes(priority))
      return
    if (!id && state.interests.some((x) => x.text === text.trim())) return
    return {
      label: (interest ? '审阅修改关注' : '审阅新增关注') + ' · ' + text,
      review: () => researchAction('edit', id || '', data),
    }
  }
  if (op === 'forget' && interest)
    return {
      label: '移除关注 · ' + interest.text,
      detail: '将从今后的研究中移除该关注，保留历史报告。',
      apply: () => call('forget', { id }),
    }
  if (
    op === 'hourly' &&
    typeof enabled === 'boolean' &&
    enabled !== state.hourlyEnabled
  )
    return {
      label: enabled ? '开启每小时报告' : '关闭每小时报告',
      detail: enabled
        ? state.paused
          ? '自动研究仍处于暂停状态，恢复后才会生成简报。'
          : '从下个可用整点恢复简报。'
        : '停止当前及排队的小时简报，保留已发起的深研。',
      apply: () => call('hourly', { enabled }),
    }
  if (op === 'pause' && typeof paused === 'boolean' && paused !== state.paused)
    return {
      label: paused ? '暂停全部自动研究' : '恢复自动研究',
      detail: paused
        ? '正在执行的小时简报和自动深研会停止，手动研究不受影响。'
        : '继续执行排队的自动任务，保留当前每小时报告开关状态。',
      apply: () => call('pause', { paused }),
    }
}
function charts() {
  for (const code of article.querySelectorAll('code.language-action')) {
    try {
      const data = JSON.parse(code.textContent)
      const proposal = proposalFor(data)
      if (!proposal) {
        const note = document.createElement('small')
        note.textContent = '该建议已生效、已过期或参数无效'
        code.parentElement.replaceWith(note)
        continue
      }
      const button = document.createElement('button')
      button.className = 'card'
      button.textContent = proposal.label
      button.onclick = async () => {
        try {
          if (proposal.review) return await proposal.review()
          if (!confirm(proposal.label + '？\n' + proposal.detail)) return
          await proposal.apply()
          await refresh()
          toast('设置已更新')
        } catch (e) {
          toast(e.message)
        }
      }
      code.parentElement.replaceWith(button)
    } catch {}
  }
  for (const code of article.querySelectorAll('code.language-chart')) {
    try {
      const { labels, values, title } = JSON.parse(code.textContent)
      if (!values.every(Number.isFinite) || labels.length !== values.length)
        continue
      const el = document.createElement('canvas')
      code.parentElement.replaceWith(el)
      new Chart(el, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            { label: title, data: values, backgroundColor: '#228571' },
          ],
        },
        options: { animation: false },
      })
    } catch {}
  }
}
function select(id) {
  chatId = localStorage.chatId = id
  history.hidden = true
  files = []
  input.value = ''
  draw()
  input.focus()
}
const lookingUp = new Set()
async function act(a, id, label) {
  switch (a) {
    case 'globalSearch':
      return openSearch()
    case 'collapse':
      collapsed = !collapsed
      saveChoice('compact', collapsed)
      break
    case 'group':
      navigate(rememberedPage(id))
      break
    case 'interestTab':
      interestTab = id
      break
    case 'clearPeriod':
      importantOnly = false
      levelTab = ''
      break
    case 'metric':
      if (id === 'today') {
        navigate('calendar')
        day = todayPT()
        month = day.slice(0, 7)
      } else if (id === 'todayReports' || id === 'reports') {
        todayOnly = id === 'todayReports'
        reportTab = ''
        reportQuery = ''
        navigate('reports')
      } else if (id === 'events') {
        levelTab = '重要及以上'
        eventScope = eventInterest = ''
        importantOnly = true
        navigate('events')
      } else {
        if (id === 'discover') discoverTab = '待审'
        navigate(id)
      }
      break
    case 'lookupStock': {
      if (lookingUp.has(id)) return
      const [symbol, newsId] = JSON.parse(id)
      lookingUp.add(id)
      toast('Codex 正在核对 ' + symbol + ' 的上市资料…')
      try {
        const { stock } = await call('lookupStock', { symbol, newsId })
        await refresh()
        if (page === 'news') await loadNews()
        if (page === 'finance' && financeTab === '股票') financePanel()
        toast(fullName(stock))
      } finally {
        lookingUp.delete(id)
      }
      return
    }
    case 'marketChoice': {
      const { marketPreference } = await call('marketPreference', {
        market: id,
        toggle: true,
      })
      toast('市场偏好已保存 · ' + marketPreference.join('、'))
      break
    }
    case 'saveNews':
      await call('newsSettings', {
        enabled: $('#newsEnabled').checked,
        decision: $('#newsDecision').checked,
        auto: $('#newsAuto').checked,
        maxCalls: Number($('#batchLimit').value),
      })
      toast('快讯设置已保存')
      break
    case 'newsTab':
      newsTab = id
      return loadNews()
    case 'newsToggle': {
      const { prefs } = await call('newsFeed')
      await call('newsSettings', {
        ...prefs,
        enabled: true,
        decision: !prefs.decision,
      })
      return loadNews()
    }
    case 'tgConnect':
    case 'tgPair':
    case 'tgConfirm':
    case 'tgDisconnect':
    case 'tgPrefs':
    case 'tgTest':
      return telegramAction(a)
    case 'inboxTab':
      inboxTab = id
      break
    case 'discoverTab':
      discoverTab = id
      break
    case 'markAll':
    case 'markRead':
      await call(a, { id })
      break
    case 'decision': {
      const [noteId, status] = id.split('/')
      const n = state.notifications.find((n) => n.id === noteId)
      if (
        status === '已关注' &&
        !confirm('将 ' + subjectName(n) + ' 作为常规关注加入后续研究？')
      )
        return
      await call('decide', { id: noteId, status })
      toast(
        status === '已忽略'
          ? '已忽略，30 天内不再推荐'
          : status === '观察中'
            ? '已加入观察列表'
            : '已加入关注领域',
      )
      break
    }
    case 'noticeOpen': {
      const n = state.notifications.find((x) => x.id === id)
      await call('markRead', { id })
      if (n.newsId) {
        page = 'news'
        newsTab = '重要'
      } else if (n.kind === '日历') {
        page = 'calendar'
        day = n.scheduleKey.slice(0, 10)
        month = day.slice(0, 7)
      } else if (n.reportId) await researchAction('read', n.reportId)
      break
    }
    case 'notifySave': {
      await call('notifySettings', {
        desktop: $('#desktopNotices').checked,
        calendar: $('#calendarNotices').checked,
        limit: Number($('#dailyNotices').value),
      })
      toast('提醒设置已保存')
      break
    }
    case 'notifyPermission':
    case 'notifyTest': {
      const { result } = await call(a)
      toast(
        result === 'sent' ? '测试通知已提交至 macOS' : permissionLabel(result),
      )
      break
    }
    case 'filingSearch':
      openFilingSearch(JSON.parse(id))
      return
    case 'marketSymbol':
      financeSymbol = localStorage.financeSymbol = id
      financeTab = '股票'
      saveChoice('financeTab', financeTab)
      if (page === 'finance') {
        financePanel()
        return
      }
      page = 'finance'
      ref = ''
      break
    case 'financeTab':
      financeTab = id
      saveChoice('financeTab', id)
      financePanel()
      return
    case 'marketPeriod':
      marketPeriod = id
      financePanel()
      return
    case 'menu':
      $('nav').classList.toggle('open')
      break
    case 'page':
      if (id === 'inbox' && page !== 'inbox' && label === '') inboxTab = ''
      navigate(id)
      break
    case 'panel':
      if (page === 'chat') {
        page = beforeChat
        panel = false
      } else panel = !panel
      break
    case 'expand':
      page = page === 'chat' ? beforeChat : 'chat'
      panel = true
      break
    case 'close':
      if (page === 'chat') page = beforeChat
      panel = false
      break
    case 'new':
      ref = ''
      return select('')
    case 'history':
      history.hidden = !history.hidden
      break
    case 'select':
      ref = ''
      return select(id)
    case 'rename': {
      const text = prompt(
        '对话名称',
        state.chats.find((c) => c.id === id).title,
      )
      if (text) await call(a, { id, text })
      break
    }
    case 'delete':
      if (confirm('从本地 Dashboard 删除这段对话？')) {
        await call(a, { id })
        if (id === chatId) select('')
      }
      break
    case 'suggest':
      input.value = id
      input.focus()
      break
    case 'upload':
      $('#upload').click()
      break
    case 'detach':
      files.splice(+id, 1)
      break
    case 'unref':
      ref = ''
      break
    case 'send': {
      const text = input.value.trim() || (files.length ? '分析附件' : '')
      if (!text || sending || current()?.messages.at(-1)?.status) return
      sending = true
      draw()
      try {
        const r = await call('chat', {
          text,
          financeView:
            page === 'finance'
              ? {
                  tab: financeTab,
                  symbol: financeTab === '股票' ? financeSymbol : null,
                  period: marketPeriod,
                  chart:
                    financeTab === '股票'
                      ? {
                          interval: remember('chart.interval') || '1Day',
                          period: remember('chart.period') || '3M',
                          overlays:
                            remember('chart.overlays') ??
                            'ma20,ma50,volume,macd',
                        }
                      : null,
                }
              : null,
          files,
          ref,
          id: current()?.id,
        })
        select(r.id)
      } finally {
        sending = false
        last = ''
        draw()
      }
      break
    }
    case 'stop':
      await call('stop', { id: chatId })
      break
    default:
      await researchAction(a, id, label)
  }
  draw()
  if (a === 'panel' && panel) input.focus()
  await refresh()
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]')
  if (b)
    act(b.dataset.act, b.dataset.id, b.textContent).catch((e) =>
      toast(e.message),
    )
})
input.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    act('send').catch((e) => toast(e.message))
  }
}
$('#upload').onchange = async (e) => {
  for (const f of e.target.files) {
    if (f.size > 4000000 || files.length >= 4) {
      toast('最多 4 个附件，单个不超过 4 MB')
      break
    }
    if (/^image\/(jpeg|webp|png)$/.test(f.type)) {
      const data = await new Promise((resolve) => {
        const r = new FileReader()
        r.onload = () => resolve(r.result)
        r.readAsDataURL(f)
      })
      files.push({ name: f.name, data })
    } else if (/\.(md|json|csv|txt)$/i.test(f.name) && f.size < 200000)
      files.push({ name: f.name, text: await f.text() })
    else toast('支持 PNG、JPEG、WebP 和 200 KB 内的文本、CSV、JSON、Markdown')
  }
  e.target.value = ''
  draw()
}
async function loop() {
  try {
    await refresh()
  } catch (e) {
    toast(e.message)
  }
  setTimeout(loop, current()?.messages.at(-1)?.status ? 350 : 3500)
}
loop()
const stream = new EventSource('/events')
let frame
stream.onopen = () => {
  etag = ''
  refresh().catch((e) => toast(e.message))
}
stream.onmessage = (message) => {
  const { id, event } = JSON.parse(message.data)
  if (event.done) {
    refresh().catch((e) => toast(e.message))
    return
  }
  const reply = state?.chats.find((c) => c.id === id)?.messages.at(-1)
  if (!reply?.status) return
  if (event.status) reply.status = event.status
  if (event.begin && reply.text) reply.text += '\n\n'
  if (event.delta) reply.text += event.delta
  if (id === chatId && !frame)
    frame = requestAnimationFrame(() => {
      frame = null
      draw()
    })
}
const label = { hourly: '小时简报', manual: '专题研究', auto: '自主深研' }
const empty = (t) => '<p class="empty">' + esc(t) + '</p>'
const link = (url, name) =>
  /^https?:\/\//.test(url)
    ? '<a target="_blank" rel="noreferrer" href="' +
      esc(url) +
      '">' +
      esc(name) +
      ' ↗</a>'
    : ''
const title = (t, more = '') =>
  '<div class="row title"><h2>' + esc(t) + '</h2>' + more + '</div>'
const cards = (items, render, none) => items.map(render).join('') || empty(none)
const reportRow = (r) =>
  '<button class="card report" data-act="read" data-id="' +
  r.id +
  '"><small>' +
  date(r.time) +
  '　·　' +
  label[r.kind] +
  esc(r.category ? '　·　' + r.category : '') +
  '</small><h3>' +
  esc(headline(r.title)) +
  '</h3><div>' +
  esc(r.summary) +
  '</div>' +
  (reportNames(r)
    ? '<div class="stockLine">' + esc(reportNames(r)) + '</div>'
    : '') +
  '</button>'
const eventRow = (e) =>
  '<div class="card"><div class="row"><span class="tag ' +
  (e.level === '重大' ? 'red' : e.level === '重要' ? 'amber' : '') +
  '">' +
  esc(e.level) +
  '</span><small>' +
  date(e.time) +
  ' · ' +
  esc(e.confidence) +
  '</small></div><h3>' +
  esc(headline(e.title)) +
  '</h3><p>' +
  esc(e.impact) +
  '</p>' +
  link(e.url, '来源') +
  btn('read', 'arrow-up-right', '查看报告', e.id) +
  '</div>'
function hourlySwitch() {
  const enabled = state.hourlyEnabled !== false
  return (
    '<button role="switch" aria-label="每小时生成报告" aria-checked="' +
    enabled +
    '" data-act="hourly" class="hourly-switch"><span aria-hidden="true"></span>每小时报告 · ' +
    (enabled ? '开启' : '关闭') +
    '</button>'
  )
}
function landscape() {
  const ridges = [
    [
      0, 14, 4, 19, 30, 14, 0, 21, 44, 34, 48, 70, 58, 68, 93, 77, 87, 66, 57,
      68, 82,
    ],
    [
      2, 12, 16, 5, 4, 16, 24, 34, 37, 45, 29, 20, 38, 52, 58, 69, 62, 78, 88,
      92, 80,
    ],
    [
      4, 3, 8, 14, 6, 9, 18, 12, 13, 25, 21, 18, 10, 22, 30, 47, 39, 49, 56, 73,
      85,
    ],
    [0, 5, 8, 5, 3, 2, 7, 9, 10, 6, 12, 17, 22, 13, 16, 25, 28, 38, 29, 32, 48],
  ]
  const paths = ridges
    .map((h, i) => {
      const pts = []
      for (let x = 0; x <= 400; x += 2) {
        const a = Math.min(19, Math.floor(x / 20)),
          b = x / 20 - a
        const y =
          156 -
          1.16 * (h[a] * (1 - b) + h[a + 1] * b) -
          Math.sin(x * 0.54 + i) * 1.5 -
          Math.sin(x * 0.16 + i) * 1.8 -
          Math.cos(x * 1.8) * 1.2
        pts.push(x + ',' + y.toFixed(1))
      }
      return (
        '<path fill="' +
        ['#abd5c8', '#7db8a9', '#459888', '#247868'][i] +
        '" d="M' +
        pts.join(' L') +
        ' V160 H0Z"/>'
      )
    })
    .join('')
  return (
    '<svg class="landscape" viewBox="0 0 400 160" preserveAspectRatio="none" aria-hidden="true"><circle cx="221" cy="60" r="25" fill="#f0bd71"/><path d="M128 48h55m-33 6h60m49-17h61m-72 6h42" stroke="#ffffff" stroke-width="2" opacity=".65"/>' +
    paths +
    '</svg>'
  )
}
function overview(important, active, status) {
  const { reports, calendar, notifications, jobs } = state
  const today = todayPT(),
    hour = Number(state.slot.slice(-2))
  const todayReports = reports.filter(
    (r) =>
      new Date(r.time).toLocaleDateString('sv-SE', {
        timeZone: 'America/Los_Angeles',
      }) === today,
  )
  const brief = reports.find((r) => r.kind === 'hourly')
  const due = calendar.filter((e) => e.endDate >= today)
  const pending = notifications.filter(
    (n) => n.status === '待审' && permitted(n, state.marketPreference, stocks),
  )
  const seen = new Set()
  const opinions = reports
    .flatMap((r) => (r.thesis || []).map((t) => ({ ...t, id: r.id })))
    .filter((t) => t.change && !seen.has(t.topic) && seen.add(t.topic))
  const stat = (name, value, glyph, target) =>
    '<button data-act="metric" data-id="' +
    target +
    '"><i>' +
    icon(glyph) +
    '</i><span>' +
    name +
    '<strong>' +
    value +
    '</strong></span></button>'
  const block = (name, glyph, target, body) =>
    '<div class="digestBlock"><button class="digestHead" data-act="metric" data-id="' +
    target +
    '">' +
    icon(glyph) +
    '<b>' +
    name +
    '</b>' +
    icon('chevron-right') +
    '</button>' +
    body +
    '</div>'
  const list = (items, render, none) =>
    items.map(render).join('') || '<p class="zero">' + none + '</p>'
  const open = (id, body) =>
    '<button class="digestRow" data-act="read" data-id="' +
    esc(id) +
    '">' +
    body +
    '</button>'
  const greeting =
    hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好'
  const stamp = new Date(today + 'T12:00:00Z').toLocaleDateString('zh-CN', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  })
  return (
    '<div class="overview"><div class="hero">' +
    landscape() +
    '<div class="row"><div><small>' +
    stamp +
    '　·　洛杉矶时间</small><h1>' +
    greeting +
    '<span>，这是你的研究概览</span></h1></div>' +
    btn('run', 'plus', '新建研究', '', 'primary push') +
    '</div>' +
    '<div class="heroStatus"><i></i>' +
    status +
    (state.paused || !state.hourlyEnabled
      ? ''
      : '　·　下次简报 ' + state.next) +
    '</div></div>' +
    (active.length
      ? '<button data-act="page" data-id="jobs" class="running">' +
        icon('activity') +
        esc(active[0].topic) +
        ' · ' +
        esc(active[0].progress || active[0].status) +
        icon('arrow-right') +
        '</button>'
      : '') +
    (jobs[0]?.error
      ? '<div class="card error">' + esc(jobs[0].error) + '</div>'
      : '') +
    '<div class="metrics">' +
    stat('24h 重要情报', important.length, 'radio', 'events') +
    stat('今日报告', todayReports.length, 'files', 'todayReports') +
    stat('待审推荐', pending.length, 'telescope', 'discover') +
    stat(
      '今日事件',
      due.filter((e) => e.date <= today).length,
      'calendar-days',
      'today',
    ) +
    '</div>' +
    (brief
      ? '<button class="brief" data-act="read" data-id="' +
        esc(brief.id) +
        '"><div>' +
        icon('sparkles') +
        '<b>市场摘要</b><small>Codex · ' +
        date(brief.time) +
        ' PT</small>' +
        icon('arrow-up-right') +
        '</div><p>' +
        esc(brief.summary) +
        '</p></button>'
      : '<div class="card">首份小时简报生成后，市场摘要将显示在这里。' +
        btn('page', 'settings', '研究设置', 'automation') +
        '</div>') +
    '<div class="overviewGrid"><div>' +
    block(
      '重要情报',
      'radio',
      'events',
      list(
        important.slice(0, 3),
        (e) =>
          open(
            e.id,
            '<div><span class="tag ' +
              (e.level === '重大' ? 'red' : 'amber') +
              '">' +
              esc(e.level) +
              '</span><small>' +
              date(e.time) +
              ' PT</small></div><strong>' +
              esc(headline(e.title)) +
              '</strong><p>' +
              esc(e.impact) +
              '</p>',
          ),
        '近 24 小时暂无重要情报',
      ),
    ) +
    block(
      '最新研究报告',
      'files',
      'reports',
      list(
        reports.slice(0, 4),
        (r) =>
          open(
            r.id,
            '<small>' +
              label[r.kind] +
              '　·　' +
              date(r.time) +
              '</small><strong>' +
              esc(headline(r.title)) +
              '</strong>',
          ),
        '暂无报告',
      ),
    ) +
    '</div><div>' +
    block(
      '近期事件',
      'calendar-days',
      'agenda',
      list(
        due.slice(0, 4),
        (e) =>
          '<button class="digestRow agendaRow" data-act="jumpDay" data-id="' +
          esc(e.date < today ? today : e.date) +
          '"><span><b>' +
          (e.date === today
            ? '今天'
            : e.date < today
              ? '进行中'
              : e.date.slice(5).replace('-', '/')) +
          '</b><small>' +
          esc(e.time || '未定时') +
          '</small></span><strong>' +
          esc(headline(e.title)) +
          '</strong></button>',
        '近期没有已排期事件',
      ),
    ) +
    block(
      '观点变化',
      'git-branch',
      'thesis',
      list(
        opinions.slice(0, 2),
        (t) =>
          open(
            t.id,
            '<strong>' +
              esc(headline(t.topic)) +
              '</strong><p>' +
              esc(t.change) +
              '</p>',
          ),
        '暂未记录观点变化',
      ),
    ) +
    block(
      '推荐发现',
      'telescope',
      'discover',
      list(
        pending.slice(0, 3),
        (n) =>
          '<button class="digestRow" data-act="metric" data-id="discover"><strong>' +
          esc(noticeName(n)) +
          '</strong><p>' +
          esc(n.body) +
          '</p></button>',
        '已处理全部推荐',
      ),
    ) +
    '</div></div></div>'
  )
}
function intelligence(events) {
  const choices = state.interests.filter((i) => !i.paused && i.subject)
  if (!choices.some((i) => i.subject === eventInterest)) eventInterest = ''
  const shown = events.filter((e) => {
    if (
      levelTab &&
      (levelTab === '重要及以上' ? e.level === '一般' : e.level !== levelTab)
    )
      return false
    const text = e.title + ' ' + e.impact
    const symbols = [
      ...e.profiles.filter((x) => x.category === '个股').map((x) => x.subject),
      ...(text.match(symbolPattern) || []),
    ].map((x) => listing(x, stocks)?.market)
    if (eventScope && !symbols.includes(eventScope)) return false
    return (
      !eventInterest ||
      e.profiles.some((x) => x.subject === eventInterest) ||
      (e.title + e.impact).includes(eventInterest)
    )
  })
  const select = (key, all, options, chosen) =>
    '<select aria-label="' +
    all +
    '" data-filter="' +
    key +
    '"><option value="">' +
    all +
    '</option>' +
    options
      .map(
        (x) =>
          '<option value="' +
          esc(x) +
          '" ' +
          (x === chosen ? 'selected' : '') +
          '>' +
          esc(
            key === 'interest'
              ? subjectName(choices.find((i) => i.subject === x))
              : x,
          ) +
          '</option>',
      )
      .join('') +
    '</select>'
  return (
    title(
      importantOnly ? '近 24 小时重要情报' : '重要与一般情报',
      importantOnly ? btn('clearPeriod', 'list', '全部时间') : '',
    ) +
    '<div class="row eventFilters">' +
    select('scope', '全部市场', markets.slice(1), eventScope) +
    select(
      'interest',
      '全部关注',
      choices.map((i) => i.subject),
      eventInterest,
    ) +
    select(
      'level',
      '全部级别',
      ['重要及以上', '重大', '重要', '一般'],
      levelTab,
    ) +
    '</div><small>按关联研究档案筛选市场与关注领域。共 ' +
    shown.length +
    ' 条</small>' +
    cards(shown, eventRow, '暂无匹配情报')
  )
}
document.addEventListener('change', (e) => {
  const key = e.target.dataset.filter
  if (!key) return
  if (key === 'scope') eventScope = e.target.value
  if (key === 'interest') eventInterest = e.target.value
  if (key === 'level') {
    levelTab = e.target.value
    importantOnly = false
  }
  draw()
})

function content() {
  if (page === 'agenda')
    return (
      title(
        '近期事件',
        btn('calendarEdit', 'plus', '添加事件', '', 'primary'),
      ) +
      cards(
        state.calendar.filter((e) => e.endDate >= todayPT()),
        eventCard,
        '暂无近期日程',
      )
    )

  if (page === 'news') return '<div id="newsPanel">加载快讯…</div>'
  if (page === 'telegram') return telegramPage()
  if (['inbox', 'discover', 'watching'].includes(page)) return noticePage()
  if (page === 'finance') return '<div id="financialView"></div>'
  if (page === 'archive') return archivePage()
  if (page === 'calendar') return calendarPage()
  const { reports, jobs, interests, paused, quiet } = state
  const events = reports.flatMap((r) =>
    r.events.map((e) => ({
      ...e,
      id: r.id,
      time: r.time,
      profiles: (r.profiles || []).filter((p) =>
        p.eventTitles?.includes(e.title),
      ),
    })),
  )
  const important = events
    .filter((e) => e.level !== '一般' && Date.now() - e.time < 86400000)
    .sort((a, b) => Number(b.level === '重大') - Number(a.level === '重大'))
  const active = jobs.filter((j) => ['研究中', '排队中'].includes(j.status))
  const status = quiet
    ? '夜间静默'
    : paused
      ? '自动研究已暂停'
      : active.length
        ? '研究进行中'
        : state.hourlyEnabled
          ? '等待下一轮'
          : '每小时报告已关闭'
  const run = btn('run', 'plus', '新建研究', '', 'primary')
  if (page === 'home') return overview(important, active, status)
  if (page === 'reports')
    return (
      title(
        todayOnly ? '今日报告' : '研究报告',
        (todayOnly ? btn('metric', 'list', '全部日期', 'reports') : '') + run,
      ) +
      filters('reportTab', reportTab, state.types) +
      '<input type="search" placeholder="搜索标题和正文" id="search" value="' +
      esc(reportQuery) +
      '">' +
      cards(
        reports.filter(
          (r) =>
            (!reportTab || r.category === reportTab) &&
            (!todayOnly ||
              new Date(r.time).toLocaleDateString('sv-SE', {
                timeZone: 'America/Los_Angeles',
              }) === todayPT()),
        ),
        reportRow,
        '暂无报告',
      )
    )
  if (page === 'events') return intelligence(importantOnly ? important : events)
  if (page === 'thesis')
    return (
      title('观点追踪') +
      cards(
        reports.flatMap((r) =>
          r.thesis.map((t) => ({ ...t, time: r.time, id: r.id })),
        ),
        (t) =>
          '<div class="card"><small>' +
          date(t.time) +
          '</small><h3>' +
          esc(headline(t.topic)) +
          '</h3><p>' +
          esc(t.view) +
          '</p><p>变化 · ' +
          esc(t.change) +
          '</p><p>验证 · ' +
          esc(t.verify) +
          '</p>' +
          btn('read', 'arrow-up-right', '依据', t.id) +
          '</div>',
        '新报告中的观点与反证将按时间保留。',
      )
    )
  if (page === 'jobs')
    return (
      title('研究任务', run) +
      cards(
        jobs,
        (j) =>
          '<div class="card"><small>' +
          date(j.time) +
          ' · ' +
          label[j.kind] +
          esc(j.category ? ' · ' + j.category + ' Skill' : '') +
          ' · ' +
          j.status +
          esc(j.status === '研究中' ? ' · ' + (j.progress || '准备中') : '') +
          '</small><h3>' +
          esc(headline(j.topic)) +
          '</h3>' +
          esc(j.reason) +
          (j.error ? '<p class="error">' + esc(j.error) + '</p>' : '') +
          (active.includes(j)
            ? btn('cancel', 'x', '取消', j.id)
            : j.error
              ? btn('retry', 'refresh-cw', '重新研究', j.topic)
              : j.status === '已完成'
                ? btn(
                    'read',
                    'arrow-up-right',
                    '报告',
                    reports.find((r) => r.job === j.id)?.id,
                  )
                : '') +
          '</div>',
        '暂无任务',
      ) +
      title('待验证问题') +
      reports
        .slice(0, 6)
        .flatMap((r) => r.questions)
        .map((q) => btn('retry', 'search', q, q, 'card'))
        .join('')
    )
  if (page === 'interests')
    return (
      title('关注列表', btn('edit', 'plus', '添加关注', '', 'primary')) +
      '<p>填写行业、公司、研究偏好或长期问题。保存后从下一轮研究生效。</p>' +
      filters('interestTab', interestTab, state.types) +
      cards(
        interests.filter((i) => !interestTab || i.category === interestTab),
        (i) =>
          '<div class="card"><small>' +
          (i.paused ? '已暂停' : esc(i.priority)) +
          ' · ' +
          esc(
            i.category
              ? (i.manual ? '手动 · ' : '自动 · ') +
                  i.category +
                  ' / ' +
                  subjectName(i)
              : i.classificationFailed
                ? '识别失败，请编辑重试'
                : 'Codex 识别中…',
          ) +
          '</small><h3>' +
          esc(i.text) +
          '</h3>' +
          (i.category === '个股' ? '' : stockLine(i.text)) +
          profileLink(i) +
          btn('researchInterest', 'search', '深研', i.id) +
          btn('edit', 'pencil', '编辑', i.id) +
          btn('toggle', 'power', i.paused ? '恢复' : '暂停', i.id) +
          btn('forget', 'trash-2', '移除', i.id) +
          '</div>',
        interestTab
          ? '该类型暂无关注。'
          : '尚未添加关注领域，当前开放全市场探索。',
      )
    )
  if (page === 'market') return marketSettings() + stockSettings()
  if (page === 'notifications') return noticeSettings()
  if (page === 'settings')
    return (
      title('常规') +
      '<div class="card"><h3>工作区</h3><p>洛杉矶时间 · ' +
      esc(state.connection) +
      '</p><div class="row">' +
      btn('collapse', 'panel-left', collapsed ? '展开侧栏' : '折叠侧栏') +
      btn('globalSearch', 'search', '全局搜索 · ⌘ K') +
      btn('panel', 'messages-square', 'Codex 对话 · ⌘ J') +
      '</div></div>' +
      title('当前偏好') +
      [
        ['market', 'globe', '市场范围 · ' + marketOf(state).join('、')],
        [
          'automation',
          'clock',
          '每小时报告 · ' + (state.hourlyEnabled ? '开启' : '关闭'),
        ],
        [
          'notifications',
          'bell',
          '桌面通知 · ' + (state.notifyPrefs.desktop ? '开启' : '关闭'),
        ],
        [
          'telegram',
          'send',
          'Telegram · ' + (state.telegram?.owner ? '已绑定' : '未绑定'),
        ],
      ]
        .map(([id, glyph, text]) => btn('page', glyph, text, id, 'card'))
        .join('')
    )
  if (page === 'automation')
    return (
      title('研究设置') +
      newsPreferences() +
      '<div class="card"><div class="row">' +
      hourlySwitch() +
      btn('previewHourly', 'file-text', '查看当前提示词', '', 'push') +
      '</div><p>关闭会停止当前和排队的小时简报，已发起的深研不受影响。重新开启后从下一个可用整点恢复。</p>' +
      (paused
        ? '<small>自动研究已暂停。恢复自动研究后，小时报告开关才会生效。</small>'
        : '') +
      '</div>' +
      '<div class="card"><h3>Codex · ' +
      esc(state.connection) +
      '</h3><p>' +
      esc(state.model) +
      ' · medium · ChatGPT 登录</p><p>每天 07:00–23:00 整点，洛杉矶时间。夜间停止报告，聊天保持可用。每轮最多追加两项深研。</p>' +
      btn(
        'pause',
        paused ? 'play' : 'pause',
        paused ? '恢复自动研究' : '暂停自动研究',
      ) +
      '</div>'
    )
  return ''
}
async function researchAction(a, id, proposal) {
  const i = state.interests.find((x) => x.id === id)
  if (await libraryAction(a, id)) return
  if (a === 'read') {
    const r = state.reports.find((x) => x.id === id)
    if (!r) return
    dialog.innerHTML =
      '<div class="row">' +
      btn('dismiss', 'arrow-left', '返回') +
      btn('export', 'download', '导出', id, 'push') +
      btn('ask', 'messages-square', '追问', id, 'primary') +
      '</div><small>' +
      date(r.time) +
      ' PT · ' +
      label[r.kind] +
      '</small>' +
      btn('retype', 'tag', r.category || '修改分类', r.id) +
      (r.profiles || []).map(profileLink).join('') +
      stockLine('', [reportNames(r)]) +
      financeTrace(r.finance) +
      '<financial-report></financial-report>'
    const host = dialog.querySelector('financial-report')
    try {
      await import('/report.js')
      if (!host.isConnected) return
      host.report = r
    } catch (e) {
      console.error(e)
      host.innerHTML =
        '<h1>' +
        esc(headline(r.title)) +
        '</h1><p>' +
        esc(r.summary) +
        '</p>' +
        md.render(r.body) +
        '<h3>来源</h3>' +
        r.sources.map((s) => link(s.url, s.title)).join('<br>')
    }
    dialog.showModal()
    dialog.scrollTop = 0
    lucide.createIcons()
  } else if (a === 'export') {
    const r = state.reports.find((x) => x.id === id)
    const text = [
      '# ' + r.title,
      date(r.time) + ' PT',
      reportNames(r),
      r.summary,
      r.body,
      '## 来源',
      ...r.sources.map((s) => '- [' + s.title + '](' + s.url + ')'),
    ].join('\n\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([text], { type: 'text/markdown;charset=utf-8' }),
    )
    a.download = r.slot + '-' + r.kind + '.md'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  } else if (a === 'ask') {
    ref = id
    panel = true
    dialog.close()
    draw()
    input.focus()
  } else if (a === 'dismiss') dialog.close()
  else if (a === 'edit' || a === 'run' || a === 'retry') {
    const edit = a === 'edit'
    dialog.innerHTML =
      '<form><h2>' +
      (edit ? '关注领域' : '新建深度研究') +
      '</h2><textarea rows="6" required placeholder="输入研究问题或方向">' +
      esc(edit ? i?.text : id) +
      '</textarea>' +
      (edit
        ? '<select><option>常规关注</option><option>重点关注</option></select>'
        : '') +
      typeFields() +
      '<div class="row"><button type="button" data-act="dismiss">取消</button><button class="primary push">' +
      (edit ? '保存' : '开始研究') +
      '</button></div><p class="error"></p></form>'
    const selected = proposal?.category ? proposal : i
    $('#category').value =
      (selected?.manual || proposal?.category) &&
      state.types.includes(selected?.category)
        ? selected.category
        : ''
    $('#subject').value = selected?.subject || ''
    $('#category').onchange = () =>
      ($('#subjectRow').hidden = !$('#category').value)
    $('#category').onchange()
    if (i) dialog.querySelector('select').value = i.priority
    if (edit) {
      if (proposal?.text) {
        if (i) {
          const before = document.createElement('p')
          before.textContent =
            '当前设置 · ' +
            i.priority +
            (i.paused ? '（已暂停）' : '') +
            ' · ' +
            i.text
          dialog.querySelector('textarea').before(before)
        }
        dialog.querySelector('textarea').value = proposal.text
        if (proposal.priority)
          dialog.querySelector('select').value = proposal.priority
      }
      dialog
        .querySelector('select')
        .insertAdjacentHTML(
          'afterend',
          '<label><input type="checkbox" id="paused"> 暂停关注</label>',
        )
      $('#paused').checked = proposal?.paused ?? i?.paused ?? false
    }
    dialog.showModal()
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault()
      try {
        await call(edit ? 'interest' : 'run', {
          id: i?.id,
          text: dialog.querySelector('textarea').value,
          priority: dialog.querySelector('select')?.value,
          paused: $('#paused')?.checked,
          category: $('#category').value,
          subject: $('#subject').value.trim(),
        })
        dialog.close()
        if (!edit) page = 'jobs'
        else toast('关注领域已保存')
        await refresh()
      } catch (e) {
        dialog.querySelector('.error').textContent = e.message
      }
    }
  } else if (a === 'toggle') await call('interest', { ...i, paused: !i.paused })
  else if (a === 'forget') {
    if (confirm('移除这个关注领域？')) await call(a, { id })
  } else if (a === 'hourly') {
    await call(a, { enabled: !state.hourlyEnabled })
  } else if (a === 'previewHourly') {
    const { prompt, schema } = await call(a)
    dialog.innerHTML =
      '<div class="row"><b>小时简报提示词</b>' +
      btn('dismiss', 'x', '关闭', '', 'push') +
      '</div><p>按当前时间、关注和研究历史生成的预览。查看不会启动研究。</p><pre class="prompt-preview">' +
      esc(prompt) +
      '</pre><details><summary>结构化输出要求</summary><pre class="prompt-preview">' +
      esc(JSON.stringify(schema, null, 2)) +
      '</pre></details>'
    dialog.showModal()
    dialog.scrollTop = 0
    lucide.createIcons()
  } else if (a === 'pause') await call(a, { paused: !state.paused })
  else if (a === 'cancel') await call(a, { id })
}

document.addEventListener('input', (e) => {
  if (e.target.id === 'search') reportQuery = e.target.value
  if (e.target.id === 'search')
    for (const el of document.querySelectorAll('.report')) {
      const r = state.reports.find((r) => r.id === el.dataset.id)
      el.hidden = !(r.title + r.summary + r.body + reportNames(r))
        .toLowerCase()
        .includes(e.target.value.toLowerCase())
    }
})

const todayPT = () =>
  new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' })
let archiveId = '',
  archiveTab = '',
  reportTab = '',
  month = todayPT().slice(0, 7),
  day = ''
const typeOptions = () =>
  state.types.map((t) => '<option>' + t + '</option>').join('')
const typeFields = () =>
  '<label>研究类型<select id="category"><option value="">Codex 自动识别</option>' +
  typeOptions() +
  '</select></label><label id="subjectRow">对象名称或交易代码<input id="subject" placeholder="如 NVDA、工业自动化"></label>'
function filters(op, selected, items) {
  return (
    '<div class="filters">' +
    (op === 'financeTab' ? items : ['', ...items])
      .map((t) => btn(op, '', t || '全部', t, t === selected ? 'chosen' : ''))
      .join('') +
    '</div>'
  )
}
const normalizedName = (s) =>
  String(s).normalize('NFKC').toUpperCase().replace(/\s/g, '')
function profileLink(p) {
  const record = state.archives.find(
    (x) =>
      x.category === p.category &&
      normalizedName(x.subject) === normalizedName(p.subject),
  )
  return record ? btn('archiveOpen', 'folder', subjectName(p), record.id) : ''
}
function archivePage() {
  const a = state.archives.find((x) => x.id === archiveId)
  if (!a)
    return (
      title('长期研究档案') +
      filters('archiveTab', archiveTab, ['板块', '主题', '个股']) +
      '<div class="archive-grid">' +
      cards(
        state.archives.filter((x) => !archiveTab || x.category === archiveTab),
        (x) => {
          const h = x.history[0]
          return (
            '<button class="card dossier" data-act="archiveOpen" data-id="' +
            esc(x.id) +
            '"><small>' +
            x.category +
            ' · ' +
            x.history.length +
            ' 篇报告</small><h3>' +
            esc(subjectName(x)) +
            '</h3><p>' +
            esc(h?.view || '等待首篇研究') +
            '</p><small>' +
            (h ? date(h.time) + ' · ' + esc(h.confidence) : '') +
            '</small></button>'
          )
        },
        '关注一个板块、主题或个股后，将在此积累研究记录。',
      ) +
      '</div>'
    )
  const h = a.history[0]
  const events = state.calendar.filter(
    (e) =>
      e.subjects.some((s) => normalizedName(s) === normalizedName(a.subject)) &&
      e.endDate >= todayPT(),
  )
  return (
    title(
      a.category + ' · ' + subjectName(a),
      btn('archiveBack', 'arrow-left', '全部档案'),
    ) +
    (a.category === '个股' &&
    (!listing(a.subject, stocks) ||
      listing(a.subject, stocks).market === '美股') &&
    /^[A-Z]{1,6}([.-][A-Z])?$/.test(a.subject)
      ? btn(
          'marketSymbol',
          'chart-line',
          '查看行情与 SEC 披露',
          a.subject,
          'card',
        )
      : '') +
    '<div class="card"><div class="row"><h3>当前观点</h3>' +
    btn('archiveRun', 'search', '深入研究', a.id, 'primary push') +
    '</div><p>' +
    esc(h?.view || '暂无结论') +
    '</p>' +
    (h
      ? '<small>置信度 · ' +
        esc(h.confidence) +
        '</small><h3>下一步验证</h3><p>' +
        esc(h.verify) +
        '</p>' +
        h.questions.map((q) => btn('retry', 'search', q, q)).join('')
      : '') +
    '</div>' +
    (events.length ? title('近期日程') + events.map(eventCard).join('') : '') +
    (a.related.length
      ? title('同篇报告中的其他对象') +
        state.archives
          .filter((x) => a.related.includes(x.id))
          .map(profileLink)
          .join('')
      : '') +
    title('观点与事件时间线') +
    cards(
      a.history,
      (t) => {
        const r = state.reports.find((x) => x.id === t.reportId)
        return (
          '<div class="card"><small>' +
          date(t.time) +
          ' PT · ' +
          esc(t.confidence) +
          '</small><h3>' +
          esc(t.change) +
          '</h3><p>' +
          esc(t.view) +
          '</p><p>验证 · ' +
          esc(t.verify) +
          '</p>' +
          r.events
            .filter((e) => t.eventTitles.includes(e.title))
            .map((e) => '<p>' + link(e.url, e.title) + '</p>')
            .join('') +
          btn('read', 'file-text', headline(r.title), r.id) +
          '</div>'
        )
      },
      '尚未发布关联报告',
    )
  )
}
function eventCard(e) {
  return (
    '<div class="card dated"><small>' +
    e.date +
    (e.endDate !== e.date ? ' – ' + e.endDate : '') +
    ' ' +
    esc(e.time) +
    ' PT</small><h3>' +
    esc(headline(e.title)) +
    '</h3><p>' +
    esc(e.detail) +
    '</p>' +
    stockLine('', e.subjects.filter((s) => listing(s, stocks)).map(stock)) +
    link(e.url, '原文') +
    (page === 'calendar'
      ? state.archives
          .filter((a) =>
            e.subjects.some(
              (s) => normalizedName(s) === normalizedName(a.subject),
            ),
          )
          .map(profileLink)
          .join('')
      : '') +
    (e.reportId ? btn('read', 'file-text', '关联报告', e.reportId) : '') +
    btn('calendarEdit', 'pencil', '编辑', e.id) +
    btn('calendarDelete', 'trash-2', '移除', e.id) +
    '</div>'
  )
}
function offset(n) {
  const d = new Date(month + '-01T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 7)
}
function calendarPage() {
  const start = new Date(month + '-01T00:00:00Z')
  const entries = state.calendar.filter(
    (e) => e.date.slice(0, 7) <= month && e.endDate.slice(0, 7) >= month,
  )
  const cells = []
  for (let n = 1 - start.getUTCDay(); n <= 31; n++) {
    const d = new Date(start)
    d.setUTCDate(n)
    const iso = d.toISOString().slice(0, 10)
    if (iso.slice(0, 7) > month) break
    if (n <= 0) {
      cells.push('<div></div>')
      continue
    }
    const events = entries.filter((e) => e.date <= iso && iso <= e.endDate)
    cells.push(
      '<button data-act="day" data-id="' +
        iso +
        '" class="' +
        (day === iso ? 'picked ' : '') +
        (iso === todayPT() ? 'today' : '') +
        '"><b>' +
        n +
        '</b>' +
        events
          .slice(0, 2)
          .map(
            (e) =>
              '<span title="' +
              esc(headline(e.title)) +
              '">' +
              esc(headline(e.title)) +
              '</span>',
          )
          .join('') +
        (events.length > 2
          ? '<small>+' + (events.length - 2) + '</small>'
          : '') +
        '</button>',
    )
  }
  return (
    title('事件日历', btn('calendarEdit', 'plus', '添加事件', '', 'primary')) +
    '<div class="card"><div class="row">' +
    btn('month', 'chevron-left', '', '-1') +
    '<b>' +
    month.replace('-', ' 年 ') +
    ' 月</b>' +
    btn('month', 'chevron-right', '', '1') +
    btn('today', 'calendar-days', '今天', '', 'push') +
    '</div><div class="cal">' +
    Array.from('日一二三四五六')
      .map((w) => '<small>' + w + '</small>')
      .join('') +
    cells.join('') +
    '</div><small>洛杉矶时间 · 无具体时间的事件仅标日期</small></div>' +
    title(day || '本月日程', day ? btn('day', 'list', '全部日程') : '') +
    cards(
      entries.filter((e) => !day || (e.date <= day && day <= e.endDate)),
      eventCard,
      '没有日程。可手动添加，或在对话中请 Codex 核实并添加。',
    )
  )
}
function calendarForm(e = {}) {
  if (e.endDate === e.date) e = { ...e, endDate: '' }
  dialog.innerHTML =
    '<form class="event-form"><h2>事件日历 · 洛杉矶时间</h2>' +
    [
      ['title', '事件名称', 'text'],
      ['date', '日期', 'date'],
      ['endDate', '结束日期（可选）', 'date'],
      ['time', '时间（可选）', 'time'],
      ['url', '原文链接', 'url'],
      ['subjects', '关联对象（逗号分隔）', 'text'],
      ['detail', '备注', 'text'],
    ]
      .map(
        ([field, l, t]) =>
          '<label>' +
          l +
          '<input name="' +
          field +
          '" type="' +
          t +
          '" value="' +
          esc(e[field] || (field === 'date' ? day || todayPT() : '')) +
          '" ' +
          (['title', 'date', 'url'].includes(field) ? 'required' : '') +
          '></label>',
      )
      .join('') +
    '<div class="row"><button type="button" data-act="dismiss">取消</button><button class="primary push">保存日程</button></div><p class="error"></p></form>'
  dialog.showModal()
  dialog.querySelector('form').onsubmit = async (ev) => {
    ev.preventDefault()
    try {
      const data = Object.fromEntries(new FormData(ev.target))
      await call('calendar', {
        ...data,
        id: e.id,
        subjects: data.subjects.split(/[,，]/),
      })
      day = data.date
      month = day.slice(0, 7)
      dialog.close()
      toast('日程已保存')
      await refresh()
    } catch (err) {
      dialog.querySelector('.error').textContent = err.message
    }
  }
}
async function libraryAction(a, id) {
  switch (a) {
    case 'archiveOpen':
      dialog.close()
      page = 'archive'
      archiveId = id
      $('section').scrollTop = 0
      break
    case 'archiveBack':
      archiveId = ''
      break
    case 'archiveTab':
      archiveTab = id
      break
    case 'reportTab':
      reportTab = id
      break
    case 'archiveRun':
    case 'researchInterest': {
      const item = (a === 'archiveRun' ? state.archives : state.interests).find(
        (x) => x.id === id,
      )
      await researchAction('retry', item.text || item.subject, item)
      break
    }
    case 'retype': {
      const r = state.reports.find((x) => x.id === id)
      dialog.innerHTML =
        '<form><h2>修改报告分类</h2><p>仅更改分类，保留原报告及历史档案。</p><select>' +
        typeOptions() +
        '</select><div class="row"><button type="button" data-act="dismiss">取消</button><button class="primary push">保存</button></div></form>'
      dialog.querySelector('select').value = r.category
      dialog.querySelector('form').onsubmit = async (e) => {
        e.preventDefault()
        await call('retype', {
          id,
          category: dialog.querySelector('select').value,
        })
        dialog.close()
        await refresh()
        await researchAction('read', id)
      }
      break
    }
    case 'calendarEdit':
      calendarForm(state.calendar.find((e) => e.id === id))
      break
    case 'calendarDelete':
      if (confirm('移除此日程？')) await call('removeEvent', { id })
      break
    case 'month':
      month = offset(+id)
      day = ''
      break
    case 'today':
      day = todayPT()
      month = day.slice(0, 7)
      break
    case 'jumpDay':
      page = 'calendar'
      month = id.slice(0, 7)
      day = id
      break
    case 'day':
      day = id
      break
    default:
      return false
  }
  return true
}

window.addEventListener('hashchange', () => {
  const next = location.hash.slice(1)
  if (state && Object.hasOwn(pages, next)) {
    dialog.close()
    navigate(next)
    draw()
  }
})
let financeTab = ['股票', '板块', '美债', '申报追踪'].includes(
    remember('financeTab'),
  )
    ? remember('financeTab')
    : '股票',
  financeSymbol = localStorage.financeSymbol || 'NVDA',
  marketPeriod = 'quarterly',
  finChart = null,
  financeVersion = 0
const financeNames = {
  sec_document: 'SEC 原文',
  sec_profile: 'SEC 公司资料',
  sec_facts: 'SEC 财务指标',
  sec_filings: 'SEC 申报',
  stock_market: '行情与技术',
  treasury_curve: '美债曲线',
  sector_rotation: '板块表现',
}
function financeTrace(rows) {
  if (!rows?.length) return ''
  return (
    '<details class="trace"><summary>金融数据 · ' +
    rows.length +
    ' 次查询</summary>' +
    rows
      .map(
        (x) =>
          '<div>' +
          esc(
            (financeNames[x.name] || x.name) +
              ' ' +
              (x.symbol ? stock(x.symbol) : ''),
          ) +
          ' · ' +
          (x.failed ? '未获取' : link(x.source, date(x.retrievedAt) + ' PT')) +
          '</div>',
      )
      .join('') +
    '</details>'
  )
}
const fmtN = (v, d = 2) =>
  Number.isFinite(v)
    ? v.toLocaleString('zh-CN', { maximumFractionDigits: d })
    : '—'
const grid = (headers, rows) =>
  '<div class="scrollgrid"><table><thead><tr>' +
  headers.map((h) => '<th>' + h + '</th>').join('') +
  '</tr></thead><tbody>' +
  rows
    .map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>')
    .join('') +
  '</tbody></table></div>'
const metrics = {
  revenue: '营业收入',
  operating_income: '营业利润',
  net_income: '净利润',
  assets: '总资产',
  liabilities: '总负债',
  stockholders_equity: '股东权益',
  cash_and_equivalents: '现金及等价物',
  operating_cash_flow: '经营现金流',
  capital_expenditures: '购置固定资产',
  productive_assets: '购置生产性资产（可能含无形资产）',
  diluted_eps: '稀释每股收益',
  diluted_shares: '稀释加权股数',
  long_term_debt_current: '一年内到期长期债务',
  long_term_debt_noncurrent: '非流动长期债务',
}
function financePanel() {
  if (finChart) {
    finChart.destroy()
    finChart = null
  }
  const el = $('#financialView')
  el.innerHTML =
    '<div class="financeTabs">' +
    ['股票', '板块', '美债', '申报追踪']
      .map((name, i) =>
        btn(
          'financeTab',
          '',
          ['个股数据', '板块表现', '美债', 'SEC 披露'][i],
          name,
          name === financeTab ? 'current' : '',
        ),
      )
      .join('') +
    '</div>' +
    (financeTab === '股票'
      ? '<form class="row" id="tickerQuery"><input aria-label="美股代码" required pattern="[A-Za-z]{1,6}([.\\-][A-Za-z])?" value="' +
        esc(financeSymbol) +
        '" placeholder="美股代码"><button class="primary">查询</button></form>'
      : '') +
    (financeTab === '股票' && !listing(financeSymbol, stocks)
      ? btn(
          'lookupStock',
          'search',
          '用 Codex 核实名称和市场',
          JSON.stringify([financeSymbol]),
        )
      : '') +
    '<div id="feed"></div>'
  lucide.createIcons()
  if ($('#tickerQuery'))
    $('#tickerQuery').onsubmit = (e) => {
      e.preventDefault()
      financeSymbol = localStorage.financeSymbol = e.target
        .querySelector('input')
        .value.toUpperCase()
      financePanel()
    }
  const id = ++financeVersion
  const symbol = financeSymbol
  if (financeTab === '申报追踪') {
    $('#feed').innerHTML =
      title('关注个股 · 已归档披露') + filingTable(state.filings || [])
    return
  }
  const names =
    financeTab === '板块'
      ? ['sector_rotation']
      : financeTab === '美债'
        ? ['treasury_curve']
        : ['stock_market', 'sec_profile', 'sec_facts', 'sec_filings']
  $('#feed').innerHTML = names
    .map(
      (n) =>
        '<div id="' +
        n +
        '" class="card"><small>' +
        financeNames[n] +
        ' · 加载中…</small></div>',
    )
    .join('')
  for (const name of names) {
    const target = $('#' + name)
    if (name === 'stock_market') {
      finChart = mountStock(target, symbol, { call, stock, esc, grid })
      continue
    }
    call('finance', { name, symbol, period: marketPeriod })
      .then((d) => {
        if (id !== financeVersion || !target.isConnected) return
        const header =
          '<div class="row"><b>' +
          financeNames[name] +
          '</b><small class="push">' +
          link(d.source_url, d.source) +
          ' · 获取于 ' +
          date(d.retrievedAt) +
          ' PT</small></div>'
        let body = '',
          chart
        if (name === 'sec_profile')
          body =
            '<h3>' +
            esc(
              listing(symbol, stocks)
                ? stock(symbol)
                : d.name + '（' + symbol + ' · 美股 · 中文名待核实）',
            ) +
            '</h3>CIK ' +
            esc(d.cik) +
            ' · ' +
            esc(d.exchanges.join(' / ')) +
            ' · 财年末 ' +
            esc(d.fiscal_year_end) +
            '<p>' +
            esc(d.sic_description) +
            '</p>'
        if (name === 'sec_filings') body = filingTable(d.filings)
        if (name === 'sec_facts') {
          const kind = {
            quarter: '单季',
            annual: '全年',
            instant: '时点',
            cumulative: '累计',
            other: '其他',
          }
          body =
            btn(
              'marketPeriod',
              '',
              '季度',
              'quarterly',
              marketPeriod === 'quarterly' ? 'primary' : '',
            ) +
            btn(
              'marketPeriod',
              '',
              '年度',
              'annual',
              marketPeriod === 'annual' ? 'primary' : '',
            ) +
            grid(
              ['项目', '期间', '口径', '披露值', '上年同期', '单位', '来源'],
              d.rows.flatMap((r) =>
                [r.latest, ...r.otherPeriods].map((f, i) => [
                  esc(metrics[r.metric] || r.label) +
                    '<br><small>' +
                    esc(r.concept) +
                    '</small>',
                  esc((f.start ? f.start + ' 至 ' : '') + f.end),
                  kind[f.kind],
                  fmtN(f.value, 5),
                  fmtN(i ? null : r.priorYear?.value, 5),
                  esc(r.unit),
                  link(f.url, f.form + ' · ' + f.filed),
                ]),
              ),
            ) +
            d.warnings
              .map((w) => '<p class="error">' + esc(w) + '</p>')
              .join('') +
            (d.missing.length
              ? '<small>未披露或缺少映射 · ' +
                esc(d.missing.map((m) => metrics[m]).join('、')) +
                '</small>'
              : '')
        }
        if (name === 'sector_rotation') {
          body =
            '<p>截至 ' +
            esc(d.sectors[0].as_of) +
            ' · 相对 SPY · 按可用板块排名</p>' +
            grid(
              [
                'ETF',
                '板块',
                '排名',
                '强度',
                '相对阶段',
                '绝对趋势',
                '20日 %',
                '60日 %',
                '120日 %',
                '252日 %',
                '20日相对 %',
                '最大回撤 %',
              ],
              d.sectors.map((s) => [
                s.symbol,
                s.sector,
                s.rank ?? '—',
                fmtN(s.strength_score),
                s.relative_phase,
                s.absolute_trend,
                ...[
                  s.returns_pct.d20,
                  s.returns_pct.d60,
                  s.returns_pct.d120,
                  s.returns_pct.d252,
                  s.relative_returns_pct.d20,
                  s.risk.max_drawdown_120d_pct,
                ].map((v) => fmtN(v)),
              ]),
            ) +
            (d.unavailable.length
              ? '缺失 · ' + esc(d.unavailable.join('、'))
              : '')
        }
        if (name === 'treasury_curve') {
          body =
            '<h3>10 年 − 2 年　' +
            fmtN(d.spread10Y2Ybp) +
            ' bp</h3><div class="plot"><canvas></canvas></div>' +
            grid(
              ['期限', '收益率 %', '曲线日期'],
              d.points.map((p) => [p.term, fmtN(p.pct), esc(p.asOf || '—')]),
            )
          chart = {
            title: '美债收益率 %',
            labels: d.points.map((p) => p.term),
            values: d.points.map((p) => p.pct),
          }
        }
        target.innerHTML = header + body
        if (chart)
          finChart = new Chart(target.querySelector('canvas'), {
            type: 'line',
            data: {
              labels: chart.labels,
              datasets: [
                {
                  label: chart.title,
                  data: chart.values,
                  borderColor: '#167669',
                  backgroundColor: '#16766911',
                  fill: true,
                  borderWidth: 2,
                  pointRadius: chart.labels.length > 30 ? 0 : 3,
                },
              ],
            },
            options: {
              animation: false,
              maintainAspectRatio: false,
              scales: { x: { ticks: { maxTicksLimit: 8 } } },
            },
          })
      })
      .catch(() => {
        target.innerHTML =
          '<small>' +
          financeNames[name] +
          ' · 数据不可用，请检查美股代码或稍后重试。</small>'
      })
  }
}
function loadFinancialView() {
  financePanel()
}
function filingTable(rows) {
  return rows.length
    ? grid(
        ['股票', '表格', '申报日', '报告期', '事项', '原文'],
        rows.map((r) => [
          esc(stock(r.symbol || financeSymbol)),
          esc(r.form),
          esc(r.filing_date),
          esc(r.report_date || '—'),
          esc(r.items || '—'),
          link(r.primary_document_url || r.filing_index_url, 'SEC') +
            btn(
              'filingSearch',
              'search',
              '检索',
              JSON.stringify({
                symbol: r.symbol || financeSymbol,
                form: r.form,
                accession: r.accession_number,
              }),
            ),
        ]),
      )
    : empty('暂无已归档的申报。小时报告会检查已启用的美股关注。')
}

function openFilingSearch(params) {
  dialog.innerHTML =
    '<div class="row"><b>' +
    esc(stock(params.symbol) + ' · ' + params.form) +
    '</b>' +
    btn('dismiss', 'x', '关闭', '', 'push') +
    '</div><p>在申报主文档中查找英文原文。最多展示 4 个匹配片段，不含附件。</p><form class="row" id="secSearch"><input name="keyword" required maxlength="100" placeholder="如 revenue 或 intangible assets"><button class="primary">查找</button></form><div id="matches"></div>'
  dialog.showModal()
  lucide.createIcons()
  const matches = $('#matches')
  $('#secSearch').onsubmit = async (e) => {
    e.preventDefault()
    const form = e.currentTarget
    const keyword = form.elements.keyword.value.trim()
    if (!keyword) return
    form.querySelector('button').disabled = true
    matches.textContent = '获取 SEC 原文…'
    try {
      const result = await call('finance', {
        ...params,
        name: 'sec_document',
        keyword,
      })
      matches.innerHTML =
        link(result.source_url, '打开完整申报') +
        cards(
          result.excerpts,
          (x) => '<pre class="prompt-preview">' + esc(x.excerpt) + '</pre>',
          '未找到匹配片段，可更换关键词或打开完整申报。',
        )
    } catch {
      matches.textContent = '无法读取这份申报，请通过 SEC 链接查看原文。'
    } finally {
      form.querySelector('button').disabled = false
    }
  }
}

let inboxTab = '',
  discoverTab = '待审'
function countFor(k) {
  const rows = state.notifications || []
  if (k === 'inbox') return rows.filter((n) => !n.read).length
  if (k === 'discover')
    return rows.filter(
      (n) =>
        n.status === '待审' && permitted(n, state.marketPreference, stocks),
    ).length
  return 0
}
function badge(k) {
  const count = countFor(k)
  return count ? '<span class="counter">' + count + '</span>' : ''
}
function noticePage() {
  const watching = page === 'watching',
    discover = watching || page === 'discover'
  const tab = watching ? '观察中' : discover ? discoverTab : inboxTab
  const rows = (state.notifications || []).filter((n) =>
    discover
      ? n.kind === '推荐' &&
        (!tab || n.status === tab) &&
        (tab !== '待审' || permitted(n, state.marketPreference, stocks))
      : !tab || (tab === '未读' ? !n.read : n.kind === tab),
  )
  return (
    title(
      watching ? '观察名单' : discover ? '推荐发现' : '通知中心',
      discover
        ? btn('page', 'layers', '我的关注', 'interests')
        : btn('markAll', 'check-check', '全部已读'),
    ) +
    (watching
      ? '<p>保留验证条件，确认后可加入关注。</p>'
      : discover
        ? '<p>待审个股 · ' +
          esc(marketOf(state).join('、')) +
          '　全部可查看其他市场的历史推荐。忽略后 30 天内不重复推荐。</p>' +
          btn('page', 'settings', '市场偏好', 'market')
        : '<div class="row notice-intro"><small>' +
          countFor('inbox') +
          ' 条未读 · ' +
          esc(permissionLabel(state.notifyPrefs?.permission)) +
          '</small>' +
          btn('page', 'settings', '提醒设置', 'notifications', 'push') +
          '</div>') +
    (watching
      ? ''
      : filters(
          discover ? 'discoverTab' : 'inboxTab',
          tab,
          discover
            ? ['待审', '已关注', '已忽略']
            : ['未读', '情报', '快讯', '推荐', '日历'],
        )) +
    cards(
      rows,
      (n) => {
        const label = n.level || n.kind
        const active = ['待审', '观察中'].includes(n.status)
        return (
          '<div class="card notice ' +
          (n.read ? '' : 'unread') +
          '"><div class="row"><span class="tag ' +
          (label === '重大'
            ? 'red'
            : label === '重要'
              ? 'amber'
              : label === '推荐'
                ? 'purple'
                : '') +
          '">' +
          esc(label) +
          '</span><small>' +
          esc(
            [n.category, n.status, n.stage, date(n.created) + ' PT']
              .filter(Boolean)
              .join(' · '),
          ) +
          '</small>' +
          (n.read ? '' : btn('markRead', 'check', '已读', n.id, 'push')) +
          '</div><h3>' +
          esc(noticeName(n)) +
          '</h3><p>' +
          esc(n.body) +
          '</p>' +
          (n.verify
            ? '<p class="verify"><b>下次验证</b>　' + esc(n.verify) + '</p>'
            : '') +
          '<div class="row notice-actions">' +
          (active
            ? btn('decision', 'plus', '加入关注', n.id + '/已关注', 'primary') +
              (n.status === '待审'
                ? btn('decision', 'eye', '观察', n.id + '/观察中')
                : '') +
              btn('decision', 'eye-off', '忽略', n.id + '/已忽略')
            : '') +
          btn(
            'noticeOpen',
            n.kind === '日历' ? 'calendar-days' : 'file-text',
            n.newsId ? '查看快讯' : n.kind === '日历' ? '查看日程' : '查看报告',
            n.id,
          ) +
          link(n.url, '来源') +
          '</div></div>'
        )
      },
      discover
        ? '暂无此类推荐。下一轮研究发现有持续跟踪价值的新证据时会在这里显示。'
        : '暂无此类通知。',
    )
  )
}
function permissionLabel(value) {
  return (
    {
      allowed: 'macOS 已授权',
      silent: '系统仅静默投递',
      unknown: '等待 macOS 授权',
      denied: '已拒绝，请在系统设置 → 通知 → Meridian 中开启',
      unavailable: '本机不支持桌面通知',
      error: '无法连接通知助手',
    }[value] || '检查通知权限中'
  )
}
function noticeSettings() {
  const p = state.notifyPrefs || {}
  return (
    '<div class="card notice-config"><h3>通知与提醒</h3><p>' +
    esc(permissionLabel(p.permission)) +
    '</p><label><input type="checkbox" id="desktopNotices" ' +
    (p.desktop ? 'checked' : '') +
    '> macOS 桌面通知</label><label><input type="checkbox" id="calendarNotices" ' +
    (p.calendar ? 'checked' : '') +
    '> 日历提前提醒</label><label>每日桌面通知上限 <input id="dailyNotices" type="number" min="1" max="50" value="' +
    (p.limit || 6) +
    '"></label><p>00:00–07:00 静默。定时事件提前一天和一小时提醒，凌晨场次提前至前一晚。无时间的事件在前一天 18:00 提醒。超过上限的消息保留在通知中心。</p><div class="row">' +
    btn('notifySave', 'check', '保存设置', '', 'primary') +
    btn('notifyTest', 'bell-ring', '测试通知') +
    (p.permission === 'allowed'
      ? ''
      : btn('notifyPermission', 'shield-check', '检查授权')) +
    '</div></div>'
  )
}

let tgInvite = null
function telegramPage() {
  const t = state.telegram
  if (!t) return empty('请重启服务以加载 Telegram 设置。')
  const p = t.prefs
  const invite =
    tgInvite &&
    tgInvite.expires > Date.now() &&
    t.pairUntil === tgInvite.expires
  return (
    '<div id="tgPanel" data-state="' +
    esc(JSON.stringify(t)) +
    '">' +
    title(
      'Telegram 私人助手',
      btn('page', 'arrow-left', '偏好设置', 'settings'),
    ) +
    '<div class="card tg"><div class="row"><b>' +
    esc(t.username ? '@' + t.username : '连接专用机器人') +
    '</b><span class="tag push">' +
    (t.owner
      ? t.online
        ? '在线'
        : '连接中'
      : t.pending
        ? '等待确认'
        : t.configured
          ? '等待配对'
          : '未连接') +
    '</span></div>' +
    (t.problem ? '<p class="error">' + esc(t.problem) + '</p>' : '') +
    (!t.configured
      ? '<ol><li>在 ' +
        link('https://t.me/BotFather', '@BotFather') +
        ' 发送 <code>/newbot</code>，按提示设置机器人名称和用户名。</li><li>把 BotFather 返回的 Token 粘贴到下方。请使用专用机器人，避免影响其他服务。</li><li>打开配对链接，在 Telegram 点「开始」，回到此页核对并确认账号。</li></ol><label>Bot Token<input type="password" id="tgToken" autocomplete="off" spellcheck="false" placeholder="仅保存到本机"></label>' +
        btn('tgConnect', 'link', '验证并生成配对链接', '', 'primary')
      : t.owner
        ? '<h3>' +
          esc(t.displayName) +
          '</h3><p>已绑定私人账号 · ' +
          esc(t.owner) +
          '</p>' +
          link('https://t.me/' + t.username, '在 Telegram 打开') +
          btn('tgTest', 'send', '发送测试消息')
        : t.pending
          ? '<h3>请核对发起配对的账号</h3><p>' +
            esc(t.pending.name) +
            ' · ID ' +
            esc(t.pending.id) +
            '</p><p>确认后，此账号可以查看本地研究、发起 Codex 对话和接收推送。若不是你本人，请重新生成链接。</p>' +
            btn('tgConfirm', 'check', '确认绑定此账号', '', 'primary') +
            btn('tgPair', 'rotate-cw', '重新配对')
          : '<p>配对链接限用一次，有效期 10 分钟。打开链接并点「开始」，再回到这里确认。请勿转发。</p>' +
            (invite
              ? '<img width="210" height="210" alt="Telegram 一次性配对二维码" src="' +
                esc(tgInvite.qr) +
                '"><p>手机扫码，或 ' +
                link(tgInvite.link, '打开 Telegram 完成配对') +
                '</p>'
              : '') +
            btn(
              'tgPair',
              'refresh-cw',
              invite ? '重新生成链接' : '生成新配对链接',
            )) +
    (t.configured
      ? btn('tgDisconnect', 'unlink', '断开并删除本机 Token')
      : '') +
    '<p class="error" id="tgError"></p></div>' +
    (t.owner
      ? '<div class="card notice-config"><h3>主动推送</h3><label><input type="checkbox" id="tgAlerts" ' +
        (p.alerts ? 'checked' : '') +
        '> 重要情报、快讯和推荐</label><label><input type="checkbox" id="tgCalendar" ' +
        (p.calendar ? 'checked' : '') +
        '> 日历提醒</label><label>报告推送 <select id="tgReports">' +
        [
          ['morning', '早间简报及深研'],
          ['all', '所有新报告'],
          ['off', '关闭'],
        ]
          .map(
            ([k, v]) =>
              '<option value="' +
              k +
              '" ' +
              (p.reports === k ? 'selected' : '') +
              '>' +
              v +
              '</option>',
          )
          .join('') +
        '</select></label><p>每天 00:00–07:00 洛杉矶时间暂停主动推送。手动发消息仍可查询。不会推送绑定前的记录。</p>' +
        btn('tgPrefs', 'check', '保存推送设置', '', 'primary') +
        '</div>'
      : '') +
    '<div class="card tg"><h3>手机上可以做什么</h3><p>直接提问，或回复报告卡片继续追问。设置变更和启动深研都需要确认。</p><p><code>/brief</code> 最新简报　<code>/reports</code> 下载报告　<code>/news</code> 重要情报</p><p><code>/research 研究问题</code> 深度研究　<code>/jobs</code> 进度　<code>/stop</code> 停止回答</p><p><code>/watchlist</code> 关注管理　<code>/discover</code> 推荐　<code>/calendar</code> 日程</p><p><code>/market</code> 市场概览　<code>/thesis</code> 观点　<code>/new</code> 新对话</p><small>Mac 需唤醒且联网。Telegram 机器人消息为云端聊天，请勿发送密码或账户凭据。Bot Token 存放于仅当前用户可读写的本机文件中。</small></div></div>'
  )
}
async function telegramAction(op) {
  if (
    op === 'tgDisconnect' &&
    !confirm('断开机器人并清除本机 Token？已保存的聊天和研究记录会保留。')
  )
    return
  const payload = {}
  if (op === 'tgConnect') {
    payload.token = $('#tgToken').value.trim()
    $('#tgToken').value = ''
  }
  if (op === 'tgConfirm') payload.nonce = state.telegram.pending?.nonce
  if (op === 'tgPrefs')
    Object.assign(payload, {
      alerts: $('#tgAlerts').checked,
      calendar: $('#tgCalendar').checked,
      reports: $('#tgReports').value,
    })
  const b = $('[data-act=' + op + ']')
  b.disabled = true
  try {
    const result = await call(op, payload)
    tgInvite = result.link ? result : null
    // Pairing codes live only in memory. Re-fetch even if the persisted version is unchanged.
    etag = ''
    if (tgInvite) {
      state.telegram.pairUntil = tgInvite.expires
      state.telegram.pending = null
      if ($('#tgPanel')) delete $('#tgPanel').dataset.state
    }
    view = ''
    await refresh()
    draw()
    if (op === 'tgTest') toast('测试消息已提交至 Telegram')
    if (op === 'tgPrefs') toast('推送设置已保存')
  } catch (e) {
    if ($('#tgError')) $('#tgError').textContent = e.message
    else toast(e.message)
  } finally {
    b.disabled = false
  }
}
window.matchMedia('(max-width: 1040px)').addEventListener('change', (e) => {
  if (e.matches && panel && page !== 'chat') {
    panel = false
    if (state) draw()
  }
})

let newsTab = '已判断',
  newsSeq = 0
async function loadNews() {
  const element = $('#newsPanel'),
    seq = ++newsSeq
  if (!element) return
  try {
    const f = await call('newsFeed')
    if (seq !== newsSeq || !element.isConnected) return
    const enabled = f.prefs.enabled && f.prefs.decision
    const rows =
      newsTab === '重要'
        ? f.important
        : newsTab === '已判断'
          ? f.judged
          : f.rows
    element.innerHTML =
      title(
        '实时快讯',
        btn(
          'newsToggle',
          enabled ? 'pause' : 'play',
          enabled ? '暂停判断' : '启用判断',
        ),
      ) +
      '<div class="card"><b>Alpaca · ' +
      esc(f.status) +
      '　/　Codex Luna Low · ' +
      (enabled ? (f.running ? '判断中' : '已启用') : '已暂停') +
      '</b><p>近一小时 ' +
      (f.stats.lastHour || 0) +
      ' 条　今日已判断 ' +
      f.usage.stories +
      ' 条　已调用 ' +
      f.usage.requests +
      ' 批　待完成 ' +
      f.pending +
      ' 条</p><small>首条等待 60 秒，满 15 条提前开始。75 分起提醒，洛杉矶时间 00:00–07:00 静默。' +
      (f.prefs.auto ? '重大快讯可触发深研。' : '自动深研已关闭。') +
      '</small>' +
      (f.apiError || f.restError
        ? '<p role="alert">' +
          esc([f.apiError, f.restError].filter(Boolean).join(' · ')) +
          '</p>'
        : '') +
      '</div>' +
      filters('newsTab', newsTab, ['已判断', '重要']) +
      cards(
        rows,
        (n) => {
          const level = {
            critical: '重大',
            high: '重要',
            watch: '跟踪',
            routine: '常规',
          }[n.impact]
          const relevance = {
            direct: '直接相关',
            indirect: '间接相关',
            unrelated: '无明确关联',
          }[n.relevance]
          return (
            '<article class="card ' +
            (n.score >= 75 ? 'newsPriority' : '') +
            '"><small>' +
            date(n.created) +
            ' PT · ' +
            esc(n.source) +
            '　' +
            n.symbols
              .map((s) => {
                const name = newsName(s, n, stocks)
                const id = JSON.stringify([s, n.id])
                if (
                  !name.endsWith('（市场待核实）') ||
                  !/^[a-z0-9.-]{1,20}$/i.test(s)
                )
                  return esc(name)
                return btn(
                  'lookupStock',
                  'search',
                  s +
                    (lookingUp.has(id) ? ' · 核实中' : ' · 用 Codex 核实市场'),
                  id,
                )
              })
              .join('　/　') +
            '</small><h3>' +
            esc(n.title) +
            '</h3>' +
            (level
              ? '<b>' +
                level +
                ' ' +
                n.score +
                ' 分</b>　' +
                esc(
                  [relevance, n.direction, n.method, n.preview ? '补测' : '']
                    .filter(Boolean)
                    .join(' · '),
                ) +
                '<p>' +
                esc(n.reason) +
                '</p>'
              : '<small>' +
                (n.lunaPending
                  ? '待判断'
                  : n.duplicate
                    ? '重复快讯'
                    : n.attempts
                      ? '判断失败'
                      : '未判断') +
                '</small>　') +
            link(n.url, '查看原文') +
            '</article>'
          )
        },
        newsTab === '已判断'
          ? '暂无 Luna 判断，可切换到「全部」查看原始快讯。'
          : '暂无快讯',
      )
    lucide.createIcons()
  } catch (e) {
    if (seq === newsSeq) element.textContent = e.message
  }
}
setInterval(() => {
  if (page === 'news' && !document.hidden) loadNews()
}, 10000)
