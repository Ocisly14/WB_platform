import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1120 } })
  const errors = [],
    requests = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('request', (r) => {
    if (r.url().endsWith('/api')) {
      const b = r.postDataJSON()
      if (b.op === 'finance') requests.push(b.name)
    }
  })
  p.setDefaultTimeout(16000)
  if (process.env.WAIT) {
    await p.route('**/prices?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: 'retry: 10000\n\ndata: {"mode":"rest"}\n\n',
      }),
    )
  }
  await p.goto('http://127.0.0.1:4397/#finance')
  const ready = () =>
    p.waitForFunction(() =>
      document.querySelector('.chartNote')?.textContent.includes('根'),
    )
  await ready()
  await p.waitForSelector('.quoteInfo strong')
  const chart = p.locator('#stock_market')
  console.log((await chart.innerText()).slice(0, 400))
  await chart.screenshot({ path: '/tmp/md-chart.png' })
  await chart.locator('select').selectOption('1Min')
  await ready()
  assert.equal(
    await chart.locator('[data-range="5D"]').getAttribute('aria-pressed'),
    'true',
  )
  const button = (k, v) => chart.locator('[data-' + k + '="' + v + '"]').click()
  await button('overlay', 'channel')
  await button('overlay', 'channel')
  await button('range', '1D')
  await ready()
  assert.equal(await chart.locator('select').inputValue(), '1Min')
  await chart.locator('select').selectOption('5Min')
  await ready()
  await button('overlay', 'rsi')
  await button('overlay', 'boll')
  await button('mode', 'line')
  await chart.locator('canvas').hover()
  console.log(
    await chart.locator('.barInfo').innerText(),
    await chart.locator('.chartNote').innerText(),
  )
  await p.setViewportSize({ width: 390, height: 1060 })
  await chart.screenshot({ path: '/tmp/md-chart-phone.png' })
  assert.ok(
    await p
      .locator('section')
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  )
  await button('range', '5Y')
  await ready()
  await chart.locator('select').selectOption('1Month')
  await ready()
  console.log(await chart.locator('.chartNote').innerText())
  assert.equal(requests.filter((x) => x === 'sec_profile').length, 1)
  await p.reload()
  await ready()
  assert.equal(await chart.locator('select').inputValue(), '1Month')
  assert.equal(
    await chart.locator('[data-overlay=rsi]').getAttribute('aria-pressed'),
    'true',
  )
  assert.deepEqual(errors, [])
  if (process.env.WAIT) {
    await p.waitForSelector('.quoteInfo[data-mode=rest]')
    const count = requests.length
    await p.waitForTimeout(31500)
    const refreshed = requests.slice(count)
    console.log('auto', refreshed)
    assert.deepEqual(refreshed.sort(), ['stock_chart', 'stock_market'])
  }
  console.log('Chart passed')
} finally {
  await browser.close()
}
