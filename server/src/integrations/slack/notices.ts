// Notices in a Slack DM, and replies from there (docs/SLACK.md "Notices in Slack",
// docs/decisions/20261210-slack-notices-and-send-cards.md). Who gets them and how a notice is held back in Trina:
// notice-delivery.ts.
//
//   send    each queued notice (slack_notice_dms 'pending') as one DM from the app (conversations.open, scope im:write;
//           chat.postMessage, chat:write): who and where, the line a push would show (push-preview.ts: the person's
//           preview switch, never a secret, a withheld answer or a quote they may not see, never while safe operations are
//           on or for a confidential chat, which says only "you have a notice") and "Open in Trina". Asked again right
//           before it goes: the link still holds and the notice still would ring (read in Trina meanwhile, the chat gone,
//           the level changed: nothing is sent). A DM that cannot go gives the notice back to Trina (releaseNotice).
//           Nothing is ever posted into a channel here, only into the person's own DM with the app.
//   reply   a message in that DM's thread (message.im with thread_ts = the notice's ts) is a reply: for a shared chat's
//           notice it is posted in that chat as a people message of the notice's person (people-messages.ts sendPeople:
//           chatFor 'continue', the very gate of a send from the app), quoting what the notice was about, marked "from
//           Slack". Who wrote it comes from Slack's event (workspace, user) and the link table, never from the text: only
//           the notice's own person, linked now, active, not a guest. Anyone else, and anyone who lost access, gets one
//           short line (to them only) and nothing is posted. The text is untrusted: plain text, as typed in the app.
//           A room's notice takes no reply ("reply in Trina").
import crypto from 'node:crypto'
import { PEOPLE_MESSAGE_MAX, plainLabel, type Locale } from '@mycel/shared/api'
import { audit } from '../../admin/audit'
import { getChatRuntime } from '../../chat/runtime'
import { chatNoticeParts } from '../../chat/message-notices'
import { sendPeople } from '../../chat/people-messages'
import { HttpError } from '../../http/errors'
import { getPreferences } from '../../notifications/preferences'
import { chatPlace, pushPreview } from '../../notifications/push-preview'
import { noticeWanted } from '../../rooms/alerts'
import { messageText, roomNoticeOut, type Msg as RoomMsg } from '../../rooms/inbox'
import { confidentialChat } from '../../safe-ops/confidential'
import { safeOpsEnabled } from '../../safe-ops/runner'
import { SlackApiError } from './api'
import { hasSlackDelivery, promoteMerged, releaseMerged, releaseNotice, type NoticeSource } from './notice-delivery'
import type { Question, SlackConnector } from './service'
import { plain, questionText, say } from './text'

export interface NoticeDmRow {
  id: string; user_id: string; source: NoticeSource; notice_id: string; place: string; team_id: string | null; channel_id: string | null; ts: string | null
  state: 'pending' | 'sent' | 'failed' | 'skipped' | 'merged'; attempts: number; not_before: string | null; created_at: string; sent_at: string | null
}
/** a notice's DM, Slack's words on it */
interface Dm { text: string; blocks: unknown[] }

const MAX_ATTEMPTS = 3
/** how many DMs one tick sends (Slack allows about one message a second per conversation) */
const PER_TICK = 20
/** a notice older than this is not sent any more (a push's day): it goes back to Trina */
const NOTICE_TTL_MS = 86_400_000
const ID = /^[A-Z0-9]{2,40}$/
const TS = /^\d{1,12}\.\d{1,9}$/
const iso = (ms: number) => new Date(ms).toISOString()
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
/** text people wrote, as Slack's plain_text (never markup), at most `max` characters */
const plainText = (s: string, max = 2900) => ({ type: 'plain_text', text: plainLabel(s, max) || ' ', emoji: false })

/** The DM for one notice, as its person may see it now; null: not to be told (it no longer holds). */
export function noticeDm(s: SlackConnector, r: Pick<NoticeDmRow, 'user_id' | 'source' | 'notice_id'>, locale: Locale, origin: string | null): Dm | null {
  const db = s.ctx.db
  const preview = getPreferences(db, r.user_id).messagePreview
  const button = (path: string) => origin ? [{ type: 'actions', elements: [{ type: 'button', action_id: 'trina_open', url: `${origin}${path}`, text: { type: 'plain_text', text: say('open', locale).slice(0, 75) } }] }] : []
  if (r.source === 'chat') {
    const n = db.query('SELECT user_id, chat_id, read_at FROM chat_notices_all WHERE id = ?').get(r.notice_id) as { user_id: string; chat_id: string; read_at: string | null } | null
    if (!n || n.user_id !== r.user_id || n.read_at) return null
    const p = chatNoticeParts(s.ctx, r.notice_id, locale, preview, { slack: true })
    if (!p) return null
    const path = `/c/${p.chatId}/m/${p.sourceId}`
    // a confidential conversation (safe operations): only that there is something, and the link; no title, no words
    if (safeOpsEnabled() || confidentialChat(db, p.chatId)) {
      const line = say('noticeGeneric', locale)
      return { text: plain(line), blocks: [{ type: 'section', text: plainText(line) }, ...button(path), { type: 'context', elements: [{ type: 'plain_text', text: say('noticeReplyInApp', locale), emoji: false }] }] }
    }
    const head = say(p.mention ? 'noticeMention' : 'noticeMessage', locale, { who: p.who ?? '', place: p.place })
    return {
      text: plain(plainLabel(head, 300)),
      blocks: [
        // people's names, a chat's title and its words: plain text, never Slack markup (no mention, no link)
        { type: 'section', text: plainText(head, 300) },
        ...(p.body ? [{ type: 'section', text: plainText(`“${p.body}”`) }] : []),
        ...button(path),
        { type: 'context', elements: [{ type: 'plain_text', text: say('noticeReplyHint', locale), emoji: false }] },
      ],
    }
  }
  const n = db.query('SELECT id, user_id, event_type, source_id, room_id, read_at FROM room_notices WHERE id = ?').get(r.notice_id) as { id: string; user_id: string; event_type: 'room.dm' | 'room.mention'; source_id: string; room_id: string; read_at: string | null } | null
  if (!n || n.user_id !== r.user_id || n.read_at || !noticeWanted(db, n.id)) return null
  let msg: RoomMsg | null = null
  const room = roomNoticeOut(db, n, locale, { preview, text: (m) => { msg = m } })
  if (!room?.label) return null
  const m = msg as RoomMsg | null
  const body = m ? pushPreview(s.ctx, { preview, text: messageText(m), writer: m.author_kind === 'ai' ? null : m.author_id, reader: r.user_id, locale }) : null
  const head = say(n.event_type === 'room.mention' ? 'noticeRoomMention' : 'noticeRoomMessage', locale, { label: room.label })
  return {
    text: plain(plainLabel(head, 300)),
    blocks: [
      { type: 'section', text: plainText(head, 300) },
      ...(body ? [{ type: 'section', text: plainText(`“${body}”`) }] : []),
      ...button(`/rooms/${room.id}`),
      { type: 'context', elements: [{ type: 'plain_text', text: say('noticeReplyInApp', locale), emoji: false }] },
    ],
  }
}

/** Send the DMs that wait (the connector's tick). */
export async function sendNoticeDms(s: SlackConnector): Promise<void> {
  const db = s.ctx.db
  const rows = db.query("SELECT * FROM slack_notice_dms WHERE state = 'pending' AND (not_before IS NULL OR not_before <= ?) ORDER BY created_at LIMIT ?").all(iso(s.now()), PER_TICK) as NoticeDmRow[]
  // each on its own: one notice that throws (a row gone bad, a read that fails) never ends the others or the tick; it is
  // tried again after its claim's minute, at most MAX_ATTEMPTS times, then given back to Trina
  for (const r of rows) {
    try { await sendOne(s, r) } catch (e) {
      s.log.error('slack notice failed', { err: String(e) })
      try {
        if (r.attempts + 1 >= MAX_ATTEMPTS) giveBack(s, r, 'failed')
        else db.query('UPDATE slack_notice_dms SET attempts = attempts + 1 WHERE id = ?').run(r.id)
      } catch {}
    }
  }
}

/** the notice back to Trina, and its row done */
function giveBack(s: SlackConnector, r: NoticeDmRow, state: 'failed' | 'skipped') {
  const db = s.ctx.db
  db.transaction(() => {
    db.query('UPDATE slack_notice_dms SET state = ?, not_before = NULL WHERE id = ?').run(state, r.id)
    releaseNotice(db, r.source, r.notice_id)
    // and what was merged into this DM (the same unread run)
    releaseMerged(db, r.user_id, r.source, r.place, state)
  })()
}

async function sendOne(s: SlackConnector, r: NoticeDmRow) {
  const db = s.ctx.db, now = s.now()
  // claimed for a minute: another tick or process never sends it twice
  if (!db.query("UPDATE slack_notice_dms SET not_before = ? WHERE id = ? AND state = 'pending' AND (not_before IS NULL OR not_before <= ?)").run(iso(now + 60_000), r.id, iso(now)).changes) return
  const cfg = s.config(), bot = s.botToken()
  const link = cfg && bot ? s.linkOf(r.user_id, cfg) : null
  // the link ended, Slack was turned off, the person chose Trina again, or the account may not use the app now: Trina
  if (!cfg?.enabled || !bot || !link || !s.person(r.user_id) || !hasSlackDelivery(db, r.user_id) || Date.parse(r.created_at) + NOTICE_TTL_MS <= now) { giveBack(s, r, 'skipped'); return }
  const locale = s.localeOf(r.user_id)
  const dm = noticeDm(s, r, locale, cfg.link_origin)
  // no longer to be told (read in Trina, the chat or message gone, the level changed): nothing, and nothing back
  // (a later notice of its run still unread takes its place)
  if (!dm) {
    db.transaction(() => {
      db.query("UPDATE slack_notice_dms SET state = 'skipped', not_before = NULL WHERE id = ?").run(r.id)
      promoteMerged(db, r.user_id, r.source, r.place)
    })()
    return
  }
  try {
    const im = await s.api.call('conversations.open', bot, { users: link.slack_user_id })
    const channel = (im.channel as { id?: unknown } | undefined)?.id
    if (typeof channel !== 'string' || !/^D[A-Z0-9]{2,40}$/.test(channel)) throw new SlackApiError('invalid_response')
    const sent = await s.api.call('chat.postMessage', bot, { channel, text: dm.text, blocks: dm.blocks, unfurl_links: false, unfurl_media: false })
    const ts = typeof sent.ts === 'string' && TS.test(sent.ts) ? sent.ts : null
    db.query("UPDATE slack_notice_dms SET state = 'sent', team_id = ?, channel_id = ?, ts = ?, sent_at = ?, not_before = NULL, attempts = attempts + 1 WHERE id = ?").run(cfg.team_id, channel, ts, iso(s.now()), r.id)
  } catch (e) {
    const code = e instanceof SlackApiError ? e.code : 'unknown'
    s.log.warn('slack notice could not be sent', { reason: code })
    s.tokenRefused(e, bot)
    if ((code === 'ratelimited' || code === 'unreachable') && r.attempts + 1 < MAX_ATTEMPTS) {
      const wait = code === 'ratelimited' ? Math.max(1, Math.min(600, (e as SlackApiError).retryAfter ?? 30)) * 1000 : 15_000
      db.query('UPDATE slack_notice_dms SET attempts = attempts + 1, not_before = ? WHERE id = ?').run(iso(s.now() + wait), r.id)
    } else giveBack(s, r, 'failed')
  }
}

/** The notice DM a message in a DM thread answers, if it is one (the thread's root is a notice the app sent there). */
export function noticeOfThread(s: SlackConnector, team: string, channel: string, threadTs: string | null): NoticeDmRow | null {
  if (!threadTs || !TS.test(threadTs) || !ID.test(channel)) return null
  return s.ctx.db.query("SELECT * FROM slack_notice_dms WHERE team_id = ? AND channel_id = ? AND ts = ? AND state = 'sent'").get(team, channel, threadTs) as NoticeDmRow | null
}

/** A reply in a notice's DM thread (onEnvelope, a message.im whose thread is a notice's). */
export async function noticeReply(s: SlackConnector, q: Question, row: NoticeDmRow): Promise<void> {
  // the same message twice (Slack sends an event again when it was not acknowledged): once
  if (!s.seen(`m:${q.channel}:${q.ts}`)) return
  const bot = s.botToken(), cfg = s.config()
  if (!bot || !cfg) return
  const tell = async (text: string, locale: Locale) => {
    try { await s.api.call('chat.postEphemeral', bot, { channel: q.channel, user: q.user, thread_ts: q.threadTs, text: plain(text) }) }
    catch (e) { s.log.info('slack reply answer not sent', { reason: e instanceof SlackApiError ? e.code : 'unknown' }) }
  }
  // who wrote it: Slack's event says (workspace, user); only the notice's own person, linked now, may reply. A person of
  // another workspace, an unlinked Slack user or another linked one: refused, in the team's language (nothing about
  // whose notice it is)
  const link = q.userTeam && q.userTeam !== q.team ? null : s.ownerOf(q.team, q.user)
  if (!link || link.user_id !== row.user_id || row.team_id !== q.team || row.channel_id !== q.channel || !s.linkOf(row.user_id, cfg) || !s.person(row.user_id)) {
    audit(s.ctx.db, { actor: null, action: 'slack.reply_refused', target: row.user_id, detail: { reason: link ? 'other_person' : 'not_linked', slackUser: q.user } })
    await tell(say('noticeReplyNotYours', s.localeOf(null)), s.localeOf(null))
    return
  }
  const locale = s.localeOf(row.user_id)
  if (row.source !== 'chat') { await tell(say('noticeReplyInApp', locale), locale); return }
  const n = s.ctx.db.query('SELECT user_id, chat_id, source_id, source_kind FROM chat_notices_all WHERE id = ?').get(row.notice_id) as { user_id: string; chat_id: string; source_id: string; source_kind: 'answer' | 'people' } | null
  if (!n || n.user_id !== row.user_id) { await tell(say('noticeReplyRefused', locale), locale); return }
  // Slack's markup as plain text (a mention as @name, a link as its words): the person's own words, untrusted
  const content = questionText(q.text, cfg.bot_user_id)
  if (!content.trim()) return
  if (content.length > PEOPLE_MESSAGE_MAX) { await tell(say('noticeReplyTooLong', locale), locale); return }
  let rt: ReturnType<typeof getChatRuntime>
  try { rt = getChatRuntime(s.ctx) } catch { await tell(say('noticeReplyRefused', locale), locale); return }
  const clientId = `slack-${sha(`${q.team}:${q.channel}:${q.ts}`).slice(0, 40)}`
  // the reply goes where the notice's message is: under that answer, under the answer of the comment it is about (its
  // answer_id), or on the chat for a chat-level comment (sendPeople checks the answer is theirs to see)
  const answerId = n.source_kind === 'answer' ? n.source_id
    : (s.ctx.db.query('SELECT answer_id FROM chat_people_messages WHERE id = ? AND chat_id = ?').get(n.source_id, n.chat_id) as { answer_id: string | null } | null)?.answer_id ?? null
  const send = (withQuote: boolean) => sendPeople(s.ctx, rt, row.user_id, n.chat_id, { content, clientId, answerId, ...(withQuote ? { replyTo: { kind: n.source_kind === 'people' ? 'people' as const : 'message' as const, id: n.source_id } } : {}) }, locale, { via: 'slack' })
  try {
    // quoting what the notice was about; a message they can no longer quote (deleted, hidden from them): without it
    try { await send(true) } catch (e) { if (e instanceof HttpError && e.code === 'not_found') await send(false); else throw e }
  } catch (e) {
    if (!(e instanceof HttpError)) s.log.error('slack reply could not be posted', { err: String(e) })
    await tell(say('noticeReplyRefused', locale), locale)
    return
  }
  audit(s.ctx.db, { actor: row.user_id, action: 'slack.replied', target: n.chat_id, detail: { slackUser: q.user } })
  // where, as a push names it (its title without a stored secret or a message's words, else its project's name)
  const place = chatPlace(s.ctx, n.chat_id, row.user_id, { preview: getPreferences(s.ctx.db, row.user_id).messagePreview, locale })
  await tell(say('noticeReplied', locale, { place }), locale)
}
