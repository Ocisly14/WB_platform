import { build, transform } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwind from 'tailwindcss'

const client = resolve('../financial_agent/client')
const src = client + '/src'
const nodePaths = [resolve('node_modules')]
const config = await build({
  entryPoints: [client + '/tailwind.config.ts'],
  nodePaths,
  platform: 'node',
  bundle: true,
  write: false,
  format: 'esm',
  packages: 'external',
  // Resolve the original config's CommonJS typography plugin in this package.
  banner: {
    js: "import { createRequire } from 'node:module';const require=createRequire(import.meta.url)",
  },
})
await writeFile('report/theme.generated.js', config.outputFiles[0].contents)
const { default: theme } = await import('./theme.generated.js')
const { css } = await postcss([
  tailwind({
    ...theme,
    content: [
      src + '/components/MarkdownRenderer.tsx',
      src + '/components/marks/*.tsx',
      './report/view.jsx',
    ],
  }),
]).process(await readFile(src + '/index.css', 'utf8'), {
  from: src + '/index.css',
})
const styles = await transform(css.replaceAll(':root', ':host'), {
  loader: 'css',
  minify: true,
})
await build({
  entryPoints: ['report/view.jsx'],
  nodePaths,
  bundle: true,
  minify: true,
  format: 'esm',
  outfile: 'public/report.js',
  jsx: 'automatic',
  alias: {
    '@': src,
    react: resolve('node_modules/react'),
    'react-dom': resolve('node_modules/react-dom'),
    'react-i18next': resolve('node_modules/react-i18next'),
    '@tanstack/react-query': resolve('node_modules/@tanstack/react-query'),
  },
  define: {
    'process.env.NODE_ENV': '"production"',
    REPORT_CSS: JSON.stringify(styles.code),
  },
  plugins: [
    {
      name: 'standalone-report',
      setup(b) {
        // The dashboard has no chart feed or link-preview API. Use stored sources only.
        b.onResolve({ filter: /^(\.\/StockChart|@\/lib\/api)$/ }, (args) => ({
          path: args.path,
          namespace: 'offline',
        }))
        b.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          contents: "export default ()=>null; export const API_BASE_URL=''",
        }))
        b.onLoad({ filter: /CitationMark\.tsx$/ }, async ({ path }) => ({
          loader: 'tsx',
          contents: (await readFile(path, 'utf8')).replace(
            '<Popover.Portal>',
            '<Popover.Portal container={document.querySelector("dialog financial-report")?.shadowRoot?.getElementById("preview")}>',
          ),
        }))
      },
    },
  ],
})
