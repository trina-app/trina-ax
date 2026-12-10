// "슬랙에 보내기" (docs/SLACK.md "Send to Slack", docs/decisions/20261210-slack-notices-and-send-cards.md;
// server/src/integrations/slack/send.ts) against the fake Slack (tests/lib/fake-slack.ts): the channels offered (mine AND
// the app's, never Slack Connect), the card (who sent it, the title, an excerpt, "Open in Trina" to the item's own
// address in Trina, plain text only), the press sends (my own file or an answer that read another Slack channel goes at
// once, no warning: docs/decisions/20261210-answer-share-just-sends.md), a confidential chat refused, a file I cannot open refused, and nothing about access in Trina changed. No real Slack is contacted.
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
const ORIGIN = 'https://team.acme.example'
const C = 'C0GENERAL', R = 'C0RANDOM', N = 'C0NOBOT', X = 'C0SHARED'
const fakeSay = (d: object) => `@fake ${JSON.stringify(d)}`
const cm = () => 'cm-' + crypto.randomUUID()
const db = () => h.ctx.db
const seal = async (s: string) => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), s, 'slack.token')
const link = (user: string, slackUser: string) => db().query("INSERT INTO slack_links (id, user_id, team_id, enterprise_id, slack_user_id, slack_name, created_at) VALUES (?, ?, 'T0ACME', '', ?, ?, ?)").run(crypto.randomUUID(), user, slackUser, slackUser.toLowerCase(), new Date().toISOString())
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const send = (user: string, body: Record<string, unknown>) => h.api(user).call(API.sendToSlack, { body: body as never })
const cards = () => fake.of('chat.postMessage').filter((c) => !c.args.channel?.startsWith('D'))
async function answer(user: string, say: string): Promise<{ chatId: string; messageId: string }> {
  const chatId = (await h.api(user).call(API.createChat, { body: {} })).id
  const started = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content: fakeSay({ say }), clientMessageId: cm(), attachmentIds: [] } })
  await waitFor(() => (db().query('SELECT status FROM messages WHERE id = ?').get(started.assistantMessage.id) as { status: string }).status === 'done', { timeoutMs: 30_000 })
  return { chatId, messageId: started.assistantMessage.id }
}

beforeAll(async () => {
  fake = startFakeSlack()
  fake.users = { U0ALICE: { name: 'alice.slack', team_id: 'T0ACME' }, U0BOB: { name: 'bob.slack', team_id: 'T0ACME' }, U0GUEST: { name: 'outsider', team_id: 'T0ACME' } }
  fake.channels = {
    [C]: { name: 'general', members: ['U0BOT', 'U0ALICE', 'U0BOB', 'U0GUEST'], messages: [] },
    [R]: { name: 'random', members: ['U0BOT', 'U0ALICE'], messages: [] },
    // alice is here, the app was never invited
    [N]: { name: 'no-bot', members: ['U0ALICE'], messages: [] },
    // shared with another organization (Slack Connect)
    [X]: { name: 'partner', members: ['U0BOT', 'U0ALICE'], messages: [] },
  }
  fake.sharedChannels.add(X)
  h = await startHarness({ name: 'c-slack-send', askUserTimeoutMs: 30_000, stallTimeoutMs: 60_000 })
  slackOf(h.ctx, { base: fake.url, pollMs: 60_000, retryMs: 50, timeoutMs: 2000 })
  fake.scopes = ['app_mentions:read', 'channels:read', 'chat:write', 'groups:read', 'im:history', 'im:write', 'users:read', 'users:read.email', 'channels:history', 'groups:history']
  await h.api('dana').call(API.saveSlackTokens, { body: { botToken: await seal(fake.botToken), appToken: await seal(fake.appToken), clientId: fake.clientId, clientSecret: await seal(fake.clientSecret) } as never })
  await h.api('dana').call(API.setSlackEnabled, { body: { enabled: true } })
  await fake.connected()
  db().query('UPDATE slack_config SET link_origin = ?').run(ORIGIN)
  link('alice', 'U0ALICE'); link('bob', 'U0BOB')
})
afterAll(async () => { await h?.close(); fake?.close() })

describe('the channels', () => {
  test('only channels alice and the app are both in, never one shared with another organization', async () => {
    const r = await h.api('alice').call(API.slackChannels)
    expect(r.items.map((c) => c.id).sort()).toEqual([C, R].sort())
    expect(r.items.find((c) => c.id === C)!.name).toBe('general')
  })
  test('without a link: no channels, and sending is 409 slack_not_linked', async () => {
    expect((await h.api('carol').call(API.slackChannels)).items).toEqual([])
    const e = await errOf(send('carol', { channel: C, item: { kind: 'file', path: 'shared/glossary.md' } }))
    expect(e.status).toBe(409)
    expect(e.body.params?.reason).toBe('slack_not_linked')
  })
  test('a channel not offered (the app not in it, Slack Connect, made up) is refused and nothing is posted', async () => {
    const before = cards().length
    for (const ch of [N, X, 'C0MADEUP']) {
      const e = await errOf(send('alice', { channel: ch, item: { kind: 'file', path: 'shared/glossary.md' } }))
      expect(e.body.params?.reason).toBe('slack_channel')
    }
    expect(cards().length).toBe(before)
  })
})

describe('a file', () => {
  test('a team-wide file goes at once: who, the name, and the file\'s own link in Trina; nothing about access changes', async () => {
    const grants = (db().query('SELECT COUNT(*) n FROM file_share_grants').get() as { n: number } | null)?.n ?? 0
    const before = cards().length
    expect(await send('alice', { channel: C, item: { kind: 'file', path: 'shared/glossary.md' } })).toEqual({ status: 'sent' })
    const posted = cards().slice(before)
    expect(posted.length).toBe(1)
    expect(posted[0]!.args.channel).toBe(C)
    const blocks = JSON.stringify(JSON.parse(posted[0]!.args.blocks!))
    expect(blocks).toContain('Alice Kim')
    expect(blocks).toContain('glossary.md')
    expect(blocks).toMatch(new RegExp(`${ORIGIN.replace(/\./g, '\\.')}/f/[A-Za-z0-9_-]+`))
    expect(blocks).not.toContain('"type":"mrkdwn"')
    // no picture without files:write (and a text file has none)
    expect(fake.of('files.getUploadURLExternal').length).toBe(0)
    expect((db().query('SELECT COUNT(*) n FROM file_share_grants').get() as { n: number } | null)?.n ?? 0).toBe(grants)
    const audit = db().query("SELECT actor_id, detail FROM audit_log WHERE action = 'slack.posted' ORDER BY id DESC LIMIT 1").get() as { actor_id: string; detail: string }
    expect(audit.actor_id).toBe('alice')
    expect(JSON.parse(audit.detail)).toMatchObject({ channel: C, kind: 'file' })
  })

  test('my own file: sent on the press, no warning; an older app\'s key is ignored', async () => {
    const before = cards().length
    expect(await send('alice', { channel: C, item: { kind: 'file', path: 'users/alice/todo.md' } })).toEqual({ status: 'sent' })
    expect(await send('alice', { channel: C, item: { kind: 'file', path: 'users/alice/todo.md' }, confirmKey: 'x'.repeat(43) })).toEqual({ status: 'sent' })
    expect(cards().length).toBe(before + 2)
    const audit = db().query("SELECT detail FROM audit_log WHERE action = 'slack.posted' ORDER BY id DESC LIMIT 1").get() as { detail: string }
    expect(JSON.parse(audit.detail)).toEqual({ channel: C, kind: 'file' })
  })

  test('a file I cannot open is refused like a missing one; nothing posted', async () => {
    const before = cards().length
    const e = await errOf(send('alice', { channel: C, item: { kind: 'file', path: 'users/bob/notes.md' } }))
    expect([403, 404]).toContain(e.status)
    expect(cards().length).toBe(before)
    expect(JSON.stringify(fake.calls.slice(-5))).not.toContain('CANARY-BOB')
  })
})

describe('an answer', () => {
  test('an answer that used only team-wide things goes at once, with the chat\'s title and an excerpt', async () => {
    const a = await answer('alice', 'SEND-EXCERPT the launch is on Friday')
    const before = cards().length
    expect(await send('alice', { channel: C, item: { kind: 'answer', ...a } })).toEqual({ status: 'sent' })
    const blocks = JSON.stringify(JSON.parse(cards().slice(before)[0]!.args.blocks!))
    expect(blocks).toContain('SEND-EXCERPT')
    expect(blocks).toContain(`${ORIGIN}/c/${a.chatId}/m/${a.messageId}`)
  })

  test('an answer that read another Slack channel: sent on the press', async () => {
    const a = await answer('alice', 'from random')
    addSources(db(), a.chatId, [{ type: 'slack', id: R, userId: 'alice', kind: 'channel', name: 'random' }])
    const before = cards().length
    expect(await send('alice', { channel: C, item: { kind: 'answer', ...a } })).toEqual({ status: 'sent' })
    expect(cards().length).toBe(before + 1)
  })

  test('an answer that read a room with an old answer hidden from someone: sent on the press (no slack_hidden any more)', async () => {
    const a = await answer('alice', 'from a room')
    db().query('UPDATE chats SET rooms_seen = 1 WHERE id = ?').run(a.chatId)
    db().exec('PRAGMA foreign_keys = OFF')
    const room = crypto.randomUUID()
    try { db().query("INSERT INTO room_hidden_answers (room_id, user_id, message_id, see_seq) VALUES (?, 'bob', ?, 1)").run(room, crypto.randomUUID()) } finally { db().exec('PRAGMA foreign_keys = ON') }
    try {
      const before = cards().length
      expect(await send('alice', { channel: C, item: { kind: 'answer', ...a } })).toEqual({ status: 'sent' })
      expect(cards().length).toBe(before + 1)
    } finally { db().query('DELETE FROM room_hidden_answers WHERE room_id = ?').run(room) }
  })

  test('a confidential chat is refused, with or without a key; nothing posted', async () => {
    const a = await answer('alice', 'CONFIDENTIAL-WORDS')
    db().query('INSERT INTO safe_ops_chats (chat_id) VALUES (?)').run(a.chatId)
    const before = cards().length
    const e = await errOf(send('alice', { channel: C, item: { kind: 'answer', ...a } }))
    expect(e.body.params?.reason).toBe('slack_confidential')
    expect(cards().length).toBe(before)
    expect(JSON.stringify(fake.calls)).not.toContain('CONFIDENTIAL-WORDS')
  })

  test('someone else\'s chat I cannot see: not found, nothing posted', async () => {
    const a = await answer('erin', 'ERIN-PRIVATE')
    link('erin', 'U0ERIN')
    const before = cards().length
    const e = await errOf(send('bob', { channel: C, item: { kind: 'answer', ...a } }))
    expect([403, 404]).toContain(e.status)
    expect(cards().length).toBe(before)
  })
})

describe('review fixes: the picker\'s list is kept a moment, and each person has a limit', () => {
  const lists = () => fake.of('users.conversations').length
  const clearLimits = () => db().query("DELETE FROM login_attempts WHERE key LIKE 'app-code:slack-%'").run()

  test('the channel list asked twice in a row asks Slack once; a send still asks Slack now', async () => {
    clearLimits()
    await h.api('bob').call(API.slackChannels)
    const n = lists()
    const again = await h.api('bob').call(API.slackChannels)
    expect(lists()).toBe(n)
    expect(again.items.map((c) => c.id)).toEqual([C])
    // removed from the channel meanwhile: the send asks Slack and refuses, whatever the picker kept
    fake.channels[C]!.members = fake.channels[C]!.members.filter((m) => m !== 'U0BOB')
    try {
      const e = await errOf(send('bob', { channel: C, item: { kind: 'file', path: 'shared/glossary.md' } }))
      expect(e.body.params?.reason).toBe('slack_channel')
      expect(lists()).toBeGreaterThan(n)
    } finally { fake.channels[C]!.members.push('U0BOB') }
  })

  test('past the per-person limit (15 minutes): 429 for that person only, nothing asked of Slack', async () => {
    clearLimits()
    const { SLACK_LISTS_PER_WINDOW, SLACK_SENDS_PER_WINDOW } = await import('../../server/src/routes/slack')
    const fill = (kind: string, user: string, n: number) => { const q = db().query('INSERT INTO login_attempts (key, at) VALUES (?, ?)'); for (let i = 0; i < n; i++) q.run(`app-code:slack-${kind}:${user}`, Date.now()) }
    fill('channels', 'bob', SLACK_LISTS_PER_WINDOW)
    fill('send', 'bob', SLACK_SENDS_PER_WINDOW)
    const calls = fake.calls.length
    const e1 = await errOf(h.api('bob').call(API.slackChannels))
    expect(e1.status).toBe(429)
    const e2 = await errOf(send('bob', { channel: C, item: { kind: 'file', path: 'shared/glossary.md' } }))
    expect(e2.status).toBe(429)
    expect(fake.calls.length).toBe(calls)
    // alice is not held back by bob's
    expect((await h.api('alice').call(API.slackChannels)).items.length).toBeGreaterThan(0)
    clearLimits()
  })

  test('the limits are counted per request (a burst of picker opens is held by the 60th)', async () => {
    clearLimits()
    const { SLACK_LISTS_PER_WINDOW } = await import('../../server/src/routes/slack')
    for (let i = 0; i < SLACK_LISTS_PER_WINDOW; i++) await h.api('bob').call(API.slackChannels)
    expect((await errOf(h.api('bob').call(API.slackChannels))).status).toBe(429)
    clearLimits()
  })
})
