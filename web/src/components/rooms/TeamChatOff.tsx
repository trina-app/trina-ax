// What the room page and the rooms list show while the team's chat is off (docs/decisions/20261213-team-chat-switch.md):
// "이 팀은 대화를 쓰지 않아요", that Trina chats, projects and Drive work as before, and that an admin can turn it back
// on. A room's old link, a notice from before, a guest whose place was a group chat land here; the rail, the tabs and a
// phone's ‹ lead on (no button of its own: lean).
import { useT } from '../../i18n'
import { EmptyState } from '../ui'

export function TeamChatOff() {
  const t = useT()
  return (
    <div className="flex h-full flex-col justify-center" data-testid="team-chat-off">
      <EmptyState screen title={t('rooms.teamChatOff')}>
        <p>{t('rooms.teamChatOffHint')}</p>
      </EmptyState>
    </div>
  )
}
