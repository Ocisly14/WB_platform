import { setTimeout as wait } from 'node:timers/promises'
import { readFileSync, writeFileSync, unlinkSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
const file = 'data/telegram.token'
export const tokenFile = {
  read() {
    try {
      return readFileSync(file, 'utf8').trim()
    } catch {
      return ''
    }
  },
  save(value) {
    if (!value) {
      try {
        unlinkSync(file)
      } catch (e) {
        if (e.code !== 'ENOENT') throw e
      }
      return
    }
    const temp = file + '.' + randomUUID()
    writeFileSync(temp, value, { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  },
}
export async function telegramRequest(token, method, body, signal) {
  const url = 'https://api.telegram.org/bot' + token + '/' + method
  const file = body instanceof FormData
  for (let i = 0; i < 2; i++) {
    let response, result
    try {
      response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(method === 'getUpdates' ? 40000 : 25000),
        ]),
        headers: file ? {} : { 'Content-Type': 'application/json' },
        body: file ? body : JSON.stringify(body),
      })
      result = await response.json()
    } catch {
      throw Error('Telegram 网络连接失败')
    }
    if (result.ok) return result.result
    const delay = result.parameters?.retry_after
    if (response.status === 429 && i === 0 && delay > 0 && delay <= 20) {
      await wait(delay * 1000, undefined, { signal })
      continue
    }
    throw Error(
      {
        401: 'Bot Token 无效或已撤销',
        403: '机器人已被阻止',
        409: '该机器人正在被其他服务使用',
        429: 'Telegram 请求过于频繁',
      }[response.status] || 'Telegram API 请求失败',
    )
  }
}
export function splitText(text) {
  const chunks = []
  let rest = String(text || '').trim()
  while (rest.length > 3800) {
    let end = rest.lastIndexOf('\n', 3800)
    if (end < 1800) end = 3800
    if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--
    chunks.push(rest.slice(0, end))
    rest = rest.slice(end).trimStart()
  }
  if (rest) chunks.push(rest)
  return chunks
}
