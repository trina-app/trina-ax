// How a browser profile link (Settings › AI browser, the Connected notice) is shown: one place for its name and for its
// online state (QA run 3b, docs/decisions/20261130-browser-relink-and-phone.md). Pure, so unit tests read it.
import type { ChromeLink } from '@mycel/shared/api'

/** A row that was connected keeps reading Connected this long after its link went offline: an extension that is
 * reloaded or updated reconnects within a few seconds (its first retry is after 1 s, chrome-extension/src/link.ts), and
 * the row should not flash "Not reachable" for that. A profile that stays away reads Not reachable at the next read. */
export const CHROME_RECONNECT_GRACE_MS = 8_000

/** The name and browser the Connected notice shows for a link: the link's own (as its Settings row shows them: the team
 * server tells same-named profiles apart, "Your Chrome (Brave)"), the app's when the server's list has none. */
export function linkedNoticeOf(link: Pick<ChromeLink, 'label' | 'browser'>, app: { label: string; browser?: string | null }): { label: string; browser: string | null } {
  return { label: link.label || app.label, browser: link.browser ?? app.browser ?? null }
}

/**
 * The links of a new read as the rows show them: a link that was shown online and is offline now still reads online
 * until it has been offline for CHROME_RECONNECT_GRACE_MS. `offlineSince` (link id -> when it was first read offline after
 * being shown online) is kept by the caller between reads and updated here.
 */
export function holdOnline(shown: readonly ChromeLink[] | undefined, next: ChromeLink[], offlineSince: Map<string, number>, now: number, graceMs = CHROME_RECONNECT_GRACE_MS): ChromeLink[] {
  const wasOnline = new Set((shown ?? []).filter((l) => l.online).map((l) => l.id))
  const ids = new Set(next.map((l) => l.id))
  for (const id of [...offlineSince.keys()]) if (!ids.has(id)) offlineSince.delete(id)
  return next.map((l) => {
    if (l.online) { offlineSince.delete(l.id); return l }
    const since = offlineSince.get(l.id) ?? (wasOnline.has(l.id) ? now : undefined)
    if (since === undefined) return l
    offlineSince.set(l.id, since)
    return now - since < graceMs ? { ...l, online: true } : l
  })
}
