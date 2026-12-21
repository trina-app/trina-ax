// Builds the MCP Apps pages (vite.mcp-apps.config.ts) and writes each as ONE self-contained HTML file to
// web/dist/mcp-apps/<name>.html: its script and CSS inline, nothing loaded from anywhere (the host's sandbox allows no
// request). The team server returns that file from resources/read (server/src/connectors/remote-mcp/agent/ui.ts).
// Runs after `vite build` (which empties dist/).
import fs from 'node:fs'
import path from 'node:path'
import { build } from 'vite'
import config, { MCP_APPS_TMP } from '../vite.mcp-apps.config.ts'

const WEB = path.resolve(import.meta.dir, '..')
const OUT = path.join(WEB, 'dist', 'mcp-apps')

/** the built index.html with its module script and stylesheet put inline */
export function inline(dir: string): string {
  let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  const read = (ref: string) => fs.readFileSync(path.join(dir, ref.replace(/^\.?\//, '')), 'utf8')
  html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_m, href: string) => `<style>${read(href).replace(/<\/style/gi, '<\\/style')}</style>`)
  // the module script goes at the end of <body>, so #root exists when it runs (it is a module: deferred either way)
  const scripts: string[] = []
  html = html.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_m, src: string) => {
    scripts.push(`<script type="module">${read(src).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')}</script>`)
    return ''
  })
  if (/<script[^>]+src=|<link[^>]+href=/i.test(html)) throw new Error('build-mcp-apps: a file is still loaded from outside the page')
  return html.replace('</body>', () => `${scripts.join('\n')}\n</body>`)
}

await build({ configFile: false, ...config, logLevel: 'warn' })
fs.mkdirSync(OUT, { recursive: true })
const page = inline(path.join(MCP_APPS_TMP, 'ask-answer'))
fs.writeFileSync(path.join(OUT, 'ask-answer.html'), page)
console.log(`mcp-apps: ask-answer.html ${(page.length / 1024).toFixed(0)} KB`)
