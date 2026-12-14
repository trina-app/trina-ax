import type { Database } from 'bun:sqlite'
import { QUIET_HOURS_DEFAULT, type NotificationEventType, type NotificationPreferences, type QuietHours, type RoomNotifyDefault } from '@mycel/shared/api'

/** Every field filled (what this server reads and answers; the contract keeps the room fields optional for older servers). */
export type Preferences = Required<NotificationPreferences>
type Row = {
  schedule_success: number; schedule_failure: number; connection_reconnect: number; skill_suggestions: number; room_messages: number
  room_level: string; room_thread_replies: number; message_preview: number; quiet_on: number; quiet_start: number; quiet_end: number; quiet_weekends: number
  chat_answers: number; phone_when: string; chat_shares: number; file_shares: number; delivery: string
}
const COLS = 'schedule_success, schedule_failure, connection_reconnect, skill_suggestions, room_messages, room_level, room_thread_replies, message_preview, quiet_on, quiet_start, quiet_end, quiet_weekends, chat_answers, phone_when, chat_shares, file_shares, delivery'
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))

/** The room default (migration 255): room_messages decides 'none' (an older build that turns it on or off is followed),
 * room_level the rest. */
function roomDefault(row: Pick<Row, 'room_messages' | 'room_level'> | null): RoomNotifyDefault {
  if (!row) return 'direct'
  if (!row.room_messages) return 'none'
  return row.room_level === 'all' ? 'all' : 'direct'
}
export function preferencesOf(row: Row | null): Preferences {
  const level = roomDefault(row)
  const quietHours: QuietHours = row ? { on: !!row.quiet_on, start: hhmm(row.quiet_start), end: hhmm(row.quiet_end), weekends: !!row.quiet_weekends } : { ...QUIET_HOURS_DEFAULT }
  return {
    scheduleSuccess: row ? !!row.schedule_success : true, scheduleFailure: row ? !!row.schedule_failure : true, connectionReconnect: row ? !!row.connection_reconnect : true, skillSuggestions: row ? !!row.skill_suggestions : true,
    roomMessages: level !== 'none', roomLevel: level, roomThreadReplies: row ? !!row.room_thread_replies : true, messagePreview: row ? !!row.message_preview : true, quietHours,
    chatAnswers: row ? !!row.chat_answers : true, phoneWhen: row?.phone_when === 'always' ? 'always' : 'away', chatShares: row ? !!row.chat_shares : true,
    fileShares: row ? !!row.file_shares : true,
    // what is saved; whether the Slack link still holds is integrations/slack/notices.ts slackDeliveryFor's
    delivery: row?.delivery === 'slack' ? 'slack' : 'trina', deliveryFellBack: false,
  }
}
export function getPreferences(db: Database, userId: string): Preferences {
  return preferencesOf(db.query(`SELECT ${COLS} FROM notification_preferences WHERE user_id=?`).get(userId) as Row | null)
}
/** Several people's preferences at once (a room's members: rooms/alerts.ts). Nobody without a row gets the defaults. */
export function getPreferencesOf(db: Database, userIds: readonly string[]): Map<string, Preferences> {
  const out = new Map<string, Preferences>()
  for (let i = 0; i < userIds.length; i += 500) {
    const part = userIds.slice(i, i + 500)
    const rows = db.query(`SELECT user_id, ${COLS} FROM notification_preferences WHERE user_id IN (${part.map(() => '?').join(',')})`).all(...part) as (Row & { user_id: string })[]
    for (const r of rows) out.set(r.user_id, preferencesOf(r))
  }
  for (const u of userIds) if (!out.has(u)) out.set(u, preferencesOf(null))
  return out
}
/** roomMessages (older apps): false is 'none'; true brings 'none' back to 'direct' and leaves 'all' alone. roomLevel wins. */
export function savePreferences(db: Database, userId: string, patch: Partial<NotificationPreferences>): Preferences {
  const before = getPreferences(db, userId)
  const level: RoomNotifyDefault = patch.roomLevel ?? (patch.roomMessages === false ? 'none' : patch.roomMessages === true && before.roomLevel === 'none' ? 'direct' : before.roomLevel)
  const p: Preferences = { ...before, ...patch, roomLevel: level, roomMessages: level !== 'none', quietHours: patch.quietHours ?? before.quietHours, roomThreadReplies: patch.roomThreadReplies ?? before.roomThreadReplies, messagePreview: patch.messagePreview ?? before.messagePreview, chatAnswers: patch.chatAnswers ?? before.chatAnswers, phoneWhen: patch.phoneWhen ?? before.phoneWhen, chatShares: patch.chatShares ?? before.chatShares, fileShares: patch.fileShares ?? before.fileShares, delivery: patch.delivery ?? before.delivery, deliveryFellBack: false }
  db.query(`INSERT INTO notification_preferences(user_id,${COLS}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET schedule_success=excluded.schedule_success,schedule_failure=excluded.schedule_failure,connection_reconnect=excluded.connection_reconnect,skill_suggestions=excluded.skill_suggestions,room_messages=excluded.room_messages,
    room_level=excluded.room_level,room_thread_replies=excluded.room_thread_replies,message_preview=excluded.message_preview,quiet_on=excluded.quiet_on,quiet_start=excluded.quiet_start,quiet_end=excluded.quiet_end,quiet_weekends=excluded.quiet_weekends,chat_answers=excluded.chat_answers,phone_when=excluded.phone_when,chat_shares=excluded.chat_shares,file_shares=excluded.file_shares,delivery=excluded.delivery`)
    .run(userId, Number(p.scheduleSuccess), Number(p.scheduleFailure), Number(p.connectionReconnect), Number(p.skillSuggestions), Number(level !== 'none'),
      level, Number(p.roomThreadReplies), Number(p.messagePreview), Number(p.quietHours.on), mins(p.quietHours.start), mins(p.quietHours.end), Number(p.quietHours.weekends), Number(p.chatAnswers), p.phoneWhen, Number(p.chatShares), Number(p.fileShares), p.delivery)
  return p
}
/** Did a change touch what decides room alerts (the app reloads its rooms then: each one's level, the quiet hours, the
 * message preview)? */
export function roomAlertsChanged(a: Preferences, b: Preferences): boolean {
  return a.roomLevel !== b.roomLevel || a.delivery !== b.delivery || a.roomThreadReplies !== b.roomThreadReplies || a.messagePreview !== b.messagePreview || JSON.stringify(a.quietHours) !== JSON.stringify(b.quietHours)
}
export function eventEnabled(p: NotificationPreferences, event: NotificationEventType) {
  switch (event) {
    case 'schedule.success': return p.scheduleSuccess
    case 'schedule.failure': return p.scheduleFailure
    case 'connection.reconnect': return p.connectionReconnect
    // an answer in my own AI chat that needs me (Settings › Notifications "AI answers"; older apps never send it: on)
    case 'chat.answer_done': return p.chatAnswers ?? true
    case 'skill.suggested': case 'skill.reviewed': return p.skillSuggestions
    // no setting of their own: a job the person started, a box that stopped
    case 'dev_env.job': case 'dev_env.box': return true
    // an admin waits for the answer (shown always, Notifications.integrationRequest)
    case 'integration.request': return true
    // a member without AI asks the owner (shown always: the member cannot work until it is answered)
    case 'onboarding.ai_request': return true
    // someone joined the team, whichever way (shown always, Notifications.teamJoined)
    case 'team.joined': return true
    // someone started to see a project the person is in (shown always, Notifications.projectJoined)
    case 'project.joined': return true
    // someone added the person to a group chat (shown always, never pushed: Notifications.roomAdded)
    case 'room.added': return true
    // a mention in a comment on an artifact (shown always, never pushed: Notifications.artifactCommentMention)
    case 'artifact.comment_mention': return true
    // someone shared a chat with the person (shown always, Notifications.chatShared); its push follows "Chats shared
    // with me" (pushEventEnabled)
    case 'chat.shared': return true
    // a chat shared with the person went away for them, and who did it (shown always, never pushed)
    case 'chat.lost': return true
    // someone left a chat the person shared with them (shown always, never pushed)
    case 'chat.left': return true
    // a group the person was in was deleted and its folder closed to them (shown always, never pushed)
    case 'group.deleted': return true
    // a message, an @mention or a followed thread's reply in a room: each room's level decides, per message and person,
    // whether there is a notice at all (rooms/service.ts notify, shared room-alerts.ts), and the push checks it again
    // (rooms/alerts.ts noticeWanted); a person's default 'none' is 'off' for every room without a level of its own
    case 'room.dm': case 'room.mention': return true
    // a person asks the owner to delete their account (shown always, Notifications.deletionRequest)
    case 'account.deletion_request': return true
    // my own account's automatic deletion date (shown always, Notifications.deletionDue)
    case 'account.deletion_due': return true
    // an app in a room I manage paused for the day (shown always: Notifications.roomAppPaused)
    case 'room_app.paused': return true
    // someone who left knows the address of an app in a room I may manage (shown always: Notifications.roomAppLeaver)
    case 'room_app.leaver': return true
    // a Drive shared with the team stopped and needs an admin's new sign-in (shown always, Notifications.driveShareReconnect)
    case 'drive.share_reconnect': return true
    // an admin changed the team's AI (told to the owners), or switched off / removed a member's own connection (told to them)
    case 'credential.change': return true
    // 팀장 넘기기 (admin/handover.ts): a join with the owner's lead link (also pushed), a transfer, a locked password check
    case 'owner.lead_joined': case 'owner.transferred': case 'owner.reauth_locked': return true
    // a member asks to add an app (shown always, Notifications.serviceRequested), and its answer to them
    case 'service.request': case 'service.ready': case 'service.closed': return true
    // older AI-made files with one of the person's stored keys in them (shown always, connections/file-scan.ts)
    case 'files.stored_key': return true
    // a file shared with me, an access request to my file, its answer, my file's grants removed by a move (files/shares.ts):
    // shown always; the push of a share by name and of a request follows "File sharing" (pushEventEnabled)
    case 'file.shared': case 'file.access_requested': case 'file.access_answered': case 'file.unshared_by_move': return true
    // a request to open my chat or project, and its answer to the asker (chat/access-requests.ts): shown always; the
    // request's push follows "File sharing" (pushEventEnabled), as a request to open a file does
    case 'access.requested': case 'access.answered': return true
    // a password reset link was made for the person (shown always, Notifications.resetLinkMade)
    case 'account.reset_link': return true
    // a Google account was connected to the person's account to sign in with (shown always, Notifications.googleConnected)
    case 'account.google_connected': return true
    // the hosting service copied the team's key or data, or the team address moved to another server (shown always,
    // Notifications.hostingNotice): only the owners and admins can tell whether they asked for it
    case 'hosting.key_copied': case 'hosting.exported': case 'relay.address_moved': return true
    // the AI could not start on this server (shown always, Notifications.engineStartNotice): every answer fails until it is fixed
    case 'engine.start_failed': return true
    // the team's disk is filling (shown always, Notifications.storageNotice): only the owners and admins can free it
    case 'storage.filling': return true
    // asked to tidy my files in conversations (shown always, Notifications.storageCleanupNotice)
    case 'storage.cleanup': return true
    // a reply in a thread I follow under an AI answer of a shared chat (shown always; its push follows "Replies in threads
    // I'm part of": pushEventEnabled)
    case 'chat.thread_reply': return true
    // a person's message in a chat shared with people (listed only when it mentions me; chat/message-notices.ts): its push follows the room
    // default (pushEventEnabled)
    case 'chat.message': return true
  }
}
/** May this event go to OS push? eventEnabled, except where the Inbox row is shown always but its push has a switch of
 * its own: a chat shared with me by name ("Chats shared with me"; older apps never send it: on), a file shared with me
 * by name or a request to open my file ("File sharing"). A chat thread's reply is decided per notice (chatThreadWanted). */
export function pushEventEnabled(p: NotificationPreferences, event: NotificationEventType) {
  if (event === 'chat.shared') return p.chatShares ?? true
  // a reply in a thread under an AI answer of a shared chat: a mention always may (docs/decisions/
  // 20261122-project-chat-notices-threads-mention-only.md), a plain reply only with "Replies in threads I'm part of"
  // on, which chat/threads.ts chatThreadWanted decides per notice
  if (event === 'chat.thread_reply') return true
  // a person's message in a shared chat: decided per notice by the person's level there (chat/message-notices.ts
  // chatMessageWanted: the room default "nothing" is 'off' for a chat without a level of its own, as for a room)
  if (event === 'chat.message') return true
  // a file shared with me by name, or someone asking to open a file I answer for: "File sharing" (migration 358; older
  // apps never send it: on)
  if (event === 'file.shared' || event === 'file.access_requested' || event === 'access.requested') return p.fileShares ?? true
  return eventEnabled(p, event)
}
