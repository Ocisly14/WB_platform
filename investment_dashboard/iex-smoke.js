import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1050 } })
  const errors = [],
    calls = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('request', (r) => {
    if (r.url().endsWith('/api')) {
      const q = r.postDataJSON()
      if (q.op === 'finance') calls.push(q.name)
    }
  })
  p.setDefaultTimeout(20000)
  const url = 'http://127.0.0.1:4397/#finance'
  await p.goto(url)
  const waitLive = () =>
    p.waitForFunction(
      () =>
        document.querySelector('.quoteInfo')?.dataset.mode === 'live' &&
        document.querySelector('.book')?.textContent.includes('$') &&
        document.querySelector('.chartNote')?.textContent.includes('根'),
    )
  await waitLive()
  const quote = p.locator('.quoteInfo')
  const first = await quote.innerText()
  await p.waitForFunction(
    (old) => document.querySelector('.quoteInfo').innerText !== old,
    first,
  )
  console.log('live', await quote.innerText())
  await p.locator('[data-range="1D"]').click()
  await p.waitForFunction(
    () =>
      document.querySelector('.barInfo')?.textContent.includes('PT') &&
      document.querySelector('.chartNote').textContent.includes('根'),
  )
  const info = await p.locator('.barInfo').innerText()
  await p.waitForFunction(
    (old) => document.querySelector('.barInfo').innerText !== old,
    info,
  )
  console.log('bars', info, await p.locator('.barInfo').innerText())
  await p.locator('#stock_market').screenshot({ path: '/tmp/iex-current.png' })
  let count = 0
  await p.route('**/prices?*', (route) => {
    if (++count === 1)
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: 'retry: 3000\n\ndata: {"mode":"rest","reason":"simulated outage"}\n\n',
      })
    return route.continue()
  })
  calls.length = 0
  await p.reload()
  await p.waitForSelector('.quoteInfo[data-mode="rest"]')
  await p.waitForFunction(
    () =>
      document.querySelector('.quoteInfo strong')?.textContent.includes('$') &&
      document.querySelector('.chartNote')?.textContent.includes('根'),
  )
  console.log('rest', await quote.innerText())
  assert.ok(calls.includes('stock_chart') && calls.includes('stock_market'))
  await waitLive()
  console.log('reconnected', count)
  await p.fill('#tickerQuery input', 'AAPL')
  await p.press('#tickerQuery input', 'Enter')
  await p.waitForFunction(() =>
    document.querySelector('.stockHeading').textContent.includes('AAPL'),
  )
  await waitLive()
  console.log('switch', await quote.innerText())
  await p.setViewportSize({ width: 390, height: 960 })
  assert.ok(
    await p
      .locator('section')
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  )
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
