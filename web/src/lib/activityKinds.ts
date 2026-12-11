// The filters of 알림 (the computer's list beside the rail, components/panels/ActivityPanel.tsx, and the phone's page,
// pages/Activity.tsx; docs/decisions/20261209-simple-member-ui-2.md): two, 전체 · 나를 부른 것, no "⋯" and no 안 읽음
// switch. 나를 부른 것 (`calls`) is the shared rule (activityTabHas): a mention of me, a direct or group DM's row, or Trina's answer to my own ask
// (a scheduled task's run, a request's end). "Mark all as read" on the server reads the same rows. The kinds below give
// a notice of the app's own its icon only.
import { activityTabHas, ANSWER_CODES, type InboxNotification } from '@mycel/shared/api'

export type ActivityChip = 'all' | 'calls'
/** the two filters, in their order */
export const ACTIVITY_CHIPS: readonly ActivityChip[] = ['all', 'calls']

const REQUESTS: readonly string[] = ['skill.suggested', 'integration.request', 'onboarding.ai_request', 'service.request', 'account.deletion_request', 'drive.share_reconnect', 'integration.template_reconnect', 'connection.reconnect', 'skills.merge_waiting', 'file.access_requested', 'access.requested']

/** a notice's kind for its icon: Trina's answer to my ask, something that waits for my answer or my hand, or neither */
export function chipOf(item: Pick<InboxNotification, 'code' | 'templateLeft'>): 'trina' | 'requests' | null {
  if (ANSWER_CODES.includes(item.code)) return 'trina'
  // a team template that is no longer for me: nothing to do (QA TC-2980)
  if (item.templateLeft) return null
  if (REQUESTS.includes(item.code)) return 'requests'
  return null
}

/** the filter a link asks for (`?tab=`): 나를 부른 것 for `calls` and an old link to 멘션; any other old one (DM, 스레드,
 * 트리나, 요청) opens 전체, so nothing a link names is hidden */
export const chipOfParam = (v: string | null): ActivityChip | null =>
  v === 'calls' || v === 'mentions' ? 'calls' : v && ['all', 'dms', 'threads', 'trina', 'requests'].includes(v) ? 'all' : null

export const inChip = (item: Pick<InboxNotification, 'code' | 'room' | 'chatThread'>, chip: ActivityChip) => activityTabHas(item, chip)

/** 알림's number (rail, the phone's tab): the unread notices of 나를 부른 것 (the server's callsUnreadCount; an older server
 * that does not say: every unread row, as before). A conversation's row is one notice; a fold of the same words that day
 * (foldSame) is as many as it holds unread, and its row says that number (rowUnread; QA 12-11: "6" over 4 dots, one of
 * them "3회"). The server does not fold: the fold is by the person's own day and words, which it does not know. */
export const callsCount = (r: { unreadCount: number; callsUnreadCount?: number }): number => r.callsUnreadCount ?? r.unreadCount

/** The rows under their day, newest first (as Drive's Activity): 오늘, 어제, then each date. `at` is a row's time (a
 * conversation's newest message, else the notice's own); `day` makes the person's calendar day of a time (lib/format.ts
 * localDay). The order of `items` within a day is kept. */
export function byDay<I>(items: readonly I[], at: (item: I) => string, day: (iso: string) => string): { day: string; items: I[] }[] {
  const out: { day: string; items: I[] }[] = []
  for (const item of items) {
    const d = day(at(item))
    const last = out[out.length - 1]
    if (last?.day === d) last.items.push(item)
    else out.push({ day: d, items: [item] })
  }
  return out
}

/** A row's time: a conversation's newest message, else the notice's own. */
export const rowTime = (item: Pick<InboxNotification, 'createdAt'> & { room?: { at?: string } }): string => item.room?.at ?? item.createdAt

/** Newest first, read and unread together (the list's order, as the phone's and Slack's). */
export function newestFirst<I extends Pick<InboxNotification, 'createdAt'> & { room?: { at?: string } }>(items: readonly I[]): I[] {
  return [...items].sort((a, b) => rowTime(b).localeCompare(rowTime(a)))
}

/** Activity's rows with the same words on the same day folded into one (audit 12-02 #37: "QA Member Two joined…" four
 * times in a row): `key` is a row's words and day, or null for a row that never folds (a conversation's: each has its
 * own place). The newest of a fold stands for it with the others in `more` (opening it reads them all); the order of
 * `items` is kept. */
/** A notice that may fold with others of the same words (foldSame): not a conversation's row, and not one with
 * something to answer or open of its own (a request, a handover, an app's pause, files with a key), whose second copy
 * would be hidden. */
const OWN_ROW = new Set(['room.dm', 'room.mention', 'chat.thread_reply', 'chat.message', 'file.access_requested', 'access.requested', 'service.request', 'room_app.paused', 'room_app.leaver', 'files.stored_key'])
export function foldable(item: Pick<InboxNotification, 'code' | 'handover'>): boolean {
  return !OWN_ROW.has(item.code) && !item.handover
}

export function foldSame<I extends { id: string }>(items: readonly I[], key: (item: I) => string | null): { item: I; more: I[] }[] {
  const out: { item: I; more: I[] }[] = []
  const at = new Map<string, { item: I; more: I[] }>()
  for (const item of items) {
    const k = key(item)
    const fold = k === null ? undefined : at.get(k)
    if (fold) { fold.more.push(item); continue }
    const row = { item, more: [] as I[] }
    out.push(row)
    if (k !== null) at.set(k, row)
  }
  return out
}

/** How many unread notices a row of 알림 stands for: its own and those folded under it (foldSame). Its dot says this
 * number when it is more than one, so the dots add up to 알림's number (callsCount). */
export function rowUnread(item: { readAt?: string | null }, more: readonly { readAt?: string | null }[] = []): number {
  return (item.readAt ? 0 : 1) + more.filter((x) => !x.readAt).length
}
