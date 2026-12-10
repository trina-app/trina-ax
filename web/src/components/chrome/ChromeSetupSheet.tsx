// How to set up <app> in Chrome, in three steps (docs/decisions/20261130-chrome-extension-guide.md): the sheet that Home's
// "My setup" row and the chat's one line open. 1. Add to Chrome (the Chrome Web Store page, a new tab). 2. Open the team
// in that Chrome; inside the desktop app: come back to the app. 3. Click the icon, then Connect; inside a desktop app
// that links profiles itself (the Mac app): Connect next to the profile in Settings › AI browser (the button goes there).
// One line for people with several profiles. Done closes it; nothing is saved by the sheet (the guidance goes away by
// itself once a profile is linked).
import { useNavigate } from 'react-router-dom'
import { PRODUCT } from '@mycel/shared'
import { chromeStoreUrl } from '@mycel/shared/chrome-native'
import { useT } from '../../i18n'
import { aiName } from '../../lib/tabs'
import { desktop } from '../../lib/desktop'
import { mobileApp } from '../../lib/mobile'
import { isGuestMe } from '../../lib/guests'
import { teamAddressShown } from '../../lib/team-address'
import { chromeLinkHere } from '../../pages/settingsTabs'
import { useFreeRoam } from '../../store/demo'
import { useMe } from '../../store/session'
import { Button, LinkButton, Modal, useMediaQuery } from '../ui'

/** Where the Chrome guidance may show: a computer (not a phone, not the phone app), not a free-roam demo, not a guest. */
export function useChromeGuideHere(): boolean {
  const phone = useMediaQuery('(max-width: 767.98px)')
  const freeRoam = useFreeRoam()
  const me = useMe()
  return !!me && !isGuestMe(me) && chromeLinkHere({ phone, phoneApp: !!mobileApp(), freeRoam })
}

export function ChromeSetupSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  const navigate = useNavigate()
  const product = PRODUCT.displayName
  const ai = aiName(t)
  // a desktop app that links profiles itself (the Mac app): back to the app, Connect in Settings › AI browser. Anywhere
  // else (a browser, a desktop app without it): the extension's own Connect, which needs the team open in that Chrome
  const appLinks = !!desktop()?.chromeProfiles
  const me = useMe()
  const host = teamAddressShown(me?.team.address) ?? (typeof window === 'undefined' ? '' : window.location.host)
  const steps = [
    { title: t('chromeGuide.step1', { product }), hint: t('chromeGuide.step1Hint'), action: <LinkButton size="sm" href={chromeStoreUrl('chrome')} data-testid="chrome-guide-store">{t('chromeGuide.addToChrome')}</LinkButton> },
    { title: appLinks ? t('chromeGuide.step2App', { product }) : t('chromeGuide.step2', { host }) },
    appLinks
      ? { title: t('chromeGuide.step3App'), action: <Button size="sm" onClick={() => { onClose(); navigate('/settings/browser') }} data-testid="chrome-guide-settings">{t('chromeGuide.openSettings')}</Button> }
      : { title: t('chromeGuide.step3', { product }) },
  ]
  return (
    <Modal open={open} onClose={onClose} title={t('chromeGuide.title', { ai })} footer={<Button variant="primary" onClick={onClose} data-testid="chrome-guide-done">{t('common.done')}</Button>}>
      <div data-testid="chrome-guide">
        <p className="text-sm text-muted text-pretty">{t('chromeGuide.why', { ai })}</p>
        <ol className="mt-4 space-y-3">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-3" data-testid="chrome-guide-step">
              <span className="mt-px flex size-6 shrink-0 items-center justify-center rounded-full bg-subtle text-label font-semibold text-ink tabular-nums" aria-hidden>{i + 1}</span>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="text-sm font-medium text-ink">{s.title}</p>
                  {s.hint && <p className="text-label text-muted">{s.hint}</p>}
                </div>
                {s.action}
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-label text-muted" data-testid="chrome-guide-profiles">{t(appLinks ? 'chromeGuide.profilesApp' : 'chromeGuide.profiles')}</p>
      </div>
    </Modal>
  )
}
