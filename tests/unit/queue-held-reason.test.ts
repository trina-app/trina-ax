// QA 12-04 NEW-A-4: while one chat waited for a card, the next chats said "Waiting · position 1" with no reason. The
// waiting turn gives its slot back (turn-waiting-slots.test.ts), but its engine stays up, idle: on a machine short of
// memory, or with LIVE_ENGINES_PER_SLOT × the limit engines up, a queued answer waits though a slot is free. The queue
// now says why (queue.position `held`, the queue snapshot, TurnStarted.queueHeld), and says nothing when every slot is
// simply working on an answer.
import { afterEach, expect, spyOn, test } from 'bun:test'
import { harness, withOwner, type Harness } from './a-lib'
import { getChatRuntime, type ChatRuntime } from '../../server/src/chat/runtime'
import { TurnExec } from '../../server/src/chat/turn'
import { newId } from '../../server/src/db'
import { setSetting } from '../../server/src/admin/settings'
import { MEMORY_HEADROOM_MIB, setAvailableMemoryForTests, setLimitsPlatformForTests, setPlanForTests } from '../../server/src/system/limits'
import { waitFor } from '../lib/wait'

let h: Harness, rt: ChatRuntime
const spies: { mockRestore(): void }[] = []
const engines = new Map<string, (exec: TurnExec) => Promise<void>>()
const execs: TurnExec[] = []

async function setup(name: string, concurrency: number) {
  spies.push(spyOn(TurnExec.prototype as any, 'execute').mockImplementation(async function (this: TurnExec) {
    execs.push(this)
    await engines.get(this.spec.chatId)?.(this)
  }))
  h = await harness(`held-${name}`); await withOwner(h)
  rt = getChatRuntime(h.ctx)
  rt.quarantineProbeMs = 60 * 60_000
  setSetting(h.ctx.db, 'concurrency', concurrency)
}
afterEach(async () => {
  for (const s of spies.splice(0)) s.mockRestore()
  engines.clear(); execs.length = 0
  setAvailableMemoryForTests(undefined); setLimitsPlatformForTests(null); setPlanForTests(undefined)
  if (h) await h.close()
})
function newChat() {
  const id = newId()
  h.ctx.db.query('INSERT INTO chats(id,user_id) VALUES(?,?)').run(id, 'olga')
  return id
}
const send = (chatId: string) => rt.createTurn({ chat: rt.store.chatRow(chatId)!, userId: 'olga', locale: 'en', windowId: null, clientKind: 'web', engine: 'api', model: null,
  user: { content: 'synthetic request', parentId: null, attachments: [], clientMessageId: crypto.randomUUID() } })
const execOf = (chatId: string) => execs.find((e) => e.spec.chatId === chatId)
const asking = async (exec: TurnExec) => { await exec.waitForPerson({ kind: 'ask_user', requestId: crypto.randomUUID(), question: 'Which file?' } as any, { timeoutMs: 60_000 }) }
const positions = () => {
  const seen: { chatId: string; position: number; held?: string }[] = []
  const publish = rt.hub.publish.bind(rt.hub)
  spies.push(spyOn(rt.hub, 'publish').mockImplementation(((u: string, ev: any) => {
    if (ev.type === 'queue.position') seen.push({ chatId: ev.data.chatId, position: ev.data.position, ...(ev.data.held ? { held: ev.data.held } : {}) })
    return publish(u, ev)
  }) as any))
  return seen
}

test('memory short and the only engine up waits for a card: the queued answer says it waits for memory', async () => {
  await setup('memory', 3)
  setLimitsPlatformForTests('linux'); setPlanForTests(null)
  const a = newChat(), b = newChat()
  engines.set(a, asking)
  send(a)
  expect(await waitFor(() => execOf(a)?.waitingForPerson)).toBe(true)
  await waitFor(() => rt.slotsInUse() === 0)
  // no room for another engine beside the idle one
  setAvailableMemoryForTests(MEMORY_HEADROOM_MIB - 1)
  const seen = positions()
  engines.set(b, async () => {})
  const started = send(b)
  expect(started.queuePosition).toBe(1)
  expect(started.queueHeld).toBe('memory')
  expect(rt.queueSnapshot(b).held).toBe('memory')
  expect(seen.find((p) => p.chatId === b && p.position === 1)?.held).toBe('memory')
  // memory back: it runs, and its position (0) carries no reason
  setAvailableMemoryForTests(MEMORY_HEADROOM_MIB + 10 * 1024)
  rt.schedule()
  expect(await waitFor(() => rt.queuedCount() === 0)).toBe(true)
  expect(rt.queueSnapshot(b).held).toBeUndefined()
  const e = execOf(a)!
  e.answer(e.openRequests()[0]!.request.requestId, 'ask_user', ['x'])
}, 30_000)

test('the engines-up cap reached by chats waiting for cards: the queued answer says so', async () => {
  await setup('cards', 1)
  // LIVE_ENGINES_PER_SLOT (2) × 1 engines up, both waiting for a person
  const a = newChat(), b = newChat(), c = newChat()
  engines.set(a, asking); engines.set(b, asking)
  send(a)
  expect(await waitFor(() => execOf(a)?.waitingForPerson)).toBe(true)
  send(b)
  expect(await waitFor(() => execOf(b)?.waitingForPerson)).toBe(true)
  engines.set(c, async () => {})
  const started = send(c)
  expect(started.queuePosition).toBe(1)
  expect(started.queueHeld).toBe('cards')
  expect(rt.queueSnapshot(c).held).toBe('cards')
  // one card answered and that answer ends: c goes on
  const e = execOf(a)!
  e.answer(e.openRequests()[0]!.request.requestId, 'ask_user', ['x'])
  expect(await waitFor(() => rt.queuedCount() === 0)).toBe(true)
  const f = execOf(b)!
  f.answer(f.openRequests()[0]!.request.requestId, 'ask_user', ['x'])
}, 30_000)

test('every slot working on an answer: the normal line, no held reason', async () => {
  await setup('busy', 1)
  const a = newChat(), b = newChat()
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  engines.set(a, () => gate)
  send(a)
  expect(await waitFor(() => rt.slotsInUse() === 1)).toBe(true)
  engines.set(b, async () => {})
  const started = send(b)
  expect(started.queuePosition).toBe(1)
  expect(started.queueHeld).toBeUndefined()
  expect(rt.queueSnapshot(b).held).toBeUndefined()
  open()
  expect(await waitFor(() => rt.queuedCount() === 0)).toBe(true)
}, 30_000)
