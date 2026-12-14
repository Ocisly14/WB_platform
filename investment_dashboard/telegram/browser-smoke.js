// Isolated browser setup with a simulated Telegram transport. Never use a real token.
import { chromium } from 'playwright-core'
import { telegram } from './bot.js'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
const payload = []
let saved
const bot = telegram(
  { list: () => [], put: (_, value) => value },
  {
    background: false,
    vault: {
      read: () => '',
      save: (t) => {
        saved = t
      },
    },
    transport: async (t, method, data) => {
      if (method === 'getMe')
        return { is_bot: true, username: 'meridian_demo_bot', id: 123 }
      if (method === 'getWebhookInfo') return { url: '' }
      payload.push({ method, data })
      return {}
    },
  },
)
try {
  const page = await browser.newPage({ viewport: { width: 1330, height: 890 } })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/state', async (route) => {
    const r = await route.fetch({ headers: { 'if-none-match': '' } })
    await route.fulfill({
      json: { ...(await r.json()), telegram: bot.state() },
    })
  })
  await page.route('**/api', async (route) => {
    const body = route.request().postDataJSON()
    assert.ok(body.op.startsWith('tg'))
    await route.fulfill({ json: await bot.admin(body) })
  })
  await page.goto('http://127.0.0.1:4398/#telegram')
  await page.waitForSelector('#tgToken')
  await page.screenshot({ path: '/tmp/meridian-tg.png' })
  await page.fill('#tgToken', '123456:' + 'x'.repeat(32))
  await page.click('[data-act=tgConnect]')
  await page.waitForSelector('#tgPanel img')
  const href = await page.locator('#tgPanel a').first().getAttribute('href')
  await bot.handle({
    update_id: 1,
    message: {
      text: '/start ' + new URL(href).searchParams.get('start'),
      from: { id: 889, first_name: 'Test' },
      chat: { id: 889, type: 'private' },
    },
  })
  await page.click('[data-act=tgConfirm]')
  await page.waitForSelector('#tgReports')
  assert.ok(!(await page.content()).includes(saved))
  await page.selectOption('#tgReports', 'all')
  await page.click('[data-act=tgPrefs]')
  await page.waitForFunction(() =>
    document.querySelector('output').textContent.includes('已保存'),
  )
  assert.equal(bot.state().prefs.reports, 'all')
  assert.equal(payload.filter((x) => x.method === 'sendMessage').length, 1)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await page.evaluate(
      () => document.querySelector('section').scrollWidth <= 390,
    ),
  )
  page.on('dialog', (d) => d.accept())
  await page.click('[data-act=tgDisconnect]')
  await page.waitForSelector('#tgToken')
  assert.equal(saved, '')
  assert.deepEqual(errors, [])
  console.log(
    'Telegram onboarding, QR, binding, notification preferences, narrow layout, disconnect OK',
  )
} finally {
  await browser.close()
}
