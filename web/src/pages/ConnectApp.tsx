// /connect-app?state&port&challenge (docs/decisions/20261231-app-sign-in.md): the desktop app's "Sign in" opens it in the
// person's own browser. Signed out, the sign-in page comes first and leads back here (App.tsx ?next=). One press gives the
// app that asked a one-time code (server/src/auth/app-signin.ts), at that app's own address on this computer
// (http://127.0.0.1:<port>, desktop/src/common/team-return.ts), never anywhere else. The code works only with the secret
// that app kept (the challenge is its hash), so a page or a program that opens this address with its own port gets
// nothing without the person's press here.
import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { PRODUCT } from '@mycel/shared'
import { api, API, errorText } from '../lib/api'
import { useLocale, useT } from '../i18n'
import { useMeStrict } from '../store/session'
import { clientKind } from '../lib/desktop'
import { connectAppReturn, readConnectApp } from '../lib/open-app'
import { useLogoutTo } from '../lib/logout'
import { Button } from '../components/ui'
import { AuthFrame } from './Auth'

export function ConnectApp() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const logoutTo = useLogoutTo()
  const { pathname, search } = useLocation()
  const ask = readConnectApp(search)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // only for a browser the app opened: a broken address, or inside our own apps, is Home
  if (!ask || clientKind() !== 'web') return <Navigate to="/" replace />
  const go = async () => {
    setBusy(true)
    setError(null)
    try {
      const { code } = await api.call(API.appSignIn, { body: { challenge: ask.challenge } })
      // replace: Back never comes to this page again with a spent request
      window.location.replace(connectAppReturn(ask, code, window.location.host))
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(false)
    }
  }
  const quiet = 'text-muted underline max-md:inline-flex max-md:min-h-11 max-md:items-center'
  return (
    <AuthFrame title={t('connectApp.title', { product: PRODUCT.displayName })} switcher={false}>
      <dl className="mb-4 space-y-3 rounded-xl bg-subtle px-4 py-3" data-testid="connect-app-who">
        <div>
          <dt className="text-xs text-muted">{t('connectChrome.team')}</dt>
          <dd className="font-semibold break-all text-ink">{me.team.name} <span className="font-normal text-muted">{window.location.host}</span></dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t('connectChrome.account')}</dt>
          <dd className="font-semibold break-words text-ink">{me.user.name} <span className="font-normal text-muted">@{me.user.username}</span></dd>
        </div>
      </dl>
      <p className="mb-5 text-sm text-muted">{t('connectApp.only')}</p>
      {error && <p role="alert" className="mb-3 text-sm text-danger" data-testid="connect-app-error">{error}</p>}
      <Button variant="primary" className="w-full" busy={busy} onClick={() => void go()} data-testid="connect-app-continue">{t('appSignIn.continue')}</Button>
      <p className="mt-4 text-center text-sm">
        {/* a shared computer: sign out here, sign in as oneself, and come back to this page */}
        <button type="button" className={quiet} onClick={() => void logoutTo(`/login?next=${encodeURIComponent(pathname + search)}`)} data-testid="connect-app-not-me">{t('appSignIn.notMe')}</button>
      </p>
    </AuthFrame>
  )
}
