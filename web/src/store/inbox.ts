// How many Inbox notices I have not read: two counts for the whole window, read once and again when the server says the
// Inbox changed (or after a reconnect, or a change of what I may open). 알림 is one place with every notice
// (docs/decisions/20261209-simple-member-ui-2.md): its number on the rail and the phone's tab counts only the unread rows
// of 나를 부른 것 (`calls`: mentions of me, DMs, Trina's answers to my asks); any other unread row makes a dot (`unread`, every
// unread row). Loaded while at least one of them is on screen.
import { useEffect } from 'react'
import { create } from 'zustand'
import { activityTabHas, type ActivityTab, type InboxNotification } from '@mycel/shared/api'
import { api, API } from '../lib/api'
import { callsCount } from '../lib/activityKinds'
import { optimistic, optimisticEdits, optimisticPending, optimisticPendingKeys, type OptimisticResult } from '../lib/optimistic'
import { accessChanged, notificationsChanged, reloadAsked } from './live'

/** `unread`: every unread row the server counts (GET /api/notifications unreadCount); `calls`: those of 나를 부른 것
 * (callsUnreadCount) */
export const useInbox = create<{ unread: number; calls: number }>(() => ({ unread: 0, calls: 0 }))

let watchers = 0
let stop: (() => void) | null = null
/** the newest read wins: an older answer that arrives late is dropped */
let asked = 0

/** the notices this window asked to mark read (since the last person signed in): their own view does not ask again */
const readAsked = new Set<string>()
/** this window asked to mark the notice read already (the list did as it opened it): its view does not ask again */
export const noticeReadAsked = (id: string) => readAsked.has(id)

/** a notice marked read here (lib/optimistic.ts) */
export const noticeReadKey = (id: string) => `notice:${id}:read`
const isNoticeKey = (key: string) => key.startsWith('notice:')

function load() {
  const n = ++asked
  const edits = optimisticEdits(isNoticeKey)
  api.call(API.listNotifications, { query: { limit: 1 } }).then(
    (r) => {
      if (n !== asked) return
      // a notice marked read here meanwhile: this count may be from before it. Still on its way: its answer reads again;
      // else read again now
      if (optimisticPendingKeys(isNoticeKey).length) return
      if (optimisticEdits(isNoticeKey) !== edits) return load()
      useInbox.setState({ unread: r.unreadCount, calls: callsCount(r) })
    },
    () => {},
  )
}

function watch(): () => void {
  if (watchers++ === 0) {
    // nothing on screen counted it meanwhile (another account may have signed in): no old count until the read
    useInbox.setState({ unread: 0, calls: 0 })
    load()
    const offs = [notificationsChanged.on(load), reloadAsked.on(load), accessChanged.on(load)]
    stop = () => offs.forEach((off) => off())
  }
  return () => {
    if (--watchers > 0) return
    stop?.()
    stop = null
  }
}

/** Signed out, or another person signed in in this window (App.tsx): no count of the last person's stays, and an answer
 * to a read made for them is dropped. */
export function resetInbox() {
  asked++
  readAsked.clear()
  useInbox.setState({ unread: 0, calls: 0 })
}

/** The unread Inbox count, kept up to date while the caller is mounted. */
export function useInboxUnread(): number {
  useEffect(watch, [])
  return useInbox((s) => s.unread)
}

/** Every unread notice (the 알림 page's "N unread" line). */
export function useActivityUnread(): number {
  useEffect(watch, [])
  return useInbox((s) => s.unread)
}

/** 알림's mark, on the computer's rail and the phone's tab (rail/Rail.tsx, BottomTabs.tsx): the unread rows of 나를 부른
 * 것 (`calls`, the number) and every unread row (`unread`, a dot when nothing calls me). */
export function useActivityCounts(): { calls: number; unread: number } {
  useEffect(watch, [])
  const calls = useInbox((s) => s.calls)
  const unread = useInbox((s) => s.unread)
  return { calls, unread }
}

/** Read the counts again now (the 알림 list read or marked something). */
export const reloadInboxCount = () => load()

/** The count with one notice read (-1) or unread again (+1), before the server says so (a row the server does not
 * count, a reply the person turned off, is put right by the read that follows). */
function count(by: 1 | -1, call: boolean) {
  useInbox.setState((s) => ({ unread: Math.max(0, s.unread + by), calls: call ? Math.max(0, s.calls + by) : s.calls }))
}

/** Mark one notice read (docs/DECISIONS.md "Optimistic changes"): read on screen at once (`show` puts its readAt on the
 * caller's copy; the counts go down by one), then the server; a failure puts it back with a toast and every list reads
 * again. The counts are read again after. Never rejects. */
export async function markNoticeRead(item: InboxNotification, show: (readAt: string | null) => void): Promise<OptimisticResult<InboxNotification>> {
  readAsked.add(item.id)
  // (the same notice read from two places at once, the list and its own view: counted once)
  let counted = !!item.readAt || optimisticPending(noticeReadKey(item.id))
  const r = await optimistic<string | null, InboxNotification>({
    key: noticeReadKey(item.id),
    from: item.readAt ?? null,
    to: new Date().toISOString(),
    show: (at) => {
      show(at)
      if (!!at === counted) return
      counted = !!at
      count(at ? -1 : 1, activityTabHas(item, 'calls'))
    },
    send: () => api.call(API.markNotificationRead, { params: { id: item.id } }),
    confirmed: (reply) => reply.readAt ?? null,
  })
  // not read: every list of it reads again (another place may show it read: the list and its own view share one change)
  if (!r.ok) notificationsChanged.emit()
  else load()
  return r
}

/** "Mark all as read" of an Activity tab: read on screen
 * at once (`show` puts the time on the caller's unread rows, null puts them back), the counts it empties at zero; a
 * failure puts the rows back with a toast. The counts are read again after. Never rejects. */
export async function markAllNoticesRead(tab: ActivityTab, show: (readAt: string | null) => void): Promise<OptimisticResult<unknown>> {
  const r = await optimistic<string | null, unknown>({
    key: `notice:all:${tab}:read`,
    from: null,
    to: new Date().toISOString(),
    show: (at) => {
      show(at)
      // All empties both counts, 나를 부른 것 its own; another tab only part of them: the read after says how much
      if (!at) return
      if (tab === 'all') useInbox.setState({ unread: 0, calls: 0 })
      else if (tab === 'calls') useInbox.setState({ calls: 0 })
    },
    send: () => api.call(API.markAllNotificationsRead, { body: { tab } }),
  })
  load()
  return r
}

/** Rows read again while a read of mine is still on its way (one notice, or "Mark all as read"): a row read on screen
 * keeps its mark (the read may be from before it; the change's own answer decides). */
export function keepPendingReads(items: InboxNotification[], before: readonly InboxNotification[] | null): InboxNotification[] {
  if (!before || !optimisticPendingKeys(isNoticeKey).length) return items
  const shown = new Map(before.map((y) => [y.id, y.readAt]))
  return items.map((x) => (x.readAt || !shown.get(x.id) ? x : { ...x, readAt: shown.get(x.id)! }))
}
