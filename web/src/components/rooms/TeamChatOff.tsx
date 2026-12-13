// What the room page and the rooms list show while the team's chat is off (docs/decisions/20261213-team-chat-switch.md):
// "이 팀은 대화를 쓰지 않아요", that Trina chats, projects and Drive work as before, and that an admin can turn it back
// on. A room's old link, a notice from before, a guest whose place was a group chat land here; the rail, the tabs and a
// phone's ‹ lead on (no button of its own: lean).
import { useT } from '../../i18n'
import { meGuest } from '../../lib/guests'
import { useMe } from '../../store/session'
import { EmptyState } from '../ui'

export function TeamChatOff() {
  const t = useT()
  // a guest (their place was a group chat): one plain line, not the team's own (Trina chats, an admin, Team settings)
  const guest = !!meGuest(useMe())
  return (
    <div className="flex h-full flex-col justify-center" data-testid="team-chat-off">
      <EmptyState screen title={t('rooms.teamChatOff')}>
        <p>{t(guest ? 'rooms.teamChatOffGuest' : 'rooms.teamChatOffHint')}</p>
      </EmptyState>
    </div>
  )
}
