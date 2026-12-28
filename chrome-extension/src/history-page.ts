// The window that asks before the AI first reads the browsing history (history.ts askPermission;
// docs/decisions/20261129-browser-history-search.md, 20261215-history-one-ask-all-profiles.md):
// chrome-extension://<id>/history.html#id=<search id>&mode=<profile|all|chrome>. It says what the search is for and what
// is left out; Allow asks Chrome for the optional `history` and `sessions` permissions (Chrome's own prompt needs this
// click; with the permission already there Chrome shows nothing), and the worker gets the answer. Closing the window is a
// no. `all`: one yes for every browser profile of the person, always (Trina's AI); `chrome`: that yes is given, only
// Chrome's own permission is missing in this profile; `profile`: this profile only (the AI apps here, an MCP app).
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
  const q = new URLSearchParams(location.hash.replace(/^#/, ''))
  const id = q.get('id') ?? ''
  const mode = q.get('mode') === 'all' ? 'all' : q.get('mode') === 'chrome' ? 'chrome' : 'profile'
  // `sites`: the same Always allow also lets the AI use every site in all profiles (one question for sites and history,
  // docs/decisions/20261217-chrome-ext-one-prompt.md)
  const sites = mode === 'all' && q.get('sites') === '1'
  const title = t(sites ? 'historyEverythingTitle' : mode === 'all' ? 'historyAllTitle' : mode === 'chrome' ? 'historyChromeTitle' : 'historyTitle')
  document.title = title
  // Chrome asks too only when this profile has not given its permission yet
  const chromeAsks = !(await chrome.permissions.contains(HISTORY_PERMISSIONS).catch(() => false))
  const allow = el('button', t(mode === 'all' ? 'historyAllowAlways' : mode === 'chrome' ? 'historyContinue' : 'historyAllow'), 'primary')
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
  // `who=local`: the AI apps on this computer, whose yes this profile (or the team's Always allow) gave already: only
  // Chrome's own step is left (review of #1530: no second yes-style question)
  const local = q.get('who') === 'local'
  const body = t(sites ? 'historyEverythingBody' : mode === 'all' ? 'historyAllBody' : mode === 'chrome' ? (local ? 'historyChromeLocalBody' : 'historyChromeBody') : 'historyBody')
  // Chrome's own prompt is said once per window: in `all` one line covers this profile and the others
  const note = mode === 'chrome' ? t('historyChromeNext') : mode === 'all' ? `${t('historyLeftOut')} ${t('historyAllChrome')}` : chromeAsks ? `${t('historyLeftOut')} ${t('historyChrome')}` : t('historyLeftOut')
  app.replaceChildren(
    el('h1', title),
    el('p', body),
    ...(mode === 'all' ? [el('p', t('historyAllOff'))] : []),
    el('p', note, 'note'),
    actions,
  )
  // not Allow: someone typing in the browser when the window appears must not press it by Enter
  no.focus()
}

void start()
