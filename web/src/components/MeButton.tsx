// 나 on a phone (below 768 px): the person's photo at the right of each tab's own top bar (트리나, 대화, 프로젝트, 파일,
// 활동), as Slack opens You from the avatar (docs/decisions/20261201-phone-activity-tab.md). 나 is no tab: a tap pushes
// its list (/settings) on the stack of the tab on show, so the tab stays marked and ‹ (and the phone's own Back) goes
// back to where the person was. A 28 px photo in a 44 px button, no count (활동's tab carries the notices' count).
// It opens 더보기 (/more, pages/More.tsx: who I am, 더보기's rows, then Settings and Sign out;
// docs/decisions/20261209-simple-member-ui.md), on the stack of the tab on show the same way.
import { useNavigate } from 'react-router-dom'
import { useT } from '../i18n'
import { useMe } from '../store/session'
import { Avatar } from './Avatar'
import { Tooltip } from './Tooltip'

export function MeButton() {
  const t = useT()
  const navigate = useNavigate()
  const me = useMe()
  if (!me) return <span className="w-11 shrink-0" aria-hidden />
  return (
    <Tooltip label={t('tabs.me')}>
      <button
        type="button"
        aria-label={t('tabs.me')}
        onClick={() => navigate('/more')}
        className="grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-hover focus-visible:outline-offset-[-4px]"
        data-testid="me-open"
      >
        <Avatar user={me.user} size={28} className="ring-1 ring-line" />
      </button>
    </Tooltip>
  )
}
