// The small window standalone mode opens when the person's own AI app (Claude Code, Codex, Claude) needs a site nobody
// allowed in this profile, or when another profile offers its site settings (local.ts openAsk):
// chrome-extension://<id>/ask.html#id=<ask id>. Only the person's click here changes this profile's settings; closing
// the window is a no.
import { t, uiLanguage, useLocale } from './i18n'
import { loadLink, rememberedLocale } from './state'
import type { AskView } from './local'
import type { AskDecision } from './local-rules'

const app = document.getElementById('app')!

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  if (cls) e.className = cls
  return e
}

function button(text: string, d: AskDecision, id: string, cls?: string): HTMLButtonElement {
  const b = el('button', text, cls)
  b.type = 'button'
  b.dataset.decision = d
  b.onclick = async () => {
    for (const x of app.querySelectorAll('button')) (x as HTMLButtonElement).disabled = true
    await chrome.runtime.sendMessage({ type: 'localAskAnswer', id, decision: d }).catch(() => {})
    app.replaceChildren(el('p', t('askDone')))
    setTimeout(() => window.close(), 1500)
  }
  return b
}

async function start() {
  useLocale((await loadLink().catch(() => null))?.locale ?? (await rememberedLocale()))
  document.documentElement.lang = uiLanguage()
  const id = new URLSearchParams(location.hash.replace(/^#/, '')).get('id') ?? ''
  const v = await chrome.runtime.sendMessage<AskView | null>({ type: 'localAskView', id }).catch(() => null)
  if (!v) {
    app.replaceChildren(el('p', t('askDone')))
    return
  }
  const actions = el('div', undefined, 'actions')
  if (v.kind === 'offer') {
    document.title = t('askOfferTitle', [v.from ?? ''])
    const no = button(t('askNotNow'), 'no', id)
    actions.append(no, button(t('askCopy'), 'always', id, 'primary'))
    const list = el('ul', undefined, 'note')
    for (const h of v.sites ?? []) list.append(el('li', h))
    app.replaceChildren(el('h1', document.title), el('p', t('askOfferBody', [String(v.sites?.length ?? 0)])), list, actions)
    no.focus()
    return
  }
  if (v.kind === 'history') {
    document.title = t('askHistoryTitle')
    const no = button(t('askNo'), 'no', id)
    actions.append(no, button(t('askAlways'), 'always', id, 'primary'))
    app.replaceChildren(el('h1', document.title), el('p', t('askHistoryBody')), actions)
    no.focus()
    return
  }
  document.title = t('askTitle', [v.app ?? '', v.host ?? ''])
  const body = v.kind === 'loopback' ? t('askLoopback') : v.kind === 'office' ? t('askOffice') : v.kind === 'sensitive' ? t('askSensitive') : t('askBody', [v.profile ?? ''])
  const no = button(t('askNo'), 'no', id)
  const parts: Node[] = [el('h1', document.title), el('p', body)]
  // which profile, on every kind of card (a site's body names it already)
  if (v.profile && v.kind !== 'site') parts.push(el('p', t('askProfile', [v.profile]), 'note'))
  // the same three buttons on every site card; a program on this computer gets no pushed button (the person may not know
  // what runs there)
  actions.append(no, button(t('askOnce'), 'once', id), button(t('askAlways'), 'always', id, v.kind === 'loopback' ? undefined : 'primary'))
  parts.push(actions)
  if (v.all) {
    // all sites here: a full-size button on its own row under the three, never the pushed one (the owner, 2026-12-11:
    // the quiet link was far too small to see and hit), with its reason (another profile allows all sites: said so;
    // the hint can come from any program of this user, so it adds words, never weight) and the banking exception
    if (v.allFirst) parts.push(el('p', t('askAllHint'), 'note'))
    const all = el('div', undefined, 'actions')
    all.append(button(v.allFirst ? t('askAllToo') : t('askAll'), 'all', id))
    parts.push(all, el('p', t('localBankNote'), 'note'))
  }
  app.replaceChildren(...parts)
  // not Allow: someone typing in the browser when the window appears must not press it by Enter
  no.focus()
}

void start()
