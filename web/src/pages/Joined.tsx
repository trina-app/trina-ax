// /joined, right after a member joined in a browser (docs/decisions/20261231-after-join-page.md): "You're in {team}, {name}!" and
// one main button, before Home.
// - A computer: Download the app (the edition's store or download page, in a new tab), then small "Open app" (the app opens
//   already signed in, lib/useOpenApp.ts) and "Continue in the browser" (Home).
// - A phone: its store, "Continue in the browser", and where to go on a computer.
// - Where no app is offered (inside our apps, a team at this computer's own address, a build without downloads): Home.
import { Navigate, useNavigate } from 'react-router-dom'
import { APP_DOWNLOADS } from '@mycel/shared'
import { useLocale, useT } from '../i18n'
import { clientKind } from '../lib/desktop'
import { greetName } from '../lib/greetName'
import { appComputer, desktopDownloadHref, pageOrigin } from '../lib/open-app'
import { platform } from '../lib/pwa'
import { getAppHref } from '../lib/team-link'
import { useOpenApp } from '../lib/useOpenApp'
import { useMeStrict } from '../store/session'
import { buttonClass } from '../components/ui'
import { AuthFrame } from './Auth'

const quiet = 'text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center'

export function Joined() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const navigate = useNavigate()
  const computer = appComputer({ platform: platform(), client: clientKind(), origin: pageOrigin() })
  const { open, busy, pressed, error } = useOpenApp(computer)
  const store = getAppHref(platform(), clientKind(), APP_DOWNLOADS)
  const href = computer ? desktopDownloadHref(platform(), APP_DOWNLOADS) : store
  if (!href) return <Navigate to="/" replace />
  const name = greetName(me.user.name, locale)
  return (
    <AuthFrame title={t('joined.title', { team: me.team.name, name })} switcher={false}
      sub={computer ? t('joined.sub') : t('joined.phoneSub', { address: window.location.host })}>
      <a href={href} target={computer ? '_blank' : undefined} rel="noopener noreferrer" className={buttonClass({ variant: 'primary', className: 'w-full' })} data-testid="joined-download">
        {computer ? t('openApp.download') : t('joined.phoneApp')}
      </a>
      {computer && (
        <p className="mt-5 text-center text-sm text-muted">
          {t('joined.installed')}{' '}
          <button type="button" className={quiet} disabled={busy} onClick={() => void open()} data-testid="joined-open-app">{t('memberWelcome.openAppButton')}</button>
        </p>
      )}
      <p role="status" className="text-center text-sm text-muted empty:hidden" data-testid="joined-after">{pressed && !error ? t('openApp.notOpened') : null}</p>
      {error && <p role="alert" className="mt-2 text-center text-sm text-danger" data-testid="joined-error">{error}</p>}
      <p className="mt-3 text-center text-sm">
        <button type="button" className={quiet} onClick={() => navigate('/', { replace: true })} data-testid="joined-browser">{t('openApp.browser')}</button>
      </p>
    </AuthFrame>
  )
}
