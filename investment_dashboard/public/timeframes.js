export const intervals = {
  '1Min': '1 分钟',
  '5Min': '5 分钟',
  '15Min': '15 分钟',
  '30Min': '30 分钟',
  '1Hour': '1 小时',
  '1Day': '日线',
  '1Week': '周线',
  '1Month': '月线',
}
// Limit the number of visible bars while keeping a useful resolution.
export const ranges = {
  '1D': ['1 日', '1Min', '5Min', '15Min', '30Min', '1Hour'],
  '5D': ['5 日', '5Min', '1Min', '15Min', '30Min', '1Hour', '1Day'],
  '1M': ['1 个月', '1Day', '5Min', '15Min', '30Min', '1Hour', '1Week'],
  '3M': ['3 个月', '1Day', '15Min', '30Min', '1Hour', '1Week'],
  '6M': ['6 个月', '1Day', '30Min', '1Hour', '1Week', '1Month'],
  '1Y': ['1 年', '1Day', '1Hour', '1Week', '1Month'],
  '2Y': ['2 年', '1Week', '1Day', '1Month'],
  '5Y': ['5 年', '1Week', '1Day', '1Month'],
}
export const allowed = (period, interval) =>
  typeof period === 'string' &&
  typeof interval === 'string' &&
  Object.hasOwn(ranges, period) &&
  ranges[period].slice(1).includes(interval)
