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
import { AttributesUnread, onlineOnly, parseWinAttributes, placeholderCandidate, PlaceholderCheck, scanFolder, winLongPath, type LocalScan } from '../../desktop/src/main/sync/read'
import { storedZip } from '../../desktop/src/main/sync/zip'
import { FolderSync, type FolderSyncOptions, type SyncAsk, type SyncHttp, type SyncReport } from '../../desktop/src/main/sync/engine'
import { cloudFolder, TerminalHost } from '../../desktop/src/main/terminal'
import { STRINGS } from '../../desktop/src/common/i18n'
import { overlapSentence, shortFolder } from '../../desktop/src/common/terminal'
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
    t.openPanel('chat')
    expect(t.setProjectFolder(site)).toEqual({ overlap: site })
    // nothing linked; the folder panel's sync line says why (with Choose folder)
    expect(t.folder().chosen).toBe(false)
    expect(t.state().panel?.sync).toMatchObject({ state: 'off', off: 'overlap' })
    fs.mkdirSync(path.join(site, 'sub'))
    expect(t.setProjectFolder(path.join(site, 'sub'))).toEqual({ overlap: site })
    expect(t.setProjectFolder(path.dirname(site))).toEqual({ overlap: site })
    // another team's project counts too (one folder, one sync)
    t.setContext('team2', 'c3', { id: 'p3', name: 'Three' })
    expect(t.setProjectFolder(site)).toEqual({ overlap: site })
    t.setContext('team', 'c2', { id: 'p2', name: 'Two' })
    expect(t.setProjectFolder(other)).toBeNull()
    expect(t.folder().path).toBe(other)
    expect(t.state().panel?.sync?.off).not.toBe('overlap')
    // linked before this check (an older app): never synced, said on the folder panel with Choose folder
    const saved = (t as unknown as { saved: { projects: Record<string, string> } }).saved
    saved.projects['team/p2'] = path.join(site, 'sub')
    expect(t.state().panel?.sync).toMatchObject({ state: 'off', off: 'overlap' })
  })

  test('picking a folder that holds another chat\'s folder (Desktop around Desktop/Trina) says which folder and offers that chat', () => {
    // the owner, 0.53.1: a new chat, the system picker, Desktop — and "nothing happened", because Desktop/Trina was
    // another chat's folder and the refusal named neither the folder nor a way on
    const ud = path.join(base, `host${++n}`)
    fs.mkdirSync(ud, { recursive: true })
    const t = new TerminalHost({ userData: ud, helper: null, program: 'test', version: '0', send: () => {} })
    const desktop = fresh('Desktop')
    const trina = path.join(desktop, 'Trina')
    fs.mkdirSync(trina)
    // a chat with no project linked Desktop/Trina before (its own folder sync: 20261205-folder-sync-solo.md)
    t.setContext('team', 'c-old', { id: 'chat-c-old', name: 'Old chat', chat: true })
    expect(t.setProjectFolder(trina)).toBeNull()
    // a new chat with no folder picks Desktop: refused, nothing linked, and the panel names the folder and that chat
    t.setContext('team', 'c-new', { id: 'chat-c-new', name: '', chat: true })
    t.openPanel('chat')
    expect(t.setProjectFolder(desktop)).toEqual({ overlap: trina })
    expect(t.folder().chosen).toBe(false)
    expect(t.state().panel?.sync).toMatchObject({ state: 'off', off: 'overlap', overlap: trina, overlapChat: 'c-old' })
    expect(overlapSentence(t.state().panel!.sync!)).toBe('sync.offOverlap')
    // a project's folder in the way: named, no chat to open (a project is not one chat)
    t.setContext('team', 'c-p', { id: 'p9', name: 'Nine' })
    const site = fresh('Site')
    expect(t.setProjectFolder(site)).toBeNull()
    t.setContext('team', 'c-new', { id: 'chat-c-new', name: '', chat: true })
    expect(t.setProjectFolder(path.dirname(site))).toEqual({ overlap: site })
    const v = t.state().panel?.sync
    expect(v).toMatchObject({ off: 'overlap', overlap: site })
    expect(v?.overlapChat).toBeUndefined()
    // …and the neutral sentence ("another chat or project"), never "unlink it in that chat"
    expect(overlapSentence(v!)).toBe('sync.offOverlapOther')
    // another team's chat in the way: no chat of this team to open, the neutral sentence too
    t.setContext('team2', 'c-x', { id: 'chat-c-x', name: '', chat: true })
    const far = fresh('Far')
    expect(t.setProjectFolder(far)).toBeNull()
    t.setContext('team', 'c-new', { id: 'chat-c-new', name: '', chat: true })
    expect(t.setProjectFolder(path.dirname(far))).toEqual({ overlap: far })
    const w = t.state().panel?.sync
    expect(w).toMatchObject({ off: 'overlap', overlap: far })
    expect(w?.overlapChat).toBeUndefined()
    expect(overlapSentence(w!)).toBe('sync.offOverlapOther')
    // another folder links: the line goes
    const other = fresh('Other')
    expect(t.setProjectFolder(other)).toBeNull()
    expect(t.state().panel?.sync?.off).not.toBe('overlap')
    // the sentence names the folder in every language
    for (const [lang, words] of Object.entries(STRINGS)) {
      const w = words as Record<string, string>
      expect(`${lang}: ${w['sync.offOverlap']}`).toContain('{folder}')
      expect(`${lang}: ${w['sync.offOverlapOther']}`).toContain('{folder}')
      expect(w['sync.offOverlapOther']).not.toBe(w['sync.offOverlap'])
    }
    // the folder is shown from ~ also when Windows gives the home in another letter case
    expect(shortFolder('c:\\users\\x\\Desktop\\Trina', 'C:\\Users\\x')).toBe('~\\Desktop\\Trina')
    expect(shortFolder('/Users/X/Desktop', '/Users/x')).toBe('/Users/X/Desktop')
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
    // a name the team cannot keep, read only: the folder panel's own sentences
    expect(why(400, { code: 'validation', message: 'two names that are one on a Mac or Windows', params: { reason: 'bad_path' } })).toEqual({ off: 'bad_path', said: undefined })
    expect(why(403, { code: 'forbidden', message: 'x', params: { reason: 'read_only' } })).toEqual({ off: 'read_only', said: undefined })
    // a reason this app does not know yet, with the server's sentence: shown as it is
    expect(why(409, { code: 'conflict', message: 'Something new, said plainly.', params: { reason: 'brand_new' } })).toEqual({ off: 'other', said: 'Something new, said plainly.' })
    // a bare 409 (the team changed the folder at that moment): tried again at the next run
    expect(why(409, { code: 'conflict', message: 'Someone else changed this.' })).toEqual({ off: 'busy', said: undefined })
    for (const table of Object.values(STRINGS) as Record<string, string>[]) for (const k of ['sync.offBadPath', 'sync.readOnly', 'sync.offBusy']) expect(table[k]?.length).toBeGreaterThan(10)
  })

  test('online-only cloud files (a stub of the Windows attributes) are skipped and listed, never read, written or deleted', async () => {
    expect(onlineOnly({ size: 10, blocks: 0 }, 0x400000, 'win32')).toBe(true)
    expect(onlineOnly({ size: 10, blocks: 8 }, 0x400000, 'win32')).toBe(false)
    expect(onlineOnly({ size: 0, blocks: 0 }, undefined, 'win32')).toBe(false)
    expect(onlineOnly({ size: 10, blocks: 0 }, undefined, 'darwin')).toBe(false)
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

  test('a subfolder limited later that the sender cannot even read: the team names nothing, the folder panel says left_out (not "other")', async () => {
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
      for (const k of ['sync.offCloud', 'sync.offOverlap', 'sync.onlineOnly', 'sync.badNames', 'sync.limitedLater', 'sync.offMany', 'sync.offOther']) expect(table[k]?.length).toBeGreaterThan(20)
    }
    const ko = STRINGS.ko as Record<string, string>
    expect(ko['sync.offCloud']).toContain('iCloud·Dropbox 같은 클라우드 폴더 밖의 폴더를 골라 주세요')
    expect(ko['sync.limitedLater']).toContain('이 폴더들은 이제 권한이 걸려서 동기화하지 않아요. 이 컴퓨터의 사본은 그대로 있어요.'.slice(0, -1))
  })
})

describe('a chat\'s folder for someone not in the chat (QA 2026-12-06)', () => {
  // a chat with no project shared by name with dave: dave syncs it, then alice saves the chat with nobody listed (made
  // private again). carol was never in it. Both get a reason of their own and the server's sentence for the folder panel, never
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

describe('the Windows QA of 12-06 and the review of #1118', () => {
  const scanOf = (maybe: { rel: string; size: number; mtimeMs?: number }[]): LocalScan => ({
    files: new Map(), refused: [], links: [], online: [], truncated: false,
    maybeOnline: maybe.map((m, i) => ({ rel: m.rel, st: { size: m.size, blocks: 0, mtimeMs: m.mtimeMs ?? 1, ctimeMs: 1, ino: i + 1, dev: 1 } })),
  })
  const syncIdOf = () => (h.ctx.db.query("SELECT id FROM sync_roots WHERE project_id = ? AND kind = 'project'").get(projectId) as { id: string }).id
  /** a file with a size and no blocks (sparse), as NTFS's tiny files and cloud placeholders are */
  const noBlocks = (root: string, rel: string, size: number) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); fs.truncateSync(f, size) }

  test('W1: a tiny file NTFS keeps in the MFT (no blocks) is a file; the attributes, read in one batch and remembered, decide', async () => {
    // the candidate: a size and no blocks, on Windows only (elsewhere a sparse file)
    expect(placeholderCandidate({ size: 145, blocks: 0 }, 'win32')).toBe(true)
    expect(placeholderCandidate({ size: 581, blocks: 1 }, 'win32')).toBe(false)
    expect(placeholderCandidate({ size: 145, blocks: 0 }, 'darwin')).toBe(false)
    expect(placeholderCandidate({ size: 145, blocks: 0 }, 'linux')).toBe(false)
    // the decision: ARCHIVE / NORMAL is a plain small file; RECALL_ON_DATA_ACCESS, RECALL_ON_OPEN or OFFLINE is in the cloud
    expect(onlineOnly({ size: 145, blocks: 0 }, 0x20, 'win32')).toBe(false)
    expect(onlineOnly({ size: 6, blocks: 0 }, 0x80, 'win32')).toBe(false)
    for (const a of [0x400000, 0x40000, 0x1000, 0x400000 | 0x20 | 0x400]) expect([a, onlineOnly({ size: 50_000, blocks: 0 }, a, 'win32')]).toEqual([a, true])
    expect(onlineOnly({ size: 145, blocks: 0 }, 0x400000, 'darwin')).toBe(false)
    // the batch's answer: index and attributes a line, CRLF; an index outside the list and junk are dropped
    expect([...parseWinAttributes('0\t32\r\n1\t4194336\r\n7\t32\r\njunk\r\n', 2)]).toEqual([[0, 32], [1, 4194336]])
    // paths over 260 characters: the \\?\ form
    expect(winLongPath('C:\\Users\\nst\\a.txt')).toBe('\\\\?\\C:\\Users\\nst\\a.txt')
    expect(winLongPath('\\\\srv\\share\\a.txt')).toBe('\\\\?\\UNC\\srv\\share\\a.txt')
    expect(winLongPath('\\\\?\\C:\\a')).toBe('\\\\?\\C:\\a')
    // one call for the candidates not known yet; both answers are remembered by the stat
    const calls: string[][] = []
    const cloud = new Set(['big.mp4'])
    const check = new PlaceholderCheck('/r', async (abs) => { calls.push(abs.map((p) => path.basename(p))); return new Map(abs.map((p) => [p, cloud.has(path.basename(p)) ? 0x400020 : 0x20] as const)) }, 'win32')
    const three = [{ rel: 'index.html', size: 145 }, { rel: 'package.json', size: 164 }, { rel: 'big.mp4', size: 50_000 }]
    let s = await check.resolve(scanOf(three))
    expect([[...s.files.keys()].sort(), s.online, s.maybeOnline]).toEqual([['index.html', 'package.json'], ['big.mp4'], []])
    expect(calls).toEqual([['index.html', 'package.json', 'big.mp4']])
    s = await check.resolve(scanOf(three))
    expect([calls.length, s.online]).toEqual([1, ['big.mp4']])
    // a changed file is asked again (its stat moved)
    s = await check.resolve(scanOf([{ rel: 'index.html', size: 145, mtimeMs: 2 }, { rel: 'package.json', size: 164 }, { rel: 'big.mp4', size: 50_000 }]))
    expect(calls.at(-1)).toEqual(['index.html'])
    // PowerShell did not answer: the scan stops (AttributesUnread), nothing is guessed
    const broken = new PlaceholderCheck('/r', async () => { throw new Error('no powershell') }, 'win32')
    await expect(broken.resolve(scanOf([{ rel: 'a.txt', size: 10 }]))).rejects.toBeInstanceOf(AttributesUnread)
    // a candidate gone since the walk (not answered, not on disk): in neither list
    const gone = new PlaceholderCheck('/r', async () => new Map(), 'win32')
    s = await gone.resolve(scanOf([{ rel: 'a.txt', size: 10 }]))
    expect([s.files.size, s.online]).toEqual([0, []])
    // an existing candidate PowerShell did not answer for: the scan stops too
    const root = fresh('attrs-missing')
    noBlocks(root, 'here.txt', 10)
    await expect(new PlaceholderCheck(root, async () => new Map(), 'win32').resolve(scanOf([{ rel: 'here.txt', size: 10 }]))).rejects.toBeInstanceOf(AttributesUnread)
  })

  test('W1 in a sync (Windows, stubbed attributes): files with no blocks are sent; a placeholder is listed, never read; later scans ask nothing', async () => {
    const calls: string[][] = []
    const attributes = async (abs: readonly string[]) => { calls.push(abs.map((p) => path.basename(p))); return new Map(abs.map((p) => [p, path.basename(p) === 'cloud.txt' ? 0x400020 : 0x20] as const)) }
    const a = computer(alice, 'alice', { extra: { platform: 'win32', attributes } })
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    noBlocks(a.root, 'w1/tiny.txt', 145)
    noBlocks(a.root, 'w1/cloud.txt', 50_000)
    expect(fs.statSync(path.join(a.root, 'w1/tiny.txt')).blocks).toBe(0)
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(r.onlineOnly).toEqual(['w1/cloud.txt'])
    expect(fs.statSync(teamFile('w1/tiny.txt')).size).toBe(145)
    expect(fs.existsSync(teamFile('w1/cloud.txt'))).toBe(false)
    expect(calls.flat().sort()).toEqual(['cloud.txt', 'tiny.txt'])
    const before = calls.length
    expect((await run(a, aliceChat)).onlineOnly).toEqual(['w1/cloud.txt'])
    expect(calls.length).toBe(before)
  })

  test('W1: attributes that cannot be read stop the run; a team update is not lost, and it comes once they can be read', async () => {
    const att = { broken: false }
    const attributes = async (abs: readonly string[]) => { if (att.broken) throw new Error('blocked'); return new Map(abs.map((p) => [p, 0x20] as const)) }
    const a = computer(alice, 'alice', { extra: { platform: 'win32', attributes } })
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    noBlocks(a.root, 'w1c/tiny.txt', 20)
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    put(d.root, 'w1c/note.txt', 'from dave\n')
    put(d.root, 'w1c/gone.txt', 'x\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // dave changes a file and deletes one; alice's PowerShell is blocked while a new tiny file needs its attributes
    put(d.root, 'w1c/note.txt', 'from dave, v2\n')
    fs.rmSync(path.join(d.root, 'w1c/gone.txt'))
    await run(d, daveChat)
    att.broken = true
    noBlocks(a.root, 'w1c/new.txt', 30)
    const r = await run(a, aliceChat)
    expect(r).toMatchObject({ outcome: 'off', off: 'cloud_check' })
    expect(read(a.root, 'w1c/note.txt')).toBe('from dave\n')
    expect(fs.existsSync(path.join(a.root, 'w1c/gone.txt'))).toBe(true)
    for (const table of Object.values(STRINGS) as Record<string, string>[]) expect(table['sync.offCloudCheck']?.length).toBeGreaterThan(20)
    // PowerShell answers again: the update and the delete come, the new file goes; nothing became "local only"
    att.broken = false
    const r2 = await run(a, aliceChat)
    expect(r2.outcome).toBe('synced')
    expect(r2.localOnly).toBe(0)
    expect(read(a.root, 'w1c/note.txt')).toBe('from dave, v2\n')
    expect(fs.existsSync(path.join(a.root, 'w1c/gone.txt'))).toBe(false)
    expect(fs.statSync(teamFile('w1c/new.txt')).size).toBe(30)
  })

  test('W4: names no computer may make now are left out on the computer and listed (also a leading space, fillers), the rest is sent', async () => {
    const forms: string[] = []
    const plain = httpOf(alice)
    const http: SyncHttp = { ...plain, form: async (p, f, z) => { forms.push(f.meta ?? ''); return plain.form(p, f, z) } }
    const a = computer(alice, 'alice', { http })
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    put(a.root, 'w4/ok.txt', 'fine\n')
    const bad = ['what"ever.txt', 'q?.txt', 'trail.', 'aux.txt', ' lead.txt', 'a\u3164b.txt', '\uff46\uff49\uff4e']
    for (const n of bad) put(a.root, `w4/${n}`, 'x\n')
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect([...r.badNames].sort()).toEqual(bad.map((n) => `w4/${n}`).sort())
    expect(fs.readFileSync(teamFile('w4/ok.txt'), 'utf8')).toBe('fine\n')
    for (const n of bad) expect(forms.some((m) => m.includes(JSON.stringify(`w4/${n}`).slice(1, -1)))).toBe(false)
    for (const table of Object.values(STRINGS) as Record<string, string>[]) expect(table['sync.badNames']?.length).toBeGreaterThan(20)
  })

  test('W4: the team names every refused path at once (params.paths) and writes nothing', async () => {
    const http = httpOf(alice)
    const a = computer(alice, 'alice', { http })
    await run(a, aliceChat)
    const zip = storedZip([{ name: 'w4s/ok.txt', data: Buffer.from('ok\n'), exec: false }, { name: 'w4s/q?.txt', data: Buffer.from('x\n'), exec: false }, { name: 'w4s/ lead.txt', data: Buffer.from('x\n'), exec: false }])
    const meta = { chatId: aliceChat, base: null, deletes: [], media: [], bases: [] }
    const res = await http.form(`/api/sync/${syncIdOf()}/send`, { meta: JSON.stringify(meta) }, zip)
    expect(res.status).toBe(400)
    const params = res.body?.error?.params ?? res.body?.params
    expect(params.reason).toBe('bad_path')
    expect(JSON.parse(params.paths).sort()).toEqual(['w4s/ lead.txt', 'w4s/q?.txt'])
    expect(fs.existsSync(teamFile('w4s/ok.txt'))).toBe(false)
  })

  test('W4: paths the team refuses are dropped in one more try, the rest is sent; the refusal is saved, not sent again until changed', async () => {
    const forms: string[] = []
    const plain = httpOf(alice)
    const refuse = { on: true }
    const http: SyncHttp = {
      ...plain,
      form: async (p, f, z) => {
        forms.push(f.meta ?? '')
        // a team server with a name rule this app does not know yet
        if (refuse.on && (f.meta ?? '').includes('w4f/odd.txt')) return { status: 400, body: { error: { code: 'validation', params: { reason: 'bad_path', path: 'w4f/odd.txt', paths: JSON.stringify(['w4f/odd.txt', 'w4f/odd2.txt']) } } } }
        return plain.form(p, f, z)
      },
    }
    const a = computer(alice, 'alice', { http })
    await run(a, aliceChat)
    for (const n of ['odd.txt', 'odd2.txt', 'fine.txt']) put(a.root, `w4f/${n}`, `${n}\n`)
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect([...r.badNames].sort()).toEqual(['w4f/odd.txt', 'w4f/odd2.txt'])
    expect(fs.readFileSync(teamFile('w4f/fine.txt'), 'utf8')).toBe('fine.txt\n')
    expect(forms.length).toBe(2)
    // the app restarts (a new engine on the same saved state): still listed, not sent again
    const b = computer(alice, 'alice', { http, root: a.root, store: a.store })
    const before = forms.length
    const r2 = await run(b, aliceChat)
    expect(r2.badNames).toContain('w4f/odd.txt')
    expect(forms.slice(before).some((m) => m.includes('w4f/odd'))).toBe(false)
    // changed (the team takes it now): sent again
    refuse.on = false
    put(a.root, 'w4f/odd.txt', 'changed\n')
    await run(b, aliceChat)
    expect(fs.readFileSync(teamFile('w4f/odd.txt'), 'utf8')).toBe('changed\n')
  })

  test('a team file named before the new rules (`What is RAG?.md`) stays in history: a merge send works and an old point restores', async () => {
    fs.mkdirSync(teamFile('legacy'), { recursive: true })
    fs.writeFileSync(teamFile('legacy/What is RAG?.md'), '# RAG\n')
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    const ra = await run(a, aliceChat)
    expect(ra.outcome).toBe('synced')
    expect(ra.badNames).toContain('legacy/What is RAG?.md')
    expect(fs.existsSync(path.join(a.root, 'legacy/What is RAG?.md'))).toBe(false)
    expect((await run(d, daveChat)).outcome).toBe('synced')
    const repo = syncOf(h.ctx).repo(syncIdOf())
    const before = (await repo.ref('refs/heads/main'))!
    const inMain = async () => (await repo.run(['ls-tree', '-r', '--name-only', 'refs/heads/main'])).stdout.toString('utf8').split('\n')
    expect(await inMain()).toContain('legacy/What is RAG?.md')
    // dave sends first; alice's local edit is on the old base: the merge
    put(d.root, 'legacy/d.txt', 'dave\n')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    put(a.root, 'legacy/a.txt', 'alice\n')
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(fs.readFileSync(teamFile('legacy/a.txt'), 'utf8')).toBe('alice\n')
    expect(fs.readFileSync(teamFile('legacy/What is RAG?.md'), 'utf8')).toBe('# RAG\n')
    expect(await inMain()).toEqual(expect.arrayContaining(['legacy/What is RAG?.md', 'legacy/a.txt', 'legacy/d.txt']))
    // Files › Version history: back to the point before both edits
    expect((await dave.raw('POST', `/api/sync/${syncIdOf()}/restore`, { commit: before })).status).toBe(200)
    expect(fs.existsSync(teamFile('legacy/a.txt'))).toBe(false)
    expect(fs.readFileSync(teamFile('legacy/What is RAG?.md'), 'utf8')).toBe('# RAG\n')
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    expect((await run(d, daveChat)).outcome).toBe('synced')
  })

  test.skipIf(asRoot || process.platform === 'win32')('W5: a changed file that cannot be read now (locked; here: no read permission) is unsent and listed once, and goes once it can be read', async () => {
    const a = computer(alice, 'alice')
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    put(a.root, 'w5/locked.txt', 'v1\n')
    fs.chmodSync(path.join(a.root, 'w5/locked.txt'), 0o000)
    const r = await run(a, aliceChat)
    expect(r.unsent).toBe(1)
    expect(r.problems.filter((p) => p === 'w5/locked.txt')).toHaveLength(1)
    expect(fs.existsSync(teamFile('w5/locked.txt'))).toBe(false)
    fs.chmodSync(path.join(a.root, 'w5/locked.txt'), 0o644)
    const r2 = await run(a, aliceChat)
    expect([r2.unsent, r2.problems]).toEqual([0, []])
    expect(fs.readFileSync(teamFile('w5/locked.txt'), 'utf8')).toBe('v1\n')
  })

  test('F1: a first send of 2,000 small files goes in parts under the server\'s field limit; deleting them all goes too', async () => {
    const forms: string[] = []
    const plain = httpOf(alice)
    const http: SyncHttp = { ...plain, form: async (p, f, z) => { forms.push(f.meta ?? ''); return plain.form(p, f, z) } }
    const a = computer(alice, 'alice', { http })
    await run(a, aliceChat)
    for (let i = 0; i < 2009; i++) put(a.root, `many/d${i % 20}/f${i}.txt`, `file ${i}\n`)
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(r.sent).toBe(2009)
    expect(forms.length).toBeGreaterThan(1)
    expect(Math.max(...forms.map((m) => Buffer.byteLength(m)))).toBeLessThan(48 * 1024)
    expect(fs.readFileSync(teamFile('many/d7/f1987.txt'), 'utf8')).toBe('file 1987\n')
    // all of them deleted (asked first, answered Delete): the deletes go in parts too
    fs.rmSync(path.join(a.root, 'many'), { recursive: true })
    const before = forms.length
    const r2 = await run(a, aliceChat)
    expect(r2.outcome).toBe('synced')
    expect(forms.length - before).toBeGreaterThan(1)
    expect(fs.existsSync(teamFile('many/d7/f1987.txt'))).toBe(false)
    for (const table of Object.values(STRINGS) as Record<string, string>[]) expect(table['sync.offTooLarge']?.length).toBeGreaterThan(20)
  })
})

describe('the Linux QA of 12-06: a case-sensitive disk, decomposed names', () => {
  const syncIdOf = () => (h.ctx.db.query("SELECT id FROM sync_roots WHERE project_id = ? AND kind = 'project'").get(projectId) as { id: string }).id
  /** a computer that counts the sends naming `needle` */
  const counting = (c: Client, needle: string) => {
    const plain = httpOf(c)
    const sends: string[] = []
    const http: SyncHttp = { ...plain, form: async (p, f, z) => { if ((f.meta ?? '').includes(needle) || Buffer.from(z).includes(Buffer.from(needle))) sends.push(f.meta ?? ''); return plain.form(p, f, z) } }
    return { http, sends }
  }

  test('F1 (5b): two case-only spellings on a case-sensitive disk: one is sent, the other is listed with its own line, the rest syncs both ways', async () => {
    const root = caseSensitiveDir('Edges')
    if (!root) { console.warn('no case-sensitive disk here: skipped'); return }
    const a = computer(alice, 'alice', { root, store: new SyncStore(path.join(base, `ud${++n}`, 'folder-sync')) })
    const d = computer(dave, 'dave')
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    put(root, 'f1/dup/Foo.txt', 'U\n')
    put(root, 'f1/dup/foo.txt', 'l\n')
    put(root, 'f1/Pics/a.txt', 'folder A\n')
    put(root, 'f1/pics/b.txt', 'folder b\n')
    put(root, 'f1/other.txt', 'x\n')
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(r.off).toBeUndefined()
    // the first by code point stays (capitals first); the others, files under the other folder name too, are listed
    expect(r.caseClash).toEqual(['f1/dup/foo.txt', 'f1/pics/b.txt'])
    expect(r.badNames).toEqual([])
    expect(fs.readFileSync(teamFile('f1/dup/Foo.txt'), 'utf8')).toBe('U\n')
    expect(fs.readFileSync(teamFile('f1/Pics/a.txt'), 'utf8')).toBe('folder A\n')
    expect(fs.readFileSync(teamFile('f1/other.txt'), 'utf8')).toBe('x\n')
    expect(fs.readdirSync(teamFile('f1')).sort()).toEqual(['Pics', 'dup', 'other.txt'])
    expect(fs.readdirSync(teamFile('f1/dup'))).toEqual(['Foo.txt'])
    // nothing here is lost or renamed
    expect(read(root, 'f1/dup/foo.txt')).toBe('l\n')
    expect(read(root, 'f1/pics/b.txt')).toBe('folder b\n')
    // the next run: the same one stays (the team knows it now), still listed, nothing sent again
    put(root, 'f1/after.txt', 'after\n')
    const r2 = await run(a, aliceChat)
    expect(r2.outcome).toBe('synced')
    expect(r2.sent).toBe(1)
    expect(r2.caseClash).toEqual(['f1/dup/foo.txt', 'f1/pics/b.txt'])
    // dave gets the rest; his change comes back to alice
    expect((await run(d, daveChat)).outcome).toBe('synced')
    expect(read(d.root, 'f1/dup/Foo.txt')).toBe('U\n')
    expect(read(d.root, 'f1/after.txt')).toBe('after\n')
    put(d.root, 'f1/from-dave.txt', 'dave\n')
    put(d.root, 'f1/dup/Foo.txt', 'U2\n')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    const r3 = await run(a, aliceChat)
    expect(r3.outcome).toBe('synced')
    expect(read(root, 'f1/from-dave.txt')).toBe('dave\n')
    expect(read(root, 'f1/dup/Foo.txt')).toBe('U2\n')
    expect(read(root, 'f1/dup/foo.txt')).toBe('l\n')
    // renamed by the person: the other file goes too
    fs.renameSync(path.join(root, 'f1/dup/foo.txt'), path.join(root, 'f1/dup/foo-lower.txt'))
    const r4 = await run(a, aliceChat)
    expect(r4.caseClash).toEqual(['f1/pics/b.txt'])
    expect(fs.readFileSync(teamFile('f1/dup/foo-lower.txt'), 'utf8')).toBe('l\n')
  })

  test('F1: the team names the sent paths of a case clash (params.clash), with each other or with a team name, and writes nothing', async () => {
    const http = httpOf(alice)
    const a = computer(alice, 'alice', { http })
    put(a.root, 'f1s/Readme.md', 'team\n')
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    const head = a.store.read(`team/alice/${projectId}`, a.root).head
    const send = (files: string[]) => http.form(`/api/sync/${syncIdOf()}/send`, { meta: JSON.stringify({ chatId: aliceChat, base: head, deletes: [], media: [], bases: [] }) }, storedZip(files.map((name) => ({ name, data: Buffer.from(`${name}\n`), exec: false }))))
    // two in the send: the first by code point stays, the other is named
    const both = await send(['f1s/dup/foo.txt', 'f1s/dup/Foo.txt', 'f1s/ok.txt'])
    expect(both.status).toBe(400)
    const p1 = both.body?.error?.params ?? both.body?.params
    expect(p1.reason).toBe('bad_path')
    expect(p1.clash).toBe('case')
    expect(JSON.parse(p1.paths)).toEqual(['f1s/dup/foo.txt'])
    // one against the team's name: the sent one is named
    const team = await send(['f1s/README.md', 'f1s/ok.txt'])
    const p2 = team.body?.error?.params ?? team.body?.params
    expect(p2.clash).toBe('case')
    expect(JSON.parse(p2.paths)).toEqual(['f1s/README.md'])
    expect(fs.existsSync(teamFile('f1s/ok.txt'))).toBe(false)
    // the computer drops what the team names in one more try (a stub of a team that refuses one path as a clash), lists
    // it with the case line, and sends the rest
    const forms: string[] = []
    const stub: SyncHttp = {
      ...http,
      form: async (p, f, z) => {
        forms.push(f.meta ?? '')
        if ((f.meta ?? '').includes('f1s/clash.txt')) return { status: 400, body: { error: { code: 'validation', params: { reason: 'bad_path', clash: 'case', path: 'f1s/clash.txt', paths: JSON.stringify(['f1s/clash.txt']) } } } }
        return http.form(p, f, z)
      },
    }
    const b = computer(alice, 'alice', { http: stub, root: a.root, store: a.store })
    put(a.root, 'f1s/ok2.txt', 'ok2\n')
    put(a.root, 'f1s/clash.txt', 'c\n')
    const r = await run(b, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(r.caseClash).toEqual(['f1s/clash.txt'])
    expect(r.badNames).toEqual([])
    expect(fs.readFileSync(teamFile('f1s/ok2.txt'), 'utf8')).toBe('ok2\n')
    // remembered: listed again, not sent again until it changes
    const before = forms.length
    const r2 = await run(b, aliceChat)
    expect(r2.caseClash).toEqual(['f1s/clash.txt'])
    expect(forms.slice(before).some((m) => m.includes('f1s/clash.txt'))).toBe(false)
  })

  test('F1 (5a): a team case-only rename while this case-sensitive disk holds both spellings: nothing of hers is overwritten, nothing is lost, the rest syncs', async () => {
    const root = caseSensitiveDir('Edges')
    if (!root) { console.warn('no case-sensitive disk here: skipped'); return }
    const d = computer(dave, 'dave')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    put(d.root, 'f5a/Readme.md', '# team\n')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    const a = computer(alice, 'alice', { root, store: new SyncStore(path.join(base, `ud${++n}`, 'folder-sync')) })
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    expect(read(root, 'f5a/Readme.md')).toBe('# team\n')
    // her own file under the other spelling, not sent yet, and another new file
    put(root, 'f5a/README.md', '# my own\n')
    put(root, 'f5a/mine.txt', 'mine\n')
    // dave renames the team's file in case only and adds a file
    fs.renameSync(path.join(d.root, 'f5a/Readme.md'), path.join(d.root, 'f5a/README.md'))
    put(d.root, 'f5a/from-dave.txt', 'dave\n')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    expect(fs.readdirSync(teamFile('f5a')).sort()).toEqual(['README.md', 'from-dave.txt'])
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(r.off).toBeUndefined()
    // her own file is never written over or renamed onto
    expect(read(root, 'f5a/README.md')).toBe('# my own\n')
    // the rest syncs both ways
    expect(read(root, 'f5a/from-dave.txt')).toBe('dave\n')
    expect(fs.readFileSync(teamFile('f5a/mine.txt'), 'utf8')).toBe('mine\n')
    // the team's bytes are not lost: here (beside her file) and in the team's folder's history
    const here = fs.readdirSync(path.join(root, 'f5a'))
    expect(here.some((f) => f !== 'README.md' && fs.readFileSync(path.join(root, 'f5a', f), 'utf8') === '# team\n')).toBe(true)
    // the sync keeps going on the next run
    put(d.root, 'f5a/later.txt', 'later\n')
    expect((await run(d, daveChat)).outcome).toBe('synced')
    const r2 = await run(a, aliceChat)
    expect(r2.outcome).toBe('synced')
    expect(read(root, 'f5a/later.txt')).toBe('later\n')
    expect(read(root, 'f5a/README.md')).toBe('# my own\n')
    expect((STRINGS.en as Record<string, string>)['sync.caseClash']).toContain('capital letters')
    for (const table of Object.values(STRINGS) as Record<string, string>[]) expect(table['sync.caseClash']?.length).toBeGreaterThan(20)
  })

  for (const disk of ['a Mac-style disk', 'a Linux-style disk'] as const) {
    test(`F2: a decomposed (NFD) Hangul name on ${disk} is sent once, not at every run; the team's later change is written to the same file`, async () => {
      const root = disk === 'a Mac-style disk' ? fresh() : caseSensitiveDir('Edges')
      if (!root) { console.warn('no case-sensitive disk here: skipped'); return }
      const dir = disk === 'a Mac-style disk' ? 'f2m' : 'f2l'
      const nfdName = '한글 메모.txt'.normalize('NFD')
      const nfcName = '한글 메모.txt'.normalize('NFC')
      const folderNfd = '자료'.normalize('NFD')
      const folderNfc = '자료'.normalize('NFC')
      const { http, sends } = counting(alice, dir)
      const a = computer(alice, 'alice', { root, http, store: new SyncStore(path.join(base, `ud${++n}`, 'folder-sync')) })
      expect((await run(a, aliceChat)).outcome).toBe('synced')
      put(root, `${dir}/${nfdName}`, 'x\n')
      put(root, `${dir}/${folderNfd}/a.txt`, 'a\n')
      const r = await run(a, aliceChat)
      expect(r.outcome).toBe('synced')
      expect(r.sent).toBe(2)
      expect(fs.readFileSync(teamFile(`${dir}/${nfcName}`), 'utf8')).toBe('x\n')
      const once = sends.length
      // the next runs send nothing
      const r2 = await run(a, aliceChat)
      expect(r2.outcome).toBe('synced')
      expect(r2.sent).toBe(0)
      await run(a, aliceChat)
      expect(sends.length).toBe(once)
      // dave changes it and adds a file into the folder: alice gets both under the names on her disk (no second file)
      const d = computer(dave, 'dave')
      expect((await run(d, daveChat)).outcome).toBe('synced')
      expect(read(d.root, `${dir}/${nfcName}`)).toBe('x\n')
      put(d.root, `${dir}/${nfcName}`, 'y\n')
      put(d.root, `${dir}/${folderNfc}/b.txt`, 'b\n')
      expect((await run(d, daveChat)).outcome).toBe('synced')
      const r3 = await run(a, aliceChat)
      expect(r3.outcome).toBe('synced')
      expect(r3.problems).toEqual([])
      const names = fs.readdirSync(path.join(root, dir))
      expect(names.filter((x) => x.normalize('NFC') === nfcName)).toHaveLength(1)
      expect(names.filter((x) => x.normalize('NFC') === folderNfc)).toHaveLength(1)
      expect(fs.readFileSync(path.join(root, dir, names.find((x) => x.normalize('NFC') === nfcName)!), 'utf8')).toBe('y\n')
      expect(fs.readdirSync(path.join(root, dir, names.find((x) => x.normalize('NFC') === folderNfc)!)).sort()).toEqual(['a.txt', 'b.txt'])
      // and that receive is not sent back
      const before = sends.length
      expect((await run(a, aliceChat)).sent).toBe(0)
      expect(sends.length).toBe(before)
    })
  }
})

