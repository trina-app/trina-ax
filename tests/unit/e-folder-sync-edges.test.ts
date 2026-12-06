// Folder sync on the computer: the edge cases of the audit of #1028 (docs/decisions/20261202-folder-sync.md, "Desktop
// app"; desktop/src/main/sync/). The engine runs against the real server, as in e-folder-sync.test.ts. Fixture: alice
// and dave edit the team project "Edges".
//
// Covered: a received file that cannot be written waits and is written later, never sent back over the team's change;
// two projects never link one folder (or nested ones); a case-only rename that cannot be taken keeps the old name;
// online-only cloud files are skipped and listed (a stub); a folder over the file cap sends and receives nothing; a
// subfolder limited later keeps its copies here and the sync goes on; every new line has its words in every language.
// Without a code change (the audit's list): recover() after a crash in a receive; a reader's computer; a waking server
// (502/503/504 retried while retryMs lasts); the two-look stable check; Windows paths over 260 characters; empty, CRLF
// and BOM files both ways. (A reshare of a solo chat is not reachable here: a chat without a project has no folder sync.)
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { componentC } from '../../server/src/team-files/component'
import { configureSyncGit } from '../../server/src/sync/git'
import { foldRenamed, syncOf } from '../../server/src/sync/service'
import { authorize } from '../../server/src/policy/authorize'
import { loadPrincipal, RuleSet } from '../../server/src/policy/access'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { SyncStore } from '../../desktop/src/main/sync/state'
import { onlineOnly, scanFolder } from '../../desktop/src/main/sync/read'
import { FolderSync, type FolderSyncOptions, type SyncAsk, type SyncHttp, type SyncReport } from '../../desktop/src/main/sync/engine'
import { cloudFolder, TerminalHost } from '../../desktop/src/main/terminal'
import { STRINGS } from '../../desktop/src/common/i18n'
import { tr } from '../../server/src/chat/i18n'
import { personLocale } from '../../server/src/files/media-text'

setDefaultTimeout(30_000)
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e-folder-sync-edges-')))
afterAll(() => {
  if (!base.startsWith(fs.realpathSync(os.tmpdir()))) return
  // a test may leave a folder read only
  const open = (d: string) => { try { fs.chmodSync(d, 0o755); for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) open(path.join(d, e.name)) } catch {} }
  open(base)
  fs.rmSync(base, { recursive: true, force: true })
})
/** A folder on a case-sensitive disk (Linux: the temp folder itself; a Mac: a small case-sensitive disk image made
 * for the test), or null where none can be made. Detached at the end. */
const mounts: string[] = []
afterAll(() => { for (const m of mounts) { spawnSync('hdiutil', ['detach', m, '-force'], { stdio: 'ignore' }); fs.rmSync(path.dirname(m), { recursive: true, force: true }) } })
function caseSensitiveDir(name: string): string | null {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'))
  fs.writeFileSync(path.join(probe, 'a'), '')
  if (!fs.existsSync(path.join(probe, 'A'))) { const d = path.join(probe, name); fs.mkdirSync(d); return d }
  if (process.platform !== 'darwin') return null
  const img = path.join(probe, `cs${++n}.sparseimage`)
  const at = path.join(probe, `mount${n}`)
  fs.mkdirSync(at)
  if (spawnSync('hdiutil', ['create', '-quiet', '-size', '32m', '-fs', 'Case-sensitive APFS', '-volname', `cs${n}`, '-type', 'SPARSE', img.replace(/\.sparseimage$/, '')], { stdio: 'ignore' }).status !== 0) return null
  if (spawnSync('hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', at, img], { stdio: 'ignore' }).status !== 0) return null
  mounts.push(at)
  const d = path.join(fs.realpathSync(at), name)
  fs.mkdirSync(d)
  return d
}
let n = 0
const fresh = (name = 'Edges') => { const d = path.join(base, `c${++n}`, name); fs.mkdirSync(d, { recursive: true }); return d }
const put = (root: string, rel: string, data: string | Buffer) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data) }
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0

let h: Harness
let alice: Client, dave: Client, carol: Client
let ids: Record<'alice' | 'dave' | 'carol', string>
let projectId: string, folder: string
let aliceChat: string, daveChat: string, carolChat: string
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
  const c = await addMember(h, owner, { username: 'carol' })
  alice = a.client; dave = d.client; carol = c.client
  ids = { alice: a.id, dave: d.id, carol: c.id }
  const p = await alice.call('POST', '/api/projects', { name: 'Edges', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: d.id }, { subjectType: 'user', subjectId: c.id }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  // carol reads only
  const row = ensureFolderRow(h.ctx.db, folder)
  const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
    .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === c.id ? 'read' as const : r.access as 'read' | 'write' }))
  if (!rules.some((r) => r.subjectId === c.id)) rules.push({ subjectType: 'user', subjectId: c.id, access: 'read' })
  if (!rules.some((r) => r.subjectId === d.id)) rules.push({ subjectType: 'user', subjectId: d.id, access: 'write' })
  writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
  carolChat = (await carol.call('POST', '/api/chats', { projectId })).id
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
    // nothing linked; the pane's sync line says why (with Choose folder)
    expect(t.folder().chosen).toBe(false)
    expect(t.state().sync).toMatchObject({ state: 'off', off: 'overlap' })
    fs.mkdirSync(path.join(site, 'sub'))
    expect(t.setProjectFolder(path.join(site, 'sub'))).toEqual({ overlap: site })
    expect(t.setProjectFolder(path.dirname(site))).toEqual({ overlap: site })
    // another team's project counts too (one folder, one sync)
    t.setContext('team2', 'c3', { id: 'p3', name: 'Three' })
    expect(t.setProjectFolder(site)).toEqual({ overlap: site })
    t.setContext('team', 'c2', { id: 'p2', name: 'Two' })
    expect(t.setProjectFolder(other)).toBeNull()
    expect(t.folder().path).toBe(other)
    expect(t.state().sync?.off).not.toBe('overlap')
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
  test('a case-only rename on another computer arrives here; a file edited here keeps its old name (never trashed)', async () => {
    const { a, d } = await pair()
    put(d.root, 'notes/readme.txt', 'hello\n')
    put(d.root, 'notes/todo.txt', 'one\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // dave renames both in case only, in two steps (a name in between), as a person might
    for (const [from, to] of [['readme.txt', 'README.txt'], ['todo.txt', 'TODO.txt']]) {
      fs.renameSync(path.join(d.root, 'notes', from), path.join(d.root, 'notes/tmp.txt'))
      await run(d, daveChat)
      fs.renameSync(path.join(d.root, 'notes/tmp.txt'), path.join(d.root, 'notes', to))
      await run(d, daveChat)
    }
    expect(fs.readdirSync(teamFile('notes')).sort()).toEqual(['README.txt', 'TODO.txt'])
    // alice: one receive with the deletes of the old names and the new names. readme.txt has no edit here: it takes
    // the new name. todo.txt was edited here: it keeps its old name, kept here only, and nothing of hers is lost
    put(a.root, 'notes/todo.txt', 'one (alice)\n')
    const r = await run(a, aliceChat)
    expect(r.problems).toContain('notes/TODO.txt')
    expect(r.problems).not.toContain('notes/README.txt')
    expect(fs.readdirSync(path.join(a.root, 'notes')).sort()).toEqual(['README.txt', 'todo.txt'])
    expect(read(a.root, 'notes/README.txt')).toBe('hello\n')
    expect(read(a.root, 'notes/todo.txt')).toBe('one (alice)\n')
    // kept here only: not sent back to the team as the old name
    await run(a, aliceChat)
    expect(fs.readdirSync(teamFile('notes')).sort()).toEqual(['README.txt', 'TODO.txt'])
  })

  test('a case-only rename sent in one step goes through (QA 2026-12-06): the team and the other computer get the new name', async () => {
    const { a, d } = await pair()
    put(d.root, 'Docs/Readme.md', '# Read me\n')
    put(d.root, 'Docs/Guide.md', '# Guide\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // the same bytes (a move), and new bytes with the rename (a delete and a write)
    fs.renameSync(path.join(d.root, 'Docs/Readme.md'), path.join(d.root, 'Docs/README.md'))
    fs.renameSync(path.join(d.root, 'Docs/Guide.md'), path.join(d.root, 'Docs/GUIDE.md'))
    put(d.root, 'Docs/GUIDE.md', '# Guide, longer\n')
    const sent = await run(d, daveChat)
    expect(sent.outcome).toBe('synced')
    expect(fs.readdirSync(teamFile('Docs')).sort()).toEqual(['GUIDE.md', 'README.md'])
    expect(fs.readFileSync(teamFile('Docs/GUIDE.md'), 'utf8')).toBe('# Guide, longer\n')
    // the next run is quiet, and the sync goes on
    put(d.root, 'after.txt', 'still syncing\n')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    expect(fs.readFileSync(teamFile('after.txt'), 'utf8')).toBe('still syncing\n')
    const got = await run(a, aliceChat)
    expect(got.outcome).toBe('synced')
    expect(fs.readdirSync(path.join(a.root, 'Docs')).sort()).toEqual(['GUIDE.md', 'README.md'])
    expect(read(a.root, 'Docs/README.md')).toBe('# Read me\n')
    expect(read(a.root, 'Docs/GUIDE.md')).toBe('# Guide, longer\n')
  })

  test('a case-sensitive computer holding both spellings: a team case-only rename never overwrites its own file (review of #1117)', async () => {
    const root = caseSensitiveDir('Edges')
    if (!root) { console.warn('no case-sensitive disk here: skipped'); return }
    const d = computer(dave, 'dave')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    // both directions, so whichever spelling the disk lists first is the one already synced in one of them
    const pairs = [['One', 'README.md', 'Readme.md'], ['Two', 'Readme.md', 'README.md']] as const
    for (const [dir, synced] of pairs) put(d.root, `${dir}/${synced}`, `# team ${dir}\n`)
    await run(d, daveChat)
    // alice's computer: a case-sensitive disk with the first spelling synced
    const store = new SyncStore(path.join(base, `ud${++n}`, 'folder-sync'))
    const a = computer(alice, 'alice', { root, store })
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    // her own file under the other spelling beside it, not sent yet
    for (const [dir, , mine] of pairs) put(root, `${dir}/${mine}`, `# my own ${dir}\n`)
    // dave renames each to the other spelling in case only, with the same bytes
    for (const [dir, synced, mine] of pairs) fs.renameSync(path.join(d.root, dir, synced), path.join(d.root, dir, mine))
    expect((await run(d, daveChat)).outcome).toBe('synced')
    // alice's receive alone (before her own send, which the team refuses as two names that are one on a Mac or
    // Windows): her own file is never written over or renamed onto
    const r = { outcome: 'synced', received: 0, sent: 0, combine: [], problems: [], held: 0, unsent: 0, trashed: 0, notDeleted: 0, localOnly: 0, onlineOnly: [], limitedHere: [] } as unknown as SyncReport
    const eng = a.sync as unknown as { locked<T>(fn: () => Promise<T>): Promise<T>; receive(chatId: string, until: number, r: SyncReport): Promise<void> }
    await eng.locked(() => eng.receive(aliceChat, 0, r))
    for (const [dir, , mine] of pairs) {
      expect(read(root, `${dir}/${mine}`)).toBe(`# my own ${dir}\n`)
      // the team's bytes are not lost: on the team under the new name (the old name here, unedited, may follow the
      // team's delete to the trash, as any unedited file does)
      expect(fs.readFileSync(teamFile(`${dir}/${mine}`), 'utf8')).toBe(`# team ${dir}\n`)
    }
  })

  test('a case-sensitive team disk (Linux) takes the rename too: the old spelling is no look-alike of the new one; the delete goes first', () => {
    fs.mkdirSync(teamFile('Case'), { recursive: true })
    fs.writeFileSync(teamFile('Case/Notes.md'), 'n\n')
    // as a Linux server's disk sees names: exactly
    const fx = { ...componentC(h.ctx).files.fx, caseInsensitive: false }
    const rules = RuleSet.fromDb(h.ctx.db)
    const me = loadPrincipal(h.ctx.db, ids.alice)!
    const want = `${folder}/Case/NOTES.md`
    expect(() => authorize(fx, rules, me, want, 'write', { mustExist: false })).toThrow(/almost the same name/)
    expect(authorize(fx, rules, me, want, 'write', { mustExist: false, renaming: `${folder}/Case/Notes.md`.split('/') }).rel).toBe(want)
    // only the entry being renamed: a rename of another entry is still refused next to this look-alike
    expect(() => authorize(fx, rules, me, want, 'write', { mustExist: false, renaming: `${folder}/Case/Other.md`.split('/') })).toThrow(/almost the same name/)
    // a send's delete that frees the new spelling of a write goes first; an unrelated delete does not
    expect([...foldRenamed(['Docs/Readme.md', 'old.txt'], ['Docs/README.md', 'new.txt'])]).toEqual(['Docs/Readme.md'])
    expect([...foldRenamed(['a.txt'], ['a.txt'])]).toEqual([])
  })

  test('every refusal reads as a plain line (QA 2026-12-06): known reasons by name, the server\'s own words when it sends some, never a bare "didn\'t sync"', () => {
    const me = computer(alice, 'alice')
    const why = (status: number, error: Record<string, unknown>) => {
      try { (me.sync as unknown as { refusal(r: { status: number; body: unknown }): never }).refusal({ status, body: { error } }) } catch (e) { return { off: (e as { why: string }).why, said: (e as { said?: string }).said } }
      throw new Error('not refused')
    }
    // a look-alike name in the team folder: its own words (fields say which name)
    expect(why(409, { code: 'conflict', message: "'Readme.md' already has almost the same name.", fields: { path: 'x' } })).toEqual({ off: 'other', said: "'Readme.md' already has almost the same name." })
    // a name the team cannot keep, read only: the pane's own sentences
    expect(why(400, { code: 'validation', message: 'two names that are one on a Mac or Windows', params: { reason: 'bad_path' } })).toEqual({ off: 'bad_path', said: undefined })
    expect(why(403, { code: 'forbidden', message: 'x', params: { reason: 'read_only' } })).toEqual({ off: 'read_only', said: undefined })
    // a reason this app does not know yet, with the server's sentence: shown as it is
    expect(why(409, { code: 'conflict', message: 'Something new, said plainly.', params: { reason: 'brand_new' } })).toEqual({ off: 'other', said: 'Something new, said plainly.' })
    // a bare 409 (the team changed the folder at that moment): tried again at the next run
    expect(why(409, { code: 'conflict', message: 'Someone else changed this.' })).toEqual({ off: 'busy', said: undefined })
    for (const table of Object.values(STRINGS) as Record<string, string>[]) for (const k of ['sync.offBadPath', 'sync.readOnly', 'sync.offBusy']) expect(table[k]?.length).toBeGreaterThan(10)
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

  test('a subfolder limited later that the sender cannot even read: the team names nothing, the pane says left_out (not "other")', async () => {
    const { a, d } = await pair()
    put(d.root, 'secret/plan.txt', 'plan\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    writeFolderAccess(h.ctx.db, ensureFolderRow(h.ctx.db, `${folder}/secret`).id, { rules: [{ subjectType: 'user', subjectId: ids.dave, access: 'write' }], limited: true }, null)
    put(a.root, 'secret/plan.txt', 'plan alice\n')
    const r = await run(a, aliceChat)
    expect(r).toMatchObject({ outcome: 'off', off: 'left_out' })
    expect(fs.readFileSync(teamFile('secret/plan.txt'), 'utf8')).toBe('plan\n')
    expect(read(a.root, 'secret/plan.txt')).toBe('plan alice\n')
    for (const table of Object.values(STRINGS) as Record<string, string>[]) expect(table['sync.offLeftOut']?.length).toBeGreaterThan(20)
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

describe('a chat\'s folder for someone not in the chat (QA 2026-12-06)', () => {
  // a chat with no project shared by name with dave: dave syncs it, then alice saves the chat with nobody listed (made
  // private again). carol was never in it. Both get a reason of their own and the server's sentence for the pane, never
  // "Didn't sync" ('other') or the hidden line of an older server ('old_server').
  test('taken out of the chat, and never in it: no_access with the server\'s plain sentence; the files here stay', async () => {
    const chatId = (await alice.call('POST', '/api/chats', { title: 'Edges solo' })).id
    const a = computer(alice, 'alice', { root: fresh('Edges solo') })
    put(a.root, 'story.txt', 'once\n')
    expect((await run(a, chatId)).outcome).toBe('synced')
    const audience = async (subjects: { subjectType: 'user'; subjectId: string }[]) => {
      const r = await alice.call('PUT', `/api/chats/${chatId}/audience`, { subjects })
      return r.status === 'confirm' ? alice.call('PUT', `/api/chats/${chatId}/audience`, { subjects, confirmKey: r.confirmKey }) : r
    }
    expect((await audience([{ subjectType: 'user', subjectId: ids.dave }])).status).toBe('saved')
    const d = computer(dave, 'dave', { root: fresh('Edges solo') })
    expect((await run(d, chatId)).outcome).toBe('synced')
    expect(read(d.root, 'story.txt')).toBe('once\n')
    expect((await audience([])).status).toBe('saved')
    put(d.root, 'story.txt', 'once more\n')
    const out = await run(d, chatId)
    expect(out).toMatchObject({ outcome: 'off', off: 'no_access' })
    // in dave's language (the test team: Korean)
    expect(out.message).toBe(tr('syncNoLongerInChat', personLocale(h.ctx.db, ids.dave)))
    expect(read(d.root, 'story.txt')).toBe('once more\n')
    // carol, never in the chat, links it from her computer
    const c = computer(carol, 'carol', { root: fresh('Edges solo') })
    const never = await run(c, chatId)
    expect(never).toMatchObject({ outcome: 'off', off: 'no_access' })
    expect(never.message).toBe(tr('syncNotInChat', personLocale(h.ctx.db, ids.carol)))
  })
})

describe('without a code change', () => {
  test('recover(): a crash in the middle of a receive does not send the received file back as a local edit', async () => {
    const { a, d } = await pair()
    put(d.root, 'r/a.txt', 'v1\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    put(d.root, 'r/a.txt', 'v2 dave\n')
    await run(d, daveChat)
    // the receive wrote the file and stopped before its state (the journal names it; the point did not move)
    const key = `team/alice/${projectId}`
    const st = a.store.read(key, a.root)
    fs.writeFileSync(path.join(a.root, 'r/a.txt'), 'v2 dave\n')
    a.store.write(key, { ...st, receiving: [{ path: 'r/a.txt', sha256: crypto.createHash('sha256').update('v2 dave\n').digest('hex') }] })
    const after = computer(alice, 'alice', { root: a.root, store: a.store })
    const r = await run(after, aliceChat)
    expect(r).toMatchObject({ outcome: 'synced', sent: 0 })
    expect(fs.readdirSync(path.join(a.root, 'r'))).toEqual(['a.txt'])
    expect(a.store.read(key, a.root).receiving).toEqual([])
  })

  test('a reader\'s computer: linked with no question, receives, never sends; a local edit stays with the team\'s copy beside it', async () => {
    const { d } = await pair()
    put(d.root, 'reader/a.txt', 'team\n')
    await run(d, daveChat)
    const root = fresh()
    put(root, 'mine.txt', 'mine\n')
    const c = computer(carol, 'carol', { root })
    const r1 = await run(c, carolChat)
    expect(r1.outcome).toBe('synced')
    expect(c.asks).toEqual([])
    expect(c.sync.canSend).toBe(false)
    expect(read(root, 'reader/a.txt')).toBe('team\n')
    expect(fs.existsSync(teamFile('mine.txt'))).toBe(false)
    put(root, 'reader/a.txt', 'carol\n')
    put(d.root, 'reader/a.txt', 'dave 2\n')
    await run(d, daveChat)
    const r2 = await run(c, carolChat)
    expect(r2.sent).toBe(0)
    expect(read(root, 'reader/a.txt')).toBe('carol\n')
    expect(fs.readdirSync(path.join(root, 'reader')).some((f) => f.startsWith('a (Team version '))).toBe(true)
    expect(fs.readFileSync(teamFile('reader/a.txt'), 'utf8')).toBe('dave 2\n')
  })

  test('a waking server: 502/503/504 are retried while retryMs lasts, then it is offline', async () => {
    const { a } = await pair()
    const real = httpOf(alice)
    let fails = 0
    const statuses = [502, 503, 504]
    const waking: SyncHttp = {
      json: async (m, p, b) => (fails > 0 ? { status: statuses[--fails % 3]!, body: null } : real.json(m, p, b)),
      download: async (p, f, max) => (fails > 0 ? statuses[--fails % 3]! : real.download(p, f, max)),
      form: async (p, fl, file) => (fails > 0 ? { status: statuses[--fails % 3]!, body: null } : real.form(p, fl, file)),
      put: real.put,
    }
    const waits: number[] = []
    const w = computer(alice, 'alice', { root: a.root, store: a.store, http: waking, sleep: async (ms) => { if (ms > 0) waits.push(ms) } })
    put(a.root, 'wake/a.txt', 'sent once awake\n')
    fails = 3
    const r = await w.sync.sync({ chatId: aliceChat, ask: ask(w), retryMs: 60_000 })
    expect(r).toMatchObject({ outcome: 'synced', sent: 1 })
    expect(waits).toEqual([1000, 2000, 4000])
    expect(fs.readFileSync(teamFile('wake/a.txt'), 'utf8')).toBe('sent once awake\n')
    // no time to wait: offline, nothing lost
    put(a.root, 'wake/b.txt', 'later\n')
    fails = 1
    expect((await w.sync.sync({ chatId: aliceChat, ask: ask(w), retryMs: 0 })).outcome).toBe('offline')
    expect((await w.sync.sync({ chatId: aliceChat, ask: ask(w), retryMs: 0 })).sent).toBe(1)
  })

  test('two looks: a file still being written is not sent until it stays the same', async () => {
    const { a } = await pair()
    let grow = true
    const looks = computer(alice, 'alice', { root: a.root, store: a.store, stableMs: 50, sleep: async () => { if (grow) fs.appendFileSync(path.join(a.root, 'render/out.txt'), 'more\n') } })
    put(a.root, 'render/out.txt', 'frame 1\n')
    const r1 = await run(looks, aliceChat)
    expect(r1).toMatchObject({ sent: 0, unsent: 1 })
    expect(fs.existsSync(teamFile('render/out.txt'))).toBe(false)
    grow = false
    const r2 = await run(looks, aliceChat)
    expect(r2.sent).toBe(1)
    expect(fs.readFileSync(teamFile('render/out.txt'), 'utf8')).toBe('frame 1\nmore\n')
  })

  test('Windows: a received path over 260 characters is not written (listed)', async () => {
    const { d } = await pair()
    const long = `deep/${'x'.repeat(120)}/${'y'.repeat(120)}.txt`
    put(d.root, long, 'deep\n')
    await run(d, daveChat)
    const w = computer(alice, 'alice', { extra: { platform: 'win32' } })
    const r = await run(w, aliceChat)
    expect(r.problems).toContain(long)
    expect(fs.existsSync(path.join(w.root, long))).toBe(false)
    // the same path on a Mac is written
    const m = computer(alice, 'alice')
    await run(m, aliceChat)
    expect(read(m.root, long)).toBe('deep\n')
  })

  test('empty, CRLF and BOM files keep their exact bytes both ways', async () => {
    const { a, d } = await pair()
    const bytes = { 'bytes/empty.txt': Buffer.alloc(0), 'bytes/crlf.txt': Buffer.from('one\r\ntwo\r\n'), 'bytes/bom.csv': Buffer.from('﻿a,b\r\n1,2\r\n') }
    for (const [p, b] of Object.entries(bytes)) put(d.root, p, b)
    await run(d, daveChat)
    expect((await run(a, aliceChat)).problems).toEqual([])
    for (const [p, b] of Object.entries(bytes)) {
      expect(fs.readFileSync(path.join(a.root, p)).equals(b)).toBe(true)
      expect(fs.readFileSync(teamFile(p)).equals(b)).toBe(true)
    }
    // back from alice: a CRLF edit and a BOM edit stay byte for byte
    const edits = { 'bytes/crlf.txt': Buffer.from('one\r\ntwo\r\nthree\r\n'), 'bytes/bom.csv': Buffer.from('﻿a,b\r\n3,4\r\n') }
    for (const [p, b] of Object.entries(edits)) put(a.root, p, b)
    put(a.root, 'bytes/new-empty.txt', Buffer.alloc(0))
    await run(a, aliceChat)
    for (const [p, b] of Object.entries(edits)) expect(fs.readFileSync(teamFile(p)).equals(b)).toBe(true)
    expect(fs.statSync(teamFile('bytes/new-empty.txt')).size).toBe(0)
    await run(d, daveChat)
    expect(fs.readFileSync(path.join(d.root, 'bytes/crlf.txt')).equals(edits['bytes/crlf.txt'])).toBe(true)
    expect(fs.existsSync(path.join(d.root, 'bytes/new-empty.txt'))).toBe(true)
  })
})
