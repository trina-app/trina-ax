// 트리나's list panel beside the rail (docs/AGENTS/plan/20261112-1839-nav-rail.md §2.1; docs/DECISIONS.md "The Trina
// list: pinned, recent"). A fixed block on top that never scrolls away, as ChatGPT's and Claude's sidebars have it:
// "트리나에게 묻기" (a new AI chat, ⇧⌘O; the one word for every AI action, §2.0) and 검색 (⌘K) (예약 작업 and 스킬 are in
// 더보기: panels/MorePanel.tsx, docs/decisions/20261209-simple-member-ui.md), then
// the owner's setup row while it shows (onboarding/SetupRow.tsx, on every panel: docs/DECISIONS.md W5). Under them, in
// its own scroll, the Trina list (panels/TrinaList.tsx: 답을 기다려요 · 고정 · 최근 기록; 삭제한 기록 is in 최근 기록's
// "⋯", rarely needed). The filter (status, last activity, group by, sort) is on the 트리나 기록 header, above the list it
// controls (docs/decisions/20261123-history-filter-place.md); TrinaList shows the filtered history there.
import { Search } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useT } from '../../i18n'
import { platform } from '../../lib/pwa'
import { aiName } from '../../lib/tabs'
import { useUi } from '../../store/ui'
import { useChatPeek } from '../nav/ChatItem'
import { useRecentsView } from '../nav/HistoryList'
import { TrinaList } from './TrinaList'
import { SetupRow } from '../onboarding/SetupRow'
import { AiMark } from '../rooms/AiFace'
import { PanelFrame, panelRow } from './PanelFrame'

const onMac = () => platform() === 'mac' || platform() === 'ios'
// the shortcut's keys: only while the pointer is on the row or the keyboard is on it (docs/decisions/20261209-ui-polish-t3-chrome.md);
// always on a touch screen (an iPad in landscape is lg too); the hidden text stays in the button's name for a screen reader
const kbd = 'ml-auto hidden font-sans text-micro text-faint opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 group-focus-visible/row:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none lg:inline'

export function TrinaPanel() {
  const t = useT()
  const navigate = useNavigate()
  const setSearchOpen = useUi((s) => s.setSearchOpen)
  const peek = useChatPeek()
  const view = useRecentsView()
  return (
    <PanelFrame
      title={aiName(t)}
      testId="trina-panel"
      onScroll={peek.hide}
      top={
        <>
          <button type="button" className={`${panelRow} group/row font-medium`} onClick={() => navigate('/')} data-testid="new-chat">
            <AiMark place="nav" /> <span className="truncate">{t('sidebar.askAi', { name: aiName(t) })}</span>
            <kbd className={kbd}>{onMac() ? '⇧⌘O' : 'Ctrl+Shift+O'}</kbd>
          </button>
          <button type="button" className={`${panelRow} group/row`} aria-keyshortcuts={onMac() ? 'Meta+K' : 'Control+K'} onClick={() => setSearchOpen(true)} data-testid="nav-search">
            <Search size={16} aria-hidden /> {t('sidebar.search')}
            <kbd className={kbd}>{onMac() ? '⌘K' : 'Ctrl+K'}</kbd>
          </button>
          <SetupRow />
        </>
      }
    >
      <TrinaList peek={peek} viewState={view} />
      {peek.card}
    </PanelFrame>
  )
}
