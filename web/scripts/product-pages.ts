// The product's name in the files the browser reads before the app runs (shared/src/product.ts is the one place it is
// written): index.html (title, home-screen title, noscript), /manifest.webmanifest and /sw.js (its offline page, and
// its cache name per build).
// The templates are web/index.html and web/pwa/*; their __PRODUCT_*__ placeholders are filled here, at build (emitted
// into dist/) and by the dev server (served from memory). A placeholder left over fails the build.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
// relative, not @mycel/shared: Vite bundles the config's relative imports, the workspace package it would load raw
import { PRODUCT } from '../../shared/src/product.ts'
import { asLocale } from '../../shared/src/api/common'
import { en } from '../src/i18n/en'
import { ja } from '../src/i18n/ja'
import { es } from '../src/i18n/es'
import { id } from '../src/i18n/id'
import { ko } from '../src/i18n/ko'
import { zh } from '../src/i18n/zh'
import { RECENT_LOCALE_KEY, SIGN_IN_LOCALE_KEY, recoveryLocale } from '../src/i18n/recovery-locale'

const PWA_DIR = path.resolve(import.meta.dirname, '../pwa')
/** the generated files: served at /<name>, emitted as dist/<name> */
export const PWA_FILES = { 'manifest.webmanifest': 'application/manifest+json', 'sw.js': 'text/javascript' } as const

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
/** inside a JSON string or a JS template literal: JSON escaping, plus ` and ${ for the template literal */
const jsText = (s: string) => JSON.stringify(s).slice(1, -1).replace(/`/g, '\\`').replace(/\$\{/g, '\\${')

/** Fill the placeholders: __PRODUCT_NAME__ / __PRODUCT_SHORT_NAME__ as text, *_HTML__ escaped for HTML. In the
 * manifest (JSON) and sw.js (its offline page is a JS template literal) the value is also escaped for the string. */
export function fillProduct(text: string, file: string, inString = false): string {
  const esc = inString ? jsText : (s: string) => s
  const out = text
    .replace(/__PRODUCT_NAME_HTML__/g, () => esc(html(PRODUCT.displayName)))
    .replace(/__PRODUCT_SHORT_NAME_HTML__/g, () => esc(html(PRODUCT.shortName)))
    .replace(/__PRODUCT_NAME__/g, () => esc(PRODUCT.displayName))
    .replace(/__PRODUCT_SHORT_NAME__/g, () => esc(PRODUCT.shortName))
  const left = /__PRODUCT_[A-Z_]*__/.exec(out)
  if (left) throw new Error(`${file}: unknown placeholder ${left[0]}`)
  return out
}

/** The service worker's cache name part for a build: a hash of the build's emitted file names (hashed names, so it
 * changes exactly when a file changes); 'dev' for the dev server (which registers no worker). */
export function staticBuildId(files: Iterable<string>): string {
  return crypto.createHash('sha256').update([...files].filter((f) => f.startsWith('assets/')).sort().join('\n')).digest('hex').slice(0, 16)
}

export function pwaFile(name: keyof typeof PWA_FILES, build = 'dev'): string {
  let text = fillProduct(fs.readFileSync(path.join(PWA_DIR, name), 'utf8'), `web/pwa/${name}`, true)
  if (name === 'sw.js') {
    if (!/^[a-z0-9]{1,32}$/.test(build)) throw new Error(`sw.js: bad build id ${build}`)
    text = text.replace('__STATIC_BUILD__', build)
    // The offline page only reads languages: what this origin stored, then the desktop app's own (mycelDesktop.locale),
    // then the device's. It never calls mycelDesktop.setLocale: it has no language picker, and a guess pushed from here
    // (the device language when nothing was stored) turned a Korean app on an English Mac English while a team slept.
    // JSON is embedded inside an HTML script inside a JS template literal: escape each boundary.
    const messages = Object.fromEntries(Object.entries({ ko, en, id, ja, es, zh }).map(([locale, dict]) => [locale, {
      title: dict['conn.cantReach'], hint: dict['conn.cantReachHint'], retry: dict['common.retry'],
    }]))
    const script = `(() => {
      const read = key => { try { return (${asLocale.toString()})(localStorage.getItem(key)) } catch { return null } };
      const app = (() => { try { return (${asLocale.toString()})(window.mycelDesktop?.locale) } catch { return null } })();
      const device = (() => { try { for (const l of navigator.languages || [navigator.language]) { const x = (${asLocale.toString()})(l); if (x) return x } } catch {} return null })();
      const locale = (${recoveryLocale.toString()})(read(${JSON.stringify(RECENT_LOCALE_KEY)}), read(${JSON.stringify(SIGN_IN_LOCALE_KEY)}), app || device);
      const messages = ${JSON.stringify(messages).replace(/</g, '\\u003c')};
      document.documentElement.lang = locale;
      for (const key of ['title', 'hint', 'retry']) document.getElementById(key).textContent = messages[locale][key];
      document.getElementById('retry').onclick = () => location.reload();
    })();`
    text = text.replace('__OFFLINE_TITLE__', () => jsText(html(en['conn.cantReach'])))
      .replace('__OFFLINE_HINT__', () => jsText(html(en['conn.cantReachHint'])))
      .replace('__OFFLINE_RETRY__', () => jsText(html(en['common.retry'])))
      .replace('__OFFLINE_SCRIPT__', () => jsText(script))
  }
  if (name === 'manifest.webmanifest') JSON.parse(text) // a broken manifest fails the build, not the phone
  return text
}

export function productPages(): Plugin {
  return {
    name: 'mycel-product-pages',
    transformIndexHtml: { order: 'pre', handler: (text) => fillProduct(text, 'web/index.html') },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').split('?')[0]!.slice(1) as keyof typeof PWA_FILES
        if (!(name in PWA_FILES)) return next()
        res.setHeader('content-type', `${PWA_FILES[name]}; charset=utf-8`)
        res.setHeader('cache-control', 'no-store')
        res.end(pwaFile(name))
      })
    },
    generateBundle(_options, bundle) {
      const build = staticBuildId(Object.keys(bundle))
      for (const name of Object.keys(PWA_FILES) as (keyof typeof PWA_FILES)[]) this.emitFile({ type: 'asset', fileName: name, source: pwaFile(name, build) })
    },
  }
}
