// @person mentions in a shared chat's main box (owner 2026-12-10, docs/decisions/20261210-main-box-mentions.md, which
// supersedes 20261122-ai-session-no-main-mention): a main message with "@name" keeps the mention for a person who sees the
// chat (never the sender, never someone outside), and it rings like a room mention: the notice says mention, the chat
// row has its "@", the desktop ring says mention, the phone push goes, and an Activity row lists it. Everyone else gets
// the plain new-message notice. A mention never starts Trina by itself: a people message with one starts no turn.
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import type { InboxNotification } from '@mycel/shared/api'
import { PushService } from '../../server/src/notifications/push-service'
import type { NativeSend } from '../../server/src/notifications/push-native'
import { getChatRuntime } from '../../server/src/chat/runtime'
import { addMember, harness, withOwner, type Harness } from './a-lib'

setDefaultTimeout(90_000)
let h: Harness, p: PushService | undefined
afterEach(async () => { await p?.stop(); p = undefined; await h?.close() })
const cm = () => 'cm-' + crypto.randomUUID()

test('a main message naming someone with "@": a mention for them, the plain notice for the others; a people message with one starts nothing', async () => {
  h = await harness('shared-chat-main-mention')
  const owner = await withOwner(h)
  const nora = await addMember(h, owner, { username: 'nora' })
  const jun = await addMember(h, owner, { username: 'jun' })
  // what the chat runtime tells each window (its own hub: chat.updated)
  const rtHub = getChatRuntime(h.ctx).hub
  const told: { target: string; data: unknown }[] = []
  const publish = rtHub.publish.bind(rtHub)
  rtHub.publish = (userId, ev) => { told.push({ target: userId, data: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
  const sent: NativeSend[] = []
  p = new PushService(h.ctx, {
    config: () => null, native: () => ({ url: 'https://push.example.test' }), transport: async () => { throw new Error('no web push here') },
    nativeTransport: async (i) => { sent.push(i); return { statusCode: 200 } },
    phoneDecision: () => ({ kind: 'send' }),
  })
  const sid = (h.ctx.db.query('SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(nora.id) as { id: string }).id
  p.registerDevice(nora.id, sid, { consent: true, platform: 'ios', environment: 'production', token: crypto.randomBytes(32).toString('hex') })
  await new Promise((r) => setTimeout(r, 5))
  const chat = await owner.call('POST', '/api/chats', { title: 'Launch plan' })
  const subjects = [{ subjectType: 'user', subjectId: nora.id }, { subjectType: 'user', subjectId: jun.id }]
  const put = (confirmKey?: string) => owner.call('PUT', `/api/chats/${chat.id}/audience`, { subjects, ...(confirmKey ? { confirmKey } : {}) })
  let r = await put()
  if (r.status === 'confirm') r = await put(r.confirmKey)
  expect(r.status).toBe('saved')
  const ended = async () => { for (let i = 0; i < 600 && h.ctx.db.query("SELECT 1 FROM turns WHERE chat_id = ? AND status IN ('queued','running')").get(chat.id); i++) await new Promise((x) => setTimeout(x, 50)) }
  // "@nora" typed in the main box, to Trina: the mention is kept for nora (she sees the chat), the send is what asks Trina
  const sentMsg = await owner.call('POST', `/api/chats/${chat.id}/messages`, { content: '@NORA can you check?', mentions: [nora.id, 'nobody-here'], attachmentIds: [], clientMessageId: cm() })
  await ended()
  const msgId = sentMsg.userMessage.id as string
  expect(sentMsg.userMessage.mentions).toEqual([nora.id])
  expect(h.ctx.db.query('SELECT kind, mention FROM chat_message_notices WHERE user_id = ? AND source_id = ?').all(nora.id, msgId)).toEqual([{ kind: 'message', mention: 1 }])
  expect(h.ctx.db.query('SELECT kind, mention FROM chat_message_notices WHERE user_id = ? AND source_id = ?').all(jun.id, msgId)).toEqual([{ kind: 'message', mention: 0 }])
  // an Activity row for nora (the mention), none for jun
  const list = (await nora.client.call('GET', '/api/notifications')) as { items: InboxNotification[] }
  expect(list.items.filter((i) => i.code === 'chat.message').length).toBe(1)
  expect(((await jun.client.call('GET', '/api/notifications')) as { items: InboxNotification[] }).items.filter((i) => i.code === 'chat.message')).toEqual([])
  // the chat row: the unread number and the "@"
  const view = await nora.client.call('GET', `/api/chats/${chat.id}`)
  expect(view.unreadCount).toBeGreaterThan(0)
  expect(view.mentioned).toBe(true)
  // the desktop ring says it is a mention
  type Upd = { type: string; data: { chatId: string; notice?: { messageId: string; mention?: true } } }
  const rings = (told as { target: string; data: Upd }[]).filter((e) => e.target === nora.id && e.data?.type === 'chat.updated' && e.data.data.notice?.messageId === msgId)
  expect(rings.length).toBeGreaterThan(0)
  for (const e of rings) expect(e.data.data.notice).toEqual({ messageId: msgId, mention: true })
  // the phone push goes
  await p.tick()
  expect(sent.some((s) => s.payload.code === 'room.chat_message')).toBe(true)
  // a people message with a mention starts no turn
  const turns = () => (h.ctx.db.query('SELECT COUNT(*) n FROM turns WHERE chat_id = ?').get(chat.id) as { n: number }).n
  const n = turns()
  const pm = await nora.client.call('POST', `/api/chats/${chat.id}/people-messages`, { content: `@jun ping`, clientId: cm(), mentions: [jun.id] })
  expect(pm.mentions).toEqual([jun.id])
  expect(turns()).toBe(n)
})
