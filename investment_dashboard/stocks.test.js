import test from 'node:test'
import assert from 'node:assert/strict'
import {
  catalog,
  stockName,
  newsName,
  permitted,
  validStock,
} from './public/stocks.js'
import { research } from './research.js'
import { decisionContext } from './news.js'
test('个股身份、跨市场代码、歧义与自定义名称', () => {
  const map = catalog()
  assert.equal(stockName('6857.T', map), '爱德万 Advantest（6857.T · 日股）')
  assert.equal(stockName('6954.t', map), '发那科 FANUC（6954.T · 日股）')
  assert.equal(stockName('RKLB', map), '火箭实验室 Rocket Lab（RKLB · 美股）')
  assert.match(stockName('700.HK', map), /腾讯控股/)
  assert.match(stockName('600519.SH', map), /A股/)
  assert.match(newsName('AJB', { title: 'AJ Bell confirms' }, map), /AJB.L/)
  assert.match(newsName('AJB', { title: 'Another company' }, map), /待核实/)
  assert.match(stockName('台积电', map), /待核实/)
  const custom = {
    symbol: 'xyz',
    zh: '示例公司',
    en: 'Example Inc',
    market: '加股',
  }
  assert.equal(
    stockName('XYZ', catalog([custom])),
    '示例公司 Example Inc（XYZ · 加股）',
  )
  assert.equal(validStock({ ...custom, market: '全球' }), false)
})
test('市场偏好保留开关、传入新闻和简报，只筛选新增个股', () => {
  let settings = { id: 'settings', hourlyEnabled: false, paused: true }
  const store = {
    list: (k) => (k === 'settings' ? [settings] : []),
    put: (k, v) => (settings = v),
  }
  const engine = research(store)
  const jp = { category: '个股', subject: '6857.T' }
  assert.deepEqual(engine.preferences().marketPreference, ['全球'])
  engine.action({ op: 'marketPreference', market: '美股' })
  assert.equal(engine.preferences().paused, true)
  assert.equal(engine.preferences().hourlyEnabled, false)
  assert.deepEqual(decisionContext(store).marketPreference, ['美股'])
  assert.match(engine.action({ op: 'previewHourly' }).prompt, /市场偏好：美股/)
  assert.equal(permitted(jp, '美股', catalog()), false)
  assert.equal(permitted(jp, '全球', catalog()), true)
  assert.equal(
    permitted({ category: '主题', subject: '供应链' }, '美股', catalog()),
    true,
  )
  assert.throws(() =>
    engine.action({ op: 'marketPreference', market: 'invalid' }),
  )
})

test('多选市场兼容旧单选值，全球互斥，取消末项恢复全球', () => {
  let settings = { id: 'settings', marketPreference: '美股' }
  const store = {
    list: (k) => (k === 'settings' ? [settings] : []),
    put: (_, v) => (settings = v),
  }
  const r = research(store)
  const toggle = (market) =>
    r.action({ op: 'marketPreference', market, toggle: true }).marketPreference
  assert.deepEqual(toggle('日股'), ['美股', '日股'])
  const selected = decisionContext(store).marketPreference
  assert.deepEqual(selected, ['美股', '日股'])
  assert.match(r.action({ op: 'previewHourly' }).prompt, /市场偏好：美股、日股/)
  for (const [subject, expected] of [
    ['6857.T', true],
    ['RKLB', true],
    ['0700.HK', false],
  ])
    assert.equal(
      permitted({ category: '个股', subject }, selected, catalog()),
      expected,
    )
  assert.deepEqual(toggle('美股'), ['日股'])
  assert.deepEqual(toggle('日股'), ['全球'])
  assert.deepEqual(toggle('港股'), ['港股'])
  assert.deepEqual(toggle('全球'), ['全球'])
  assert.throws(() =>
    r.action({ op: 'marketPreference', market: ['美股', 'unknown'] }),
  )
})
