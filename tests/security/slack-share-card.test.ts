// "슬랙에 보내기", the security side (server/src/integrations/slack/send.ts, post-check.ts sendCheck; docs/SLACK.md "Send
// to Slack"): what used something narrower than the whole team warns before anything is posted (the key binds the
// sender, the channel and the item: another person, channel or item cannot reuse it); a confidential chat is refused
// even with a key; an answer or a file the sender cannot open is refused; a channel the sender is not in, one the app
// is not in, or one shared with another organization is refused; nothing in the card but plain text and our own link.
// Against the fake Slack; no real Slack.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError } from '@mycel/shared/api'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { slackOf } from '../../server/src/integrations/slack/service'
import { addSources } from '../../server/src/chat/read-scope'
import { startHarness, type Harness } from '../lib/b-harness'
import { startFakeSlack, type FakeSlack } from '../lib/fake-slack'
import { waitFor } from '../lib/wait'

setDefaultTimeout(120_000)
let h: Harness
let fake: FakeSlack
const C = 'C0GENERAL', B = 'C0BOBONLY', X = 'C0PARTNER'
const fakeSay = (d: object) => `@fake ${JSON.stringify(d)}`
const cm = () => 'cm-' + crypto.randomUUID()
const db = () => h.ctx.db
const seal = async (s: string) => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), s, 'slack.token')
const link = (user: string, slackUser: string) => db().query("INSERT INTO slack_links (id, user_id, team_id, enterprise_id, slack_user_id, slack_name, created_at) VALUES (?, ?, 'T0ACME', '', ?, ?, ?)").run(crypto.randomUUID(), user, slackUser, slackUser.toLowerCase(), new Date().toISOString())
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const send = (user: string, body: Record<string, unknown>) => h.api(user).call(API.sendToSlack, { body: body as never })
const posted = () => fake.of('chat.postMessage').length
async function answer(user: string, say: string) {
  const chatId = (await h.api(user).call(API.createChat, { body: {} })).id
  const started = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content: fakeSay({ say }), clientMessageId: cm(), attachmentIds: [] } })
  await waitFor(() => (db().query('SELECT status FROM messages WHERE id = ?').get(started.assistantMessage.id) as { status: string }).status === 'done', { timeoutMs: 30_000 })
  return { chatId, messageId: started.assistantMessage.id }
}

beforeAll(async () => {
  fake = startFakeSlack()
  fake.users = { U0ALICE: { name: 'alice.slack', team_id: 'T0ACME' }, U0BOB: { name: 'bob.slack', team_id: 'T0ACME' } }
  fake.channels = {
    [C]: { name: 'general', members: ['U0BOT', 'U0ALICE', 'U0BOB'], messages: [] },
    [B]: { name: 'bob-only', members: ['U0BOT', 'U0BOB'], messages: [] },
    [X]: { name: 'partner', members: ['U0BOT', 'U0ALICE'], messages: [] },
  }
  fake.sharedChannels.add(X)
  h = await startHarness({ name: 'sec-slack-share-card', askUserTimeoutMs: 30_000, stallTimeoutMs: 60_000 })
  slackOf(h.ctx, { base: fake.url, pollMs: 60_000, retryMs: 50, timeoutMs: 2000 })
  fake.scopes = ['app_mentions:read', 'channels:read', 'chat:write', 'groups:read', 'im:history', 'im:write', 'users:read', 'users:read.email']
  await h.api('dana').call(API.saveSlackTokens, { body: { botToken: await seal(fake.botToken), appToken: await seal(fake.appToken), clientId: fake.clientId, clientSecret: await seal(fake.clientSecret) } as never })
  await h.api('dana').call(API.setSlackEnabled, { body: { enabled: true } })
  await fake.connected()
  db().query("UPDATE slack_config SET link_origin = 'https://team.acme.example'").run()
  link('alice', 'U0ALICE'); link('bob', 'U0BOB')
})
afterAll(async () => { await h?.close(); fake?.close() })

describe('narrower sources warn first', () => {
  test('an answer that read a place not everyone may open: a warning, nothing posted; only the key posts it', async () => {
    const a = await answer('alice', 'NARROW-ANSWER')
    addSources(db(), a.chatId, [{ type: 'user', id: 'alice' } as never])
    const before = posted()
    const r = await send('alice', { channel: C, item: { kind: 'answer', ...a } })
    expect(r.status).toBe('confirm')
    expect(posted()).toBe(before)
    if (r.status !== 'confirm') return
    // the key is bound: another person, another channel, another item, a made-up key: asked again, nothing posted
    expect((await send('alice', { channel: C, item: { kind: 'answer', ...a }, confirmKey: 'k'.repeat(43) })).status).toBe('confirm')
    const other = await answer('alice', 'OTHER-ANSWER')
    addSources(db(), other.chatId, [{ type: 'user', id: 'alice' } as never])
    expect((await send('alice', { channel: C, item: { kind: 'answer', ...other }, confirmKey: r.key })).status).toBe('confirm')
    expect(posted()).toBe(before)
    expect(await send('alice', { channel: C, item: { kind: 'answer', ...a }, confirmKey: r.key })).toEqual({ status: 'sent' })
  })

  test('a file only I may open: a warning naming my folder; the warning tells counts and places, never who', async () => {
    const r = await send('alice', { channel: C, item: { kind: 'file', path: 'users/alice/todo.md' } })
    expect(r.status).toBe('confirm')
    if (r.status !== 'confirm') return
    expect(r.own).toContain('folder')
    expect(JSON.stringify(r)).not.toMatch(/bob|Bob Lee|U0BOB/)
  })

  test('bob cannot use alice\'s key for the same item', async () => {
    const r = await send('alice', { channel: C, item: { kind: 'file', path: 'shared/glossary.md' } })
    expect(r.status).toBe('sent')
    const own = await send('alice', { channel: C, item: { kind: 'file', path: 'users/alice/todo.md' } })
    if (own.status !== 'confirm') throw new Error('expected a confirm')
    // bob cannot even open alice's file: refused, whatever key he brings
    const e = await errOf(send('bob', { channel: C, item: { kind: 'file', path: 'users/alice/todo.md' }, confirmKey: own.key }))
    expect([403, 404]).toContain(e.status)
  })
})

describe('refused outright', () => {
  test('a confidential chat: refused with or without a key, nothing of it sent to Slack', async () => {
    const a = await answer('alice', 'CONF-ANSWER-WORDS')
    db().query('INSERT INTO safe_ops_chats (chat_id) VALUES (?)').run(a.chatId)
    const before = posted()
    for (const key of [undefined, 'k'.repeat(43)]) {
      const e = await errOf(send('alice', { channel: C, item: { kind: 'answer', ...a }, ...(key ? { confirmKey: key } : {}) }))
      expect(e.body.params?.reason).toBe('slack_confidential')
    }
    expect(posted()).toBe(before)
    expect(JSON.stringify(fake.calls)).not.toContain('CONF-ANSWER-WORDS')
  })

  test('another person\'s answer or file: not found; nothing posted', async () => {
    const a = await answer('bob', 'BOB-OWN-ANSWER')
    const before = posted()
    expect([403, 404]).toContain((await errOf(send('alice', { channel: C, item: { kind: 'answer', ...a } }))).status)
    expect([403, 404]).toContain((await errOf(send('alice', { channel: C, item: { kind: 'file', path: 'users/bob/notes.md' } }))).status)
    expect([403, 404]).toContain((await errOf(send('alice', { channel: C, item: { kind: 'file', path: 'groups/finance/budget.md' } }))).status)
    expect(posted()).toBe(before)
    expect(JSON.stringify(fake.calls)).not.toMatch(/BOB-OWN-ANSWER|CANARY-BOB|CANARY-FIN/)
  })

  test('a channel I am not in, one shared with another organization, or a made-up id: refused', async () => {
    const before = posted()
    for (const ch of [B, X, 'C0NOPE']) expect((await errOf(send('alice', { channel: ch, item: { kind: 'file', path: 'shared/glossary.md' } }))).body.params?.reason).toBe('slack_channel')
    // a DM or a user id is not a channel at all (the body's shape refuses it)
    for (const ch of ['D0BOB', 'U0BOB']) expect((await errOf(send('alice', { channel: ch, item: { kind: 'file', path: 'shared/glossary.md' } }))).status).toBe(400)
    expect(posted()).toBe(before)
  })

  test('the card holds plain text and our own link only (no Slack markup from the title or the answer)', async () => {
    const a = await answer('alice', '<!channel> <@U0BOB> *bold* <https://evil.example|click>')
    const before = fake.of('chat.postMessage').length
    expect((await send('alice', { channel: C, item: { kind: 'answer', ...a } })).status).toBe('sent')
    const c = fake.of('chat.postMessage').slice(before)[0]!
    const blocks = JSON.parse(c.args.blocks!) as { type: string; text?: { type: string }; elements?: { type: string; url?: string }[] }[]
    for (const b of blocks) {
      if (b.text) expect(b.text.type).toBe('plain_text')
      for (const el of b.elements ?? []) { if (el.url) expect(el.url.startsWith('https://team.acme.example/')).toBe(true); else expect(el.type).toBe('plain_text') }
    }
    // the fallback text is escaped (no live <!channel> or <@…>)
    expect(c.args.text).not.toMatch(/<!channel>|<@U0BOB>/)
  })
})
