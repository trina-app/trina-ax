// Folder sync on the computer: the edge cases of the audit of #1028 (docs/decisions/20261202-folder-sync.md, "Desktop
// app"; desktop/src/main/sync/). The engine runs against the real server, as in e-folder-sync.test.ts. Fixture: alice
// and dave edit the team project "Edges".
//
// Covered: a received file that cannot be written waits and is written later, never sent back over the team's change.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { componentC } from '../../server/src/team-files/component'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncOf } from '../../server/src/sync/service'
import { SyncStore } from '../../desktop/src/main/sync/state'
import { FolderSync, type SyncAsk, type SyncHttp } from '../../desktop/src/main/sync/engine'

setDefaultTimeout(30_000)
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e-folder-sync-edges-')))
afterAll(() => {
  if (!base.startsWith(fs.realpathSync(os.tmpdir()))) return
  // a test may leave a folder read only
  const open = (d: string) => { try { fs.chmodSync(d, 0o755); for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) open(path.join(d, e.name)) } catch {} }
  open(base)
  fs.rmSync(base, { recursive: true, force: true })
})
let n = 0
const fresh = (name = 'Edges') => { const d = path.join(base, `c${++n}`, name); fs.mkdirSync(d, { recursive: true }); return d }
const put = (root: string, rel: string, data: string | Buffer) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data) }
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0

let h: Harness
let alice: Client, dave: Client
let projectId: string, folder: string
let aliceChat: string, daveChat: string
const teamFile = (rel: string) => path.join(componentC(h.ctx).files.root, folder, rel)

function httpOf(c: Client): SyncHttp {
  const headers = (extra: Record<string, string> = {}) => ({ cookie: c.cookie!, ...extra })
  const body = async (res: Response) => { try { return await res.json() } catch { return null } }
  return {
    json: async (method, p, b) => { const res = await c.raw(method, p, b); return { status: res.status, body: await body(res) } },
    download: async (p, file, max) => {
      const res = await h.fetch(p, { headers: headers() })
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > max) throw new Error('too large')
      fs.writeFileSync(file, buf, { mode: 0o600, flag: 'wx' })
      return res.status
    },
    form: async (p, fields, file) => {
      const form = new FormData()
      for (const [k, v] of Object.entries(fields)) form.set(k, v)
      form.set('file', new File([new Uint8Array(file)], 'send.zip'))
      const res = await h.fetch(p, { method: 'POST', body: form, headers: headers({ 'x-mycel-csrf': '1' }) })
      return { status: res.status, body: await body(res) }
    },
    put: async (p, bytes) => {
      const res = await h.fetch(p, { method: 'PUT', body: new Uint8Array(bytes), headers: headers({ 'x-mycel-csrf': '1', 'content-type': 'application/octet-stream' }) })
      return { status: res.status, body: await body(res) }
    },
  }
}

const words = { teamCopy: 'Team version', yourCopy: 'Your version', beforeLinking: (x: string) => `${x} (before linking)` }
interface Computer { sync: FolderSync; root: string; store: SyncStore; busy: { on: boolean }; asks: SyncAsk[]; answer: 'yes' | 'team' | 'no' | 'none' }
function computer(c: Client, person: string, o: { root?: string; store?: SyncStore; http?: SyncHttp; stableMs?: number; sleep?: (ms: number) => Promise<void>; platform?: NodeJS.Platform } = {}): Computer {
  const root = o.root ?? fresh()
  const store = o.store ?? new SyncStore(path.join(base, `ud${++n}`, 'folder-sync'))
  const me: Computer = { root, store, busy: { on: false }, asks: [], answer: 'yes', sync: null as never }
  me.sync = new FolderSync({
    key: `team/${person}/${projectId}`, root, store, http: o.http ?? httpOf(c), words, stableMs: o.stableMs ?? 0,
    trash: async (abs) => { fs.rmSync(abs); return true },
    running: async () => me.busy.on,
    tmpDir: path.join(base, `tmp${n}`),
    sleep: o.sleep ?? (async () => {}),
    ...(o.platform ? { platform: o.platform } : {}),
  })
  return me
}
const ask = (me: Computer) => async (a: SyncAsk) => { me.asks.push(a); return me.answer }
const run = (me: Computer, chatId: string) => me.sync.sync({ chatId, ask: ask(me), retryMs: 0 })

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('e-folder-sync-edges')
  const owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  const d = await addMember(h, owner, { username: 'dave' })
  alice = a.client; dave = d.client
  const p = await alice.call('POST', '/api/projects', { name: 'Edges', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: d.id }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  aliceChat = (await alice.call('POST', '/api/chats', { projectId })).id
  daveChat = (await dave.call('POST', '/api/chats', { projectId })).id
}, 60_000)
afterAll(() => h?.close())
afterEach(() => { (syncOf(h.ctx) as unknown as { recent: Map<string, number[]> }).recent.clear() })

/** alice and dave, both linked and in step */
async function pair() {
  const a = computer(alice, 'alice')
  const d = computer(dave, 'dave')
  expect((await run(a, aliceChat)).outcome).toBe('synced')
  expect((await run(d, daveChat)).outcome).toBe('synced')
  return { a, d }
}

describe('a received file that cannot be written', () => {
  test.skipIf(asRoot || process.platform === 'win32')('waits, is never sent back over the team\'s change, and is written once it can be', async () => {
    const { a, d } = await pair()
    put(d.root, 'locked/a.txt', 'v1\n')
    put(d.root, 'locked/b.txt', 'b1\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    expect(read(a.root, 'locked/a.txt')).toBe('v1\n')
    // the folder is locked on alice's computer (read only); dave changes both files
    fs.chmodSync(path.join(a.root, 'locked'), 0o555)
    put(d.root, 'locked/a.txt', 'v2 dave\n')
    put(d.root, 'locked/b.txt', 'b2 dave\n')
    await run(d, daveChat)
    const r1 = await run(a, aliceChat)
    expect(r1.problems).toEqual(expect.arrayContaining(['locked/a.txt', 'locked/b.txt']))
    expect(read(a.root, 'locked/a.txt')).toBe('v1\n')
    // alice edits the old bytes (the file itself is writable): the edit is not sent, dave's change stays on the team
    fs.writeFileSync(path.join(a.root, 'locked/a.txt'), 'v1 alice\n')
    const r2 = await run(a, aliceChat)
    expect(r2.sent).toBe(0)
    expect(fs.readFileSync(teamFile('locked/a.txt'), 'utf8')).toBe('v2 dave\n')
    // unlocked: dave's files are written; alice's edit stays beside as her copy and goes to the team as a new file
    fs.chmodSync(path.join(a.root, 'locked'), 0o755)
    const r3 = await run(a, aliceChat)
    expect(r3.problems).toEqual([])
    expect(read(a.root, 'locked/a.txt')).toBe('v2 dave\n')
    expect(read(a.root, 'locked/b.txt')).toBe('b2 dave\n')
    const mine = fs.readdirSync(path.join(a.root, 'locked')).find((f) => f.startsWith('a (Your version '))
    expect(mine && read(a.root, `locked/${mine}`)).toBe('v1 alice\n')
    await run(a, aliceChat)
    expect(fs.readFileSync(teamFile('locked/a.txt'), 'utf8')).toBe('v2 dave\n')
    expect(fs.readFileSync(teamFile(`locked/${mine}`), 'utf8')).toBe('v1 alice\n')
    // nothing waits any more
    expect(fs.readdirSync(a.store.againDir(`team/alice/${projectId}`)).length).toBe(0)
  })
})
