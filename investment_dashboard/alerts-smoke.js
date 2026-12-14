import { navigatorFor } from './smoke-navigation.js'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
const url = 'http://127.0.0.1:4398'
try {
  const p = await browser.newPage({ viewport: { width: 1420, height: 890 } })
  p.setDefaultTimeout(5000)
  const errors = []
  p.on('pageerror', (e) => {
    console.log(e.message)
    errors.push(e.message)
  })
  const go = navigatorFor(p)
  const click = (k) =>
    p
      .locator('[data-act="' + k + '"]')
      .first()
      .click()
  const state = async () => await (await fetch(url + '/state')).json()
  await p.goto(url + '/#inbox')
  await p.waitForSelector('.notice.unread')
  await p.screenshot({ path: '/tmp/md-inbox.png' })
  await click('markRead')
  await click('markAll')
  await p.waitForSelector('.notice.unread', { state: 'detached' })
  await go('discover')
  await p.waitForSelector('.notice')
  await p.screenshot({ path: '/tmp/md-discover.png' })
  const before = (await state()).interests.length
  await p.getByRole('button', { name: '观察', exact: true }).first().click()
  await go('watching')
  p.on('dialog', (d) => d.accept())
  await p.getByRole('button', { name: '加入关注', exact: true }).first().click()
  await p.waitForFunction(
    async (n) =>
      (await (await fetch('/state')).json()).interests.length === n + 1,
    before,
  )
  await go('discover')
  await p.getByRole('button', { name: '忽略', exact: true }).first().click()
  await go('notifications')
  await p.fill('#dailyNotices', '4')
  await click('notifySave')
  await p.reload()
  assert.equal(await p.inputValue('#dailyNotices'), '4')
  await p.setViewportSize({ width: 390, height: 820 })
  await p.goto(url + '/#inbox')
  await p.waitForSelector('.notice')
  console.log(
    'mobile',
    await p.evaluate(() => document.querySelector('section').scrollWidth),
  )
  assert.deepEqual(errors, [])
  console.log('通知、观察、接受、忽略、保存设置通过')
} finally {
  await browser.close()
}
