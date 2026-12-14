import { navigatorFor } from './smoke-navigation.js'
import { chromium } from 'playwright-core'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
const dir = mkdtempSync(join(tmpdir(), 'market-test-')),
  DB = join(dir, 'test.sqlite')
const db = new DatabaseSync(DB)
db.exec('create table records(kind text,id text primary key,value text)')
for (const [id, subject] of ['6857.T', '6954.T', 'RKLB'].entries()) {
  const row = {
    id: String(id),
    kind: '推荐',
    category: '个股',
    subject,
    status: '待审',
    title: subject,
    created: Date.now(),
    body: 'test',
    url: 'https://example.com',
  }
  db.prepare("insert into records values('notification',?,?)").run(
    row.id,
    JSON.stringify(row),
  )
  db.prepare("insert into records values('interest',?,?)").run(
    'i' + id,
    JSON.stringify({ ...row, id: 'i' + id, text: subject, priority: '高' }),
  )
}
db.close()
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, PORT: '4499', TEST_MODE: '1', DB },
  stdio: ['ignore', 'ignore', 'inherit'],
})
let browser
try {
  await sleep(650)
  assert.equal(server.exitCode, null)
  browser = await chromium.launch({ channel: 'chrome' })
  const p = await browser.newPage({ viewport: { width: 1366, height: 880 } })
  const errors = []
  p.on('pageerror', (e) => {
    console.log(e)
    errors.push(e)
  })
  p.setDefaultTimeout(4500)
  const go = navigatorFor(p)
  await p.goto('http://127.0.0.1:4499/#discover')
  await p.waitForSelector('.notice')
  console.log(await p.locator('.notice h3').allTextContents())
  assert.match(
    await p.locator('section').innerText(),
    /爱德万 Advantest（6857.T · 日股）/,
  )
  await go('market')
  await p.click('[data-id="美股"]')
  await p.waitForSelector('[data-id="美股"][aria-pressed=true]')
  await p.click('[data-id="日股"]')
  await p.waitForSelector('[data-id="日股"][aria-pressed=true]')
  await p.reload()
  await p.waitForSelector('[data-id="日股"][aria-pressed=true]')
  await p.waitForSelector('[data-id="美股"][aria-pressed=true]')
  assert.equal(
    await p.locator('[data-act=marketChoice][aria-pressed=true]').count(),
    2,
  )
  await go('discover')
  await p.waitForSelector('.notice')
  assert.equal(await p.locator('.notice').count(), 3)
  await go('market')
  await p.click('[data-id="日股"]')
  await p.waitForSelector('[data-id="日股"][aria-pressed=false]')
  await p.waitForSelector('[data-id="美股"][aria-pressed=true]')
  await go('discover')
  await p.waitForSelector('.notice')
  assert.equal(await p.locator('.notice').count(), 1)
  await go('archive')
  await p.waitForSelector('.dossier')
  assert.match(await p.locator('section').innerText(), /发那科 FANUC/)
  await go('market')
  await p.click('[data-id="全球"]')
  await p.waitForSelector('[data-id="全球"][aria-pressed=true]')
  await p.click('summary')
  await p.fill('[name="symbol"]', 'RKLB')
  await p.locator('[name="symbol"]').blur()
  assert.equal(await p.inputValue('[name=zh]'), '火箭实验室')
  await p.fill('[name=zh]', '测试名称')
  await p.click('#stockForm button')
  await p.waitForSelector('output:not([hidden])')
  await go('discover')
  await p.waitForSelector('.notice')
  assert.equal(await p.locator('.notice').count(), 3)
  assert.match(await p.locator('section').innerText(), /测试名称/)
  await go('market')
  await p.setViewportSize({ width: 390, height: 820 })
  await p.waitForSelector('#marketSettings')
  const width = await p
    .locator('section')
    .evaluate((el) => [el.scrollWidth, el.clientWidth])
  console.log('mobile', width)
  assert.ok(width[0] <= width[1] + 1)
  assert.deepEqual(errors, [])
  console.log('market smoke passed')
} finally {
  await browser?.close()
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
