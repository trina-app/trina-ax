// The window that asks before the AI first reads the browsing history (history.ts askPermission;
// docs/decisions/20261129-browser-history-search.md, 20261215-history-one-ask-all-profiles.md):
// chrome-extension://<id>/history.html#id=<search id>&mode=<profile|all>. It says what the search is for and what is
// left out; Allow is the yes (Chrome asks nothing more: `history` was given at install,
// docs/decisions/20261217-chrome-ext-one-prompt.md), and the worker gets the answer. Closing the window is a no. `all`:
// one yes for every browser profile of the person, always (Trina's AI); `profile`: this profile only (the AI apps here,
// an MCP app).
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
  const q = new URLSearchParams(location.hash.replace(/^#/, ''))
  const id = q.get('id') ?? ''
  const mode = q.get('mode') === 'all' ? 'all' : 'profile'
  // `sites`: the same Always allow also lets the AI use every site in all profiles (one question for sites and history,
  // docs/decisions/20261217-chrome-ext-one-prompt.md)
  const sites = mode === 'all' && q.get('sites') === '1'
  const title = t(sites ? 'historyEverythingTitle' : mode === 'all' ? 'historyAllTitle' : 'historyTitle')
  document.title = title
  const allow = el('button', t(mode === 'all' ? 'historyAllowAlways' : 'historyAllow'), 'primary')
  const no = el('button', t('historyNo'))
  allow.type = no.type = 'button'
  allow.dataset.testid = 'history-allow'
  no.dataset.testid = 'history-no'
  allow.onclick = () => { allow.disabled = no.disabled = true; void answer(id, true) }
  no.onclick = () => { allow.disabled = no.disabled = true; void answer(id, false) }
  const actions = el('div', undefined, 'actions')
  actions.append(no, allow)
  const body = t(sites ? 'historyEverythingBody' : mode === 'all' ? 'historyAllBody' : 'historyBody')
  app.replaceChildren(
    el('h1', title),
    el('p', body),
    ...(mode === 'all' ? [el('p', t('historyAllOff'))] : []),
    el('p', t('historyLeftOut'), 'note'),
    actions,
  )
  // not Allow: someone typing in the browser when the window appears must not press it by Enter
  no.focus()
}

void start()
