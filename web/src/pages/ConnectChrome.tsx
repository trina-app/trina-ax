// /connect-chrome and /connect-chrome/done (docs/decisions/20261128-trina-in-chrome.md "Pairing"): the <app> extension's
// Connect opens /connect-chrome?challenge=<sha256 of its secret> in the Chrome it runs in. Signed in (a signed-out
// visitor signs in first and comes back here with the query, App.tsx `next`), the page names the team's address and the
// account in large type and asks. Connect makes a one-time code bound to the challenge (POST /api/chrome/pair) and moves
// the tab to /connect-chrome/done#code=…; the extension reads that address, closes the tab and spends the code with its
// secret. Neither page reads location.hash, and nothing the app runs on every page keeps or sends it (problem reports
// name only the first part of the path, lib/problemReport.ts), so the code never reaches a server or a log. Cancel moves
// the tab to /connect-chrome/done#cancelled: the extension closes it and its popup is back on Connect (it used to wait 5
// minutes after a Cancel that went Home). Not for guests (App.tsx).
// Opened without a challenge (the link an MCP app gives when the desktop app is not open, connect_browser_profile): the
// two steps, add the extension and choose its "Connect to <this team>" (the popup offers the active tab's team).
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { PRODUCT } from '@mycel/shared'
import { CHROME_CONNECT_DONE_PATH, ChromeProfileTag, ChromeSecret } from '@mycel/shared/api'
import { chromeStoreUrl } from '@mycel/shared/chrome-native'
import { useLocale, useT } from '../i18n'
import { api, API, errorText } from '../lib/api'
import { isDesktop } from '../lib/desktop'
import { useMeStrict } from '../store/session'
import { Button } from '../components/ui'
import { AuthFrame } from './Auth'

/** The challenge in `?challenge=`, when it is one the extension makes (43 base64url characters), else null. */
export function readChallenge(search: string): string | null {
  const c = new URLSearchParams(search).get('challenge')
  return c && ChromeSecret.safeParse(c).success ? c : null
}

/** where this browser profile keeps its tag for this team (never cleared at sign-out: it names the profile, not a person) */
export const PROFILE_TAG_KEY = 'mycel.chromeProfileTag'
type TagStore = Pick<Storage, 'getItem' | 'setItem'>

/**
 * This browser profile's own tag for this team (docs/decisions/20261130-browser-relink-and-phone.md), made once and kept
 * in its storage for the team's address, which stays when the extension is removed: the next Connect from the
 * extension's icon in this profile renews its one link instead of a second row (QA run 3, A-75). null: storage is
 * blocked, or this page runs inside the desktop app (its storage is the app's, not a browser profile's).
 */
export function browserProfileTag(store: TagStore | null = (() => { try { return localStorage } catch { return null } })(), inApp = isDesktop()): string | null {
  if (!store || inApp) return null
  try {
    const kept = store.getItem(PROFILE_TAG_KEY)
    if (kept && ChromeProfileTag.safeParse(kept).success) return kept
    const b = crypto.getRandomValues(new Uint8Array(32))
    const tag = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    store.setItem(PROFILE_TAG_KEY, tag)
    return store.getItem(PROFILE_TAG_KEY) === tag ? tag : null
  } catch {
    return null
  }
}

/** Where the tab goes with the code: the done page, the code only in the fragment. */
export const chromeDoneHref = (code: string) => `${CHROME_CONNECT_DONE_PATH}#code=${encodeURIComponent(code)}`
/** Where the tab goes on Cancel: the done page with this mark and no code (the extension's pairing.ts CANCEL_HASH). */
export const CHROME_CANCEL_HASH = '#cancelled'
export const chromeCancelHref = () => `${CHROME_CONNECT_DONE_PATH}${CHROME_CANCEL_HASH}`

export function ConnectChrome() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const challenge = readChallenge(useLocation().search)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const product = PRODUCT.displayName
  if (!challenge)
    return (
      <AuthFrame title={t('connectChrome.missingTitle')} switcher={false}>
        <div className="text-sm text-muted" data-testid="connect-chrome-missing">
          <p className="mb-3">{t('connectChrome.missing', { product })}</p>
          <ol className="list-decimal space-y-3 ps-5">
            <li>
              {t('connectChrome.step1', { product })}{' '}
              <a className="text-accent underline" href={chromeStoreUrl('chrome')} target="_blank" rel="noreferrer" data-testid="connect-chrome-store">{t('settings.chrome.store')}</a>
            </li>
            <li>{t('connectChrome.step2', { product, host: window.location.host })}</li>
          </ol>
        </div>
      </AuthFrame>
    )
  const connect = async () => {
    setBusy(true)
    setError(null)
    try {
      const profileTag = browserProfileTag()
      const r = await api.call(API.chromePair, { body: { challenge, ...(profileTag ? { profileTag } : {}) } })
      // replace: Back never comes to this page again with a spent challenge
      window.location.replace(chromeDoneHref(r.code))
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(false)
    }
  }
  return (
    <AuthFrame title={t('connectChrome.title', { product })} switcher={false}>
      <dl className="mb-4 space-y-3 rounded-xl bg-subtle px-4 py-3" data-testid="connect-chrome-who">
        <div>
          <dt className="text-xs text-muted">{t('connectChrome.team')}</dt>
          <dd className="text-lg font-semibold break-all text-ink" data-testid="connect-chrome-host">{window.location.host}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t('connectChrome.account')}</dt>
          <dd className="text-lg font-semibold break-words text-ink" data-testid="connect-chrome-account">
            {me.user.name} <span className="font-normal text-muted">@{me.user.username}</span>
          </dd>
        </div>
      </dl>
      <ul className="mb-5 list-disc space-y-1.5 ps-5 text-sm text-muted">
        <li>{t('connectChrome.onlyAsked')}</li>
        <li>{t('connectChrome.asksSite')}</li>
        <li>{t('connectChrome.disconnect', { place: `${t('settings.title')} › ${t('settings.browser')}` })}</li>
      </ul>
      {error && <p role="alert" className="mb-3 text-sm text-danger" data-testid="connect-chrome-error">{error}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" disabled={busy} onClick={() => window.location.replace(chromeCancelHref())} data-testid="connect-chrome-cancel">{t('common.cancel')}</Button>
        <Button variant="primary" busy={busy} onClick={() => void connect()} data-testid="connect-chrome-connect">{t('connectChrome.connect')}</Button>
      </div>
    </AuthFrame>
  )
}

/** /connect-chrome/done: the extension takes the code from this tab's address and closes it. After Cancel
 * (#cancelled, the only fragment this page looks at: never the code) it says nothing was connected. */
export function ConnectChromeDone() {
  const t = useT()
  const cancelled = window.location.hash === CHROME_CANCEL_HASH
  return (
    <AuthFrame title={t(cancelled ? 'connectChrome.cancelled' : 'connectChrome.done')} switcher={false}>
      <p className="text-sm text-muted" data-testid={cancelled ? 'connect-chrome-cancelled' : 'connect-chrome-done'}>{t('connectChrome.doneHint')}</p>
    </AuthFrame>
  )
}
