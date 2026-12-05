// Folder sync on the computer: the edge cases of the audit of #1028 (docs/decisions/20261202-folder-sync.md, "Desktop
// app"; desktop/src/main/sync/). The engine runs against the real server, as in e-folder-sync.test.ts. Fixture: alice
// and dave edit the team project "Edges".
//
// Covered: a received file that cannot be written waits and is written later, never sent back over the team's change;
// two projects never link one folder (or nested ones); a case-only rename that cannot be taken keeps the old name;
// online-only cloud files are skipped and listed (a stub); a folder over the file cap sends and receives nothing; a
// subfolder limited later keeps its copies here and the sync goes on; every new line has its words in every language.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { componentC } from '../../server/src/team-files/component'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncOf } from '../../server/src/sync/service'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { SyncStore } from '../../desktop/src/main/sync/state'
import { onlineOnly, scanFolder } from '../../desktop/src/main/sync/read'
import { FolderSync, type FolderSyncOptions, type SyncAsk, type SyncHttp } from '../../desktop/src/main/sync/engine'
import { cloudFolder, TerminalHost } from '../../desktop/src/main/terminal'
import { STRINGS } from '../../desktop/src/common/i18n'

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
let ids: Record<'alice' | 'dave', string>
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
function computer(c: Client, person: string, o: { root?: string; store?: SyncStore; http?: SyncHttp; stableMs?: number; sleep?: (ms: number) => Promise<void>; extra?: Partial<FolderSyncOptions> } = {}): Computer {
  const root = o.root ?? fresh()
  const store = o.store ?? new SyncStore(path.join(base, `ud${++n}`, 'folder-sync'))
  const me: Computer = { root, store, busy: { on: false }, asks: [], answer: 'yes', sync: null as never }
  me.sync = new FolderSync({
    key: `team/${person}/${projectId}`, root, store, http: o.http ?? httpOf(c), words, stableMs: o.stableMs ?? 0,
    trash: async (abs) => { fs.rmSync(abs); return true },
    running: async () => me.busy.on,
    tmpDir: path.join(base, `tmp${n}`),
    sleep: o.sleep ?? (async () => {}),
    ...o.extra,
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
  ids = { alice: a.id, dave: d.id }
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

describe('what can be linked', () => {
  test('two projects never link one folder, a folder inside another\'s or around it', () => {
    const ud = path.join(base, `host${++n}`)
    fs.mkdirSync(ud, { recursive: true })
    const t = new TerminalHost({ userData: ud, helper: null, program: 'test', version: '0', send: () => {} })
    const site = fresh('Site')
    const other = fresh('Other')
    t.setContext('team', 'c1', { id: 'p1', name: 'One' })
    expect(t.setProjectFolder(site)).toBeNull()
    // the same project may choose its folder again
    expect(t.setProjectFolder(site)).toBeNull()
    t.setContext('team', 'c2', { id: 'p2', name: 'Two' })
    expect(t.setProjectFolder(site)).toEqual({ overlap: site })
    fs.mkdirSync(path.join(site, 'sub'))
    expect(t.setProjectFolder(path.join(site, 'sub'))).toEqual({ overlap: site })
    expect(t.setProjectFolder(path.dirname(site))).toEqual({ overlap: site })
    // another team's project counts too (one folder, one sync)
    t.setContext('team2', 'c3', { id: 'p3', name: 'Three' })
    expect(t.setProjectFolder(site)).toEqual({ overlap: site })
    t.setContext('team', 'c2', { id: 'p2', name: 'Two' })
    expect(t.setProjectFolder(other)).toBeNull()
    expect(t.folder().path).toBe(other)
    // linked before this check (an older app): never synced, said on the pane with Choose folder
    const saved = (t as unknown as { saved: { projects: Record<string, string> } }).saved
    saved.projects['team/p2'] = path.join(site, 'sub')
    expect(t.state().sync).toMatchObject({ state: 'off', off: 'overlap' })
  })

  test('a cloud app\'s folder has its own words', () => {
    const home = '/Users/x'
    expect(cloudFolder('/Users/x/Library/Mobile Documents/com~apple~CloudDocs/Site', home)).toBe(true)
    expect(cloudFolder('/Users/x/Library/CloudStorage/Dropbox/Site', home)).toBe(true)
    expect(cloudFolder('/Users/x/Dropbox/Site', home)).toBe(true)
    expect(cloudFolder('/Users/x/Projects/Site', home)).toBe(false)
  })
})

describe('names, cloud files, the file cap, limited subfolders', () => {
  test('a case-only rename this computer cannot take keeps the old name (never trashed)', async () => {
    const { a, d } = await pair()
    put(d.root, 'notes/readme.txt', 'hello\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // dave renames it in case only; alice still has the old name (the received name is refused next to it)
    fs.renameSync(path.join(d.root, 'notes/readme.txt'), path.join(d.root, 'notes/tmp.txt'))
    await run(d, daveChat)
    fs.renameSync(path.join(d.root, 'notes/tmp.txt'), path.join(d.root, 'notes/README.txt'))
    await run(d, daveChat)
    expect(fs.readdirSync(teamFile('notes'))).toEqual(['README.txt'])
    // alice: one receive with the delete of the old name and the new name, while her old name is there
    put(a.root, 'notes/readme.txt', 'hello\n')
    const r = await run(a, aliceChat)
    expect(r.problems).toContain('notes/README.txt')
    expect(fs.readdirSync(path.join(a.root, 'notes'))).toEqual(['readme.txt'])
    expect(read(a.root, 'notes/readme.txt')).toBe('hello\n')
    // kept here only: not sent back to the team as the old name
    await run(a, aliceChat)
    expect(fs.readdirSync(teamFile('notes'))).toEqual(['README.txt'])
  })

  test('online-only cloud files (a stub of the Windows attributes) are skipped and listed, never read, written or deleted', async () => {
    expect(onlineOnly({ size: 10, blocks: 0 }, 'win32')).toBe(true)
    expect(onlineOnly({ size: 10, blocks: 8 }, 'win32')).toBe(false)
    expect(onlineOnly({ size: 0, blocks: 0 }, 'win32')).toBe(false)
    expect(onlineOnly({ size: 10, blocks: 0 }, 'darwin')).toBe(false)
    const cloud = new Set<number>()
    const online = (st: fs.Stats) => cloud.has(st.ino)
    const a = computer(alice, 'alice', { extra: { online } })
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    put(d.root, 'cloud/doc.txt', 'v1\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // alice's copy goes online-only (her cloud app freed its space); a new online-only file appears too
    cloud.add(fs.statSync(path.join(a.root, 'cloud/doc.txt')).ino)
    put(a.root, 'cloud/new.txt', 'only in the cloud\n')
    cloud.add(fs.statSync(path.join(a.root, 'cloud/new.txt')).ino)
    expect(scanFolder(a.root, { online }).online.sort()).toEqual(['cloud/doc.txt', 'cloud/new.txt'])
    put(d.root, 'cloud/doc.txt', 'v2 dave\n')
    await run(d, daveChat)
    const r = await run(a, aliceChat)
    expect(r.onlineOnly.sort()).toEqual(['cloud/doc.txt', 'cloud/new.txt'])
    expect(r.sent).toBe(0)
    // not written over, not sent as new, not sent as deleted
    expect(read(a.root, 'cloud/doc.txt')).toBe('v1\n')
    expect(fs.existsSync(teamFile('cloud/new.txt'))).toBe(false)
    expect(fs.readFileSync(teamFile('cloud/doc.txt'), 'utf8')).toBe('v2 dave\n')
  })

  test('more files than one sync reads: nothing is sent or received, said as too_many_files', async () => {
    const { a, d } = await pair()
    const many = computer(alice, 'alice', { root: a.root, store: a.store, extra: { maxFiles: 3 } })
    for (let i = 0; i < 5; i++) put(a.root, `many/f${i}.txt`, `${i}\n`)
    put(d.root, 'from-dave.txt', 'dave\n')
    await run(d, daveChat)
    const r = await run(many, aliceChat)
    expect(r).toMatchObject({ outcome: 'off', off: 'too_many_files', sent: 0, received: 0 })
    expect(fs.existsSync(teamFile('many/f0.txt'))).toBe(false)
    expect(fs.existsSync(path.join(a.root, 'from-dave.txt'))).toBe(false)
  })

  test('a subfolder limited later: the copies here stay, the sync goes on, one line names it', async () => {
    const { a, d } = await pair()
    put(d.root, 'hr/pay.txt', 'pay\n')
    put(d.root, 'open.txt', 'open\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, `${folder}/hr`).id, { rules: [{ subjectType: 'user', subjectId: ids.alice, access: 'write' }, { subjectType: 'user', subjectId: ids.dave, access: 'write' }], limited: true }, null)
    // alice edits a file inside it and one outside: the team refuses the first, so only the other is sent
    put(a.root, 'hr/pay.txt', 'pay alice\n')
    put(a.root, 'open.txt', 'open alice\n')
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(r.limitedHere).toEqual(['hr'])
    expect(fs.readFileSync(teamFile('open.txt'), 'utf8')).toBe('open alice\n')
    expect(fs.readFileSync(teamFile('hr/pay.txt'), 'utf8')).toBe('pay\n')
    expect(read(a.root, 'hr/pay.txt')).toBe('pay alice\n')
    const again = await run(a, aliceChat)
    expect(again).toMatchObject({ outcome: 'synced', sent: 0, limitedHere: ['hr'] })
  })

  test('every new line has its words in every language; Korean says what to do', () => {
    for (const table of Object.values(STRINGS) as Record<string, string>[]) {
      for (const k of ['sync.offCloud', 'sync.offOverlap', 'sync.onlineOnly', 'sync.limitedLater', 'sync.offMany', 'sync.offOther']) expect(table[k]?.length).toBeGreaterThan(20)
    }
    const ko = STRINGS.ko as Record<string, string>
    expect(ko['sync.offCloud']).toContain('iCloud·Dropbox 같은 클라우드 폴더 밖의 폴더를 골라 주세요')
    expect(ko['sync.limitedLater']).toContain('이 폴더들은 이제 권한이 걸려서 동기화하지 않아요. 이 컴퓨터의 사본은 그대로 있어요.'.slice(0, -1))
  })
})
