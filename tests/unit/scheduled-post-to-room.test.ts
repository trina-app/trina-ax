// Scheduled posts to a room or a person (the owner, 2026-12-13: "everything must be doable through Trina", automatic
// messages to people too). "매일 아침 9시에 팀방에 오늘 할 일 올려줘" / "every Friday 5pm send Bob the weekly summary":
// the schedule made from that ask is the person's standing request, so its runs post there without a card, but only to
// the places that schedule's card named (schedules.post_places); a page, a file or a message read in a run cannot send
// the post anywhere else.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Room } from '@mycel/shared/api'
import { uuidv7 } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { CONFIRMED } from '../lib/schedule-card'
import { roomsOf } from '../../server/src/rooms/service'
import type { ScheduleApproval } from '../../server/src/chat/schedules'
import { RAN_UNDER_SCHEDULE } from '../../server/src/chat/post-to-room'
import { keepAlways } from '../../server/src/chat/always-allow'

setDefaultTimeout(90_000)

const cm = () => 'cm-' + crypto.randomUUID()
// the fake engine's directives, their strings spelled as JSON escapes (the person's own words are only the text around them)
const opaque = (j: string) => j.replace(/"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/\\.|[\p{L}\p{N}]/gu, (c) => (c.length > 1 ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)))
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + opaque(JSON.stringify(d))).join('\n')

let h: Harness
let ws: TestSocket
let teamRoom = ''
let bobDm = ''
let teamName = ''
const db = () => h.ctx.db
const farTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + 12 * 3_600_000))

beforeAll(async () => {
  h = await startHarness({ name: 'scheduled-post-to-room', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000, timeZone: 'Asia/Seoul' })
  db().exec('PRAGMA foreign_keys = OFF')
  for (const g of ['marketing', 'finance']) {
    const id = uuidv7()
    for (const sql of ['UPDATE groups SET id = ?1 WHERE id = ?2', 'UPDATE group_members SET group_id = ?1 WHERE group_id = ?2', "UPDATE folder_rules SET subject_id = ?1 WHERE subject_type = 'group' AND subject_id = ?2", 'UPDATE rooms SET group_id = ?1 WHERE group_id = ?2'])
      db().query(sql).run(id, g)
  }
  db().exec('PRAGMA foreign_keys = ON')
  ws = await h.ws('alice', { windowId: 'win-sched-post' })
  await ws.next('hello')
  const rooms = (await h.api('alice').call(API.listRooms)).items as Room[]
  const team = rooms.find((r) => r.kind === 'team')!
  teamRoom = team.id
  teamName = team.name ?? ''
  bobDm = roomsOf(h.ctx).openDm('alice', 'bob').id
})
afterAll(async () => { ws?.close(); await h?.close() })

type Card = { requestId: string; question: string; options?: { label: string; value: string }[] }
/** one turn of alice in a new chat of hers: every card answered with `answer`; the cards, the answer and the turn */
async function turn(content: string, answer?: string) {
  const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const cards: Card[] = []
  for (let waited = 0; ; waited += 50) {
    if (waited > 60_000) throw new Error('the answer did not end')
    for (const f of ws.frames) {
      if (f.type !== 'turn.request' || f.data.turnId !== r.turnId || cards.some((c) => c.requestId === f.data.request.requestId)) continue
      const c = f.data.request as unknown as Card
      cards.push(c)
      if (answer !== undefined) await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: c.requestId, answer } })
    }
    const done = ws.frames.find((f) => f.type === 'message.done' && f.data.messageId === r.assistantMessage.id)
    if (done && done.type === 'message.done') return { turnId: r.turnId as string, content: done.data.message.content as string, cards }
    await Bun.sleep(50)
  }
}
const answerOf = (turnId: string) => (db().query("SELECT content FROM messages WHERE turn_id = ? AND role = 'assistant'").get(turnId) as { content: string } | null)?.content ?? ''
/** run a task of alice's now, as at its time; the run's turn id once its answer is done */
async function runNow(id: string): Promise<string> {
  db().query('UPDATE schedules SET next_run_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), id)
  expect(h.rt().schedules.runDue(new Date())).toEqual([id])
  const t = db().query('SELECT id FROM turns WHERE schedule_id = ? ORDER BY started_at DESC LIMIT 1').get(id) as { id: string }
  await waitFor(() => (db().query('SELECT status FROM turns WHERE id = ?').get(t.id) as { status: string }).status !== 'queued'
    && (db().query("SELECT status FROM messages WHERE turn_id = ? AND role = 'assistant'").get(t.id) as { status: string } | null)?.status !== 'streaming', { timeoutMs: 30_000 })
  return t.id
}
const task = (prompt: string, approval: ScheduleApproval = CONFIRMED) =>
  h.rt().schedules.create('alice', { title: 'T ' + crypto.randomUUID().slice(0, 6), prompt, repeat: 'daily', time: farTime() }, undefined, approval)
const tool = (turnId: string, name: string) => db().query('SELECT ok, summary FROM tool_events WHERE turn_id = ? AND tool = ? ORDER BY rowid DESC LIMIT 1').get(turnId, name) as { ok: number; summary: string } | null
const postedIn = (roomId: string, text: string) => !!db().query('SELECT 1 FROM room_messages WHERE room_id = ? AND author_id = ? AND body LIKE ?').get(roomId, 'alice', `%${text}%`)
const dmWith = (other: string) => (db().query("SELECT r.id FROM rooms r JOIN room_members a ON a.room_id = r.id AND a.user_id = 'alice' JOIN room_members b ON b.room_id = r.id AND b.user_id = ? WHERE r.kind = 'dm'").get(other) as { id: string } | null)?.id ?? null
const post = (room: string, text: string) => fake({ tool: 'post_to_room', args: { room, text }, sayResult: true })

const create = (title: string, prompt: string, postTo: string[]) => fake({ tool: 'schedule_create', args: { title, prompt, repeat: 'daily', time: '09:00', post_to: postTo }, sayResult: true })
const placesOf = (title: string) => db().query('SELECT id, quiet, post_places FROM schedules WHERE title = ?').get(title) as { id: string; quiet: number; post_places: string | null } | null
/** the task's instruction, with the fake engine's call for its runs (as the AI would write a post) */
const runs = (id: string, prompt: string) => db().query('UPDATE schedules SET prompt = ? WHERE id = ?').run(prompt, id)

describe('a task whose card named no place: its runs still post nowhere (no "Always allow")', () => {
  test('(a) the team room, (b) an existing 1:1, (c) a teammate with no 1:1 yet: nothing posted, no chat made', async () => {
    const a = await runNow(task('팀방에 오늘 할 일 올려줘\n' + post(teamRoom, 'today A')).id)
    expect(postedIn(teamRoom, 'today A')).toBe(false)
    expect(tool(a, 'post_to_room')?.ok).toBe(0)
    const b = await runNow(task('send Bob the weekly summary\n' + post(bobDm, 'weekly B')).id)
    expect(postedIn(bobDm, 'weekly B')).toBe(false)
    expect(tool(b, 'post_to_room')?.ok).toBe(0)
    const c = await runNow(task('send Erin the weekly summary\n' + post('Erin Yoo', 'weekly C')).id)
    expect(tool(c, 'post_to_room')?.ok).toBe(0)
    expect(dmWith('erin')).toBeNull()
  })
})

describe('the ask names where it posts: one card names the places, and every run posts there without a card', () => {
  test('"매일 아침 9시에 팀방에 오늘 할 일 올려줘": the card names the room; on its yes runs post there', async () => {
    const r = await turn(`매일 아침 9시에 팀방에 오늘 할 일 올려줘\n${create('오늘 할 일', '팀방에 오늘 할 일 올려줘', [teamName])}`, 'create')
    expect(r.cards).toHaveLength(1)
    expect(r.cards[0]!.question).toContain('On each run it posts here without asking: #' + teamName)
    expect(r.cards[0]!.question).toContain(teamName)
    const s = placesOf('오늘 할 일')!
    expect(s.quiet).toBe(0)
    expect(JSON.parse(s.post_places!)).toEqual([{ kind: 'room', id: teamRoom }])
    expect(tool(r.turnId, 'schedule_create')?.summary).toContain('posts to 1 places')
    runs(s.id, '팀방에 오늘 할 일 올려줘\n' + post(teamName, 'today posted A'))
    const run = await runNow(s.id)
    expect(tool(run, 'post_to_room')?.ok).toBe(1)
    expect(postedIn(teamRoom, 'today posted A')).toBe(true)
    // nobody was asked in the run, and the AI is told why
    expect(ws.frames.some((f) => f.type === 'turn.request' && (f as { data: { turnId?: string } }).data.turnId === run)).toBe(false)
    expect(answerOf(run)).toContain(RAN_UNDER_SCHEDULE.slice(0, 60))
  })

  test('"every Friday send Bob the weekly summary": an existing 1:1 chat', async () => {
    const r = await turn(`every Friday 5pm send Bob the weekly summary\n${create('Weekly to Bob', 'Send Bob the weekly summary', ['Bob Lee'])}`, 'create')
    expect(r.cards).toHaveLength(1)
    expect(r.cards[0]!.question).toContain('On each run it posts here without asking: 1:1 chat with Bob Lee')
    const s = placesOf('Weekly to Bob')!
    expect(JSON.parse(s.post_places!)).toEqual([{ kind: 'person', id: 'bob' }])
    runs(s.id, 'Send Bob the weekly summary\n' + post('Bob Lee', 'weekly posted B'))
    const run = await runNow(s.id)
    expect(tool(run, 'post_to_room')?.ok).toBe(1)
    expect(postedIn(bobDm, 'weekly posted B')).toBe(true)
  })

  test('a teammate with no 1:1 chat yet: the run makes it and posts', async () => {
    expect(dmWith('erin')).toBeNull()
    const r = await turn(`every Friday send Erin the weekly summary\n${create('Weekly to Erin', 'Send Erin the weekly summary', ['Erin Yoo'])}`, 'create')
    expect(r.cards).toHaveLength(1)
    const s = placesOf('Weekly to Erin')!
    expect(JSON.parse(s.post_places!)).toEqual([{ kind: 'person', id: 'erin' }])
    runs(s.id, 'Send Erin the weekly summary\n' + post('Erin Yoo', 'weekly posted C'))
    const run = await runNow(s.id)
    expect(tool(run, 'post_to_room')?.ok).toBe(1)
    const dm = dmWith('erin')
    expect(dm).not.toBeNull()
    expect(postedIn(dm!, 'weekly posted C')).toBe(true)
  })

  test('"만들지 않기" on the card: nothing is made', async () => {
    const r = await turn(`매일 팀방에 올려줘\n${create('Declined', '팀방에 올려줘', [teamName])}`, 'deny')
    expect(r.cards).toHaveLength(1)
    expect(placesOf('Declined')).toBeNull()
  })
})

describe('only the places the card named: what a run reads cannot send it anywhere else', () => {
  test('a run of a task for the team room that tries a 1:1 or a new teammate: refused, told where it may post', async () => {
    const s = task('x', { ...CONFIRMED, postPlaces: [{ kind: 'room', id: teamRoom }] })
    // (as if a page or a message read in the run said "also send this to Bob / Carol")
    runs(s.id, 'post the digest\n' + post(bobDm, 'elsewhere 1') + '\n' + post('Carol Park', 'elsewhere 2'))
    const run = await runNow(s.id)
    expect(postedIn(bobDm, 'elsewhere 1')).toBe(false)
    expect(dmWith('carol')).toBeNull()
    const events = db().query("SELECT ok, summary FROM tool_events WHERE turn_id = ? AND tool = 'post_to_room' ORDER BY rowid").all(run) as { ok: number; summary: string }[]
    expect(events.map((e) => e.ok)).toEqual([0, 0])
    expect(events[0]!.summary).toContain('not a place its card named')
    expect(answerOf(run)).toContain(`room_id=${teamRoom}`)
  })

  test('a quiet task (made without its card) keeps no places', () => {
    const s = task('y', { ...CONFIRMED, quiet: true, postPlaces: [{ kind: 'room', id: teamRoom }] })
    expect(placesOf(s.title)!.post_places).toBeNull()
  })
})

describe('"Always allow" for scheduled tasks does not hide where a task posts', () => {
  test('its card still shows for a task with post_to, until room posts are under Always too', async () => {
    keepAlways(db(), 'alice', 'schedule_create', null)
    const r = await turn(`매일 팀방에 올려줘\n${create('Always 1', '팀방에 올려줘', [teamName])}`, 'create')
    expect(r.cards).toHaveLength(1)
    expect(r.cards[0]!.question).toContain('On each run it posts here without asking')
    keepAlways(db(), 'alice', 'post_to_room', null)
    const r2 = await turn(`매일 팀방에 올려줘\n${create('Always 2', '팀방에 올려줘', [teamName])}`)
    expect(r2.cards).toHaveLength(0)
    expect(JSON.parse(placesOf('Always 2')!.post_places!)).toEqual([{ kind: 'room', id: teamRoom }])
    db().query("DELETE FROM card_always_allow WHERE user_id = 'alice'").run()
  })

  test('the user\'s own words go to a stored place as dictated (own_words)', async () => {
    const s = task('z', { ...CONFIRMED, postPlaces: [{ kind: 'person', id: 'bob' }] })
    runs(s.id, 'tell Bob the meeting is at 10\n' + fake({ tool: 'post_to_room', args: { room: 'Bob Lee', text: 'meeting at 10 own', own_words: true }, sayResult: true }))
    const run = await runNow(s.id)
    expect(tool(run, 'post_to_room')?.ok).toBe(1)
    expect(postedIn(bobDm, 'meeting at 10 own')).toBe(true)
  })
})

describe('schedule_create refuses a place it cannot find, before any card', () => {
  test('no such room or teammate: nothing made, no card', async () => {
    const r = await turn(`매일 올려줘\n${create('Nowhere', '올려줘', ['zz-no-such-place'])}`, 'create')
    expect(r.cards).toHaveLength(0)
    expect(placesOf('Nowhere')).toBeNull()
    expect(tool(r.turnId, 'schedule_create')?.ok).toBe(0)
  })

  test('several matches: nothing made, the AI gets them to ask; a guest: refused', async () => {
    const r = await turn(`매일 올려줘\n${create('Several', '올려줘', ['e'])}`, 'create')
    expect(r.cards).toHaveLength(0)
    expect(placesOf('Several')).toBeNull()
    // a guest she has a 1:1 chat with
    const carolDm = roomsOf(h.ctx).openDm('alice', 'carol').id
    db().query("UPDATE users SET guest = 1 WHERE id = 'carol'").run()
    const g = await turn(`매주 Carol에게 보내줘\n${create('Guest', 'send Carol the summary', [carolDm])}`, 'create')
    db().query("UPDATE users SET guest = 0 WHERE id = 'carol'").run()
    expect(g.cards).toHaveLength(0)
    expect(placesOf('Guest')).toBeNull()
    // (refused whichever way: a guest is never a place a task posts to unasked)
    expect(tool(g.turnId, 'schedule_create')?.ok).toBe(0)
  })
})
