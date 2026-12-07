// App-led linking of the <app> in Chrome extension (docs/decisions/20261128-chrome-app-led-linking.md): inside the
// desktop app, this signed-in page answers the app's request for a one-time pair code (the app opened a browser
// profile on the extension's pair page; the extension spends the code with its own secret) and shows the quiet notice
// "Chrome profile 'Work' connected · Undo" when that profile linked, and after the first one, once, how many more
// profiles this computer has (nudgeOtherProfiles). The code is made like the in-profile Connect's
// (POST /api/chrome/pair, this page's own session; a guest or a limit: no code). Nothing here sees a link token.
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { PRODUCT, type DesktopBridge, type DesktopBrowserProfile } from '@mycel/shared'
import { ChromeAppProfile, linkOfProfile, type ChromeComputerAnswer, type ChromeLink, type ChromeComputerAsk, type ClientFrame } from '@mycel/shared/api'
import { useT } from '../i18n'
import { api, API, isApiError } from './api'
import { desktop } from './desktop'
import { toast } from '../store/ui'
import { useSession } from '../store/session'
import { useChromeLinks } from '../store/chromeLinks'
import { linkedNoticeOf } from './chromeLinkView'

/** a link counts as "just linked" this long */
const FRESH_MS = 5 * 60_000

/** One pair code for the app, or null when this person cannot link a browser (a guest, a limit, offline). */
export async function pairCodeForApp(challenge: string, appProfile?: string): Promise<{ code: string } | null> {
  try {
    // the profile the app opened (its computer, browser and folder): the link keeps it (an invalid one is left out)
    const named = appProfile && ChromeAppProfile.safeParse(appProfile).success ? { appProfile } : {}
    const r = await api.call(API.chromePair, { body: { challenge, ...named } })
    return { code: r.code }
  } catch {
    return null
  }
}

/** Mounted once while signed in (App.tsx Gate): nothing outside a desktop app that offers it. */
export function useChromeAppLinking(userId: string | null) {
  const t = useT()
  // held in a ref: a new navigate after a page change must not drop and add the app's listeners again
  const nav = useNavigate()
  const navigate = useRef(nav)
  navigate.current = nav
  useEffect(() => {
    const cp = desktop()?.chromeProfiles
    if (!cp || !userId) return
    const offPair = cp.onPairRequest((r) => pairCodeForApp(r.challenge, r.appProfile))
    const offLinked = cp.onLinked(async (l) => {
      // only a link of this person that was made or renewed just now gets the notice (Undo disconnects exactly it)
      let fresh = false
      let got: ChromeLink | undefined
      let all: ChromeLink[] = []
      try {
        all = (await api.call(API.chromeLinks)).links
        useChromeLinks.getState().set(all.length)
        got = all.find((x) => x.id === l.linkId)
        fresh = !!got && Date.parse(got.lastSeenAt ?? got.createdAt) > Date.now() - FRESH_MS
      } catch { fresh = false }
      if (!fresh || !got) return
      // the name the row in Settings › AI browser shows: the team server's, which tells same-named profiles apart ("Your
      // Chrome (Brave)", server/src/chrome/store.ts distinctLabel) and keeps a name the person gave (QA run 3b, A-07)
      const { label, browser } = linkedNoticeOf(got, l)
      // which browser, unless the name says it already: three profiles may all be "Your Chrome" (QA run 3, A-07)
      const shown = linkedNotice(label, browser)
      toast({
        level: 'success',
        text: shown.browser ? t('settings.chrome.linkedByAppIn', { label, browser: shown.browser }) : t('settings.chrome.linkedByApp', { label }),
        ms: 12_000,
        action: {
          label: t('common.undo'),
          run: () => {
            void api.call(API.chromeUnlink, { params: { id: l.linkId } }).then(
              () => toast({ level: 'info', text: t('settings.chrome.disconnected', { label }) }),
              (e: unknown) => { if (!isApiError(e, 'not_found')) toast({ level: 'error', text: t('error.network') }) },
            )
          },
        },
      })
      // the person's first profile: once, how many more this computer has (docs/decisions/20261130-chrome-extension-guide.md)
      if (all.length === 1) void nudgeOtherProfiles(cp, all, t, (to) => navigate.current(to))
    })
    // a profile's extension told the app which link it holds (any way it was linked): the team keeps that profile on
    // the link, so every window and the AI's list match it (docs/decisions/20261205-chrome-install-connects-itself.md)
    const offKnown = cp.onProfileKnown?.((k) => void keepProfileOnLink(k))
    return () => { offPair(); offLinked(); offKnown?.() }
  }, [userId, t])
}

/** (linkId, profile) pairs already kept this run */
const keptProfiles = new Set<string>()

/** The link `linkId` is this computer's profile `appProfile`: saved on the link when the team does not say so yet (only
 * the person's own link: another's or another team's is a 404, nothing done). */
export async function keepProfileOnLink(k: { linkId: string; appProfile: string }): Promise<boolean> {
  if (typeof k?.linkId !== 'string' || !ChromeAppProfile.safeParse(k.appProfile).success) return false
  const once = `${k.linkId}\0${k.appProfile}`
  if (keptProfiles.has(once)) return false
  keptProfiles.add(once)
  try {
    const l = (await api.call(API.chromeLinks)).links.find((x) => x.id === k.linkId)
    if (!l || l.appProfile === k.appProfile) return false
    await api.call(API.chromeUpdateLink, { params: { id: k.linkId }, body: { appProfile: k.appProfile } })
    return true
  } catch {
    // an older team (it refuses the field) or offline: Settings still matches it through the app's own list
    keptProfiles.delete(once)
    return false
  }
}

/** After the first profile linked through the app, once per person (prefs.chromeProfilesNudge): "{n} more profiles on
 * this computer can use <app> too", with Connect all when every one of them has the extension (each links as Settings ›
 * Browser's Connect does, no click in the profile), else Show (Settings › AI browser, where each has Install or Connect). */
export async function nudgeOtherProfiles(cp: NonNullable<DesktopBridge['chromeProfiles']>, links: ChromeLink[], t: ReturnType<typeof useT>, navigate: (to: string) => void): Promise<void> {
  const st = useSession.getState().status
  if (st.kind !== 'signed-in' || st.me.user.prefs?.chromeProfilesNudge === 'seen') return
  // already on Settings › AI browser (its list shows them, Connect all may be running): no third notice over the rows
  // (real-app walk 2026-12-04); the nudge waits for a link made elsewhere
  if (typeof location !== 'undefined' && location.pathname.startsWith('/settings/browser')) return
  let open: DesktopBrowserProfile[]
  try { open = (await cp.list()).filter((p) => !linkOfProfile(p, links)) } catch { return }
  if (!open.length) return
  void useSession.getState().updatePrefs({ chromeProfilesNudge: 'seen' }).catch(() => {})
  const ready = open.every((p) => p.installed)
  toast({
    level: 'info',
    text: t('settings.chrome.moreNudge', { n: open.length, product: PRODUCT.displayName }),
    ms: 15_000,
    action: ready
      ? { label: t('settings.chrome.connectAll'), primary: true, run: () => void (async () => {
        for (const p of open) {
          await cp.connect({ browser: p.browser, dir: p.dir }).catch(() => 'failed' as const)
          await new Promise((r) => window.setTimeout(r, 1200))
        }
      })() }
      : { label: t('settings.chrome.moreShow'), primary: true, run: () => navigate('/settings/browser') },
  })
}

/** The Connected notice's browser ("Edge on Mac"), or null when the profile's name already is or holds it ("Chrome on
 * Mac" linked with no name of its own). A name like "Your Chrome" is not the browser: every browser names its first
 * profile that way (QA run 3, A-07). */
export function linkedNotice(label: string, browser: string | null | undefined): { browser: string | null } {
  const b = browser?.trim()
  if (!b) return { browser: null }
  return { browser: label.toLowerCase().includes(b.toLowerCase()) ? null : b }
}

/** asks already answered by this page (a resumed socket replays events) */
const answeredAsks = new Set<string>()
/** an ask older than this is not run (a window that comes back long after; the server stopped waiting) */
const ASK_STALE_MS = 10 * 60_000

/**
 * The server asks this desktop window about this computer's browser profiles (docs/decisions/
 * 20261129-mcp-connect-browser-profile.md): the person's own MCP app (connect_browser_profile) or their chat's AI. `list`
 * answers the profiles the app reads now; `connect` links one exactly as Settings › AI browser's Connect does (the store page
 * without the extension, else the pair page with no click; the pair code is asked of this page as before). Outside a
 * desktop app that offers it: `unsupported` (a list: none).
 */
export async function answerComputerAsk(ask: ChromeComputerAsk, at: number, send: (f: ClientFrame) => void, replay = false): Promise<void> {
  // a connect sent again after a reconnect (or a reload) never opens a profile twice: the server says "did not answer"
  // and the app calls again; a list is harmless. (The age check is loose: the server's and this computer's clocks.)
  if (answeredAsks.has(ask.id) || (replay && (ask.op === 'connect' || ask.op === 'open')) || Date.now() - at > ASK_STALE_MS) return
  answeredAsks.add(ask.id)
  if (answeredAsks.size > 200) answeredAsks.delete(answeredAsks.values().next().value!)
  const cp = desktop()?.chromeProfiles
  let answer: ChromeComputerAnswer
  try {
    // no app bridge here (an older app, Windows and Linux for now): no list at all, so the server gives the by-hand way
    if (ask.op === 'find') { const f = cp?.find ? await cp.find(ask.mark) : undefined; answer = f === undefined ? { id: ask.id } : { id: ask.id, found: f && ChromeAppProfile.safeParse(f).success ? f : null } }
    else if (ask.op === 'list') answer = cp ? { id: ask.id, profiles: (await cp.list()).slice(0, 60).map((p) => ({ browser: p.browser, dir: p.dir, name: p.name.slice(0, 200), ...(p.email ? { email: p.email.slice(0, 254) } : {}), installed: p.installed, ...(p.key && ChromeAppProfile.safeParse(p.key).success ? { key: p.key } : {}) })) } : { id: ask.id }
    // a closed linked profile the AI needs (docs/decisions/20261207-browser-profile-opens-itself.md): an app without
    // `open` says so, and the AI tells the person to open it
    else if (ask.op === 'open') answer = { id: ask.id, outcome: cp?.open ? await cp.open({ browser: ask.browser, dir: ask.dir, page: ask.page }) : 'unsupported' }
    else answer = { id: ask.id, outcome: cp ? await cp.connect({ browser: ask.browser, dir: ask.dir }) : 'unsupported' }
  } catch {
    answer = ask.op === 'connect' || ask.op === 'open' ? { id: ask.id, outcome: 'failed' } : { id: ask.id }
  }
  send({ type: 'chrome.computer.answer', answer })
}
