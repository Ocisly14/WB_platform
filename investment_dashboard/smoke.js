import { ask } from './codex.js'
const run = (prompt, threadId) =>
  ask({
    prompt,
    threadId,
    signal: AbortSignal.timeout(90000),
    onEvent: (e) => process.stdout.write(e.delta || '.'),
  })
const first = await run('仅回复代号 Iris-713，不要搜索。')
const second = await run('我刚才给的代号是什么？只回复代号。', first.threadId)
if (!second.text.includes('713')) throw Error('未恢复')
console.log(' 会话恢复成功')
