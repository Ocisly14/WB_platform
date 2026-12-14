import { navigatorFor } from './smoke-navigation.js'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
const url = 'http://127.0.0.1:' + (process.env.PORT || 4398)
const get = async () => (await fetch(url + '/state')).json()
try {
  const p = await browser.newPage({ viewport: { width: 1340, height: 880 } })
  p.on('pageerror', (e) => console.error(e.message))
  p.setDefaultTimeout(5000)
  await p.goto(url)
  const page = navigatorFor(p)
  const act = (k) =>
    p
      .locator('[data-act="' + k + '"]')
      .first()
      .click()
  await page('archive')
  await p.waitForSelector('.dossier')
  console.log('档案', await p.locator('.dossier').count())
  await p.screenshot({ path: '/tmp/meridian-archives.png' })
  await p
    .locator('.dossier')
    .filter({ hasText: '日本制造业与自动化设备周期' })
    .first()
    .click()
  await p.getByText('观点与事件时间线').waitFor()
  assert.equal(
    await p.locator('section .card:not(.dated) [data-act=read]').count(),
    2,
  )
  await act('archiveRun')
  assert.equal(await p.inputValue('#category'), '主题')
  await act('dismiss')
  await page('calendar')
  await p.waitForSelector('.cal')
  await p.screenshot({ path: '/tmp/meridian-calendar.png' })
  await p.locator('[data-act=month][data-id="1"]').click()
  await p.getByText('美联储 FOMC 议息会议').first().waitFor()
  await p.locator('[data-act=day][data-id="2027-01-27"]').click()
  await p.locator('.dated a').first().waitFor()
  if (url.endsWith(':4398')) {
    await act('calendarEdit')
    await p.fill('[name=title]', '测试')
    await p.fill('[name=url]', 'https://example.org/')
    await p.click('form .primary')
    await p.getByRole('heading', { name: '测试', exact: true }).waitFor()
    await page('reports')
    await act('read')
    await act('retype')
    await p.selectOption('dialog select', '事件')
    await p.click('dialog .primary')
    await p.getByText('事件', { exact: true }).last().waitFor()
    await act('dismiss')
    await page('interests')
    await p.locator('[data-act=edit]').last().click()
    await p.fill('dialog textarea', '英伟达 NVDA')
    await p.click('form .primary')
    await p.waitForFunction(
      async () =>
        (await (await fetch('/state')).json()).interests[0]?.category ===
        '个股',
      null,
      { timeout: 85000 },
    )
    console.log('自动分类成功')
    await p.locator('[data-act=edit]').last().click()
    await p.selectOption('#category', '主题')
    await p.fill('#subject', 'AI 算力')
    await p.click('form .primary')
    await p.getByText(/手动 · 主题/).waitFor()
    assert.equal((await get()).interests[0].category, '主题')
    await page('chat')
    await p.fill(
      '#input',
      '把示例会议添加到事件日历。日期按洛杉矶 2027-01-22 14:30，来源 https://example.org/meeting ，这是我给定的日程，请直接出待确认卡片，不要搜索。',
    )
    await p.press('#input', 'Enter')
    await p
      .locator('.answer button')
      .filter({ hasText: '审阅日程' })
      .last()
      .click({ timeout: 90000 })
    assert.equal(await p.inputValue('[name=date]'), '2027-01-22')
    await p.click('form .primary')
    await p.waitForSelector('dialog', { state: 'hidden' })
    assert.ok(
      (await get()).calendar.some(
        (x) => x.url === 'https://example.org/meeting',
      ),
    )
    console.log('日历卡片验证通过')
  }
  await p.setViewportSize({ width: 390, height: 810 })
  await p.reload()
  await act('menu')
  await page('calendar')
  await p.waitForSelector('.cal')
  console.log(
    'mobile',
    await p.evaluate(() => document.querySelector('section').scrollWidth),
  )
  await p.screenshot({ path: '/tmp/meridian-mobile.png' })
} finally {
  await browser.close()
}
