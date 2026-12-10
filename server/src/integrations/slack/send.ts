// "슬랙에 보내기" (docs/SLACK.md "Send to Slack", docs/decisions/20261210-slack-notices-and-send-cards.md): a finished
// answer or a team file as a card in a Slack channel, by the person who presses it.
//
//   channels  only channels the person's linked Slack account is in AND the app was invited to (users.conversations, bot
//             token, with and without user=), never one shared with another organization (Slack Connect: is_ext_shared,
//             asked again with conversations.info right before posting, as Post to channel does)
//   check     the check of sharing wider (post-check.ts sendCheck: what the answer used, or the file itself, against every
//             active member of the team): narrower → a notice naming the places, posted only with its key (bound to the
//             person, the channel, the item and what the notice said); a confidential chat, or a room read with old
//             answers hidden from someone, is never posted; nothing about the item's access in Trina changes (no share, no
//             grant: the link opens through Trina's own access, so someone without it gets the sign-in or no-access page)
//   card      who sent it, the title (a chat's as a push names it; a file's name), a short excerpt of an answer (never a
//             secret: push-preview.ts unsafeForPush), a picture of a picture file when the app may upload files (scope
//             files:write, uploaded to Slack as the app's own file, never shared into the channel by itself) and "Open in
//             Trina". Plain text for every word people wrote (no Slack markup, no mention, no link but ours).
//   audit     slack.posted, as Post to channel ({ channel, kind, confirmed }), ids only
import path from 'node:path'
import { plainLabel, type Locale, type SlackChannel, type SlackSendBody, type SlackSendResult } from '@mycel/shared/api'
import { audit } from '../../admin/audit'
import { fail } from '../../http/errors'
import { getChatRuntime } from '../../chat/runtime'
import { chatFor, messageView } from '../../chat/shared'
import { fileSharesOf } from '../../files/shares'
import { chatPlace, unsafeForPush } from '../../notifications/push-preview'
import { loadPrincipal } from '../../policy/access'
import { authorize } from '../../policy/authorize'
import { plainMarkdown } from '../../rooms/inbox'
import { safeOpsEnabled } from '../../safe-ops/runner'
import { redactorFor } from '../connections/redact'
import { SlackApiError } from './api'
import { sendCheck } from './post-check'
import type { SlackConnector } from './service'
import { plain, say } from './text'

const CHANNEL = /^[CG][A-Z0-9]{2,40}$/
/** the excerpt of an answer on a card */
const EXCERPT = 200
/** a picture up to this size is uploaded for the card's thumbnail */
const THUMB_MAX = 5 * 1024 * 1024
const PICTURE: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

const refuse = (reason: string): never => fail('conflict', undefined, { params: { reason } })

/** the person's link and the bot token, else 409 slack_not_linked */
function sender(s: SlackConnector, userId: string): { bot: string; slackUser: string; origin: string | null; slackName: string | null; scopes: string[] } {
  const cfg = s.config(), bot = s.botToken()
  const link = cfg && bot && cfg.enabled ? s.linkOf(userId, cfg) : null
  if (!cfg || !bot || !link || !s.person(userId)) return refuse('slack_not_linked')
  return { bot, slackUser: link.slack_user_id, origin: cfg.link_origin, slackName: link.slack_name, scopes: (cfg.bot_scopes ?? '').split(',').map((x) => x.trim()).filter(Boolean) }
}

type Listed = { id?: unknown; name?: unknown; is_private?: unknown; is_ext_shared?: unknown; is_pending_ext_shared?: unknown; is_archived?: unknown }
async function conversationsOf(s: SlackConnector, bot: string, user: string | null): Promise<Listed[]> {
  const out: Listed[] = []
  let cursor: string | undefined
  for (let page = 0; page < 5; page++) {
    const r = await s.api.call('users.conversations', bot, { ...(user ? { user } : {}), types: 'public_channel,private_channel', exclude_archived: true, limit: 999, ...(cursor ? { cursor } : {}) })
    out.push(...(Array.isArray(r.channels) ? r.channels as Listed[] : []))
    const next = (r.response_metadata as { next_cursor?: unknown } | undefined)?.next_cursor
    if (typeof next !== 'string' || !next) break
    cursor = next
  }
  return out
}

/** how long the picker's list is kept per person (GET /api/slack/channels; a send always asks Slack again) */
export const CHANNELS_CACHE_MS = 30_000
const channelCache = new WeakMap<SlackConnector, Map<string, { key: string; at: number; list: SlackChannel[] }>>()

/** The channels the person and the app are both in (never Slack Connect), by name; none without a link (the action
 * is not offered then: an empty list, as for a person in no channel with the app). `cached`: the picker's list, kept
 * CHANNELS_CACHE_MS per person and link (opening the menu again does not ask Slack twice); a send asks Slack now. */
export async function slackChannels(s: SlackConnector, userId: string, o: { cached?: boolean } = {}): Promise<SlackChannel[]> {
  let me: ReturnType<typeof sender>
  try { me = sender(s, userId) } catch { return [] }
  const cache = channelCache.get(s) ?? new Map<string, { key: string; at: number; list: SlackChannel[] }>()
  channelCache.set(s, cache)
  const key = me.slackUser, now = s.now(), kept = cache.get(userId)
  if (o.cached && kept && kept.key === key && now - kept.at < CHANNELS_CACHE_MS) return kept.list
  try {
    const [mine, bots] = await Promise.all([conversationsOf(s, me.bot, me.slackUser), conversationsOf(s, me.bot, null)])
    const botIn = new Set(bots.map((c) => c.id).filter((id): id is string => typeof id === 'string'))
    const seen = new Set<string>()
    const list: SlackChannel[] = []
    for (const c of mine) {
      if (typeof c.id !== 'string' || !CHANNEL.test(c.id) || !botIn.has(c.id) || seen.has(c.id) || c.is_ext_shared === true || c.is_pending_ext_shared === true || c.is_archived === true) continue
      seen.add(c.id)
      list.push({ id: c.id, name: plainLabel(typeof c.name === 'string' ? c.name : c.id, 80), private: c.is_private === true })
    }
    list.sort((a, b) => a.name.localeCompare(b.name))
    // (at most a few hundred people per team: old entries go when the map grows past that)
    if (cache.size > 500) for (const [k, v] of cache) if (now - v.at >= CHANNELS_CACHE_MS) cache.delete(k)
    cache.set(userId, { key, at: now, list })
    return list
  } catch (e) {
    s.tokenRefused(e, me.bot)
    return refuse(e instanceof SlackApiError && e.code === 'ratelimited' ? 'slack_ratelimited' : 'slack_unreachable')
  }
}

/** What goes on the card, as the sender may see it now. */
interface Card { title: string; excerpt: string | null; path: string; picture: { abs: string; name: string; mime: string; size: number } | null }

function answerCard(s: SlackConnector, userId: string, chatId: string, messageId: string, locale: Locale): Card {
  const rt = getChatRuntime(s.ctx)
  const a = chatFor(rt, userId, chatId, 'view', { locale })
  // a confidential conversation (safe operations) never leaves: not even its title
  if (safeOpsEnabled()) refuse('slack_confidential')
  const m = s.ctx.db.query("SELECT id, role, status, content FROM messages WHERE id = ? AND chat_id = ?").get(messageId, a.row.id) as { id: string; role: string; status: string; content: string } | null
  if (!m || m.role !== 'assistant') return fail('not_found')
  // an answer hidden from me (a place it read that I may not) is no answer of mine to send
  if (messageView(rt, a.row, userId, locale)?.withheld?.(m.id)) return fail('not_found')
  if (m.status !== 'done' || !m.content.trim()) return refuse('slack_not_finished')
  const title = chatPlace(s.ctx, a.row.id, userId, { preview: true, locale })
  const text = plainLabel(plainMarkdown(redactorFor(s.ctx, userId).hide(m.content)).split('\n').map((l) => l.trim()).filter(Boolean).join(' '), EXCERPT)
  const excerpt = text && !unsafeForPush(s.ctx, text, null, userId) ? text : null
  return { title, excerpt, path: `/c/${a.row.id}/m/${m.id}`, picture: null }
}

function fileCard(s: SlackConnector, userId: string, rel: string, scopes: string[]): Card {
  // the file's /f/<id> link (made on first use; it never shares anything: files/shares.ts linkFor), only for a file I
  // may open; a folder: 400 is_folder
  const link = fileSharesOf(s.ctx).linkFor(userId, rel)
  const me = loadPrincipal(s.ctx.db, userId)
  if (!me) return fail('not_found')
  const a = authorize(s.ctx.files.fx, s.ctx.files.rules(), me, rel, 'read')
  const name = plainLabel(path.basename(a.rel), 120)
  const mime = PICTURE[path.extname(a.rel).toLowerCase()]
  const size = a.st?.size ?? 0
  const picture = mime && scopes.includes('files:write') && a.st?.isFile() && size > 0 && size <= THUMB_MAX ? { abs: a.abs, name, mime, size } : null
  return { title: name && !unsafeForPush(s.ctx, name, null, userId) ? name : '', excerpt: null, path: link.url, picture }
}

/** The picture uploaded as the app's own file (files:write), for the card's thumbnail; null: none (the card goes without). */
async function uploadPicture(s: SlackConnector, bot: string, p: NonNullable<Card['picture']>): Promise<string | null> {
  try {
    const bytes = await Bun.file(p.abs).arrayBuffer()
    if (bytes.byteLength !== p.size) return null
    const at = await s.api.call('files.getUploadURLExternal', bot, { filename: p.name || 'picture', length: bytes.byteLength })
    const url = at.upload_url, id = at.file_id
    if (typeof id !== 'string' || !/^F[A-Z0-9]{2,40}$/.test(id) || !(await s.api.upload(url as string, bytes, p.mime))) return null
    // no channel: the file stays the app's own; the card shows it
    await s.api.call('files.completeUploadExternal', bot, { files: [{ id, title: p.name }] })
    return id
  } catch (e) {
    s.log.info('slack card picture not uploaded', { reason: e instanceof SlackApiError ? e.code : 'unknown' })
    return null
  }
}

/** POST /api/slack/send */
export async function sendToSlack(s: SlackConnector, userId: string, body: SlackSendBody, locale: Locale): Promise<SlackSendResult> {
  const me = sender(s, userId)
  // a channel I am in and the app too, never Slack Connect (asked of Slack now, not from a list the page kept)
  const listed = await slackChannels(s, userId)
  if (!listed.some((c) => c.id === body.channel)) return refuse('slack_channel')
  let shared: boolean | null = null
  try {
    const info = await s.api.call('conversations.info', me.bot, { channel: body.channel })
    const ch = info.channel as { is_ext_shared?: unknown; is_pending_ext_shared?: unknown } | undefined
    if (typeof ch?.is_ext_shared === 'boolean') shared = ch.is_ext_shared || ch.is_pending_ext_shared === true
  } catch (e) { s.tokenRefused(e, me.bot) }
  if (shared !== false) return refuse('slack_channel')
  const item = body.item
  const card = item.kind === 'answer' ? answerCard(s, userId, item.chatId, item.messageId, locale) : fileCard(s, userId, item.path, me.scopes)
  const check = await sendCheck(s.ctx, userId, item.kind === 'answer' ? { kind: 'answer', chatId: item.chatId, messageId: item.messageId } : { kind: 'file', path: item.path }, body.channel)
  if (check.refused === 'confidential') return refuse('slack_confidential')
  if (check.refused === 'hidden') return refuse('slack_hidden')
  const confirmed = !check.teamWide && !!body.confirmKey && body.confirmKey === check.key
  if (!check.teamWide && !confirmed) {
    return { status: 'confirm', places: check.places, own: [...check.own], otherPlaces: check.otherPlaces, unable: await unableIn(s, me.bot, body.channel, userId, check.missing), key: check.key }
  }
  const pictureId = card.picture ? await uploadPicture(s, me.bot, card.picture) : null
  const who = s.ctx.db.query('SELECT name FROM users WHERE id = ?').get(userId) as { name: string } | null
  const sentBy = say('cardSentBy', locale, { name: plainLabel(who?.name ?? me.slackName ?? '', 80) })
  const lines = [card.title || null, card.excerpt ? `${say('cardAnswer', locale)} · “${card.excerpt}”` : null].filter((x): x is string => !!x)
  const blocks: unknown[] = [
    { type: 'context', elements: [{ type: 'plain_text', text: plainLabel(sentBy, 150), emoji: false }] },
    {
      type: 'section', text: { type: 'plain_text', text: plainLabel(lines.join('\n'), 2900) || ' ', emoji: false },
      ...(pictureId ? { accessory: { type: 'image', slack_file: { id: pictureId }, alt_text: plainLabel(card.title || 'picture', 100) } } : {}),
    },
    ...(me.origin ? [{ type: 'actions', elements: [{ type: 'button', action_id: 'trina_open', url: `${me.origin}${card.path}`, text: { type: 'plain_text', text: say('open', locale).slice(0, 75) } }] }] : []),
  ]
  try {
    await s.api.call('chat.postMessage', me.bot, { channel: body.channel, text: plain(card.title || sentBy), blocks, unfurl_links: false, unfurl_media: false })
  } catch (e) {
    s.tokenRefused(e, me.bot)
    s.log.warn('slack card could not be posted', { reason: e instanceof SlackApiError ? e.code : 'unknown' })
    return refuse('slack_post_failed')
  }
  audit(s.ctx.db, { actor: userId, action: 'slack.posted', target: item.kind === 'answer' ? item.chatId : null, detail: { channel: body.channel, kind: item.kind, ...(confirmed ? { confirmed: true } : {}) } })
  return { status: 'sent' }
}

/** How many people of the channel cannot open what it used in Trina: members not linked to an account here, and linked
 * ones among `missing` (the app and the sender left out). null: Slack did not list them. */
async function unableIn(s: SlackConnector, bot: string, channel: string, userId: string, missing: ReadonlySet<string>): Promise<number | null> {
  try {
    const members: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 5; page++) {
      const r = await s.api.call('conversations.members', bot, { channel, limit: 999, ...(cursor ? { cursor } : {}) })
      for (const m of Array.isArray(r.members) ? r.members : []) if (typeof m === 'string') members.push(m)
      const next = (r.response_metadata as { next_cursor?: unknown } | undefined)?.next_cursor
      if (typeof next !== 'string' || !next) break
      cursor = next
    }
    const cfg = s.config()
    let n = 0
    for (const m of new Set(members)) {
      if (m === cfg?.bot_user_id) continue
      const link = cfg?.team_id ? s.ownerOf(cfg.team_id, m) : null
      if (link?.user_id === userId) continue
      if (!link || missing.has(link.user_id)) n++
    }
    return n
  } catch { return null }
}
