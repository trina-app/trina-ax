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

/** the notice a DM row stands for is still unread (its unread run goes on) */
const UNREAD = `((d.source = 'chat' AND EXISTS (SELECT 1 FROM chat_notices_all n WHERE n.id = d.notice_id AND n.read_at IS NULL))
  OR (d.source = 'room' AND EXISTS (SELECT 1 FROM room_notices n WHERE n.id = d.notice_id AND n.read_at IS NULL)))`

/** The DM for this notice is to be sent (once per notice), or, while a DM of the same chat or room is still waiting or
 * sent and its notice unread (one unread run), merged into that one: a chatty chat is one DM, as it is one push, and
 * never fills a tick (notices.ts PER_TICK). `place`: the chat's or room's id. */
export function queueNoticeDm(db: Database, userId: string, source: NoticeSource, noticeId: string, place: string, at = new Date().toISOString()) {
  const open = db.query(`SELECT 1 FROM slack_notice_dms d WHERE d.user_id = ? AND d.source = ? AND d.place = ? AND d.state IN ('pending', 'sent') AND ${UNREAD} LIMIT 1`).get(userId, source, place)
  db.query('INSERT OR IGNORE INTO slack_notice_dms (id, user_id, source, notice_id, place, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(newId(), userId, source, noticeId, place, open ? 'merged' : 'pending', at)
}

/** The notices merged into a run's DM that did not go (the DM refused or ended): back to Trina with it. */
export function releaseMerged(db: Database, userId: string, source: NoticeSource, place: string, state: 'failed' | 'skipped') {
  const rows = db.query("SELECT id, notice_id FROM slack_notice_dms WHERE user_id = ? AND source = ? AND place = ? AND state = 'merged'").all(userId, source, place) as { id: string; notice_id: string }[]
  for (const r of rows) { db.query('UPDATE slack_notice_dms SET state = ? WHERE id = ?').run(state, r.id); releaseNotice(db, source, r.notice_id) }
}

/** The run's DM is not to be sent after all (its own notice no longer holds: read, gone): the oldest merged notice of
 * the run still unread takes its place; merged ones already read are done. */
export function promoteMerged(db: Database, userId: string, source: NoticeSource, place: string) {
  db.query(`UPDATE slack_notice_dms AS d SET state = 'skipped' WHERE d.user_id = ? AND d.source = ? AND d.place = ? AND d.state = 'merged' AND NOT ${UNREAD}`).run(userId, source, place)
  db.query(`UPDATE slack_notice_dms SET state = 'pending' WHERE id = (SELECT id FROM slack_notice_dms WHERE user_id = ? AND source = ? AND place = ? AND state = 'merged' ORDER BY created_at, id LIMIT 1)`).run(userId, source, place)
}

/** The notice back to Trina: it rings there as any other notice (its push, its number), while it is still unread. */
export function releaseNotice(db: Database, source: NoticeSource, noticeId: string) {
  if (source === 'chat') {
    db.query('UPDATE chat_message_notices SET suppressed = 0 WHERE id = ? AND read_at IS NULL').run(noticeId)
    db.query('UPDATE chat_people_notices SET suppressed = 0 WHERE id = ? AND read_at IS NULL').run(noticeId)
  } else db.query('UPDATE room_notices SET quiet = 0, silent = 0 WHERE id = ? AND read_at IS NULL').run(noticeId)
}

/** Every DM still waiting (and what was merged into one) goes back to Trina (the app removed, Slack turned off): run
 * before their rows are deleted. A sent run's merged notices too: no DM will stand for them any more. */
export function releasePending(db: Database) {
  const rows = db.query("SELECT source, notice_id FROM slack_notice_dms WHERE state IN ('pending', 'merged')").all() as { source: NoticeSource; notice_id: string }[]
  for (const r of rows) releaseNotice(db, r.source, r.notice_id)
}
