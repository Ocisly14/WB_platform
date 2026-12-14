import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const p = await browser.newPage({ viewport: { width: 1430, height: 960 } })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.setDefaultTimeout(25000)
  await p.goto('http://127.0.0.1:4397/#finance')
  for (const q of [
    '#stock_market canvas',
    '#sec_profile h3',
    '#sec_filings a',
    '#sec_facts table',
  ])
    await p.waitForSelector(q)
  await p.screenshot({ path: '/tmp/md-finance.png' })
  await p.locator('[data-act=filingSearch]').first().click()
  await p.fill('#secSearch input', 'intangible assets')
  await p.click('#secSearch button')
  await p.waitForSelector('#matches pre')
  console.log('SEC excerpts', await p.locator('#matches pre').count())
  await p.click('dialog [data-act=dismiss]')
  console.log('quarterly', await p.locator('#sec_facts tbody tr').count())
  await p.locator('[data-id=annual]').click()
  await p.locator('#sec_facts').getByText('全年').first().waitFor()
  for (const [tab, selector] of [
    ['板块表现', '#sector_rotation'],
    ['美债', '#treasury_curve'],
  ]) {
    await p.getByRole('button', { name: tab, exact: true }).click()
    await p.waitForSelector(selector + ' tbody')
    console.log(tab, await p.locator(selector + ' tbody tr').count())
  }
  await p.setViewportSize({ width: 390, height: 812 })
  await p.reload()
  await p.locator('[data-act=financeTab][data-id=股票]').click()
  await p.waitForSelector('#sec_facts table')
  console.log(
    'mobile',
    await p.evaluate(() => document.querySelector('section').scrollWidth),
  )
  await p.screenshot({ path: '/tmp/md-finance-phone.png' })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
