// Trina in Chrome's side panel (docs/decisions/20261129-chrome-side-panel.md). A linked browser profile's panel signs in
// with its link, so nobody signs in again per profile: POST /api/chrome/panel-session with the link token makes a short
// session of the person (sessions.chrome_link_id = the link, migration 705). That session reaches only the panel's
// endpoints (auth/panel-endpoints.ts; http/route.ts enforceAuth, http/middleware.ts session), only by its bearer token,
// is not one of the person's devices, and ends with its link: the rows by ON DELETE CASCADE, the realtime sockets open
// on it here (endPanelSessions, called by chrome/links.ts whenever a link's connection is dropped).
import { CHROME_PANEL_SESSION_HOURS, CHROME_PANEL_SESSIONS_MAX } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { newId } from '../db'
import { hashToken, newToken } from '../auth/passwords'
import type { LinkRow } from './store'

const iso = (ms: number) => new Date(ms).toISOString()

/** panel sessions seen since this server started (made here, or read by the session lookup): session id -> link id.
 * Bounded by the sessions themselves (an entry goes with its link or its expiry). */
const seen = new Map<string, string>()

/** The session lookup read a panel session (auth/service.ts resolve): its sockets close with its link. */
export function notePanelSession(sessionId: string, linkId: string): void {
  if (seen.get(sessionId) === linkId) return
  if (seen.size >= 10_000) seen.clear()
  seen.set(sessionId, linkId)
}

/** A new panel session for this link (the oldest beyond CHROME_PANEL_SESSIONS_MAX ends, its sockets too). */
export function mintPanelSession(ctx: AppContext, link: LinkRow, userAgent: string | null, now = Date.now()): { id: string; token: string; expiresAt: string } {
  const token = newToken()
  const id = newId()
  const expiresAt = iso(now + CHROME_PANEL_SESSION_HOURS * 3600_000)
  const gone = ctx.db.transaction(() => {
    ctx.db.query("INSERT INTO sessions (id, user_id, token_hash, client, user_agent, created_at, last_seen_at, expires_at, temp_login, chrome_link_id) VALUES (?, ?, ?, 'web', ?, ?, ?, ?, 0, ?)")
      .run(id, link.user_id, hashToken(token), (userAgent ? `${userAgent.slice(0, 200)} ` : '') + '(side panel)', iso(now), iso(now), expiresAt, link.id)
    return (ctx.db.query(`DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE chrome_link_id = ? ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ${CHROME_PANEL_SESSIONS_MAX}) RETURNING id`).all(link.id) as { id: string }[]).map((r) => r.id)
  }).immediate()
  for (const sid of gone) { seen.delete(sid); ctx.services.realtime.disconnectSession?.(sid, 'revoked') }
  notePanelSession(id, link.id)
  return { id, token, expiresAt }
}

/** A link ended (or its connection was replaced by a new link of the same install): its panel sessions end, and the
 * panels' realtime sockets close at once. The rows go by ON DELETE CASCADE when the link row went; this also deletes
 * them when it did not (a re-link of the same install keeps its row). */
export function endPanelSessions(ctx: AppContext, linkId: string): void {
  let ids: string[] = []
  try { ids = (ctx.db.query('DELETE FROM sessions WHERE chrome_link_id = ? RETURNING id').all(linkId) as { id: string }[]).map((r) => r.id) } catch { ids = [] }
  for (const [sid, l] of [...seen]) if (l === linkId) ids.push(sid)
  for (const sid of new Set(ids)) { seen.delete(sid); try { ctx.services.realtime.disconnectSession?.(sid, 'revoked') } catch { /* closed already */ } }
}

/** The link of a panel session, or null (any other session, or none). */
export function panelLinkOfSession(ctx: AppContext, sessionId: string | undefined): string | null {
  if (!sessionId) return null
  const known = seen.get(sessionId)
  if (known) return known
  try { return (ctx.db.query('SELECT chrome_link_id AS l FROM sessions WHERE id = ?').get(sessionId) as { l: string | null } | null)?.l ?? null } catch { return null }
}
