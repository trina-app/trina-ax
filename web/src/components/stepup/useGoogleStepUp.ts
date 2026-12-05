// Confirm with Google (POST /api/me/mfa/google, server/src/auth/google-login.ts startGoogleStepUp): Google's page opens
// in a new window, opened in the press itself (Safari blocks one opened after a request), and goes to Google once the
// server answers. It counts only when Google says its own 2-Step Verification was used for the linked account; the
// window says how it went and closes itself when it counted. This tab reads /api/me every 2 seconds meanwhile and stops
// after 3 minutes or as soon as Me.session.stepUp.verified is true. Only in a browser: the desktop and phone apps send a
// new window to the system browser, which does not have this sign-in (lib/googleCheck.ts canGoogleCheck).
import { useEffect, useRef, useState } from 'react'
import { api, API, errorText, isApiError } from '../../lib/api'
import { useLocale, useT } from '../../i18n'
import { readMeForStepUp, useSession } from '../../store/session'

export const GOOGLE_POLL_MS = 2000
export const GOOGLE_WAIT_MS = 3 * 60_000

export type GoogleStepUpState = 'idle' | 'waiting' | 'not-counted'

export function useGoogleStepUp(onConfirmed: () => void) {
  const t = useT()
  const locale = useLocale()
  const [state, setState] = useState<GoogleStepUpState>('idle')
  const [error, setError] = useState<string | null>(null)
  const run = useRef(0)
  const done = useRef(onConfirmed)
  done.current = onConfirmed
  // gone from the screen: stop asking
  useEffect(() => () => { run.current++ }, [])

  const poll = async (mine: number, w: Window) => {
    const until = Date.now() + GOOGLE_WAIT_MS
    let closedSeen = false
    while (run.current === mine && Date.now() < until) {
      await new Promise((r) => setTimeout(r, GOOGLE_POLL_MS))
      if (run.current !== mine) return
      try {
        const me = await api.call(API.me)
        if (run.current !== mine) return
        if (me.session.stepUp?.verified) {
          useSession.getState().signedIn(me)
          setState('idle')
          done.current()
          return
        }
      } catch { /* a network blip: ask again */ }
      // the window closed without a step-up (Google did not vouch for 2-Step, the person closed it): one more read, then say so
      let closed = false
      try { closed = w.closed } catch { closed = false }
      if (closed) {
        if (closedSeen) break
        closedSeen = true
      }
    }
    if (run.current === mine) setState('not-counted')
  }

  /** Call in the press itself, before anything is awaited. */
  const start = () => {
    setError(null)
    const w = window.open('about:blank', '_blank')
    if (!w) {
      setError(t('reauth.google.blocked'))
      return
    }
    const mine = ++run.current
    setState('waiting')
    api.call(API.startGoogleStepUp).then(({ url }) => {
      if (run.current !== mine) { try { w.close() } catch { /* gone */ } return }
      // Google's page gets no handle on this tab
      try { w.opener = null } catch { /* refused: Google's own policy severs it anyway */ }
      w.location.replace(url)
      void poll(mine, w)
    }, (e: unknown) => {
      try { w.close() } catch { /* gone */ }
      if (run.current !== mine) return
      setState('idle')
      if (isApiError(e, 'rate_limited') && e.body.params?.reason === 'step_up_locked') void readMeForStepUp()
      setError(errorText(e, locale, t('error.network')))
    })
  }

  const cancel = () => { run.current++; setState('idle') }
  return { state, error, start, cancel }
}
