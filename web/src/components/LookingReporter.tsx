// The one place that tells the server what this window shows (lib/lookingAt.ts; the AI's looking_at tool reads it):
// the address and the side panel, as ids. Called once, in the layout. A confidential chat on the screen reports
// nothing, also while it is not known yet whether the chat is one.
import { useEffect, useSyncExternalStore } from 'react'
import { matchPath, useLocation } from 'react-router-dom'
import { useConfidentialChat } from '../lib/confidential'
import { lookingOf, reportLooking } from '../lib/lookingAt'
import { useSidePanel } from '../lib/sidePanel'

// whether this window is in sight (another tab in front or minimized: hidden), for the work card's who-is-here
const onVisibility = (fn: () => void) => { document.addEventListener('visibilitychange', fn); return () => document.removeEventListener('visibilitychange', fn) }
const hiddenNow = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

export function useReportLooking() {
  const { pathname, search } = useLocation()
  const panel = useSidePanel()
  const chatId = matchPath('/c/:chatId/*', pathname)?.params.chatId ?? null
  // true, false, or null while a chat outside the loaded list is being asked about: only a known "no" reports
  const confidential = useConfidentialChat(chatId)
  const hidden = useSyncExternalStore(onVisibility, hiddenNow, () => false)
  const seen = lookingOf(pathname, search, panel, confidential !== false)
  const looking = hidden && seen.screen ? { ...seen, hidden: true as const } : seen
  const key = JSON.stringify(looking)
  useEffect(() => {
    reportLooking(JSON.parse(key))
  }, [key])
}
