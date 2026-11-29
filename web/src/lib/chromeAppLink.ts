// App-led linking of the <app> in Chrome extension (docs/decisions/20261128-chrome-app-led-linking.md): inside the
// desktop app, this signed-in page answers the app's request for a one-time pair code (the app opened a browser
// profile on the extension's pair page; the extension spends the code with its own secret) and shows the quiet notice
// "Chrome profile 'Work' connected · Undo" when that profile linked. The code is made like the in-profile Connect's
// (POST /api/chrome/pair, this page's own session; a guest or a limit: no code). Nothing here sees a link token.
import { useEffect } from 'react'
import { ChromeAppProfile, type ChromeComputerAnswer, type ChromeLink, type ChromeComputerAsk, type ClientFrame } from '@mycel/shared/api'
import { useT } from '../i18n'
import { api, API, isApiError } from './api'
import { desktop } from './desktop'
import { toast } from '../store/ui'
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
  useEffect(() => {
    const cp = desktop()?.chromeProfiles
    if (!cp || !userId) return
    const offPair = cp.onPairRequest((r) => pairCodeForApp(r.challenge, r.appProfile))
    const offLinked = cp.onLinked(async (l) => {
      // only a link of this person that was made or renewed just now gets the notice (Undo disconnects exactly it)
      let fresh = false
      let got: ChromeLink | undefined
      try {
        got = (await api.call(API.chromeLinks)).links.find((x) => x.id === l.linkId)
        fresh = !!got && Date.parse(got.lastSeenAt ?? got.createdAt) > Date.now() - FRESH_MS
      } catch { fresh = false }
      if (!fresh || !got) return
      // the name the row in Settings › Browser shows: the team server's, which tells same-named profiles apart ("Your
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
    })
    return () => { offPair(); offLinked() }
  }, [userId, t])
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
 * answers the profiles the app reads now; `connect` links one exactly as Settings › Browser's Connect does (the store page
 * without the extension, else the pair page with no click; the pair code is asked of this page as before). Outside a
 * desktop app that offers it: `unsupported` (a list: none).
 */
export async function answerComputerAsk(ask: ChromeComputerAsk, at: number, send: (f: ClientFrame) => void, replay = false): Promise<void> {
  // a connect sent again after a reconnect (or a reload) never opens a profile twice: the server says "did not answer"
  // and the app calls again; a list is harmless. (The age check is loose: the server's and this computer's clocks.)
  if (answeredAsks.has(ask.id) || (replay && ask.op === 'connect') || Date.now() - at > ASK_STALE_MS) return
  answeredAsks.add(ask.id)
  if (answeredAsks.size > 200) answeredAsks.delete(answeredAsks.values().next().value!)
  const cp = desktop()?.chromeProfiles
  let answer: ChromeComputerAnswer
  try {
    // no app bridge here (an older app, Windows and Linux for now): no list at all, so the server gives the by-hand way
    if (ask.op === 'find') { const f = cp?.find ? await cp.find(ask.mark) : undefined; answer = f === undefined ? { id: ask.id } : { id: ask.id, found: f && ChromeAppProfile.safeParse(f).success ? f : null } }
    else if (ask.op === 'list') answer = cp ? { id: ask.id, profiles: (await cp.list()).slice(0, 60).map((p) => ({ browser: p.browser, dir: p.dir, name: p.name.slice(0, 200), ...(p.email ? { email: p.email.slice(0, 254) } : {}), installed: p.installed, ...(p.key && ChromeAppProfile.safeParse(p.key).success ? { key: p.key } : {}) })) } : { id: ask.id }
    else answer = { id: ask.id, outcome: cp ? await cp.connect({ browser: ask.browser, dir: ask.dir }) : 'unsupported' }
  } catch {
    answer = ask.op === 'connect' ? { id: ask.id, outcome: 'failed' } : { id: ask.id }
  }
  send({ type: 'chrome.computer.answer', answer })
}
