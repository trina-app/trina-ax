// "Connect all profiles" (standalone mode; docs/decisions/20261201-chrome-standalone-local-mcp.md): a tab of the
// extension, because a popup closes as soon as other windows open. The helper on this computer finds every Chrome, Edge
// and Brave profile, turns standalone on in each one that has the extension (no click) and opens the store page in each
// one that does not (one Add to Chrome there; it connects by itself right after). The rows come back live; a row can be
// skipped (kept in this profile's storage) and un-skipped.
import { t, uiLanguage, useLocale } from './i18n'
import { loadLink, rememberedLocale } from './state'
import type { LocalStatus } from './local'
import type { ConnectRow } from '../../shared/src/chrome-local'

const app = document.getElementById('app')!
let started = false

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  if (cls) e.className = cls
  return e
}

const status = () => chrome.runtime.sendMessage<LocalStatus>({ type: 'localStatus' })

function stateText(r: ConnectRow): string {
  switch (r.state) {
    case 'connected': return t('rowConnected')
    case 'connecting': return t('rowConnecting')
    case 'install': return t('rowInstall')
    case 'skipped': return t('rowSkipped')
    case 'failed': return t('rowFailed', [r.reason ?? ''])
  }
}

function render(s: LocalStatus) {
  const parts: Node[] = [el('h1', t('profilesTitle'))]
  if (s.state !== 'ready') {
    parts.push(el('p', t('profilesNotReady'), 'error'))
    const close = el('button', t('setupClose'), 'link')
    close.onclick = () => window.close()
    return app.replaceChildren(...parts, close)
  }
  parts.push(el('p', t('profilesBody')))
  const rows = s.progress?.rows ?? []
  if (!started) {
    const go = el('button', t('profilesStart'), 'primary')
    go.dataset.testid = 'connect-all'
    go.onclick = () => void begin()
    parts.push(go)
  } else if (!rows.length && s.progress?.done) parts.push(el('p', t('profilesNone')))
  if (rows.length) {
    const list = el('div', undefined, 'rows')
    for (const r of rows) {
      const row = el('div', undefined, `run row-${r.state}`)
      row.dataset.key = r.key
      const text = el('div', undefined, 'run-text')
      text.append(el('div', r.email && r.email !== r.name ? `${r.name} (${r.email})` : r.name, 'run-title'), el('div', stateText(r), r.state === 'failed' ? 'note error' : 'note'))
      row.append(text)
      if (r.state !== 'connected') {
        const skip = r.state === 'skipped'
        const b = el('button', skip ? t('rowUndo') : t('rowSkip'))
        b.onclick = async () => { await chrome.runtime.sendMessage({ type: 'localSkip', key: r.key, skip: !skip }).catch(() => {}); render(await status()) }
        row.append(b)
      }
      list.append(row)
    }
    parts.push(list)
    if (s.progress?.done) parts.push(el('p', t('profilesDone'), 'note'))
  }
  // never a page without a way out
  const close = el('button', t('setupClose'), s.progress?.done ? 'primary' : 'link')
  close.onclick = () => window.close()
  parts.push(close)
  app.replaceChildren(...parts)
}

async function begin() {
  started = true
  await chrome.runtime.sendMessage({ type: 'localConnectAll' }).catch(() => {})
  render(await status())
}

async function start() {
  useLocale((await loadLink().catch(() => null))?.locale ?? (await rememberedLocale()))
  document.documentElement.lang = uiLanguage()
  document.title = t('profilesTitle')
  // opened from the popup's button: start at once
  if (location.hash === '#start') { history.replaceState(null, '', location.pathname); await begin() }
  else render(await status())
  setInterval(async () => render(await status()), 1000)
}

void start()
