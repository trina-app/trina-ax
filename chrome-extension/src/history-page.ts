// The window that asks before the AI first reads this profile's browsing history (history.ts askPermission;
// docs/decisions/20261129-browser-history-search.md): chrome-extension://<id>/history.html#id=<search id>. It says what
// the search is for and what is left out; Allow asks Chrome for the optional `history` and `sessions` permissions
// (Chrome's own prompt needs this click), and the worker gets the answer. Closing the window is a no.
import { HISTORY_PERMISSIONS } from './history-filter'
import { t, uiLanguage, useLocale } from './i18n'
import { loadLink, rememberedLocale } from './state'

const app = document.getElementById('app')!

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  if (cls) e.className = cls
  return e
}

async function answer(id: string, ok: boolean) {
  await chrome.runtime.sendMessage({ type: 'historyAnswer', id, ok }).catch(() => {})
  app.replaceChildren(el('p', t(ok ? 'historyAllowed' : 'historyRefused')))
  // the worker closes this window; this is the fallback
  setTimeout(() => window.close(), 2500)
}

async function start() {
  useLocale((await loadLink().catch(() => null))?.locale ?? (await rememberedLocale()))
  document.documentElement.lang = uiLanguage()
  document.title = t('historyTitle')
  const id = new URLSearchParams(location.hash.replace(/^#/, '')).get('id') ?? ''
  const allow = el('button', t('historyAllow'), 'primary')
  const no = el('button', t('historyNo'))
  allow.type = no.type = 'button'
  allow.dataset.testid = 'history-allow'
  no.dataset.testid = 'history-no'
  allow.onclick = async () => {
    allow.disabled = no.disabled = true
    // Chrome's own prompt (it needs this click)
    const ok = await chrome.permissions.request(HISTORY_PERMISSIONS).catch(() => false)
    await answer(id, ok)
  }
  no.onclick = () => { allow.disabled = no.disabled = true; void answer(id, false) }
  const actions = el('div', undefined, 'actions')
  actions.append(no, allow)
  app.replaceChildren(
    el('h1', t('historyTitle')),
    el('p', t('historyBody')),
    el('p', `${t('historyLeftOut')} ${t('historyChrome')}`, 'note'),
    actions,
  )
  // not Allow: someone typing in the browser when the window appears must not press it by Enter
  no.focus()
}

void start()
