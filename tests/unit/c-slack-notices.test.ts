// Notices by Slack DM (docs/SLACK.md "Notices in Slack", docs/decisions/20261210-slack-notices-and-send-cards.md;
// server/src/integrations/slack/notices.ts, notice-delivery.ts) against the fake Slack (tests/lib/fake-slack.ts): the
// "알림 받을 곳" choice only for someone with a linked Slack account (refused otherwise), one place only (a Slack-held
// notice neither counts nor pushes in Trina, and comes back when the DM cannot go or the link ends), the DM itself
// (who, where, the push's preview line, "Open in Trina", only in the person's own DM, never a channel), a reply in its
// thread posted as a people message of that person ("from Slack", quoting what it answered), and a room's notice.
// No real Slack is contacted.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError } from '@mycel/shared/api'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { slackOf } from '../../server/src/integrations/slack/service'
import { sendNoticeDms } from '../../server/src/integrations/slack/notices'
import { unreadOf } from '../../server/src/chat/message-notices'
import { roomsOf } from '../../server/src/rooms/service'
import { startHarness, type Harness } from '../lib/b-harness'
import { nextTs, startFakeSlack, type FakeSlack } from '../lib/fake-slack'
import { waitFor } from '../lib/wait'

setDefaultTimeout(120_000)
let h: Harness
let fake: FakeSlack
let chatId: string
const ORIGIN = 'https://team.acme.example'
const fakeSay = (d: object) => `@fake ${JSON.stringify(d)}`
const cm = () => 'cm-' + crypto.randomUUID()
const db = () => h.ctx.db
const seal = async (s: string) => sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), s, 'slack.token')
const link = (user: string, slackUser: string) => db().query("INSERT INTO slack_links (id, user_id, team_id, enterprise_id, slack_user_id, slack_name, created_at) VALUES (?, ?, 'T0ACME', '', ?, ?, ?)").run(crypto.randomUUID(), user, slackUser, slackUser.toLowerCase(), new Date().toISOString())
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const post = (user: string, content: string, mentions: string[] = []) => h.api(user).call(API.sendPeopleMessage, { params: { id: chatId }, body: { content, clientId: cm(), ...(mentions.length ? { mentions } : {}) } })
const prefs = (user: string) => h.api(user).call(API.getNotificationPreferences)
const setPrefs = (user: string, body: Record<string, unknown>) => h.api(user).call(API.updateNotificationPreferences, { body })
const dmsTo = (slackUser: string) => fake.of('chat.postMessage').filter((c) => c.args.channel === `D${slackUser.slice(1)}`)
const rowsOf = (user: string) => db().query('SELECT * FROM slack_notice_dms WHERE user_id = ? ORDER BY created_at').all(user) as { id: string; state: string; notice_id: string; source: string; ts: string | null; channel_id: string | null }[]
const held = (id: string) => (db().query('SELECT suppressed, quiet FROM chat_notices_all WHERE id = ?').get(id) as { suppressed: number; quiet: number })
const reply = (user: string, text: string, thread: string, channel = `D${user.slice(1)}`) => { const ts = nextTs(); fake.event({ type: 'message', channel_type: 'im', user, text, ts, thread_ts: thread, channel, event_ts: ts }); return ts }
const flush = async () => { await sendNoticeDms(slackOf(h.ctx)) }

beforeAll(async () => {
  fake = startFakeSlack()
  fake.users = { U0ALICE: { name: 'alice.slack', team_id: 'T0ACME' }, U0BOB: { name: 'bob.slack', team_id: 'T0ACME' }, U0MALLORY: { name: 'mallory', team_id: 'T0ACME' } }
  fake.channels = { C0GENERAL: { name: 'general', members: ['U0BOT', 'U0ALICE', 'U0BOB'], messages: [] } }
  h = await startHarness({ name: 'c-slack-notices', askUserTimeoutMs: 30_000, stallTimeoutMs: 60_000 })
  // the connector's own tick is slow here: the tests send what waits themselves (flush)
  slackOf(h.ctx, { base: fake.url, pollMs: 60_000, retryMs: 50, timeoutMs: 2000 })
  fake.scopes = ['app_mentions:read', 'channels:read', 'chat:write', 'groups:read', 'im:history', 'im:write', 'users:read', 'users:read.email', 'channels:history', 'groups:history']
  expect((await h.api('dana').call(API.saveSlackTokens, { body: { botToken: await seal(fake.botToken), appToken: await seal(fake.appToken), clientId: fake.clientId, clientSecret: await seal(fake.clientSecret) } as never }))).toBeTruthy()
  await h.api('dana').call(API.setSlackEnabled, { body: { enabled: true } })
  await fake.connected()
  db().query('UPDATE slack_config SET link_origin = ?').run(ORIGIN)
  link('alice', 'U0ALICE'); link('bob', 'U0BOB')
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  const started = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: 'kickoff\n' + fakeSay({ say: 'kicked off' }), clientMessageId: cm(), attachmentIds: [] } })
  await waitFor(() => (db().query('SELECT status FROM messages WHERE id = ?').get(started.assistantMessage.id) as { status: string }).status === 'done', { timeoutMs: 30_000 })
  const put = (confirmKey?: string) => h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects: [{ subjectType: 'user', subjectId: 'bob' }, { subjectType: 'user', subjectId: 'carol' }], ...(confirmKey ? { confirmKey } : {}) } })
  let r = await put()
  if (r.status === 'confirm') r = await put(r.confirmKey)
  expect(r.status).toBe('saved')
})
afterAll(async () => { await h?.close(); fake?.close() })

describe('알림 받을 곳: only with a linked Slack account', () => {
  test('carol (no link) is not offered the choice and cannot pick Slack; bob (linked) gets Trina by default', async () => {
    expect((await prefs('carol')).delivery).toBeUndefined()
    const e = await errOf(setPrefs('carol', { delivery: 'slack' }))
    expect(e.status).toBe(409)
    expect(e.body.params?.reason).toBe('slack_not_linked')
    expect((await prefs('bob')).delivery).toBe('trina')
    expect((await setPrefs('bob', { delivery: 'slack' })).delivery).toBe('slack')
    // the rooms list tells bob's windows not to ring (one place only)
    expect(roomsOf(h.ctx).alerts('bob').slackDelivery).toBe(true)
  })
})

describe('a notice by Slack DM', () => {
  let noticeTs = ''
  test('a mention of bob: held in Trina (no count, no push), one DM to bob only, with who, where, the line and the link', async () => {
    const before = fake.of('chat.postMessage').length
    const m = await post('alice', 'Bob, can you check the SLACKDM-LINE poster?', ['bob'])
    const row = await waitFor(() => rowsOf('bob').find((r) => r.state === 'pending'), { timeoutMs: 5000 })
    expect(held(row!.notice_id)).toEqual({ suppressed: 1, quiet: 0 })
    expect(unreadOf(db(), 'bob', chatId).n).toBe(0)
    await flush()
    const sent = rowsOf('bob').find((r) => r.id === row!.id)!
    expect(sent.state).toBe('sent')
    expect(sent.channel_id).toBe('D0BOB')
    const dms = fake.of('chat.postMessage').slice(before)
    // one message, to bob's DM with the app, never to a channel
    expect(dms.length).toBe(1)
    expect(dms[0]!.args.channel).toBe('D0BOB')
    expect(fake.of('conversations.open').at(-1)!.args.users).toBe('U0BOB')
    const blocks = JSON.stringify(JSON.parse(dms[0]!.args.blocks!))
    expect(blocks).toContain('Alice Kim')
    expect(blocks).toContain('SLACKDM-LINE')
    expect(blocks).toContain(`${ORIGIN}/c/${chatId}/m/${m.id}`)
    // the words people wrote are plain text, never Slack markup
    expect(blocks).not.toContain('"type":"mrkdwn"')
    noticeTs = sent.ts!
    // alice, who wrote it, gets nothing; carol (no link) keeps her notices in Trina
    expect(dmsTo('U0ALICE').length).toBe(0)
  })

  test('a reply in the DM thread is posted in the chat as bob\'s people message, from Slack, quoting the notice', async () => {
    const ts = reply('U0BOB', 'On it, SLACK-REPLY-WORDS', noticeTs)
    const msg = await waitFor(async () => (await h.api('alice').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })).items.find((x) => x.content.includes('SLACK-REPLY-WORDS')), { timeoutMs: 5000 })
    expect(msg!.author?.id).toBe('bob')
    expect(msg!.via).toBe('slack')
    expect(msg!.replyTo).toBeTruthy()
    // bob is told it went (to him only)
    await waitFor(() => fake.of('chat.postEphemeral').some((c) => c.args.user === 'U0BOB' && c.args.thread_ts === noticeTs), { timeoutMs: 5000 })
    // the same event again (Slack retries): once
    fake.event({ type: 'message', channel_type: 'im', user: 'U0BOB', text: 'On it, SLACK-REPLY-WORDS', ts, thread_ts: noticeTs, channel: 'D0BOB', event_ts: ts })
    await Bun.sleep(300)
    const all = (await h.api('alice').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })).items.filter((x) => x.content.includes('SLACK-REPLY-WORDS'))
    expect(all.length).toBe(1)
  })

  test('a DM that cannot go gives the notice back to Trina (it counts and rings there)', async () => {
    fake.failNext['chat.postMessage'] = { error: 'channel_not_found' }
    await post('alice', 'second ping', ['bob'])
    const row = await waitFor(() => rowsOf('bob').find((r) => r.state === 'pending'), { timeoutMs: 5000 })
    await flush()
    expect(rowsOf('bob').find((r) => r.id === row!.id)!.state).toBe('failed')
    expect(held(row!.notice_id).suppressed).toBe(0)
    expect(unreadOf(db(), 'bob', chatId).n).toBeGreaterThan(0)
  })

  test('the link gone: what waits goes back to Trina, and Settings says it fell back', async () => {
    await post('alice', 'third ping', ['bob'])
    const row = await waitFor(() => rowsOf('bob').find((r) => r.state === 'pending'), { timeoutMs: 5000 })
    const saved = db().query("SELECT * FROM slack_links WHERE user_id = 'bob'").get() as Record<string, unknown>
    db().query("DELETE FROM slack_links WHERE user_id = 'bob'").run()
    const before = dmsTo('U0BOB').length
    await flush()
    expect(rowsOf('bob').find((r) => r.id === row!.id)!.state).toBe('skipped')
    expect(held(row!.notice_id).suppressed).toBe(0)
    expect(dmsTo('U0BOB').length).toBe(before)
    const p = await prefs('bob')
    expect(p.delivery).toBe('slack')
    expect(p.deliveryFellBack).toBe(true)
    // a new notice now stays in Trina (no Slack row)
    const n = rowsOf('bob').length
    await post('alice', 'fourth ping', ['bob'])
    await Bun.sleep(200)
    expect(rowsOf('bob').length).toBe(n)
    db().query('INSERT INTO slack_links (id, user_id, team_id, enterprise_id, slack_user_id, slack_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(saved.id as string, 'bob', saved.team_id as string, saved.enterprise_id as string, saved.slack_user_id as string, saved.slack_name as string, saved.created_at as string)
  })

  test('read in Trina before the DM went: nothing is sent', async () => {
    await post('alice', 'fifth ping', ['bob'])
    const row = await waitFor(() => rowsOf('bob').find((r) => r.state === 'pending'), { timeoutMs: 5000 })
    db().query('UPDATE chat_people_notices SET read_at = ? WHERE id = ?').run(new Date().toISOString(), row!.notice_id)
    const before = dmsTo('U0BOB').length
    await flush()
    expect(rowsOf('bob').find((r) => r.id === row!.id)!.state).toBe('skipped')
    expect(dmsTo('U0BOB').length).toBe(before)
  })

  test('back to Trina: notices ring there again, nothing goes to Slack', async () => {
    await setPrefs('bob', { delivery: 'trina' })
    const n = rowsOf('bob').length
    await post('alice', 'sixth ping', ['bob'])
    await Bun.sleep(200)
    expect(rowsOf('bob').length).toBe(n)
    await setPrefs('bob', { delivery: 'slack' })
  })
})

describe('a room notice by Slack DM', () => {
  test('a DM in Trina to bob: held, sent as a DM with the room\'s link; a reply in its thread is answered "reply in Trina"', async () => {
    const room = await h.api('alice').call(API.createRoom, { body: { kind: 'dm', userId: 'bob' } })
    const before = dmsTo('U0BOB').length
    await h.api('alice').call(API.sendRoomMessage, { params: { id: room.id }, body: { body: 'ROOM-DM-WORDS hello', clientMessageId: cm() } as never })
    const row = await waitFor(() => rowsOf('bob').find((r) => r.state === 'pending' && r.source === 'room'), { timeoutMs: 5000 })
    expect((db().query('SELECT quiet, silent FROM room_notices WHERE id = ?').get(row!.notice_id) as { quiet: number; silent: number })).toEqual({ quiet: 1, silent: 1 })
    await flush()
    const dms = dmsTo('U0BOB').slice(before)
    expect(dms.length).toBe(1)
    const blocks = JSON.stringify(JSON.parse(dms[0]!.args.blocks!))
    expect(blocks).toContain('ROOM-DM-WORDS')
    expect(blocks).toContain(`${ORIGIN}/rooms/${room.id}`)
    const sent = rowsOf('bob').find((r) => r.id === row!.id)!
    const eph = fake.of('chat.postEphemeral').length
    reply('U0BOB', 'thanks', sent.ts!)
    await waitFor(() => fake.of('chat.postEphemeral').length > eph, { timeoutMs: 5000 })
    // nothing was posted into the room from Slack
    expect((db().query("SELECT COUNT(*) n FROM room_messages WHERE room_id = ? AND body LIKE '%thanks%'").get(room.id) as { n: number }).n).toBe(0)
  })
})

describe('review fixes: one DM per unread run, a failing notice never stops the others, old rows go', () => {
  // (the server's per-second request limit answers 429 to a fast burst: wait as it says)
  const postOk = async (user: string, content: string, mentions: string[] = []): Promise<void> => {
    for (let i = 0; ; i++) {
      try { await post(user, content, mentions); return } catch (e) { if ((e as ApiError).status !== 429 || i > 20) throw e; await Bun.sleep(((e as ApiError).body.retryAfter ?? 1) * 1000) }
    }
  }
  const readAll = (user: string) => { for (const t of ['chat_message_notices', 'chat_people_notices']) db().query(`UPDATE ${t} SET read_at = ? WHERE user_id = ? AND read_at IS NULL`).run(new Date().toISOString(), user) }
  const ofChat = (user: string) => db().query("SELECT d.* FROM slack_notice_dms d WHERE d.user_id = ? AND d.place = ? ORDER BY d.created_at, d.id").all(user, chatId) as { id: string; state: string; notice_id: string }[]

  test('a chatty chat is one DM: the rest of the run merges into it, and comes back to Trina with it when it cannot go', async () => {
    readAll('bob')
    const before = ofChat('bob').length, dms = dmsTo('U0BOB').length
    for (let i = 0; i < 5; i++) await postOk('alice', `burst ${i}`, ['bob'])
    const run = ofChat('bob').slice(before)
    expect(run.map((r) => r.state)).toEqual(['pending', 'merged', 'merged', 'merged', 'merged'])
    await flush()
    expect(dmsTo('U0BOB').length).toBe(dms + 1)
    // every notice of the run is held in Trina (one place only)
    for (const r of run) expect(held(r.notice_id).suppressed).toBe(1)
    // a new run (bob read the chat) is a DM of its own
    readAll('bob')
    await postOk('alice', 'after reading', ['bob'])
    expect(ofChat('bob').at(-1)!.state).toBe('pending')
    // Slack refuses it, with two more merged into it: all three ring in Trina again
    await postOk('alice', 'merged a', ['bob']); await postOk('alice', 'merged b', ['bob'])
    const second = ofChat('bob').slice(before + 5)
    expect(second.map((r) => r.state)).toEqual(['pending', 'merged', 'merged'])
    fake.failNext['chat.postMessage'] = { error: 'channel_not_found' }
    try { await flush() } finally { delete fake.failNext['chat.postMessage'] }
    for (const r of second) {
      expect(ofChat('bob').find((x) => x.id === r.id)!.state).toBe('failed')
      expect(held(r.notice_id).suppressed).toBe(0)
    }
  })

  test('a run\'s DM whose own notice no longer holds hands over to the next unread notice of the run', async () => {
    readAll('bob')
    const before = ofChat('bob').length
    await postOk('alice', 'first', ['bob']); await postOk('alice', 'second', ['bob']); await postOk('alice', 'third', ['bob'])
    const run = ofChat('bob').slice(before)
    // the first and second read (say, opened from the push of another device): the third goes
    for (const r of run.slice(0, 2)) for (const t of ['chat_message_notices', 'chat_people_notices']) db().query(`UPDATE ${t} SET read_at = ? WHERE id = ?`).run(new Date().toISOString(), r.notice_id)
    await flush()
    expect(ofChat('bob').find((x) => x.id === run[0]!.id)!.state).toBe('skipped')
    expect(ofChat('bob').find((x) => x.id === run[1]!.id)!.state).toBe('skipped')
    expect(ofChat('bob').find((x) => x.id === run[2]!.id)!.state).toBe('pending')
    await flush()
    expect(ofChat('bob').find((x) => x.id === run[2]!.id)!.state).toBe('sent')
  })

  test('one notice that throws does not stop the others; it is tried again, then given back to Trina', async () => {
    readAll('bob'); readAll('alice')
    await setPrefs('alice', { delivery: 'slack' })
    try {
      // (alice writes first: writing in a chat reads one's own notices there)
      await postOk('alice', 'to bob', ['bob'])
      await postOk('bob', 'to alice', ['alice'])
      const a = rowsOf('alice').at(-1)!, b = ofChat('bob').at(-1)!
      expect([a.state, b.state]).toEqual(['pending', 'pending'])
      const s = slackOf(h.ctx) as unknown as { person: (u: string) => unknown }
      const person = s.person
      s.person = function (this: unknown, u: string) { if (u === 'bob') throw new Error('boom'); return person.call(this, u) }
      const toAlice = dmsTo('U0ALICE').length
      try {
        for (let i = 0; i < 3; i++) { db().query('UPDATE slack_notice_dms SET not_before = NULL WHERE id = ?').run(b.id); await flush() }
      } finally { s.person = person }
      // alice's went whatever bob's did
      expect(dmsTo('U0ALICE').length).toBe(toAlice + 1)
      expect(rowsOf('alice').find((x) => x.id === a.id)!.state).toBe('sent')
      // bob's: three tries, then back to Trina
      expect(ofChat('bob').find((x) => x.id === b.id)!.state).toBe('failed')
      // (bob wrote after it, which read it in Trina; else it rings there again)
      const n = db().query('SELECT suppressed, read_at FROM chat_notices_all WHERE id = ?').get(b.notice_id) as { suppressed: number; read_at: string | null }
      expect(n.read_at !== null || n.suppressed === 0).toBe(true)
    } finally { await setPrefs('alice', { delivery: 'trina' }) }
  })

  test('the tick sends notice DMs last and on their own: one that throws neither ends the tick nor keeps it busy', async () => {
    readAll('bob')
    await postOk('alice', 'tick', ['bob'])
    const s = slackOf(h.ctx) as unknown as { person: (u: string) => unknown; tick(): Promise<void>; delivering: boolean }
    const person = s.person
    s.person = () => { throw new Error('boom') }
    try { await s.tick() } finally { s.person = person }
    expect(s.delivering).toBe(false)
    // the order in the tick: the asked-for answers first, the notices after them, each in its own try
    const src = await Bun.file(new URL('../../server/src/integrations/slack/service.ts', import.meta.url)).text()
    const tick = src.slice(src.indexOf('private async tick()'), src.indexOf('private emailNotices()'))
    expect(tick.indexOf('sendNoticeDms')).toBeGreaterThan(tick.indexOf('this.deliver(r)'))
    expect(tick).toMatch(/try \{ if \(!this\.closed\) await sendNoticeDms\(this\) \} catch/)
  })

  test('the sweep: rows done with go after the requests\' 7 days; waiting ones and recent ones stay', async () => {
    const old = new Date(Date.now() - 8 * 86_400_000).toISOString(), recent = new Date().toISOString()
    const ids: Record<string, string> = {}
    for (const state of ['sent', 'skipped', 'failed', 'merged', 'pending']) {
      for (const [tag, at] of [['old', old], ['new', recent]] as const) {
        const id = crypto.randomUUID()
        ids[`${state}-${tag}`] = id
        db().query('INSERT INTO slack_notice_dms (id, user_id, source, notice_id, place, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'bob', 'chat', `sweep-${id}`, 'sweep-place', state, at)
      }
    }
    ;(slackOf(h.ctx) as unknown as { sweep(): void }).sweep()
    const left = new Set((db().query("SELECT id FROM slack_notice_dms WHERE place = 'sweep-place'").all() as { id: string }[]).map((r) => r.id))
    for (const state of ['sent', 'skipped', 'failed', 'merged']) { expect(left.has(ids[`${state}-old`]!)).toBe(false); expect(left.has(ids[`${state}-new`]!)).toBe(true) }
    expect(left.has(ids['pending-old']!)).toBe(true)
    db().query("DELETE FROM slack_notice_dms WHERE place = 'sweep-place'").run()
  })
})
