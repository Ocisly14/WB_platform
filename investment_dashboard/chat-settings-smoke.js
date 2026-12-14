import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const url = 'http://127.0.0.1:4398'
const state = async () => (await fetch(url + '/state')).json()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const p = await browser.newPage()
  p.setDefaultTimeout(5000)
  await p.goto(url)
  await p.locator('[data-act=expand]').click()
  async function send(text) {
    const n = await p.locator('.answer').count()
    await p.fill('#input', text)
    await p.press('#input', 'Enter')
    await p.waitForFunction(
      (n) =>
        document.querySelectorAll('.answer').length === n + 1 &&
        !document.querySelector('.live'),
      n,
      { timeout: 90000 },
    )
    console.log(await p.locator('.answer').last().innerText())
  }
  await send(
    '新增一个重点关注领域：工业机器人的海外订单。同时关闭每小时报告。请给出两个待确认操作。',
  )
  assert.equal((await state()).interests.length, 0)
  assert.equal((await state()).hourlyEnabled, true)
  await p.getByText('审阅新增关注', { exact: false }).last().click()
  assert.equal(await p.inputValue('dialog select'), '重点关注')
  await p.click('dialog form .primary')
  await p.waitForSelector('dialog', { state: 'hidden' })
  assert.equal((await state()).interests[0].priority, '重点关注')
  p.on('dialog', (d) => d.accept())
  await p
    .locator('.answer button')
    .filter({ hasText: '关闭每小时报告' })
    .click()
  await p.waitForFunction(
    async () => !(await (await fetch('/state')).json()).hourlyEnabled,
  )
  await send('请暂停刚才的机器人关注，其他字段不改。')
  await p
    .locator('.answer button')
    .filter({ hasText: '审阅修改关注' })
    .last()
    .click()
  assert.equal(await p.isChecked('#paused'), true)
  await p.click('dialog form .primary')
  await p.waitForSelector('dialog', { state: 'hidden' })
  assert.equal((await state()).interests[0].paused, true)
  console.log('确认前后及多轮修改验证通过')
} finally {
  await browser.close()
}
