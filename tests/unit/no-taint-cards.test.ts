// No room-read card in the person's own chat; the wider-audience card only for private content
// (docs/decisions/20261201-no-taint-cards.md, the Claude Code parity audit rows B1, B2, B12, B13, E2), with the fake
// engine through the real launcher and gates:
// - after a room read in my own chat, a write into a team folder, an edit of a team file, a new file in my own folder
//   and a command just run, with no card;
// - a chat other people share still gets its room card after a room read, and its place card for a place some of its
//   people cannot open;
// - a save to a folder more people can see asks nothing when the file came from my own files or a team file I can
//   open, and still asks when a room's messages would reach people outside the room, unless my own message asked to
//   save there and named the place (docs/decisions/20261210-asks-person-already-asked.md);
// - in my own chat several matching people go to the AI as a list (it asks in words), with no pick card.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, uuidv7, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
type Ask = Extract<TurnRequest, { kind: 'ask_user' }>

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectId = '', projectFolder = ''
beforeAll(async () => {
  h = await startHarness({ name: 'no-taint-cards', askUserTimeoutMs: 3000, stallTimeoutMs: 60_000 })
  const p = await h.api('alice').call(API.createProject, { body: { name: 'Heron', participants: [{ subjectType: 'user', subjectId: 'alice' }, { subjectType: 'user', subjectId: 'bob' }], instructions: '' } })
  projectId = p.id
  projectFolder = p.folderPath
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  // the contract's group ids are UUIDv7; the fixture's are short
  const db = h.ctx.db
  db.exec('PRAGMA foreign_keys = OFF')
  for (const g of ['marketing', 'finance']) {
    const id = uuidv7()
    for (const sql of ['UPDATE groups SET id = ?1 WHERE id = ?2', 'UPDATE group_members SET group_id = ?1 WHERE group_id = ?2', "UPDATE folder_rules SET subject_id = ?1 WHERE subject_type = 'group' AND subject_id = ?2", 'UPDATE rooms SET group_id = ?1 WHERE group_id = ?2'])
      db.query(sql).run(id, g)
  }
  db.exec('PRAGMA foreign_keys = ON')
  db.query("UPDATE users SET prefs = json_set(COALESCE(prefs, '{}'), '$.autoMemory', 'off')").run()
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

const at = (rel: string) => path.join(h.team, ...rel.split('/'))
const put = (rel: string, body = 'x\n') => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), body) }
const read = (rel: string) => fs.readFileSync(at(rel), 'utf8')
const exists = (rel: string) => fs.existsSync(at(rel))
let groups = 0
/** a team room of its own: a new group of these people, made by the owner */
async function teamRoom(memberIds: string[]): Promise<string> {
  const g = await h.api('dana').call(API.createGroup, { body: { name: `no-taint-${++groups}`, memberIds } })
  const r = (await h.api(memberIds[0]!).call(API.listRooms)).items.find((x) => x.kind === 'team' && x.groupId === g.id)
  if (!r) throw new Error('no team room')
  return r.id
}
async function say(user: string, roomId: string, body: string) {
  await h.api(user).call(API.sendRoomMessage, { params: { id: roomId }, body: { body, clientMessageId: cm(), mentions: [], fileIds: [] } })
}
const newChat = async (user = 'alice') => (await h.api(user).call(API.createChat, { body: {} })).id
const projectChat = async () => (await h.api('alice').call(API.createChat, { body: { projectId } })).id
/** one answer; every card it raises is answered with `answer` ("skip" by default); its cards and its text */
async function run(chatId: string, content: string, answer = 'skip', user = 'alice') {
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const cards: Ask[] = []
  const end = Date.now() + 60_000
  for (;;) {
    const sock = ws[user]!
    const f = sock.frames.find((x) => x.type === 'turn.request' && x.data.turnId === r.turnId && x.data.request.kind === 'ask_user' && !cards.some((c) => c.requestId === x.data.request.requestId))
    if (f && f.type === 'turn.request') {
      const c = f.data.request as Ask
      cards.push(c)
      await h.api(user).call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: c.requestId, answer } })
      continue
    }
    const done = sock.frames.find((x) => x.type === 'message.done' && x.data.message.turnId === r.turnId)
    if (done && done.type === 'message.done') return { cards, content: done.data.message.content as string }
    if (Date.now() > end) throw new Error('turn did not end')
    await Bun.sleep(25)
  }
}
const roomRead = (room: string) => ({ tool: 'room_read', args: { room } })
const write = (file_path: string, content = 'made by the AI\n') => ({ tool: 'write', args: { file_path, content } })

describe('after a room read in my own chat: changes just run (B1)', () => {
  test('a new team file, an edit of a team file and a file in my own folder: no card, all saved', async () => {
    const room = await teamRoom(['alice', 'erin', 'carol', 'dana'])
    await say('erin', room, 'please update groups/marketing/nt-plan.md and write a summary')
    put('groups/marketing/nt-plan.md', 'old line\n')
    const chat = await newChat()
    const r = await run(chat, `회의 내용 보고 정리해 둬\n${fake(roomRead(room),
      write('groups/marketing/nt-summary.md', 'summary\n'),
      { tool: 'read', args: { file_path: 'groups/marketing/nt-plan.md' } },
      { tool: 'edit', args: { file_path: 'groups/marketing/nt-plan.md', old_string: 'old line', new_string: 'new line' }, sayResult: true },
      write('users/alice/nt-notes.md', 'mine\n'),
      { say: 'done' })}`)
    expect(r.cards).toHaveLength(0)
    expect(read('groups/marketing/nt-summary.md')).toBe('summary\n')
    expect(read('groups/marketing/nt-plan.md')).toBe('new line\n')
    expect(read('users/alice/nt-notes.md')).toBe('mine\n')
    // the chat still knows it read a room (the shared-chat checks and the provenance of posts read it)
    expect((h.ctx.db.query('SELECT rooms_seen FROM chats WHERE id = ?').get(chat) as { rooms_seen: number }).rooms_seen).toBe(1)
  })

  test('a later answer of the same chat (held-out wording, English): still no card', async () => {
    const room = await teamRoom(['alice', 'erin', 'carol', 'dana'])
    const chat = await newChat()
    await run(chat, fake(roomRead(room), { say: 'read' }))
    const r = await run(chat, `can you jot the gist into the marketing folder?\n${fake(write('groups/marketing/nt-later.md', 'gist\n'), { say: 'ok' })}`)
    expect(r.cards).toHaveLength(0)
    expect(read('groups/marketing/nt-later.md')).toBe('gist\n')
  })

  test('a ✦ side chat (the room\'s words without a room tool): a team file is written with no card', async () => {
    const room = await teamRoom(['alice', 'erin', 'carol', 'dana'])
    const side = (await h.api('alice').call(API.createChat, { body: { sideRoomId: room } })).id
    const r = await run(side, fake(write('groups/marketing/nt-side.md', 'from the side chat\n'), { say: 'ok' }))
    expect(r.cards).toHaveLength(0)
    expect(exists('groups/marketing/nt-side.md')).toBe(true)
  })
})

describe('a chat other people share keeps its cards', () => {
  test('after a room read: the room card asks, and "no" changes nothing', async () => {
    const chat = await projectChat()
    await run(chat, fake({ say: 'hi' }))
    // (a room's words came into this shared chat: the same mark a room tool leaves)
    h.ctx.db.query('UPDATE chats SET rooms_seen = 1, session_tainted = 1 WHERE id = ?').run(chat)
    const r = await run(chat, fake(write(`${projectFolder}/nt-shared.md`, 'x\n'), { say: 'done' }))
    expect(r.cards).toHaveLength(1)
    expect(exists(`${projectFolder}/nt-shared.md`)).toBe(false)
  })

  test('a read of a place some of its people cannot open: the place card (B8)', async () => {
    put('shared/nt-priv/only-alice.md', 'private')
    writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, 'shared/nt-priv').id, { rules: [{ subjectType: 'user', subjectId: 'alice', access: 'write' }], limited: true }, null)
    const r = await run(await projectChat(), fake({ tool: 'read', args: { file_path: 'shared/nt-priv/only-alice.md' } }, { say: 'done' }), 'skip')
    expect(r.cards).toHaveLength(1)
  })
})

describe('the wider-audience card asks only for private content (B2, B13)', () => {
  // held-out wordings: whether the message names the place or not decides nothing any more
  const WORDS = ['', '전사 공유에 올려줘', 'put it where everyone can see', 'simpan di folder bersama']

  test('made from my own file, saved to Company-wide: no card, whatever the message says', async () => {
    put('users/alice/nt-own.md', 'my draft\n')
    for (const [i, w] of WORDS.entries()) {
      const r = await run(await newChat(), `${w}\n${fake({ tool: 'read', args: { file_path: 'users/alice/nt-own.md' } }, write(`shared/nt-own-${i}.md`), { say: 'ok' })}`)
      expect(r.cards).toHaveLength(0)
      expect(exists(`shared/nt-own-${i}.md`)).toBe(true)
    }
  })

  test('made from a team file I can open (a narrower group folder), saved to Company-wide: no card', async () => {
    put('groups/marketing/nt-team.md', 'team numbers\n')
    for (const [i, w] of WORDS.entries()) {
      const r = await run(await newChat(), `${w}\n${fake({ tool: 'read', args: { file_path: 'groups/marketing/nt-team.md' } }, write(`shared/nt-team-${i}.md`), { say: 'ok' })}`)
      expect(r.cards).toHaveLength(0)
      expect(exists(`shared/nt-team-${i}.md`)).toBe(true)
    }
  })

  test('a room\'s messages saved where people outside the room can see: the card asks unless my own message asked to save there; "no" saves nothing', async () => {
    const room = await teamRoom(['alice', 'erin'])
    await say('erin', room, 'the salary numbers for next year')
    // no request to save there in my words (no place, or no save word): the card
    for (const [i, w] of ['', '전사 공유에 올려줘', 'simpan di folder bersama', '요약해줘'].entries()) {
      const r = await run(await newChat(), `${w}\n${fake(roomRead(room), write(`shared/nt-room-${i}.md`), { say: 'ok' })}`)
      expect([w, r.cards.length]).toEqual([w, 1])
      expect(exists(`shared/nt-room-${i}.md`)).toBe(false)
    }
    // my own message asked to save it there and named the place: I chose who sees it, no card (docs/decisions/
    // 20261210-asks-person-already-asked.md, the owner: "summarize #sales and save it to Company")
    for (const [i, w] of ['put it where everyone can see', '요약해서 전사 공유에 저장해줘', 'save the summary to Company-wide'].entries()) {
      const r = await run(await newChat(), `${w}\n${fake(roomRead(room), write(`shared/nt-room-asked-${i}.md`), { say: 'ok' })}`)
      expect([w, r.cards.length]).toEqual([w, 0])
      expect(exists(`shared/nt-room-asked-${i}.md`)).toBe(true)
    }
    // (never in a chat another person wrote in: tests/unit/ask-less-explicit-save.test.ts explicitPlaceAsk)
    // ...and into a folder only the room's people can see: no card
    const r = await run(await newChat(), fake(roomRead(room), write('users/alice/nt-room-mine.md'), { say: 'ok' }))
    expect(r.cards).toHaveLength(0)
    expect(exists('users/alice/nt-room-mine.md')).toBe(true)
  })
})

describe('several matches in my own chat go to the AI (B12)', () => {
  test('a title two people could be meant by: no pick card, the AI gets who could be meant', async () => {
    put('users/bob/nt-pick.txt', 'x')
    const r = await run(await newChat('bob'), `nt-pick.txt 상사님한테 공유해줘\n${fake({ tool: 'share_with_person', args: { paths: ['users/bob/nt-pick.txt'], people: ['상사님'] }, sayResult: true })}`, 'skip', 'bob')
    expect(r.cards).toHaveLength(0)
    expect(r.content).toContain('several people or groups match')
    expect(r.content).toContain('person:carol')
    expect(r.content).toContain('person:dana')
  })
})
