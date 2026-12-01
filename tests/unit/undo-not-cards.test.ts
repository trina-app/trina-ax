// Undoable steps run at once and offer Undo; a card only where undo cannot help (docs/decisions/
// 20261201-undo-not-cards.md, the Claude Code parity audit rows B3, B5, B9). One real turn per case through the fake
// engine: what runs with no card, how Undo takes it back, and the cards that stay (a delete nobody can bring back, a
// delete after other people's words, a team skill, a schedule whose runs may post as the person, with its new Always).
// Other rows have their tests next to their tools: stop sharing (b-stop-sharing, b-share-folder), memory (auto-memory,
// b-chat), big downloads (save-url), many new files (ai-scratch-files), many moves (c-file-moves), own and project skills
// (auto-personal-skills, project-skills, skill-files).
// Fixture (tests/lib/fixtures.ts): alice + erin = marketing, bob = finance, carol = admin, dana = owner.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, CARD_ALWAYS_KINDS, AUTO_KINDS, Step, uuidv7 } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { deleteFilesTool, type DeleteExec } from '../../server/src/chat/delete-files'
import { DELETE_RULE, NEW_SKILL_RULE } from '../../server/src/chat/prompt'
import { TurnFiles } from '../../server/src/files/service'
import { keepAlways } from '../../server/src/chat/always-allow'
import { ALWAYS_WHAT } from '../../server/src/chat/i18n'

setDefaultTimeout(90_000)
const cm = () => 'cm-' + crypto.randomUUID()
// the fake engine's directives as JSON escapes, so the person's own words are only what the test writes around them
const opaque = (j: string) => j.replace(/"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/\\.|[\p{L}\p{N}]/gu, (c) => (c.length > 1 ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)))
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + opaque(JSON.stringify(d))).join('\n')

let h: Harness
const socks: Record<string, TestSocket> = {}
const abs = (rel: string) => path.join(h.team, ...rel.split('/'))
const put = (rel: string, body = 'x\n') => { fs.mkdirSync(path.dirname(abs(rel)), { recursive: true }); fs.writeFileSync(abs(rel), body) }
const has = (rel: string) => fs.existsSync(abs(rel))

beforeAll(async () => {
  h = await startHarness({ name: 'undo-not-cards', askUserTimeoutMs: 4000, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'carol']) { socks[u] = await h.ws(u, { windowId: `win-unc-${u}` }); await socks[u]!.next('hello') }
})
afterAll(async () => { for (const s of Object.values(socks)) s.close(); await h?.close() })

type Card = { requestId: string; question: string; options?: { label: string; value: string }[] }
/** One turn of `user`: every card answered with `answer` (none given: a card left alone), the answer and its steps. */
async function turn(user: string, content: string, o: { chat?: string; answer?: string } = {}) {
  const chatId = o.chat ?? (await h.api(user).call(API.createChat, { body: {} })).id
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const cards: Card[] = []
  for (let waited = 0; ; waited += 50) {
    if (waited > 60_000) throw new Error('the answer did not end')
    for (const f of socks[user]!.frames) {
      if (f.type !== 'turn.request' || f.data.turnId !== r.turnId || cards.some((c) => c.requestId === f.data.request.requestId)) continue
      const c = f.data.request as unknown as Card
      cards.push(c)
      if (o.answer !== undefined) await h.api(user).call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: c.requestId, answer: o.answer } })
    }
    const done = socks[user]!.frames.find((f) => f.type === 'message.done' && f.data.messageId === r.assistantMessage.id)
    if (done && done.type === 'message.done') return { chatId, turnId: r.turnId as string, content: done.data.message.content as string, steps: done.data.message.steps as Step[], cards }
    await Bun.sleep(50)
  }
}

describe('B3: a delete to the trash runs at once, with Undo', () => {
  test('in the person\'s own chat: no card; the step carries the trash ids, and its Undo (the Files screen\'s restore) brings every item back', async () => {
    put('users/alice/undo-a.md', 'a\n')
    put('users/alice/undo-dir/b.md', 'b\n')
    // a held-out phrasing: nothing in the person's words matters, only who wrote in the chat
    const r = await turn('alice', `치워 줘\n${fake({ tool: 'delete_files', args: { paths: ['users/alice/undo-a.md', 'users/alice/undo-dir'] }, sayResult: true })}`)
    expect(r.cards).toEqual([])
    expect(has('users/alice/undo-a.md') || has('users/alice/undo-dir')).toBe(false)
    expect(r.content).toContain('No card was shown: a move to the trash can be undone')
    expect(r.content).toContain('Undo button')
    const step = r.steps.find((s) => s.tool === 'delete_files')!
    expect(step.trashed?.ids).toHaveLength(2)
    for (const id of step.trashed!.ids) await h.api('alice').call(API.restoreTrash, { params: { id } })
    expect(fs.readFileSync(abs('users/alice/undo-a.md'), 'utf8')).toBe('a\n')
    expect(fs.readFileSync(abs('users/alice/undo-dir/b.md'), 'utf8')).toBe('b\n')
  })

  test('a team file in a shared team folder: no card either (others lose it until Undo, which the step offers)', async () => {
    put('shared/undo-team.md', 'team\n')
    const r = await turn('alice', `delete shared/undo-team.md\n${fake({ tool: 'delete_files', args: { paths: ['shared/undo-team.md'] }, sayResult: true })}`)
    expect(r.cards).toEqual([])
    expect(has('shared/undo-team.md')).toBe(false)
    expect(r.steps.find((s) => s.tool === 'delete_files')?.trashed?.ids).toHaveLength(1)
  })

  // docs/decisions/20261201-no-taint-cards.md: a room read in the person's own chat is their own reading
  test('after a room read in the person\'s own chat: no card, to the trash with Undo; where another person wrote, the card stays (room line first) and its no keeps the file', async () => {
    put('users/alice/undo-seen.md')
    put('users/alice/undo-seen2.md')
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    h.ctx.db.query('UPDATE chats SET rooms_seen = 1 WHERE id = ?').run(chat)
    const own = await turn('alice', fake({ tool: 'delete_files', args: { paths: ['users/alice/undo-seen.md'] }, sayResult: true }), { chat, answer: 'skip' })
    expect(own.cards).toHaveLength(0)
    expect(has('users/alice/undo-seen.md')).toBe(false)
    expect(own.steps.find((s) => s.tool === 'delete_files')?.trashed?.ids).toHaveLength(1)
    // another person's words in the chat (a message of Bob's and its answer, the newest)
    const q = uuidv7(), a = uuidv7()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status) VALUES (?, ?, 'user', 'bob', 'Hi all', 'done')").run(q, chat)
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status) VALUES (?, ?, ?, 'assistant', 'Hello.', 'done')").run(a, chat, q)
    h.ctx.db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(a, chat)
    const r = await turn('alice', fake({ tool: 'delete_files', args: { paths: ['users/alice/undo-seen2.md'] }, sayResult: true }), { chat, answer: 'skip' })
    expect(r.cards).toHaveLength(1)
    expect(r.cards[0]!.question).toContain('to the trash')
    expect(has('users/alice/undo-seen2.md')).toBe(true)
  })

  test('a delete nobody can bring back (a guest\'s own folder) still asks first', async () => {
    put('users/erin/own-note.md')
    h.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try {
      const asked: unknown[] = []
      const main = new TurnFiles()
      const exec = {
        spec: { userId: 'erin', chatId: 'guest-own', turnId: uuidv7(), locale: 'en', clientKind: 'web' },
        room: null, shared: null, restricted: false, templateRun: false, roomsSeen: false, otherAuthors: false, fromSlack: false,
        files: main, rt: h.rt(), livePrincipal: () => h.ctx.files.principal('erin'), openRequests: () => [],
        waitForPerson: (req: unknown) => { asked.push(req); return Promise.resolve('skip') },
      } as unknown as DeleteExec
      const out = await deleteFilesTool(exec).call({ paths: ['users/erin/own-note.md'] }, main)
      expect(asked).toHaveLength(1)
      expect((asked[0] as { question: string }).question).toContain("Files from your own folder can't be brought back.")
      expect(out.isError).toBe(true)
      expect(has('users/erin/own-note.md')).toBe(true)
    } finally { h.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
  })

  test('the prompt says it goes at once with Undo, and never asks the AI to confirm first', () => {
    expect(DELETE_RULE).toContain('at once, with no card')
    expect(DELETE_RULE).toContain('Do not ask the user to confirm first')
    expect(DELETE_RULE).not.toContain("after the user says yes on the server's card")
  })
})

describe('B5: skills', () => {
  test('a team skill still asks (it changes everyone\'s AI); a no saves nothing', async () => {
    const r = await turn('carol', fake({ tool: 'write', args: { file_path: 'skills/undo-team/SKILL.md', content: '---\nname: undo-team\ndescription: A team skill\n---\nDo the thing.\n' }, sayResult: true }), { answer: 'skip' })
    expect(r.cards).toHaveLength(1)
    expect(has('skills/undo-team/SKILL.md')).toBe(false)
  })

  test('a new skill\'s name is the AI\'s pick: no question first', () => {
    expect(NEW_SKILL_RULE).toContain('pick a short name yourself')
    expect(NEW_SKILL_RULE).not.toContain('ask_user')
  })
})

describe('B9: a schedule asks only when its runs may send or post as the person', () => {
  const create = (args: Record<string, unknown>) => fake({ tool: 'schedule_create', args: { repeat: 'daily', time: '09:00', ...args }, sayResult: true })
  const clear = () => h.ctx.db.query("DELETE FROM card_always_allow WHERE user_id = 'alice'").run()

  // a task that runs on its own later, asked for where other people's words are (a room read): their words may have
  // asked for it, so its card stays (independent review of the merged batch, H1)
  test('after a room read: the card, whatever the task', async () => {
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    h.ctx.db.query('UPDATE chats SET rooms_seen = 1 WHERE id = ?').run(chat)
    const r = await turn('alice', create({ title: 'R1', prompt: 'tidy my notes folder' }), { chat, answer: 'deny' })
    expect(r.cards).toHaveLength(1)
    expect(r.steps.find((s) => s.tool === 'schedule_create')?.scheduled).toBeUndefined()
  })

  test('held-out phrasings and none at all: made at once, quiet, with Pause and Delete on its step', async () => {
    for (const [words, title] of [['', 'Q1'], ['평일마다 정리해 줘', 'Q2'], ['keep an eye on my notes for me', 'Q3']] as const) {
      const r = await turn('alice', `${words}\n${create({ title, prompt: 'summarize my notes folder' })}`)
      expect([title, r.cards.length]).toEqual([title, 0])
      expect(r.steps.find((s) => s.tool === 'schedule_create')?.scheduled).toMatchObject({ title, quiet: true })
      const id = r.steps.find((s) => s.tool === 'schedule_create')!.scheduled!.id
      await h.api('alice').call(API.deleteSchedule, { params: { id } })
    }
  })

  test('the person lets the AI post (their Always for posts): the card, with Always for scheduled tasks; once picked, the next one goes without it', async () => {
    clear()
    keepAlways(h.ctx.db, 'alice', 'post_to_room', null)
    try {
      const first = await turn('alice', create({ title: 'Post daily', prompt: 'post the summary to the team room' }), { answer: '__always' })
      expect(first.cards).toHaveLength(1)
      expect(first.cards[0]!.options?.map((o) => o.value)).toEqual(['create', '__always', 'deny'])
      expect(first.content).toContain('Scheduled "Post daily"')
      expect(h.ctx.db.query("SELECT 1 FROM card_always_allow WHERE user_id = 'alice' AND kind = 'schedule_create'").get()).not.toBeNull()
      const next = await turn('alice', create({ title: 'Post weekly', prompt: 'post the weekly summary to the team room' }))
      expect(next.cards).toEqual([])
      expect(next.content).toContain('Scheduled "Post weekly"')
      // not quiet: its runs may post under the person's Always for posts
      expect(next.steps.find((s) => s.tool === 'schedule_create')?.scheduled?.quiet).toBeUndefined()
    } finally { clear() }
  })

  test('a no on that card makes nothing', async () => {
    clear()
    keepAlways(h.ctx.db, 'alice', 'post_to_room', null)
    try {
      const r = await turn('alice', create({ title: 'Never made', prompt: 'post it to the team room' }), { answer: 'deny' })
      expect(r.cards).toHaveLength(1)
      expect(r.content).toContain('did not allow')
      expect((await h.api('alice').call(API.listSchedules)).items.some((s) => s.title === 'Never made')).toBe(false)
    } finally { clear() }
  })

  test('the kind: asked by auto mode, listed with its words in every language', () => {
    expect(CARD_ALWAYS_KINDS).toContain('schedule_create')
    expect(AUTO_KINDS.schedule_create).toBe('ask')
    for (const l of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) expect(ALWAYS_WHAT.schedule_create[l].length).toBeGreaterThan(0)
    // the kinds whose cards went are gone from the list (an older row of theirs is ignored)
    for (const k of ['remember', 'big_download', 'bulk_files']) expect(CARD_ALWAYS_KINDS as readonly string[]).not.toContain(k)
  })
})
