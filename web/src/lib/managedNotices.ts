// The operator's notices on the hosted service (GET /api/managed/notices; server/src/system/managed.ts): a banner on
// every screen. The server already picked the ones for the person's role and language and sorted them critical
// first; here only what this browser hid. info / warn may be hidden (remembered per notice id on this browser);
// critical ones stay. Pure (web/test/unit/managed-notices.test.ts).
import type { ManagedNotice } from '@mycel/shared/api'
import { SERVER_MOVE_POLL_MS } from './serverMove'

const KEY = 'teamax.notices.dismissed'
/** hidden ids kept at most (the operator's file holds at most 10; old ids fall off) */
const MAX_KEPT = 50

export function dismissedNotices(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}
export function dismissNotice(id: string, before: string[] = dismissedNotices()): string[] {
  const next = [...before.filter((x) => x !== id), id].slice(-MAX_KEPT)
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private window: shown again next time */ }
  return next
}

/** What the banner shows: everything not hidden on this browser (a critical notice cannot be hidden), and not past
 * its `until` (the server checks too; this covers a page left open). */
export function visibleNotices(items: ManagedNotice[] | null | undefined, dismissed: string[], now = Date.now()): ManagedNotice[] {
  const hidden = new Set(dismissed)
  return (items ?? []).filter((n) => (!n.dismissible || !hidden.has(n.id)) && (n.until === null || Date.parse(n.until) > now))
}

/** How often an open page asks for the notices again, besides the moments below: the server-move poll (lib/serverMove.ts),
 * which must be shorter than the control plane's 5-minute heads-up before a move stops the server. */
export const NOTICES_RELOAD_MS = SERVER_MOVE_POLL_MS

type ReloadDeps = {
  every: (fn: () => void, ms: number) => () => void
  /** the tab comes back into view */
  onVisible: (fn: () => void) => () => void
  /** the server answers again after it said it was being updated or moved (lib/serverUpdating.ts) */
  onServerBack: (fn: () => void) => () => void
}

/** Keep an open page's notices current: every NOTICES_RELOAD_MS, when the tab comes back into view, and once the
 * server is back after an update or a server move (the hosting service changes the notices around those: a move's
 * "moves in about 5 minutes" heads-up is replaced by "moved", so an open tab must not keep the old one until the next
 * timed read). Returns the stop function. */
export function keepNoticesCurrent(load: () => void, d: ReloadDeps): () => void {
  const offs = [d.every(load, NOTICES_RELOAD_MS), d.onVisible(load), d.onServerBack(load)]
  return () => { for (const off of offs) off() }
}
