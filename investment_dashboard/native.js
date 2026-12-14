import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
const run = promisify(execFile)
export async function native(mode, n = {}) {
  if (process.platform !== 'darwin') return 'unavailable'
  const file = resolve('data', randomUUID() + '.response')
  try {
    const args = [
      '-g',
      '-n',
      '-W',
      '--stdout',
      file,
      resolve('data/Meridian.app'),
      '--args',
      mode,
    ]
    if (mode === 'send')
      args.push(n.id, n.title.slice(0, 90), n.body.slice(0, 150))
    await run('/usr/bin/open', args, {
      timeout: mode === 'request' ? 60000 : 15000,
    })
    const result = (await readFile(file, 'utf8')).trim()
    return ['sent', 'unknown', 'allowed', 'silent', 'denied'].includes(result)
      ? result
      : 'error'
  } catch {
    return 'error'
  } finally {
    await unlink(file).catch(() => {})
  }
}
