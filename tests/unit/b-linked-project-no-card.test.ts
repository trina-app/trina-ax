// A project room's own ✦ side chat saves into the project's folder with no card (docs/decisions/
// 20261119-channel-project-link.md D7; since docs/decisions/20261201-no-taint-cards.md a side chat has no room card at
// all, so the narrow rule that skipped it is gone and every save there goes as in any chat of the person's own), with
// the fake engine through the real launcher and gate. The room's people are the project's people, so no
// wider-audience card fires either.
//
// The fixture team: alice and erin in marketing, bob in finance, carol admin, dana owner. The project "Launch" is alice's
// with erin (owners and admins outside it read nothing in it); its room is alice and erin.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, uuidv7, type Room, type RoomMessage, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { CONFIRMED } from '../lib/schedule-card'

setDefaultTimeout(180_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
type Ask = Extract<TurnRequest, { kind: 'ask_user' }>

let h: Harness
const ws: Record<string, TestSocket> = {}
beforeAll(async () => {
  h = await startHarness({ name: 'b-linked-project-no-card', askUserTimeoutMs: 4000, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'erin']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

const at = (rel: string) => path.join(h.team, rel)
const exists = (rel: string) => fs.existsSync(at(rel))
let n = 0
/** a project of alice with these people and its own chat room (its people): the room, its folder */
async function linked(people: string[] = ['erin']): Promise<{ roomId: string; root: string; projectId: string }> {
  const project = await h.api('alice').call(API.createProject, { body: { name: `Launch ${++n}`, participants: people.map((u) => ({ subjectType: 'user' as const, subjectId: u })), instructions: '' } })
  const room = await h.api('alice').call(API.openProjectRoom, { params: { id: project.id } }) as Room
  expect(room.project?.room).toBe(true)
  return { roomId: room.id, root: room.project!.folderPath, projectId: project.id }
}
async function send(user: string, roomId: string, body: string): Promise<RoomMessage> {
  return await h.api(user).call(API.sendRoomMessage, { params: { id: roomId }, body: { body, clientMessageId: cm(), mentions: [], fileIds: [] } })
}
const sideChat = async (user: string, roomId: string) => (await h.api(user).call(API.createChat, { body: { sideRoomId: roomId } })).id
/** one answer; each card it raises is answered "skip"; its cards */
async function run(user: string, chatId: string, content: string) {
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const cards: Ask[] = []
  const end = Date.now() + 90_000
  for (;;) {
    const sock = ws[user]!
    const f = sock.frames.find((x) => x.type === 'turn.request' && x.data.turnId === r.turnId && x.data.request.kind === 'ask_user' && !cards.some((c) => c.requestId === x.data.request.requestId))
    if (f && f.type === 'turn.request') {
      const c = f.data.request as Ask
      cards.push(c)
      await h.api(user).call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: c.requestId, answer: 'skip' } })
      continue
    }
    const done = sock.frames.find((x) => x.type === 'message.done' && x.data.message.turnId === r.turnId)
    if (done && done.type === 'message.done') return { cards }
    if (Date.now() > end) throw new Error('turn did not end')
    await Bun.sleep(25)
  }
}
const roomRead = (room: string) => ({ tool: 'room_read', args: { room } })
const write = (file_path: string, content = 'made by the AI\n') => ({ tool: 'write', args: { file_path, content } })

describe('the project room\'s side chat', () => {
  test('"save the summary as a file", everyone in the channel in the project: new documents in the project folder, no card', async () => {
    const { roomId, root } = await linked()
    await send('erin', roomId, 'Booth: 2 tables, 1 banner')
    const chat = await sideChat('alice', roomId)
    const tag = uuidv7().slice(-6)
    for (const name of [`summary-${tag}.md`, `list-${tag}.csv`, `notes-${tag}.txt`]) {
      const r = await run('alice', chat, `save the summary as a file\n${fake(roomRead(roomId), write(`${root}/${name}`, 'Booth\n'), { say: 'saved' })}`)
      expect(r.cards).toHaveLength(0)
      expect(exists(`${root}/${name}`)).toBe(true)
    }
  })

  test('the project\'s people are the room\'s people: no wider-audience card either (bob is in both)', async () => {
    const { roomId, root } = await linked(['erin', 'bob'])
    await send('erin', roomId, 'Booth: 2 tables')
    const chat = await sideChat('alice', roomId)
    const tag = uuidv7().slice(-6)
    const r = await run('alice', chat, `save the summary as a file\n${fake(roomRead(roomId), write(`${root}/wide-${tag}.md`, 'x\n'), { say: 'x' })}`)
    expect(r.cards).toHaveLength(0)
    expect(exists(`${root}/wide-${tag}.md`)).toBe(true)
  })

})
