import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  p.setDefaultTimeout(5000)
  const errors = []
  p.on('pageerror', (e) => {
    console.log(e.message)
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 220))
  })
  await p.goto('http://127.0.0.1:4397')
  const reports = await p.evaluate(
    async () => (await (await fetch('/state')).json()).reports,
  )
  for (const width of [1400, 390]) {
    await p.setViewportSize({ width, height: 900 })
    await p.reload()
    for (const r of reports.slice(0, 2)) {
      await p
        .locator('.report[data-id="' + r.id + '"]')
        .first()
        .click()
      const doc = p.locator('financial-report')
      await doc.locator('h2').first().waitFor()
      assert.equal(await doc.locator('h1').first().textContent(), r.title)
      await p.evaluate(() => document.fonts.ready)
      const info = await doc.evaluate((el) => {
        const q = (s) => el.shadowRoot.querySelector(s)
        const dialog = el.closest('dialog')
        return [
          getComputedStyle(q('h2')).fontSize,
          getComputedStyle(q('h2')).borderBottomWidth,
          dialog.scrollWidth - dialog.clientWidth,
          el.shadowRoot.querySelectorAll('table').length,
          q('table') && getComputedStyle(q('table').parentNode).overflowX,
        ]
      })
      console.log(width, r.kind, info)
      assert.deepEqual(info.slice(0, 3), ['17px', '1px', 0])
      if (info[3]) assert.equal(info[4], 'auto')
      await p.screenshot({
        path: '/tmp/report-' + width + '-' + r.kind + '.png',
      })
      await doc.getByRole('button', { name: '展开来源' }).click()
      await doc.getByText('收起来源').waitFor()
      assert.ok((await doc.locator('a').count()) >= r.sources.length)
      const download = p.waitForEvent('download')
      await p.locator('[data-act=export]').click()
      assert.match((await download).suggestedFilename(), /\.md$/)
      await p.locator('[data-act=dismiss]').click()
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
