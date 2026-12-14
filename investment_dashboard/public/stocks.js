// Symbols remain the stable keys for archives, finance queries and research.
export const markets = [
  '全球',
  '美股',
  '港股',
  'A股',
  '日股',
  '台股',
  '欧洲股市',
  '加股',
  '韩股',
  '澳股',
]
const other = [...markets.slice(1), '其他市场']
export const securityFields = {
  symbol: { type: 'string' },
  zh: { type: 'string' },
  en: { type: 'string' },
  market: { type: 'string', enum: other },
}
export const securitySchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: securityFields,
    required: Object.keys(securityFields),
    additionalProperties: false,
  },
}
export function selectedMarkets(value) {
  const picks = new Set(Array.isArray(value) ? value : [value])
  const selected = markets.filter((m) => picks.has(m))
  return !selected.length || picks.has('全球') ? ['全球'] : selected
}
export const marketOf = (s) => selectedMarkets(s?.marketPreference)
export function preferencePrompt(value) {
  const market = selectedMarkets(value).join('、')
  return (
    '市场偏好：' +
    market +
    '。' +
    (market === '全球'
      ? '全球范围寻找机会。'
      : '新增个股推荐和自主选股限定在' +
        market +
        '。仍跟踪已有关注、用户明确点名的公司及其他市场对目标市场的传导。') +
    '个股首次出现时写中文名、英文名、交易代码和市场。'
  )
}
export const disclosure =
  'securities 列出报告、推荐、日程、档案和深研任务中明确识别的上市公司。依据可靠来源核实中文常用名 zh、英文名 en、市场 market、交易代码 symbol。个股 subject 只填相同代码，美股用裸代码，其他市场保留交易所后缀如 6857.T、0700.HK、600519.SS。无法核实时不猜测，不作为新个股推荐。'
const seeds = `日股|6857.T|爱德万|Advantest
日股|6954.T|发那科|FANUC
日股|8035.T|东京电子|Tokyo Electron
日股|7203.T|丰田汽车|Toyota Motor
日股|9984.T|软银集团|SoftBank Group
台股|2330.TW|台积电|TSMC
港股|0700.HK|腾讯控股|Tencent
港股|9988.HK|阿里巴巴|Alibaba
港股|1810.HK|小米集团|Xiaomi
港股|1211.HK|比亚迪|BYD
A股|600519.SS|贵州茅台|Kweichow Moutai
A股|300750.SZ|宁德时代|CATL
A股|002594.SZ|比亚迪|BYD
美股|VRT|维谛技术|Vertiv
美股|ETN|伊顿|Eaton
美股|GEV|通用电气维尔诺瓦|GE Vernova
美股|GE|通用电气航空|GE Aerospace
美股|RKLB|火箭实验室|Rocket Lab
美股|TER|泰瑞达|Teradyne
美股|REGN|再生元|Regeneron
美股|VSAT|卫讯|Viasat
美股|MU|美光科技|Micron Technology
美股|NVDA|英伟达|NVIDIA
美股|TSM|台积电|TSMC
美股|AMD|超威半导体|Advanced Micro Devices
美股|INTC|英特尔|Intel
美股|AVGO|博通|Broadcom
美股|ASML|阿斯麦|ASML
美股|ARM|安谋|Arm Holdings
美股|QCOM|高通|Qualcomm
美股|AMAT|应用材料|Applied Materials
美股|LRCX|泛林集团|Lam Research
美股|MRVL|迈威尔科技|Marvell Technology
美股|AAPL|苹果|Apple
美股|AMZN|亚马逊|Amazon
美股|MSFT|微软|Microsoft
美股|GOOG|谷歌母公司|Alphabet
美股|GOOGL|谷歌母公司|Alphabet
美股|META|元平台|Meta Platforms
美股|TSLA|特斯拉|Tesla
美股|ORCL|甲骨文|Oracle
美股|PLTR|帕兰蒂尔|Palantir
美股|CEG|星座能源|Constellation Energy
美股|VST|维斯特拉能源|Vistra
美股|BA|波音|Boeing
美股|LMT|洛克希德·马丁|Lockheed Martin
美股|NOC|诺斯罗普·格鲁曼|Northrop Grumman
美股|RTX|雷神技术|RTX
美股|ASTS|太空移动|AST SpaceMobile
美股|ROK|罗克韦尔自动化|Rockwell Automation
美股|BABA|阿里巴巴|Alibaba
美股|BRK.B|伯克希尔·哈撒韦|Berkshire Hathaway
美股|JPM|摩根大通|JPMorgan Chase
美股|GS|高盛|Goldman Sachs
美股|JNJ|强生|Johnson & Johnson
美股|PFE|辉瑞|Pfizer
美股|NFLX|奈飞|Netflix
美股|IBM|国际商业机器|IBM
欧洲股市|SSE.L|苏格兰及南方能源|SSE
欧洲股市|AJB.L|艾杰贝尔|AJ Bell
欧洲股市|INVP.L|投资天达|Investec
欧洲股市|SVS.L|第一太平戴维斯|Savills
欧洲股市|UCG.MI|裕信银行|UniCredit
欧洲股市|RAT.L|瑞斯本集团|Rathbones Group
欧洲股市|MTO.L|米蒂集团|Mitie Group
欧洲股市|IHG.L|洲际酒店集团|InterContinental Hotels Group`
  .split('\n')
  .map((line) => {
    const [market, symbol, zh, en] = line.split('|')
    return { symbol, zh, en, market }
  })
export function code(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/^\$/, '')
    .replace(/^(\d{6})\.SH$/, '$1.SS')
    .replace(/^(\d{1,3})\.HK$/, (_, n) => n.padStart(4, '0') + '.HK')
    .replace(/^BRK-B$/, 'BRK.B')
}
export function validStock(s) {
  return (
    typeof s?.symbol === 'string' &&
    /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(code(s.symbol)) &&
    other.includes(s.market) &&
    [s.zh, s.en].every(
      (x) =>
        typeof x === 'string' &&
        x.trim() &&
        x.length <= 100 &&
        !/[<>\n]/.test(x),
    ) &&
    /[\u3400-\u9fff]/.test(s.zh) &&
    /[A-Za-z]/.test(s.en)
  )
}
export function catalog(extra = []) {
  const map = new Map()
  for (const s of [...seeds, ...extra]) {
    if (validStock(s)) {
      const symbol = code(s.symbol)
      map.set(symbol, {
        symbol,
        zh: s.zh.trim(),
        en: s.en.trim(),
        market: s.market,
      })
    }
  }
  return map
}
export function listing(symbol, map) {
  const raw = code(symbol)
  const direct = map.get(raw)
  if (direct) return direct
  const matches = [...map.values()].filter(
    (s) =>
      s.zh === symbol ||
      code(s.en) === raw ||
      (/^\d{4}$/.test(raw) && s.symbol === raw + '.T'),
  )
  return matches.length === 1 ? matches[0] : undefined
}
export const fullName = (s) =>
  s.zh + ' ' + s.en + '（' + s.symbol + ' · ' + s.market + '）'
export function stockName(subject, map) {
  const s = listing(subject, map)
  return s ? fullName(s) : subject + '（名称及市场待核实）'
}
export function permitted(item, market, map) {
  const selected = selectedMarkets(market)
  return (
    selected.includes('全球') ||
    item.category !== '个股' ||
    selected.includes(listing(item.subject, map)?.market)
  )
}
export function newsName(raw, row, map) {
  const sym = code(raw)
  const verified = row.verifiedSymbols?.[raw]
  if (validStock(verified))
    return fullName(map.get(verified.symbol) || verified)
  const candidates = (row.securities || []).filter(
    (s) =>
      validStock(s) &&
      (code(s.symbol) === sym || code(s.symbol).split('.')[0] === sym),
  )
  if (candidates.length === 1)
    return fullName(
      map.get(code(candidates[0].symbol)) || {
        ...candidates[0],
        symbol: code(candidates[0].symbol),
      },
    )
  if (sym.includes('.') && map.has(sym)) return fullName(map.get(sym))
  const text = (row.title + ' ' + row.summary).toLowerCase()
  const found = [...map.values()].filter(
    (s) =>
      s.symbol.split('.')[0] === sym &&
      (text.includes(s.en.toLowerCase()) || text.includes(s.zh)),
  )
  if (found.length === 1) return fullName(found[0])
  return raw + '（市场待核实）'
}
