// The pair page the desktop app opens in a browser profile (docs/decisions/20261128-chrome-app-led-linking.md):
// chrome-extension://<id>/pair.html#nonce=<nonce>. It makes a PKCE pair, hands the nonce and the challenge to the app's
// native helper (Chrome starts it for our extension ids only), gets a one-time code for the team on the app's screen,
// spends it with the verifier as the in-profile Connect does, tells the app (its notice with Undo) and closes itself.
// No click. The nonce leaves the address at once; the verifier never leaves this page. The same page shows the
// in-profile Connect's result (`#linked`, `#full`, `#failed`: pairing.ts) with a close button, and `#wake`: the app
// opened this profile for the AI (it steps aside: wakePage).
import { CHROME_NATIVE_HOST, ChromeNativeReply, ChromePairNonce } from '../../shared/src/chrome-native'
import { pkcePair } from './ids'
import { t, uiLanguage, useLocale } from './i18n'
import { FAILURE_TEXT, nativeFailure, type PairFailure } from './pair-errors'
import { profileEmail, redeem, teamOrigin } from './pairing'
import { loadLink, rememberedLocale } from './state'
import type { PopupStatus } from './worker'

const app = document.getElementById('app')!

function show(title: string, body?: string, error = false) {
  const h = document.createElement('h1')
  h.textContent = title
  document.title = title
  app.replaceChildren(h)
  if (body) {
    const p = document.createElement('p')
    p.textContent = body
    if (error) p.className = 'error'
    app.append(p)
  }
}

async function ask(msg: unknown): Promise<ChromeNativeReply | { type: 'failed'; why: PairFailure }> {
  try {
    const r = ChromeNativeReply.safeParse(await chrome.runtime.sendNativeMessage(CHROME_NATIVE_HOST, msg))
    return r.success ? r.data : { type: 'error', reason: 'refused' }
  } catch (e) {
    // Chrome could not start or talk to the helper: say which, not "the app is not running"
    return { type: 'failed', why: nativeFailure(String((e as Error)?.message ?? e)) }
  }
}

/** After a Connect: the person's language as the team tells it (its hello, a moment after the link is saved), so the
 * "connected" page speaks the language the popup and the team's page spoke, not the browser's (QA TC-9640: Korean
 * Chrome, English account, a Korean "connected" page between English screens). Waits at most `ms`. */
async function speakLinkLanguage(ms = 3000) {
  const until = Date.now() + ms
  for (;;) {
    const l = await loadLink().catch(() => null)
    if (l?.locale || Date.now() >= until) {
      if (l?.locale) { useLocale(l.locale); document.documentElement.lang = uiLanguage(); document.title = t('extName') }
      return
    }
    await new Promise((r) => setTimeout(r, 150))
  }
}

/** "Connected to <team> (<address>)", the profile's name and a close button; or why it did not work */
async function showResult(r: 'linked' | 'full' | 'failed') {
  history.replaceState(null, '', location.pathname)
  if (r === 'linked') await speakLinkLanguage()
  const link = r === 'linked' ? await loadLink().catch(() => null) : null
  if (link) show(t('pairAppDone', [`${link.team.name} (${new URL(link.origin).host})`]), t('linkedBody', [link.label ?? '']))
  else show(t('pairAppTitle'), r === 'full' ? t('linksFull') : t('pairFailed'), true)
  const close = document.createElement('button')
  close.textContent = t('closeTab')
  close.onclick = async () => {
    const tab = await chrome.tabs.getCurrent().catch(() => undefined)
    if (tab?.id !== undefined) void chrome.tabs.remove(tab.id).catch(() => {})
    else window.close()
  }
  app.append(close)
}

async function closeSoon() {
  const tab = await chrome.tabs.getCurrent().catch(() => undefined)
  setTimeout(() => { if (tab?.id !== undefined) void chrome.tabs.remove(tab.id).catch(() => {}); else window.close() }, 2500)
}

async function start() {
  // the language of the team this browser answers (or answered before Disconnect), if any (else the browser's)
  useLocale((await loadLink().catch(() => null))?.locale ?? (await rememberedLocale()))
  document.documentElement.lang = uiLanguage()
  document.title = t('extName')
  // the in-profile Connect's result (pairing.ts onTabUrl): it stays with a close button
  const result = location.hash.replace(/^#/, '')
  if (result === 'linked' || result === 'full' || result === 'failed') return showResult(result)
  // standalone (docs/decisions/20261201-chrome-standalone-local-mcp.md): the local program opened this profile to use it
  // with the person's own AI apps on this computer; nothing to send anywhere, the helper only has to answer
  if (result === 'local') return localPage()
  // the desktop app opened this profile because the AI needs it (docs/decisions/20261207-browser-profile-opens-itself.md)
  if (result === 'wake') return wakePage()
  const nonce = new URLSearchParams(location.hash.replace(/^#/, '')).get('nonce')
  // out of the address (history, a copied link) before anything else
  history.replaceState(null, '', location.pathname)
  if (!nonce || !ChromePairNonce.safeParse(nonce).success) return show(t('pairAppTitle'), t('pairAppExpired'))
  show(t('pairAppWorking'))
  const { verifier, challenge } = await pkcePair()
  const r = await ask({ type: 'pair', nonce, challenge })
  if (r.type !== 'code') {
    const why: PairFailure = r.type === 'error' ? r.reason : r.type === 'failed' ? r.why : 'refused'
    return show(t('pairAppTitle'), t(FAILURE_TEXT[why]), true)
  }
  const origin = teamOrigin(r.origin)
  if (!origin) return show(t('pairAppTitle'), t('pairFailed'), true)
  // the account the app read from Local State, else the one Chrome lets the extension read (when it may)
  const email = r.email || (await profileEmail())
  const got = await redeem(origin, r.code, verifier, r.label, email ? { email } : {})
  if (got !== 'linked') return show(t('pairAppTitle'), got === 'full' ? t('linksFull') : t('pairFailed'), true)
  // the worker connects with the new link; the app shows its notice with Undo
  await chrome.runtime.sendMessage({ type: 'linked' }).catch(() => {})
  const link = (await chrome.storage.local.get('link')).link as { linkId?: string; label?: string; user?: { name?: string } } | undefined
  if (link?.linkId) await ask({ type: 'linked', nonce, linkId: link.linkId })
  await speakLinkLanguage()
  // the team and its address in plain sight: the person sees where this browser now answers
  show(t('pairAppDone', [`${r.team} (${new URL(origin).host})`]), t('pairAppDoneBody', [String(link?.label || r.label)]))
  await closeSoon()
}

/** The desktop app opened this closed profile so the AI can use it: the worker connects by itself (this message wakes it
 * at once) and this page steps aside. A tab among the person's own tabs, or a window next to another of this profile's
 * windows, closes; alone, its window is minimised (a profile with no window at all stops running its extension). */
async function wakePage() {
  history.replaceState(null, '', location.pathname)
  show(t('wakeTitle'), t('wakeBody'))
  void chrome.runtime.sendMessage({ type: 'status' }).catch(() => {})
  void markWakeTitle()
  const tab = await chrome.tabs.getCurrent().catch(() => undefined)
  const me = await chrome.windows.getCurrent().catch(() => null)
  if (tab?.id === undefined || me?.id === undefined) return
  const mine = await chrome.tabs.query({ windowId: me.id }).catch(() => [])
  const others = (await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => [])).filter((w) => w.id !== me.id)
  if (mine.length > 1 || others.length) return void chrome.tabs.remove(tab.id).catch(() => {})
  await chrome.windows.update(me.id, { state: 'minimized' }).catch(() => {})
}

/** The wake window as Chrome's Window menu lists it: "[Trina|Work] Kept open for the AI" (title-mark.ts). Asked again
 * a moment later: a worker that just woke may not know the profile's name yet. */
async function markWakeTitle() {
  for (const wait of [0, 3000]) {
    await new Promise((r) => setTimeout(r, wait))
    const mark = await chrome.runtime.sendMessage<string>({ type: 'titleMark' }).catch(() => '')
    if (typeof mark === 'string' && mark) document.title = `${mark}${t('wakeTab')}`
  }
}

async function localPage() {
  history.replaceState(null, '', location.pathname)
  show(t('pairLocalWorking'))
  // a profile never set turns itself on, one that is on connects; one its person turned off stays off (anything can
  // open this page, the AI's connect tool too: only the person's own click turns it on again)
  let s = await chrome.runtime.sendMessage<PopupStatus>({ type: 'localProbe' }).catch(() => null)
  for (let i = 0; i < 20 && s && (s.local.state === 'connecting' || (s.local.state === 'off' && s.local.found === 'present' && !s.local.skipped && !s.local.turnedOff)); i++) {
    await new Promise((r) => setTimeout(r, 300))
    s = await chrome.runtime.sendMessage<PopupStatus>({ type: 'status' }).catch(() => null)
  }
  if (s?.local.turnedOff || s?.local.skipped) return offPage()
  if (s?.local.state === 'ready') {
    show(t('pairLocalDone'), s.local.profile ? t('localProfile', [s.local.profile.name]) : undefined)
    return closeSoon()
  }
  show(t('pairLocalFailed'), t(s?.local.state === 'blocked' ? 'localBlocked' : s?.local.state === 'mismatch' ? (s.local.older === 'helper' ? 'localHelperOld' : 'localExtensionOld') : 'localMissing'), true)
}

/** A profile its person turned off, opened by an AI app or Connect all: says so plainly, with the one button that turns
 * it on; turned on from the popup meanwhile, it says done and closes */
async function offPage() {
  void chrome.runtime.sendMessage({ type: 'localOffNotice' }).catch(() => {})
  const on = document.createElement('button')
  on.className = 'primary'
  on.textContent = t('localEnable')
  on.dataset.testid = 'local-enable'
  const done = async () => { show(t('pairLocalDone')); await closeSoon() }
  on.onclick = async () => {
    on.disabled = true
    const r = await chrome.runtime.sendMessage<PopupStatus>({ type: 'localEnable' }).catch(() => null)
    for (let i = 0; i < 20 && r && (await chrome.runtime.sendMessage<PopupStatus>({ type: 'status' }).catch(() => null))?.local.state !== 'ready'; i++) await new Promise((x) => setTimeout(x, 300))
    await done()
  }
  show(t('pairLocalOffTitle'), t('pairLocalOff'))
  document.getElementById('app')?.append(on)
  // turned on elsewhere (the popup) while this page is open
  const timer = setInterval(async () => {
    const s = await chrome.runtime.sendMessage<PopupStatus>({ type: 'status' }).catch(() => null)
    if (s?.local.state === 'ready') { clearInterval(timer); await done() }
  }, 2000)
}

void start()
