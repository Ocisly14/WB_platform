import { navigatorFor } from './smoke-navigation.js'
import { chromium } from 'playwright-core'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1370, height: 840 } })
  p.on('pageerror', (e) => console.log(e.message))
  await p.goto('http://127.0.0.1:' + (process.env.PORT || 4399))
  p.setDefaultTimeout(5000)
  const click = (a) =>
    p
      .locator('[data-act="' + a + '"]')
      .first()
      .click()
  const page = navigatorFor(p)
  await p.waitForSelector('.hero')
  await p.screenshot({ path: '/tmp/invd.png' })
  for (const k of [
    'reports',
    'jobs',
    'thesis',
    'events',
    'settings',
    'interests',
  ])
    await page(k)
  if (process.env.TEST) {
    await click('edit')
    await p.fill('dialog textarea', 'test interest')
    await p.click('form .primary')
    await p.getByText('test interest').waitFor()
    await click('toggle')
    await p.getByText('已暂停', { exact: true }).waitFor()
    p.on('dialog', (d) => d.accept())
    await click('forget')
    await p.getByText('test interest').waitFor({ state: 'detached' })
  } else if (
    (await p.locator('[data-act=read]').count()) ||
    (await p.evaluate(
      async () => (await (await fetch('/state')).json()).reports.length,
    ))
  ) {
    await page('reports')
    await click('read')
    await click('ask')
    await p.waitForSelector('[data-act=unref]')
    console.log('报告追问通过')
  }
  await page('home')
  await p.setViewportSize({ width: 390, height: 820 })
  await p.reload()
  await p.waitForSelector('.hero')
  console.log('mobile width', await p.evaluate(() => document.body.scrollWidth))
} finally {
  await browser.close()
}
