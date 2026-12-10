// The one quiet line where "Find work files on this computer" would be in the desktop app (the welcome files step and
// My files): in a Mac or Windows browser it says the app does that, with a link to /open-app (lib/open-app.ts), or, at
// this computer's own address (127.0.0.1), to paste that address in the app (openAppLinePaste). Never on
// a phone, Linux, inside our apps, for a guest, or in a free-roam demo (QA TC-5617: the visitor's demo server is not
// theirs to open in an app). One component and one sentence for both places. In My files (`dismissible`) it has an ✕:
// put away, it stays away on this device (QA audit 12-02 #61: the same line on every visit); the welcome step keeps it.
import { X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { useT } from '../../i18n'
import { useMe } from '../../store/session'
import { useFreeRoam } from '../../store/demo'
import { isGuestMe } from '../../lib/guests'
import { clientKind } from '../../lib/desktop'
import { platform } from '../../lib/pwa'
import { OPEN_APP_PATH, openAppLinePaste, openAppLineShown, pageOrigin } from '../../lib/open-app'
import { IconButton } from '../ui'

/** this device put the line away in My files (per account) */
export const OPEN_APP_LINE_AWAY = 'mycel.openAppLine.away'
const awayKey = (id: string | undefined) => `${OPEN_APP_LINE_AWAY}.${id ?? ''}`
const readAway = (id: string | undefined) => { try { return localStorage.getItem(awayKey(id)) === '1' } catch { return false } }

export function OpenAppLine({ className, dismissible = false }: { className?: string; dismissible?: boolean }) {
  const t = useT()
  const me = useMe()
  const freeRoam = useFreeRoam()
  const [away, setAway] = useState(() => dismissible && readAway(me?.user.id))
  if (freeRoam || away) return null
  const putAway = dismissible ? (
    <IconButton label={t('openApp.lineHide')} compact className="-my-1 ml-1 shrink-0 align-middle" onClick={() => { try { localStorage.setItem(awayKey(me?.user.id), '1') } catch { /* storage blocked: away for now */ } setAway(true) }} data-testid="open-app-line-hide">
      <X size={14} aria-hidden />
    </IconButton>
  ) : null
  const at = { platform: platform(), client: clientKind(), origin: pageOrigin(), guest: isGuestMe(me) }
  // at this computer's own address the app takes no link from here: the line says to paste the address there instead
  if (openAppLinePaste(at))
    return (
      <p className={clsx('text-label text-muted', className)} data-testid="open-app-line">
        {t('openApp.line')} {t('openApp.linePaste', { address: at.origin })}
        {putAway}
      </p>
    )
  if (!openAppLineShown(at)) return null
  return (
    <p className={clsx('text-label text-muted', className)} data-testid="open-app-line">
      {t('openApp.line')}{' '}
      <Link to={OPEN_APP_PATH} state={{ openAppBack: true }} className="font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink" data-testid="open-app-line-link">
        {t('openApp.lineLink')}
      </Link>
      {putAway}
    </p>
  )
}
