// 더보기's page (/more; components/panels/MorePanel.tsx has the rows and why they are here).
// - A phone: the photo at the right of each tab's top bar opens it (components/MeButton.tsx), on top of the tab on show
//   (no tab's, as Settings: lib/tabs.ts isMePath): who I am, 더보기's rows, then Settings and Sign out.
// - A computer: the rows are the panel beside the rail, so the page is the desktop app's "Claude Code에서 이어하기"
//   (the recent Claude Code sessions of this computer, which left Home: components/home/ClaudeSessionsHome.tsx), or a
//   line that says to pick a row.
import { LogOut, Settings } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useT } from '../i18n'
import { useLogout } from '../lib/logout'
import { Avatar } from '../components/Avatar'
import { ClaudeSessionsHome } from '../components/home/ClaudeSessionsHome'
import { ListRow } from '../components/list/List'
import { claudeSessionsHere, MoreList } from '../components/panels/MorePanel'
import { settingsOpenedFrom } from '../components/settings/SettingsDialog'
import { useMediaQuery } from '../components/ui'
import { useFreeRoam } from '../store/demo'
import { useMeStrict } from '../store/session'

export default function MorePage() {
  const t = useT()
  const computer = useMediaQuery('(min-width: 768px)')
  if (computer)
    return (
      <div className="mx-auto w-full max-w-2xl px-6 pt-10 pb-8" data-testid="more-page">
        <h1 className="sr-only">{t('more.title')}</h1>
        {claudeSessionsHere() ? <ClaudeSessionsHome always /> : <p className="pt-14 text-center text-sm text-muted" data-testid="more-pick">{t('more.pick')}</p>}
      </div>
    )
  return <PhoneMore />
}

function PhoneMore() {
  const t = useT()
  const me = useMeStrict()
  const navigate = useNavigate()
  const logout = useLogout()
  const freeRoam = useFreeRoam()
  return (
    <div className="pb-6" data-testid="more-page">
      <h1 className="sr-only">{t('more.title')}</h1>
      <div className="flex items-center gap-3 px-4 pt-3 pb-4" data-testid="more-me">
        <Avatar user={me.user} size={40} />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-ink">{me.user.name}</p>
          <p className="truncate text-sm text-muted">{[me.team.name, t(`role.${me.user.role}` as 'role.member')].join(' · ')}</p>
        </div>
      </div>
      <div className="px-2">
        <MoreList />
        <div role="separator" className="mx-2 my-2 border-t border-line" />
        <ul>
          <ListRow
            onClick={(e) => {
              settingsOpenedFrom(e.currentTarget)
              navigate('/settings')
            }}
            icon={<Settings aria-hidden />}
            name={t('sidebar.settings')}
            testId="more-settings"
          />
          {/* a free-roam demo: no sign-out (QA TC-5623, as the computer's account menu) */}
          {!freeRoam && <ListRow onClick={logout} icon={<LogOut aria-hidden />} name={t('auth.logout')} testId="logout" />}
        </ul>
      </div>
    </div>
  )
}
