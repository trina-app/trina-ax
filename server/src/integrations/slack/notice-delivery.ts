// Where a person's notices go (docs/decisions/20261210-slack-notices-and-send-cards.md, Settings › Notifications
// "알림 받을 곳"): Trina (the default) or a DM from the team's Slack app. Plain database reads only, so the places that make
// notices (chat/message-notices.ts, notifications/service.ts roomNotice) can ask without the Slack connector:
//
//   - Slack delivery holds only while the person chose it AND their Slack account is linked to the workspace connected
//     now (Slack on, its tokens saved), the account is active and not a guest (SlackConnector.linkOf's rule). Anything
//     else is Trina, at once: a link that ends never leaves notices nowhere.
//   - A notice that would ring for a person with Slack delivery is kept in Trina as a quiet record (no push, no desktop
//     notice, no sound, no number) and queued here (slack_notice_dms, ids only); notices.ts sends the DM. A DM that
//     cannot go (the link ended meanwhile, Slack refused it) gives the notice back to Trina (releaseNotice): it rings
//     there as any other. One place only, never both, never none.
import type { Database } from 'bun:sqlite'
import { newId } from '../../db'

export type NoticeSource = 'chat' | 'room'

/** the people whose Slack account counts now (SlackConnector.available + linkOf + person) */
const LINKED = `SELECT l.user_id FROM slack_links l
  JOIN slack_config c ON c.id = 1 AND c.enabled = 1 AND c.secret_enc IS NOT NULL AND c.team_id IS NOT NULL AND c.team_id = l.team_id
  JOIN users u ON u.id = l.user_id AND u.guest = 0 AND u.status = 'active' AND u.deleted_at IS NULL`

/** Is this person's Slack account linked and usable now? */
export function slackLinked(db: Database, userId: string): boolean {
  try { return !!db.query(`${LINKED} WHERE l.user_id = ?`).get(userId) } catch { return false }
}

/** Of these people, those whose notices go to Slack now: they chose 슬랙 DM and their link holds. */
export function slackDeliveryFor(db: Database, ids: readonly string[]): Set<string> {
  if (!ids.length) return new Set()
  try {
    const rows = db.query(`${LINKED} JOIN notification_preferences p ON p.user_id = l.user_id AND p.delivery = 'slack'
      WHERE l.user_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as { user_id: string }[]
    return new Set(rows.map((r) => r.user_id))
  } catch {
    // a database without these tables (a server part without Slack): Trina, as before
    return new Set()
  }
}

export const hasSlackDelivery = (db: Database, userId: string): boolean => slackDeliveryFor(db, [userId]).has(userId)

/** The DM for this notice is to be sent (once per notice). */
export function queueNoticeDm(db: Database, userId: string, source: NoticeSource, noticeId: string, at = new Date().toISOString()) {
  db.query("INSERT OR IGNORE INTO slack_notice_dms (id, user_id, source, notice_id, state, created_at) VALUES (?, ?, ?, ?, 'pending', ?)").run(newId(), userId, source, noticeId, at)
}

/** The notice back to Trina: it rings there as any other notice (its push, its number), while it is still unread. */
export function releaseNotice(db: Database, source: NoticeSource, noticeId: string) {
  if (source === 'chat') {
    db.query('UPDATE chat_message_notices SET suppressed = 0 WHERE id = ? AND read_at IS NULL').run(noticeId)
    db.query('UPDATE chat_people_notices SET suppressed = 0 WHERE id = ? AND read_at IS NULL').run(noticeId)
  } else db.query('UPDATE room_notices SET quiet = 0, silent = 0 WHERE id = ? AND read_at IS NULL').run(noticeId)
}

/** Every DM still waiting goes back to Trina (the app removed, Slack turned off): run before their rows are deleted. */
export function releasePending(db: Database) {
  const rows = db.query("SELECT source, notice_id FROM slack_notice_dms WHERE state = 'pending'").all() as { source: NoticeSource; notice_id: string }[]
  for (const r of rows) releaseNotice(db, r.source, r.notice_id)
}
