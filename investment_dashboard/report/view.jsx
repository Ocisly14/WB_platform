import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initReactI18next } from 'react-i18next'
import i18next from 'i18next'
import zh from '@/i18n/locales/zh-CN'
import MarkdownRenderer from '@/components/MarkdownRenderer'
import { MessageTimeContext } from '@/components/stockChartContext'

i18next.use(initReactI18next).init({
  lng: 'zh-CN',
  resources: {
    'zh-CN': { translation: { marks: zh.marks, sources: zh.sources } },
  },
  interpolation: { escapeValue: false },
})
const cache = new QueryClient({
  defaultOptions: { queries: { enabled: false } },
})
const style = new CSSStyleSheet()
style.replaceSync(REPORT_CSS)
function markdown(r) {
  // Allow Markdown and the renderer's semantic marks, never model-supplied HTML.
  const plain = (text) => text.replaceAll('<', '&lt;').replaceAll('![', '!\\[')
  const refs = r.sources.map(({ url, title }, i) => {
    const name = plain(title).replace(/[\[\]\r\n]/g, ' ')
    return (
      i +
      1 +
      '. [' +
      name +
      '](' +
      url.replaceAll(')', '%29').replaceAll('<', '%3C').replaceAll('>', '%3E') +
      ')'
    )
  })
  return [
    '# ' + plain(r.title),
    plain(r.summary),
    plain(r.body),
    '## 来源',
    refs.join('\n'),
  ].join('\n\n')
}
class FinancialReport extends HTMLElement {
  connectedCallback() {
    const shadow = this.shadowRoot || this.attachShadow({ mode: 'open' })
    shadow.adoptedStyleSheets = [style]
    shadow.innerHTML =
      '<div class="font-sans text-[15px] leading-normal text-label-1"></div><div id="preview"></div>'
    this.root = createRoot(shadow.firstChild)
  }
  set report(r) {
    this.root.render(
      <QueryClientProvider client={cache}>
        <MessageTimeContext.Provider value={r.time}>
          <MarkdownRenderer sources={r.sources}>{markdown(r)}</MarkdownRenderer>
        </MessageTimeContext.Provider>
      </QueryClientProvider>,
    )
  }
  disconnectedCallback() {
    this.root.unmount()
  }
}
customElements.define('financial-report', FinancialReport)
