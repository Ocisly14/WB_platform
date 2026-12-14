import { chromium } from 'playwright-core'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 920 } })
  p.on('pageerror', (e) => console.log(e.message))
  await p.goto('http://127.0.0.1:' + (process.env.PORT || 4398))
  const button = (a) => p.locator('[data-act="' + a + '"]').first()
  await button('expand').click({ timeout: 4000 })
  await p.setInputFiles('#upload', {
    name: 'note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('代号 Delta-928'),
  })
  await p.waitForSelector('#files button')
  for (const q of ['只回复附件中的代号', '重复上一轮的代号，只回复代号']) {
    await p.fill('#input', q)
    await p.press('#input', 'Enter')
    await p.waitForSelector('.answer:last-child .live', { state: 'detached' })
    await p.waitForFunction(
      (n) =>
        document.querySelectorAll('.answer').length === n &&
        !document.querySelector('.live'),
      q.startsWith('只') ? 1 : 2,
      { timeout: 90000 },
    )
    const t = await p.locator('.answer').last().innerText()
    console.log(t.slice(-300))
    if (!t.includes('928')) throw Error('missing code')
  }
  await p.fill('#input', '请详细解释研究方法')
  await button('send').click()
  await button('stop').click()
  await p.getByText('已停止').waitFor()
  console.log('停止成功')
  await p.reload()
  await p.locator('.answer').first().waitFor()
  console.log('刷新恢复成功')
} finally {
  await browser.close()
}
