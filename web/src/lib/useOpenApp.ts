// "Open the app, already signed in": the press on /open-app (pages/OpenApp.tsx) and on Home's card for a member
// (components/onboarding/MemberWelcome.tsx AppLine). Each press makes a new one-time code (POST /api/auth/app-signin) and
// opens `<scheme>://open?url=<team>/app-signin#c=<code>`; the app asks first. The page cannot know whether it opened, so
// `pressed` only says that it was tried.
import { useState } from 'react'
import { PRODUCT } from '@mycel/shared'
import { api, API, errorText } from './api'
import { appSignInHref, pageOrigin, type AppComputer } from './open-app'
import { useLocale, useT } from '../i18n'

export function useOpenApp(computer: AppComputer | null) {
  const t = useT()
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [pressed, setPressed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = async () => {
    if (!computer) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.call(API.appSignIn, { body: {} })
      const href = appSignInHref({ scheme: PRODUCT.linkScheme, origin: pageOrigin(), code: r.code, computer })
      setPressed(true)
      // the app answers the link (its screen ④ asks first); without the app the browser shows nothing or its own note
      if (href) window.location.href = href
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setBusy(false)
    }
  }
  return { open, busy, pressed, error }
}
