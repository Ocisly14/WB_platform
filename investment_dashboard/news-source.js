import { setTimeout as delay } from 'node:timers/promises'
const iso = (t) => new Date(t).toISOString()
export function newsAuth() {
  const key = process.env.ALPACA_API_KEY_ID,
    secret = process.env.ALPACA_API_SECRET_KEY
  if (!key || !secret) throw Error('未配置 Alpaca')
  return { key, secret }
}
export async function history(start, end, consume, maxPages = 400, signal) {
  const { key, secret } = newsAuth()
  const base = 'https://data.alpaca.markets/v1beta1/news'
  let token = null,
    pages = 0
  do {
    const params = new URLSearchParams({
      start: iso(start),
      end: iso(end),
      limit: '50',
      sort: 'desc',
      include_content: 'false',
    })
    if (token) params.set('page_token', token)
    const r = await fetch(base + '?' + params, {
      headers: { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret },
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
        : AbortSignal.timeout(20000),
    })
    if (!r.ok) throw Error('Alpaca News ' + r.status)
    const body = await r.json()
    pages++
    await consume(body.news || [], pages)
    token = body.next_page_token
    if (token) await delay(410, undefined, { signal })
  } while (token && pages < maxPages)
  return { pages, complete: !token }
}
export function connectNews({ onState, onStory, onClose }) {
  const auth = newsAuth()
  const socket = new WebSocket('wss://stream.data.alpaca.markets/v1beta1/news')
  const timeout = setTimeout(() => socket.close(), 15000)
  socket.onmessage = (e) => {
    try {
      for (const m of JSON.parse(e.data)) {
        if (m.T === 'success' && m.msg === 'connected')
          socket.send(JSON.stringify({ action: 'auth', ...auth }))
        else if (m.T === 'success' && m.msg === 'authenticated')
          socket.send(JSON.stringify({ action: 'subscribe', news: ['*'] }))
        else if (m.T === 'subscription' && m.news?.includes('*')) {
          clearTimeout(timeout)
          onState('已订阅')
        } else if (m.T === 'error') {
          onState('订阅失败 ' + m.code)
          socket.close()
        } else if (m.T === 'n') onStory(m)
      }
    } catch {
      onState('快讯处理异常')
    }
  }
  socket.onerror = () => onState('连接异常')
  socket.onclose = () => {
    clearTimeout(timeout)
    onClose()
  }
  return socket
}
