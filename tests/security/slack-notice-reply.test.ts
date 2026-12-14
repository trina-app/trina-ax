// Notices by Slack DM, the security side (server/src/integrations/slack/notices.ts, notice-delivery.ts; docs/SLACK.md
// "Notices in Slack"): a reply in a notice's DM thread posts only as the notice's own person, linked now (an unlinked
// Slack user, another linked one, someone of another workspace, a forged thread in another DM: refused or not a reply,
// nothing posted); a person who lost access to the chat is refused; the DM's preview is the push's (never a secret, never
// with previews off, nothing of a confidential chat); nobody can make the app DM someone else (the choice is the
// person's own, for their own notices, and only with their own link). Against the fake Slack; no real Slack.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { slackOf } from '../../server/src/integrations/slack/service'
import { sendNoticeDms } from '../../server/src/integrations/slack/notices'
import { startHarness, type Harness } from '../lib/b-harness'
import { nextTs, startFakeSlack, type FakeSlack } from '../lib/fake-slack'
import { waitFor } from '../lib/wait'

setDefaultTimeout(120_000)
let h: Harness
let fake: FakeSlack
let chatId: string
const fakeSay = (d: object) => `@fake ${JSON.stringify(d)}`
const cm = () => 'cm-' + crypto.randomUUID()
const db = () => h.ctx.db
const seal = async (s: string) => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), s, 'slack.token')
const link = (user: string, slackUser: string) => db().query("INSERT INTO slack_links (id, user_id, team_id, enterprise_id, slack_user_id, slack_name, created_at) VALUES (?, ?, 'T0ACME', '', ?, ?, ?)").run(crypto.randomUUID(), user, slackUser, slackUser.toLowerCase(), new Date().toISOString())
const post = (user: string, content: string, mentions: string[] = [], chat = chatId) => h.api(user).call(API.sendPeopleMessage, { params: { id: chat }, body: { content, clientId: cm(), ...(mentions.length ? { mentions } : {}) } })
const people = async (chat = chatId) => (await h.api('alice').call(API.listPeopleMessages, { params: { id: chat }, query: {} })).items
const flush = () => sendNoticeDms(slackOf(h.ctx))
const imEvent = (user: string, text: string, thread: string, channel: string, o: { team?: string; userTeam?: string } = {}) => {
  const ts = nextTs()
  fake.event({ type: 'message', channel_type: 'im', user, text, ts, thread_ts: thread, channel, event_ts: ts, ...(o.userTeam ? { user_team: o.userTeam } : {}) }, o.team ? { team: o.team } : undefined)
  return ts
}
/** the newest notice DM of `user`, sent */
async function sentDm(user: string, chat = chatId) {
  await flush()
  return db().query("SELECT d.* FROM slack_notice_dms d JOIN chat_notices_all n ON n.id = d.notice_id WHERE d.user_id = ? AND d.state = 'sent' AND n.chat_id = ? ORDER BY d.created_at DESC LIMIT 1").get(user, chat) as { id: string; ts: string; channel_id: string; notice_id: string }
}
async function newChat(owner: string, people: string[]) {
  const id = (await h.api(owner).call(API.createChat, { body: {} })).id
  const started = await h.api(owner).call(API.sendMessage, { params: { id }, body: { content: fakeSay({ say: 'kicked off' }), clientMessageId: cm(), attachmentIds: [] } })
  await waitFor(() => (db().query('SELECT status FROM messages WHERE id = ?').get(started.assistantMessage.id) as { status: string }).status === 'done', { timeoutMs: 30_000 })
  const put = (confirmKey?: string) => h.api(owner).call(API.putChatAudience, { params: { id }, body: { subjects: people.map((p) => ({ subjectType: 'user' as const, subjectId: p })), ...(confirmKey ? { confirmKey } : {}) } })
  let r = await put()
  if (r.status === 'confirm') r = await put(r.confirmKey)
  expect(r.status).toBe('saved')
  return id
}

beforeAll(async () => {
  fake = startFakeSlack()
  fake.users = { U0ALICE: { name: 'alice.slack', team_id: 'T0ACME' }, U0BOB: { name: 'bob.slack', team_id: 'T0ACME' }, U0CAROL: { name: 'carol.slack', team_id: 'T0ACME' }, U0MALLORY: { name: 'mallory', team_id: 'T0ACME' } }
  h = await startHarness({ name: 'sec-slack-notice-reply', askUserTimeoutMs: 30_000, stallTimeoutMs: 60_000 })
  slackOf(h.ctx, { base: fake.url, pollMs: 60_000, retryMs: 50, timeoutMs: 2000 })
  fake.scopes = ['app_mentions:read', 'channels:read', 'chat:write', 'groups:read', 'im:history', 'im:write', 'users:read', 'users:read.email']
  await h.api('dana').call(API.saveSlackTokens, { body: { botToken: await seal(fake.botToken), appToken: await seal(fake.appToken), clientId: fake.clientId, clientSecret: await seal(fake.clientSecret) } as never })
  await h.api('dana').call(API.setSlackEnabled, { body: { enabled: true } })
  await fake.connected()
  db().query("UPDATE slack_config SET link_origin = 'https://team.acme.example'").run()
  link('alice', 'U0ALICE'); link('bob', 'U0BOB'); link('carol', 'U0CAROL')
  chatId = await newChat('alice', ['bob', 'carol'])
  await h.api('bob').call(API.updateNotificationPreferences, { body: { delivery: 'slack' } })
  await h.api('carol').call(API.updateNotificationPreferences, { body: { delivery: 'slack' } })
})
afterAll(async () => { await h?.close(); fake?.close() })

describe('a reply in a notice\'s DM thread', () => {
  test('from an unlinked Slack user, another linked person or another workspace: refused, nothing posted', async () => {
    await post('alice', 'ping bob', ['bob'])
    const dm = await sentDm('bob')
    const n = (await people()).length
    const eph = fake.of('chat.postEphemeral').length
    // mallory (no link) and carol (linked to someone else) write in bob's DM thread (as if Slack let them); and bob's own
    // Slack id from another workspace
    imEvent('U0MALLORY', 'MALLORY-WORDS', dm.ts, dm.channel_id)
    imEvent('U0CAROL', 'CAROL-IN-BOB-THREAD', dm.ts, dm.channel_id)
    imEvent('U0BOB', 'OTHER-WORKSPACE', dm.ts, dm.channel_id, { userTeam: 'T0EVIL' })
    await waitFor(() => fake.of('chat.postEphemeral').length >= eph + 3, { timeoutMs: 5000 })
    await Bun.sleep(200)
    expect((await people()).length).toBe(n)
    const texts = JSON.stringify(await people())
    for (const w of ['MALLORY-WORDS', 'CAROL-IN-BOB-THREAD', 'OTHER-WORKSPACE']) expect(texts).not.toContain(w)
    // the refusal says nothing about whose notice it was or what it said
    for (const c of fake.of('chat.postEphemeral').slice(eph)) { expect(c.args.text).not.toContain('Bob'); expect(c.args.text).not.toContain('ping bob') }
    expect((db().query("SELECT COUNT(*) n FROM audit_log WHERE action = 'slack.reply_refused'").get() as { n: number }).n).toBeGreaterThanOrEqual(3)
  })

  test('a notice\'s thread named from another DM is not a reply (the thread is bound to its DM): nothing posted', async () => {
    await post('alice', 'ping bob again', ['bob'])
    const dm = await sentDm('bob')
    const n = (await people()).length
    // carol, in her own DM with the app, names bob's notice as the thread
    imEvent('U0CAROL', 'FORGED-THREAD ' + fakeSay({ say: 'x' }), dm.ts, 'D0CAROL')
    await Bun.sleep(800)
    expect(JSON.stringify(await people())).not.toContain('FORGED-THREAD')
    expect((await people()).length).toBe(n)
  })

  test('bob\'s link gone: refused with a short DM, nothing posted', async () => {
    await post('alice', 'ping bob three', ['bob'])
    const dm = await sentDm('bob')
    const saved = db().query("SELECT * FROM slack_links WHERE user_id = 'bob'").get() as Record<string, string>
    db().query("DELETE FROM slack_links WHERE user_id = 'bob'").run()
    const eph = fake.of('chat.postEphemeral').length
    imEvent('U0BOB', 'AFTER-UNLINK', dm.ts, dm.channel_id)
    await waitFor(() => fake.of('chat.postEphemeral').length > eph, { timeoutMs: 5000 })
    expect(JSON.stringify(await people())).not.toContain('AFTER-UNLINK')
    db().query('INSERT INTO slack_links (id, user_id, team_id, enterprise_id, slack_user_id, slack_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(saved.id!, 'bob', saved.team_id!, saved.enterprise_id!, saved.slack_user_id!, saved.slack_name!, saved.created_at!)
  })

  test('bob taken out of the chat: his reply is refused by the same gate as a send from the app', async () => {
    const other = await newChat('alice', ['bob'])
    await post('alice', 'ping in other', ['bob'], other)
    const dm = await sentDm('bob', other)
    const put = (confirmKey?: string) => h.api('alice').call(API.putChatAudience, { params: { id: other }, body: { subjects: [], ...(confirmKey ? { confirmKey } : {}) } })
    let r = await put()
    if (r.status === 'confirm') r = await put(r.confirmKey)
    const eph = fake.of('chat.postEphemeral').length
    imEvent('U0BOB', 'AFTER-REMOVAL', dm.ts, dm.channel_id)
    await waitFor(() => fake.of('chat.postEphemeral').length > eph, { timeoutMs: 5000 })
    const rows = db().query("SELECT content FROM chat_people_messages WHERE chat_id = ? AND content LIKE '%AFTER-REMOVAL%'").all(other)
    expect(rows.length).toBe(0)
  })

  test('the text is the person\'s own words: plain text, no turn started, no mention of others made from Slack markup', async () => {
    await post('alice', 'ping bob four', ['bob'])
    const dm = await sentDm('bob')
    const turns = (db().query('SELECT COUNT(*) n FROM turns WHERE chat_id = ?').get(chatId) as { n: number }).n
    imEvent('U0BOB', `<@U0CAROL> PLAIN-REPLY ${fakeSay({ say: 'should not run' })}`, dm.ts, dm.channel_id)
    const m = await waitFor(async () => (await people()).find((x) => x.content.includes('PLAIN-REPLY')), { timeoutMs: 5000 })
    expect(m!.author?.id).toBe('bob')
    expect(m!.via).toBe('slack')
    expect(m!.mentions ?? []).toEqual([])
    await Bun.sleep(300)
    expect((db().query('SELECT COUNT(*) n FROM turns WHERE chat_id = ?').get(chatId) as { n: number }).n).toBe(turns)
  })
  test('a reply to a notice about a comment under an answer goes under that same answer (never on the chat, review of #1371)', async () => {
    const answer = (db().query("SELECT id FROM messages WHERE chat_id = ? AND role = 'assistant' ORDER BY created_at LIMIT 1").get(chatId) as { id: string }).id
    await h.api('alice').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'ping bob under the answer', clientId: cm(), mentions: ['bob'], answerId: answer } })
    const dm = await sentDm('bob')
    imEvent('U0BOB', 'UNDER-ANSWER-REPLY', dm.ts, dm.channel_id)
    const m = await waitFor(async () => (await people()).find((x) => x.content.includes('UNDER-ANSWER-REPLY')), { timeoutMs: 5000 })
    expect(m!.answerId).toBe(answer)
  })
})

describe('the DM\'s preview is the push\'s', () => {
  const lastDm = (slackUser: string) => { const c = fake.of('chat.postMessage').filter((x) => x.args.channel === `D${slackUser.slice(1)}`).at(-1)!; return `${c.args.text} ${c.args.blocks}` }
  test('a password or a key in the message never goes to Slack', async () => {
    for (const text of ['wifi password: Tr1na-guest!77', 'here is the key sk-ant-api03-AbCdEfGhIjKlMnOpQrStUv']) {
      await post('alice', text, ['bob'])
      await sentDm('bob')
      const out = lastDm('U0BOB')
      expect(out).not.toContain('Tr1na-guest!77')
      expect(out).not.toContain('sk-ant-api03')
    }
  })
  test('previews off: who and where only', async () => {
    await h.api('bob').call(API.updateNotificationPreferences, { body: { messagePreview: false } })
    await post('alice', 'PREVIEW-OFF-WORDS', ['bob'])
    await sentDm('bob')
    expect(lastDm('U0BOB')).not.toContain('PREVIEW-OFF-WORDS')
    await h.api('bob').call(API.updateNotificationPreferences, { body: { messagePreview: true } })
  })
  test('a chat that became confidential before its DM went: only "you have a notice", no title, no words', async () => {
    db().query("UPDATE chats SET title = 'SECRET-TITLE' WHERE id = ?").run(chatId)
    await post('alice', 'CONFIDENTIAL-BODY', ['bob'])
    // (a confidential chat takes no new people message at all: the server refuses it)
    db().query('INSERT OR IGNORE INTO safe_ops_chats (chat_id) VALUES (?)').run(chatId)
    await sentDm('bob')
    const out = lastDm('U0BOB')
    expect(out).not.toContain('CONFIDENTIAL-BODY')
    expect(out).not.toContain('SECRET-TITLE')
    db().query('DELETE FROM safe_ops_chats WHERE chat_id = ?').run(chatId)
  })
})

describe('nobody can make the app DM someone else', () => {
  test('the choice is my own: no field names another person; alice choosing Slack changes nothing for erin', async () => {
    // erin has no link: her notices stay in Trina whatever anyone saves
    const before = fake.of('conversations.open').length
    await h.api('alice').call(API.updateNotificationPreferences, { body: { delivery: 'slack', userId: 'erin' } as never }).catch(() => {})
    expect((await h.api('erin').call(API.getNotificationPreferences)).delivery).toBeUndefined()
    expect((db().query("SELECT COUNT(*) n FROM slack_notice_dms WHERE user_id = 'erin'").get() as { n: number }).n).toBe(0)
    await flush()
    expect(fake.of('conversations.open').slice(before).every((c) => c.args.users !== 'U0ERIN')).toBe(true)
  })
  test('a DM goes only to the Slack account linked to the notice\'s own person, and only for their own notice', async () => {
    const opens = fake.of('conversations.open').length
    // (carol read what came before: this is a new unread run, so its own DM; within one run the DMs merge)
    for (const t of ['chat_message_notices', 'chat_people_notices']) db().query(`UPDATE ${t} SET read_at = ? WHERE user_id = 'carol' AND read_at IS NULL`).run(new Date().toISOString())
    await post('alice', 'ping carol', ['carol'])
    await flush()
    const opened = fake.of('conversations.open').slice(opens).map((c) => c.args.users)
    // carol's own DM opened; anything else opened is the own DM of another person who chose Slack (bob's own notices),
    // never alice's (who wrote it, Trina for her) or anyone unlinked
    expect(opened).toContain('U0CAROL')
    for (const u of opened) expect(['U0CAROL', 'U0BOB']).toContain(u!)
    // every notice row is the person's own, every DM to their own link
    const rows = db().query("SELECT d.user_id, d.channel_id, n.user_id AS owner FROM slack_notice_dms d JOIN chat_notices_all n ON n.id = d.notice_id WHERE d.state = 'sent'").all() as { user_id: string; channel_id: string; owner: string }[]
    const linkOf: Record<string, string> = { bob: 'D0BOB', carol: 'D0CAROL' }
    for (const r of rows) { expect(r.user_id).toBe(r.owner); expect(r.channel_id).toBe(linkOf[r.user_id]!) }
    // and never into a channel
    expect(fake.of('chat.postMessage').every((c) => c.args.channel?.startsWith('D'))).toBe(true)
  })
})
