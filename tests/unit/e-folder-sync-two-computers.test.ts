// Folder sync end to end on two computers (docs/decisions/20261202-folder-sync.md, 20261205-folder-sync-purge.md):
// one real team server (tests/lib/b-harness: Bun.serve on a port, the fake AI engine for real turns), two desktop
// identities, Dion and Raka, in one shared project chat, and two separate local folders standing in for their two
// computers. Each computer is the desktop app's real sync engine (desktop/src/main/sync/engine.ts) talking HTTP to the
// server; Dion's decision-12 runs go through the real TerminalHost (desktop/src/main/terminal.ts) with a helper that
// ends at once (no real shell).
//
// The scenario is one story, step by step (each test builds on the one before):
//   1 Dion links and sends a HyperFrames-like project (index.html, scene1.js, package.json, assets/logo.png 2 MB,
//     render/out.mp4 30 MB);
//   2 Raka links and receives (the mp4 is listed, not downloaded);
//   3 both edit different lines of scene1.js: merged by itself;
//   4 both edit the same line: a conflict at chat:sync/, a real AI turn reads it there and writes the combined file;
//   5 Raka changes package.json: Dion's next rule-matched run asks once (decision 12); a media-only change does not;
//   6 one side renames scene1.js to intro.js while the other edits it;
//   7 the mass-delete guard;
//   8 the folder restored to an earlier point: both computers converge, an unsynced local edit is kept as a copy;
//   9 a trashed file purged: gone from the history and from restores;
//  10 a phone/web edit while a conflict waits: the computer's side is kept as a copy (rule of the batch);
//  11 Raka removed from the chat: his next sync is refused with a plain message;
// and at the end the files on both computers and on the server.
//
// Two product gaps this story found are test.todo (run them with `bun test --todo`): 10 (a phone/web edit closes a
// waiting conflict as if it were the combine; no copy of the computer's version) and 11b (the engine turns the
// server's "You're no longer a member of …" into "Didn't sync this time. Tries again next run."). 10b and 11 pin what
// happens today.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { API } from '@mycel/shared/api'
import { addTestPerson, startHarness, type Harness } from '../lib/b-harness'
import { componentC } from '../../server/src/team-files/component'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncOf } from '../../server/src/sync/service'
import { purgeRoot } from '../../server/src/sync/rewrite'
import { openPendingOfChat } from '../../server/src/sync/pending'
import { FolderSync, type SyncAsk, type SyncAnswer, type SyncHttp, type SyncReport } from '../../desktop/src/main/sync/engine'
import { SyncStore } from '../../desktop/src/main/sync/state'
import { TerminalHost } from '../../desktop/src/main/terminal'
import { STRINGS } from '../../desktop/src/common/i18n'

setDefaultTimeout(120_000)

const TEAM = 'team'
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e-sync-2pc-')))
let h: Harness
let projectId = '', folder = '', chatId = '', syncId = ''

const files = () => componentC(h.ctx).files
const teamAbs = (rel: string) => path.join(files().root, folder, rel)
const teamRead = (rel: string) => fs.readFileSync(teamAbs(rel), 'utf8')
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const put = (root: string, rel: string, data: string | Buffer) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data) }
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const exists = (root: string, rel: string) => fs.existsSync(path.join(root, rel))
/** a team-side write as the Files screen (web or phone) makes it: over the file's current bytes */
const teamSave = (userId: string, rel: string, text: string) => {
  const abs = teamAbs(rel)
  const r = files().save(userId, `${folder}/${rel}`, text, fs.existsSync(abs) ? sha(fs.readFileSync(abs)) : null)
  expect(r.conflict).toBeFalsy()
}

/** Real PNG / MP4 heads, so the sync sees media by content. */
const PNG = (size: number, fill = 7) => { const b = Buffer.alloc(size, fill); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b }
const MP4 = (size: number) => { const b = Buffer.alloc(size, 3); b.writeUInt32BE(32, 0); b.write('ftypisom', 4, 'latin1'); return b }
const LOGO = PNG(2 * 1024 * 1024)
const VIDEO = MP4(30 * 1024 * 1024)

/** scene1.js: 12 numbered lines; `at` replaces some of them */
const scene = (at: Record<number, string> = {}) => Array.from({ length: 12 }, (_, i) => at[i] ?? `  tl.to('#el${i}', { opacity: 1, duration: 0.${i + 1} })`).join('\n') + '\n'
const INDEX = '<!doctype html>\n<html>\n<head><title>Promo</title></head>\n<body>\n<div id="stage"></div>\n<script src="scene1.js"></script>\n</body>\n</html>\n'
const PKG = (v: string) => JSON.stringify({ name: 'promo-film', private: true, scripts: { render: 'hyperframes render' }, dependencies: { hyperframes: v } }, null, 2) + '\n'

/** Every file of a folder (relative, sorted), the sync's own temp names left out. */
function tree(root: string): string[] {
  const out: string[] = []
  const walk = (d: string, rel: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(d, e.name), r)
      else if (e.isFile()) out.push(r)
    }
  }
  walk(root, '')
  return out.sort()
}
const teamTree = () => tree(path.join(files().root, folder)).filter((p) => !p.startsWith('.'))

// ---------------------------------------------------------------- the server through HTTP, as the app's session does

function httpOf(user: string): SyncHttp {
  const body = async (res: Response) => { try { return await res.json() } catch { return null } }
  return {
    json: async (method, p, b) => {
      const res = await h.req(user, p, { method, ...(b !== undefined ? { body: JSON.stringify(b), headers: { 'content-type': 'application/json' } } : {}) })
      return { status: res.status, body: await body(res) }
    },
    download: async (p, file, max) => {
      const res = await h.req(user, p)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > max) throw new Error('too large')
      fs.writeFileSync(file, buf, { mode: 0o600, flag: 'wx' })
      return res.status
    },
    form: async (p, fields, file) => {
      const form = new FormData()
      for (const [k, v] of Object.entries(fields)) form.set(k, v)
      form.set('file', new File([new Uint8Array(file)], 'send.zip'))
      const res = await h.req(user, p, { method: 'POST', body: form })
      return { status: res.status, body: await body(res) }
    },
    put: async (p, bytes) => {
      const res = await h.req(user, p, { method: 'PUT', body: new Uint8Array(bytes), headers: { 'content-type': 'application/octet-stream' } })
      return { status: res.status, body: await body(res) }
    },
  }
}

// ---------------------------------------------------------------- the two computers

const words = { teamCopy: 'Team version', yourCopy: 'Your version', beforeLinking: (n: string) => `${n} (before linking)` }
interface Computer { person: string; root: string; userData: string; store: SyncStore; sync: FolderSync; asks: SyncAsk[]; answer: SyncAnswer; trashed: string[] }
const keyOf = (person: string) => `${TEAM}/${person}/${projectId}`

function computer(person: string): Computer {
  const userData = path.join(base, `${person}-app-data`)
  const root = path.join(base, `${person}-computer`, 'Promo Film')
  fs.mkdirSync(root, { recursive: true })
  const store = new SyncStore(path.join(userData, 'folder-sync'))
  const me = { person, root, userData, store, asks: [], answer: 'yes', trashed: [], sync: null as never } as Computer
  reopen(me)
  return me
}
/** The engine again from its state on disk (as after an app start, or after the TerminalHost synced the folder). */
function reopen(me: Computer) {
  me.sync = new FolderSync({
    key: keyOf(me.person), root: me.root, store: me.store, http: httpOf(me.person), words, stableMs: 0,
    trash: async (abs) => { me.trashed.push(abs); fs.rmSync(abs, { recursive: true, force: true }); return true },
    running: async () => false,
    tmpDir: path.join(me.userData, 'folder-sync', 'tmp'),
    sleep: async () => {},
  })
}
const run = (me: Computer): Promise<SyncReport> => me.sync.sync({ chatId, ask: async (a) => { me.asks.push(a); return me.answer }, retryMs: 0 })

let dion: Computer, raka: Computer

// ---------------------------------------------------------------- a real AI turn in the shared chat (fake engine)

const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
async function turn(user: string, content: string): Promise<string> {
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  const end = Date.now() + 60_000
  for (;;) {
    const m = h.ctx.db.query("SELECT content, status, error FROM messages WHERE turn_id = ? AND role = 'assistant'").get(r.turnId) as { content: string; status: string; error: string | null } | null
    if (m && m.status !== 'streaming') { if (m.status === 'error') throw new Error(`turn error: ${m.error}`); return m.content }
    if (Date.now() > end) throw new Error('turn did not end')
    await Bun.sleep(25)
  }
}

// ---------------------------------------------------------------- Dion's terminal (decision 12)

const hosts: TerminalHost[] = []
function fakeHelper(): string {
  const f = path.join(base, 'helper.sh')
  if (!fs.existsSync(f)) { fs.writeFileSync(f, '#!/bin/sh\nexit 0\n'); fs.chmodSync(f, 0o755) }
  return f
}
/** Dion's terminal pane with the chat shown, its project linked to his folder and the rule `make *` there. A new host
 * per use: it reads the sync state from disk as the app does after a start. */
function dionTerminal(): TerminalHost {
  const t = new TerminalHost({ userData: dion.userData, helper: fakeHelper(), program: 'test', version: '0', send: () => {}, testShell: '/bin/sh', syncStableMs: 0, trash: async (abs) => { fs.rmSync(abs, { recursive: true, force: true }); return true } })
  hosts.push(t)
  ;(t as unknown as { saved: { rules: Record<string, unknown[]> } }).saved.rules = { [`${TEAM}/dion`]: [{ id: 'r1', pattern: 'make *', folder: dion.root, at: '2026-12-05T00:00:00Z' }] }
  t.setPerson(TEAM, 'dion')
  t.setContext(TEAM, chatId, { id: projectId, name: 'Promo Film' })
  t.setProjectFolder(dion.root)
  return t
}
let seq = 0
const makeCall = () => ({ callId: `c${++seq}`, chatId, tool: 'terminal_run', args: { command: 'make render' }, user: 'dion' })
/** One AI run of `make render`: clicks Run if the bar asks. What the bar asked (null: nothing) and the result. */
async function aiRun(t: TerminalHost) {
  const p = t.aiCall(TEAM, 'dion', makeCall(), undefined, httpOf('dion'))
  let ask: ReturnType<TerminalHost['state']>['ask'] = null
  let done = false
  void p.then(() => { done = true }, () => { done = true })
  for (let i = 0; i < 400 && !done && !(ask = t.state().ask); i++) await Bun.sleep(25)
  if (ask) {
    await Bun.sleep(1100)
    t.answer(ask.id, true, ask.command)
  }
  return { ask, result: await p }
}

// ---------------------------------------------------------------- the team

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await startHarness({ name: 'e-sync-2pc', stallTimeoutMs: 60_000 })
  for (const [id, name] of [['dion', 'Dion Nam'], ['raka', 'Raka Putra']] as const) {
    h.ctx.db.query("INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, 'member')").run(id, id, name)
    addTestPerson(id, { id, name, role: 'member', locale: 'en' })
  }
  const p = await h.api('dion').call(API.createProject, { body: { name: 'Promo Film', participants: [{ subjectType: 'user', subjectId: 'raka' }, { subjectType: 'user', subjectId: 'dana' }], instructions: '' } })
  projectId = p.id
  folder = p.folderPath
  chatId = (await h.api('dion').call(API.createChat, { body: { projectId } })).id
  // one chat both work in: a project chat is shared with the project's people from the start
  const share = await h.req('dion', `/api/chats/${chatId}/share`, { method: 'POST', body: JSON.stringify({}), headers: { 'content-type': 'application/json' } })
  expect((await share.json() as { error?: { params?: { reason?: string } } }).error?.params?.reason).toBe('already_shared')
  expect((await h.req('raka', `/api/chats/${chatId}`)).status).toBe(200)
  dion = computer('dion')
  raka = computer('raka')
}, 120_000)

afterAll(async () => {
  for (const t of hosts) t.closeAll()
  await h?.close()
  if (base.startsWith(fs.realpathSync(os.tmpdir()))) fs.rmSync(base, { recursive: true, force: true })
})
// the server's per-minute limits would count this whole story as one burst
afterEach(() => { (syncOf(h.ctx) as unknown as { recent: Map<string, number[]> }).recent.clear() })

// ---------------------------------------------------------------- the story

describe('folder sync on two computers', () => {
  test('1 Dion links and sends the project (code in the history, media as uploads)', async () => {
    put(dion.root, 'index.html', INDEX)
    put(dion.root, 'scene1.js', scene())
    put(dion.root, 'package.json', PKG('^1.4.0'))
    put(dion.root, 'assets/logo.png', LOGO)
    put(dion.root, 'render/out.mp4', VIDEO)
    const r = await run(dion)
    expect(dion.asks[0]).toMatchObject({ kind: 'sync-first', count: 5 })
    expect(r).toMatchObject({ outcome: 'synced', sent: 5 })
    syncId = (h.ctx.db.query("SELECT id FROM sync_roots WHERE project_id = ? AND kind = 'project'").get(projectId) as { id: string }).id
    expect(teamRead('scene1.js')).toBe(scene())
    expect(teamRead('package.json')).toBe(PKG('^1.4.0'))
    expect(sha(fs.readFileSync(teamAbs('assets/logo.png')))).toBe(sha(LOGO))
    expect(sha(fs.readFileSync(teamAbs('render/out.mp4')))).toBe(sha(VIDEO))
    // media over 1 MB never enter the history
    const inRepo = (await syncOf(h.ctx).repo(syncId).run(['ls-tree', '-r', '--name-only', 'main'])).stdout.toString().split('\n').filter(Boolean).sort()
    expect(inRepo).toEqual(['index.html', 'package.json', 'scene1.js'])
  })

  test('2 Raka links and receives; the 30 MB video is listed, not downloaded', async () => {
    const r = await run(raka)
    expect(r.outcome).toBe('synced')
    expect(raka.asks).toEqual([])
    expect(read(raka.root, 'scene1.js')).toBe(scene())
    expect(read(raka.root, 'index.html')).toBe(INDEX)
    expect(exists(raka.root, 'render/out.mp4')).toBe(false)
    expect(raka.sync.media.map((m) => m.path).sort()).toEqual(['assets/logo.png', 'render/out.mp4'])
    // Get on the pane fetches what is listed, with the bytes the team has
    expect(await raka.sync.getMedia()).toBe(2)
    expect(sha(fs.readFileSync(path.join(raka.root, 'assets/logo.png')))).toBe(sha(LOGO))
    expect(sha(fs.readFileSync(path.join(raka.root, 'render/out.mp4')))).toBe(sha(VIDEO))
    // first link with an empty folder: the team's code came, so his next run asks (decision 12)
    expect(raka.sync.flag()).not.toBeNull()
    raka.sync.answered()
  })

  test('3 different lines of scene1.js: combined by itself on both computers', async () => {
    put(dion.root, 'scene1.js', scene({ 1: "  tl.to('#el1', { opacity: 1, duration: 0.8 }) // dion" }))
    put(raka.root, 'scene1.js', scene({ 10: "  tl.to('#el10', { x: 200 }) // raka" }))
    expect((await run(dion)).sent).toBe(1)
    // Raka sends on the older point: the server merges both changes
    const rr = await run(raka)
    expect(rr.outcome).toBe('synced')
    const both = scene({ 1: "  tl.to('#el1', { opacity: 1, duration: 0.8 }) // dion", 10: "  tl.to('#el10', { x: 200 }) // raka" })
    expect(teamRead('scene1.js')).toBe(both)
    expect(read(raka.root, 'scene1.js')).toBe(both)
    expect((await run(dion)).outcome).toBe('synced')
    expect(read(dion.root, 'scene1.js')).toBe(both)
  })

  test('4 the same line on both: a conflict waits at chat:sync/; a real AI turn reads it there and writes the combined file', async () => {
    const now = read(dion.root, 'scene1.js')
    const line5 = (s: string) => now.split('\n').map((l, i) => (i === 5 ? s : l)).join('\n')
    put(dion.root, 'scene1.js', line5("  tl.to('#el5', { scale: 1.2 }) // dion"))
    put(raka.root, 'scene1.js', line5("  tl.to('#el5', { rotate: 15 }) // raka"))
    expect((await run(dion)).sent).toBe(1)
    const rr = await run(raka)
    expect(rr.outcome).toBe('combine')
    expect(rr.combine).toEqual(['scene1.js'])
    // the team file keeps Dion's line until the AI combines; Raka's own edit is never written over
    expect(teamRead('scene1.js')).toBe(line5("  tl.to('#el5', { scale: 1.2 }) // dion"))
    expect(read(raka.root, 'scene1.js')).toBe(line5("  tl.to('#el5', { rotate: 15 }) // raka"))
    const pending = openPendingOfChat(h.ctx, chatId)
    expect(pending).toHaveLength(1)
    const pid = pending[0]!.id
    // the turn in the shared chat: list, read the markers, write the combined file to the team path
    const combined = line5("  tl.to('#el5', { scale: 1.2, rotate: 15 }) // dion + raka")
    const said = await turn('raka', fake(
      { tool: 'list', args: { path: 'chat:sync/' }, sayResult: true },
      { tool: 'read', args: { file_path: `chat:sync/${pid}/scene1.js` }, sayResult: true },
      // (the write tool wants the team file read first, as Claude Code does: reading chat:sync/ does not count)
      { tool: 'read', args: { file_path: `${folder}/scene1.js` } },
      { tool: 'write', args: { file_path: `${folder}/scene1.js`, content: combined }, sayResult: true },
    ))
    expect(said).toContain(`chat:sync/${pid}/scene1.js -> write the combined file to ${folder}/scene1.js`)
    expect(said).toContain('<<<<<<<')
    expect(said).toContain('// dion')
    expect(said).toContain('// raka')
    expect(teamRead('scene1.js')).toBe(combined)
    // the next syncs: the row closes, both computers get the combined file
    const r2 = await run(raka)
    expect(r2.outcome).toBe('synced')
    expect(read(raka.root, 'scene1.js')).toBe(combined)
    expect(openPendingOfChat(h.ctx, chatId)).toHaveLength(0)
    expect((await run(dion)).outcome).toBe('synced')
    expect(read(dion.root, 'scene1.js')).toBe(combined)
    // the history records the combine as a merge of both sides (two parents)
    const parents = (await syncOf(h.ctx).repo(syncId).run(['log', '--merges', '-1', '--format=%P', 'main'])).stdout.toString().trim().split(' ')
    expect(parents).toHaveLength(2)
    raka.sync.answered(); dion.sync.answered()
  })

  test('5 decision 12: Raka changes package.json, Dion\'s next rule-matched run asks once; a media-only change does not', async () => {
    dion.sync.answered()
    put(raka.root, 'package.json', PKG('^1.5.0'))
    expect((await run(raka)).sent).toBe(1)
    // Dion's AI runs `make render` (his rule `make *` in this folder): the run's own sync brings package.json, so the
    // bar asks, with no Always, naming the file
    let t = dionTerminal()
    const first = await aiRun(t)
    expect(first.ask).not.toBeNull()
    expect(first.ask!.why).toBe('pulled')
    expect(first.ask!.offer).toEqual([])
    expect(first.ask!.pulled).toContain('package.json')
    expect(first.result.terminal?.outcome).toBe('ran')
    expect(read(dion.root, 'package.json')).toBe(PKG('^1.5.0'))
    // asked once: the next run goes on the rule
    const second = await aiRun(t)
    expect(second.ask).toBeNull()
    expect(second.result.terminal?.rule).toBe('make *')
    // a media-only change (a small picture, so it travels in the history and is written): no question
    put(raka.root, 'assets/bg.png', PNG(40_000, 9))
    expect((await run(raka)).sent).toBe(1)
    t = dionTerminal()
    const third = await aiRun(t)
    expect(third.ask).toBeNull()
    expect(third.result.terminal?.rule).toBe('make *')
    expect(sha(fs.readFileSync(path.join(dion.root, 'assets/bg.png')))).toBe(sha(PNG(40_000, 9)))
    // Dion's engine reads the state the terminal left
    reopen(dion)
    expect(dion.sync.flag()).toBeNull()
  })

  test('6 Dion renames scene1.js to intro.js while Raka edits scene1.js: the edit lands in intro.js', async () => {
    expect((await run(raka)).outcome).toBe('synced')
    const before = read(raka.root, 'scene1.js')
    fs.renameSync(path.join(dion.root, 'scene1.js'), path.join(dion.root, 'intro.js'))
    put(dion.root, 'index.html', INDEX.replace('scene1.js', 'intro.js'))
    expect((await run(dion)).outcome).toBe('synced')
    expect(fs.existsSync(teamAbs('scene1.js'))).toBe(false)
    const edited = before.replace("tl.to('#el0'", "tl.from('#el0'")
    put(raka.root, 'scene1.js', edited)
    const r = await run(raka)
    expect(r.outcome).toBe('synced')
    // nothing Raka typed is lost, and the old name does not come back
    expect(teamRead('intro.js')).toBe(edited)
    expect(fs.existsSync(teamAbs('scene1.js'))).toBe(false)
    expect(read(raka.root, 'intro.js')).toBe(edited)
    expect(exists(raka.root, 'scene1.js')).toBe(false)
    expect((await run(dion)).outcome).toBe('synced')
    expect(read(dion.root, 'intro.js')).toBe(edited)
    expect(read(raka.root, 'index.html')).toBe(INDEX.replace('scene1.js', 'intro.js'))
  })

  test('7 the mass-delete guard: 60 files gone at once ask first; Keep them on the team sends no delete; Delete does', async () => {
    for (let i = 0; i < 60; i++) put(dion.root, `frames-src/f${String(i).padStart(2, '0')}.json`, `{"frame":${i}}\n`)
    expect((await run(dion)).sent).toBe(60)
    expect((await run(raka)).received).toBe(60)
    // Dion clears the folder by mistake: asked first; no answer in time sends nothing and asks again next time
    fs.rmSync(path.join(dion.root, 'frames-src'), { recursive: true })
    dion.answer = 'none'
    const r0 = await run(dion)
    expect(dion.asks.at(-1)).toMatchObject({ kind: 'sync-deletes', count: 60 })
    expect(r0.unsent).toBeGreaterThanOrEqual(60)
    // "Keep them on the team": no delete is sent, and he is not asked again (they come back only when the team changes them)
    dion.answer = 'no'
    const asked = dion.asks.length
    await run(dion)
    expect(dion.asks.length).toBe(asked + 1)
    expect(fs.existsSync(teamAbs('frames-src/f01.json'))).toBe(true)
    await run(dion)
    expect(dion.asks.length).toBe(asked + 1)
    expect((await run(raka)).trashed).toBe(0)
    expect(exists(raka.root, 'frames-src/f01.json')).toBe(true)
    // Raka really wants them gone: he deletes them and answers Delete
    fs.rmSync(path.join(raka.root, 'frames-src'), { recursive: true })
    raka.answer = 'yes'
    await run(raka)
    expect(raka.asks.at(-1)).toMatchObject({ kind: 'sync-deletes', count: 60 })
    expect(fs.existsSync(teamAbs('frames-src/f01.json'))).toBe(false)
    // into the Files trash, not gone for good
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM trash_items WHERE original_path LIKE ?').get(`${folder}/frames-src/%`)).toMatchObject({ n: 60 })
    dion.answer = 'yes'
    expect((await run(dion)).outcome).toBe('synced')
    expect(exists(dion.root, 'frames-src/f01.json')).toBe(false)
  })

  let earlier = ''
  test('8 the folder restored to an earlier point: both converge; Raka\'s unsynced edit is kept as a copy', async () => {
    earlier = (await syncOf(h.ctx).repo(syncId).ref('refs/heads/main'))!
    // after that point: Dion adds a second scene and changes index.html; both have them
    put(dion.root, 'scene2.js', 'export const scene2 = 1\n')
    put(dion.root, 'index.html', INDEX.replace('scene1.js', 'intro.js').replace('</body>', '<script src="scene2.js"></script>\n</body>'))
    await run(dion)
    await run(raka)
    expect(read(raka.root, 'scene2.js')).toBe('export const scene2 = 1\n')
    // Raka edits scene2.js and does not sync yet
    put(raka.root, 'scene2.js', 'export const scene2 = 2 // raka, not sent\n')
    // Dion: Files › Version history › restore the folder to the earlier point
    const res = await h.req('dion', `/api/sync/${syncId}/restore`, { method: 'POST', body: JSON.stringify({ commit: earlier }), headers: { 'content-type': 'application/json' } })
    expect(res.status).toBe(200)
    expect(fs.existsSync(teamAbs('scene2.js'))).toBe(false)
    expect(teamRead('index.html')).toBe(INDEX.replace('scene1.js', 'intro.js'))
    const rr = await run(raka)
    expect(rr.outcome).toBe('synced')
    expect(exists(raka.root, 'scene2.js')).toBe(false)
    const copy = fs.readdirSync(raka.root).find((f) => f.startsWith('scene2 (') && f.endsWith('.js'))
    expect(copy).toBeTruthy()
    expect(read(raka.root, copy!)).toBe('export const scene2 = 2 // raka, not sent\n')
    expect(teamRead(copy!)).toBe('export const scene2 = 2 // raka, not sent\n')
    expect((await run(dion)).outcome).toBe('synced')
    expect(exists(dion.root, 'scene2.js')).toBe(false)
    expect(read(dion.root, copy!)).toBe('export const scene2 = 2 // raka, not sent\n')
    expect(read(dion.root, 'index.html')).toBe(INDEX.replace('scene1.js', 'intro.js'))
    // both computers hold the same files as the team (media: Dion has them all, Raka fetched them in step 2)
    expect(tree(dion.root)).toEqual(teamTree())
    expect(tree(raka.root)).toEqual(teamTree())
  })

  test('9 a trashed file purged: gone from the history at once, a restore never brings it back, gone at night', async () => {
    put(dion.root, 'notes/draft-script.txt', 'voice-over draft: not for the client\n')
    await run(dion)
    await run(raka)
    const withDraft = (await syncOf(h.ctx).repo(syncId).ref('refs/heads/main'))!
    // Dion deletes it on his computer; the team file goes to the Files trash
    fs.rmSync(path.join(dion.root, 'notes/draft-script.txt'))
    await run(dion)
    expect(fs.existsSync(teamAbs('notes/draft-script.txt'))).toBe(false)
    const trash = h.ctx.db.query('SELECT id FROM trash_items WHERE original_path = ? ORDER BY deleted_at DESC LIMIT 1').get(`${folder}/notes/draft-script.txt`) as { id: string } | null
    expect(trash).not.toBeNull()
    // the team owner (a member of the project) empties it from the Files trash for good
    const purged = await h.req('dana', `/api/files/trash/${trash!.id}`, { method: 'DELETE' })
    expect(purged.status).toBe(204)
    const hist = await (await h.req('dion', `/api/sync/${syncId}/history/${withDraft}`)).json() as { files: { path: string }[] | string[] }
    expect(JSON.stringify(hist.files)).not.toContain('draft-script.txt')
    const res = await h.req('dion', `/api/sync/${syncId}/restore`, { method: 'POST', body: JSON.stringify({ commit: withDraft }), headers: { 'content-type': 'application/json' } })
    expect(res.status).toBe(200)
    expect(fs.existsSync(teamAbs('notes/draft-script.txt'))).toBe(false)
    // the night's rewrite: no commit holds it any more
    expect(await purgeRoot(syncOf(h.ctx), syncId)).toBe('rewritten')
    const ever = (await syncOf(h.ctx).repo(syncId).run(['log', '--all', '--name-only', '--format='])).stdout.toString()
    expect(ever).not.toContain('draft-script.txt')
    // both computers: still in step (Raka's copy trashed by the receive), and nothing brings it back
    await run(raka)
    await run(dion)
    expect(exists(raka.root, 'notes/draft-script.txt')).toBe(false)
    expect(exists(dion.root, 'notes/draft-script.txt')).toBe(false)
  })

  // The rule of the batch: while a text conflict waits for the AI's combine, an edit of that file made by a person on
  // the phone or the web (the Files screen) is not the combine; the computer's version is kept as a conflict copy.
  // PRODUCT GAP (found by this test): server/src/sync/pending.ts combinedRows counts ANY change of the team file that
  // holds no marker as combined, so the web edit closes the row as a merge and the computer's version stays only in
  // the history (the pending ref as the merge's second parent); no conflict copy is written. Marked todo until the rule
  // is built.
  test.todo('10 a phone/web edit while a conflict waits: the computer\'s side is kept as a copy', async () => {
    await run(dion); await run(raka)
    put(dion.root, 'index.html', read(dion.root, 'index.html').replace('<title>Promo</title>', '<title>Promo - dion</title>'))
    put(raka.root, 'index.html', read(raka.root, 'index.html').replace('<title>Promo</title>', '<title>Promo - raka</title>'))
    await run(raka)
    const r = await run(dion)
    expect(r.outcome).toBe('combine')
    // nobody runs the AI; Raka fixes the title on his phone in the Files screen
    teamSave('raka', 'index.html', teamRead('index.html').replace('<title>Promo - raka</title>', '<title>Promo (phone)</title>'))
    await run(raka)
    expect(openPendingOfChat(h.ctx, chatId)).toHaveLength(0)
    expect(teamRead('index.html')).toContain('<title>Promo (phone)</title>')
    const copy = fs.readdirSync(path.join(files().root, folder)).find((f) => f.startsWith('index (') && f.endsWith('.html'))
    expect(copy).toBeTruthy()
    expect(teamRead(copy!)).toContain('<title>Promo - dion</title>')
  })

  test('10b what happens today when a phone/web edit lands while a conflict waits (documents the gap above)', async () => {
    await run(dion); await run(raka)
    const title = (s: string, t: string) => s.replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
    put(dion.root, 'index.html', title(read(dion.root, 'index.html'), 'Promo - dion'))
    put(raka.root, 'index.html', title(read(raka.root, 'index.html'), 'Promo - raka'))
    await run(raka)
    const r = await run(dion)
    expect(r.outcome).toBe('combine')
    expect(openPendingOfChat(h.ctx, chatId)).toHaveLength(1)
    teamSave('raka', 'index.html', title(teamRead('index.html'), 'Promo (phone)'))
    await run(raka)
    // the web edit closed the row as if it were the combine
    expect(openPendingOfChat(h.ctx, chatId)).toHaveLength(0)
    expect(teamRead('index.html')).toContain('<title>Promo (phone)</title>')
    const copies = teamTree().filter((f) => f.startsWith('index (') && f.endsWith('.html'))
    // today: no copy of Dion's version on the team (the gap)
    expect(copies).toEqual([])
    // and Dion's next sync writes the phone's version over his computer's file: his title is now only in the history
    await run(dion)
    expect(read(dion.root, 'index.html')).toContain('<title>Promo (phone)</title>')
    expect(tree(dion.root).filter((f) => f.startsWith('index'))).toEqual(['index.html'])
    const history = (await syncOf(h.ctx).repo(syncId).run(['log', '--all', '-p', '--format=%H'])).stdout.toString()
    expect(history).toContain('<title>Promo - dion</title>')
  })

  test('11 Raka removed from the chat: his next sync is refused with a plain message, his files stay', async () => {
    await run(raka); await run(dion)
    const access = await (await h.req('dion', `/api/projects/${projectId}/access`)).json() as { rulesHash: string; participants: { subjectType: string; subjectId: string }[] }
    const keep = access.participants.filter((x) => x.subjectId !== 'raka').map((x) => ({ subjectType: x.subjectType, subjectId: x.subjectId }))
    const res = await h.req('dion', `/api/projects/${projectId}/participants`, { method: 'PUT', body: JSON.stringify({ participants: keep, expectedHash: access.rulesHash }), headers: { 'content-type': 'application/json' } })
    expect(res.status).toBe(200)
    const before = tree(raka.root)
    put(raka.root, 'intro.js', read(raka.root, 'intro.js') + '// after removal\n')
    const r = await run(raka)
    expect(r.outcome).toBe('off')
    expect(r.sent).toBe(0)
    // the server says it plainly, with its own reason
    const raw = await h.req('raka', `/api/sync/${syncId}/changes?chatId=${chatId}`)
    expect(raw.status).toBe(404)
    const said = await raw.json() as { error: { message: string; params: { reason: string } } }
    expect(said.error.params.reason).toBe('no_longer_member')
    expect(said.error.message).toBe("You're no longer a member of Promo Film.")
    // PRODUCT BUG (found here): the desktop engine maps every reason it does not know to 'other'
    // (desktop/src/main/sync/engine.ts refusal()), so the pane says "Didn't sync this time. Tries again next run." and
    // retries at every run; the server's plain sentence never reaches Raka. Today:
    expect(r.off).toBe('other')
    // nothing on his computer was removed; nothing reached the team
    expect(tree(raka.root)).toEqual(before)
    expect(teamRead('intro.js')).not.toContain('// after removal')
  })

  // Expected once the engine knows the reason: a removed person's pane says so (no_access / its own words), not
  // "tries again next run". See the PRODUCT BUG note in step 11.
  test.todo('11b Raka removed from the chat: the pane names the reason, not "tries again"', async () => {
    const r = await run(raka)
    expect(r.outcome).toBe('off')
    expect(r.off).not.toBe('other')
    expect(['no_access', 'no_project']).toContain(r.off!)
    const key = r.off === 'no_project' ? 'sync.offNoPlace' : 'sync.offAccess'
    const text = (STRINGS.en as Record<string, string>)[key]!
    expect(text).not.toMatch(/\b(git|commit|merge|push|pull|403|404|forbidden)\b/i)
  })

  test('final: the files on both computers and on the server', async () => {
    expect((await run(dion)).outcome).toBe('synced')
    const team = teamTree()
    expect(tree(dion.root)).toEqual(team)
    for (const p of team) expect(sha(fs.readFileSync(path.join(dion.root, p)))).toBe(sha(fs.readFileSync(teamAbs(p))))
    expect(team).toContain('intro.js')
    expect(team).not.toContain('scene1.js')
    expect(team).not.toContain('scene2.js')
    expect(team).not.toContain('notes/draft-script.txt')
    expect(team.filter((p) => p.startsWith('frames-src/'))).toEqual([])
    expect(teamRead('package.json')).toBe(PKG('^1.5.0'))
    expect(sha(fs.readFileSync(teamAbs('render/out.mp4')))).toBe(sha(VIDEO))
    expect(sha(fs.readFileSync(teamAbs('assets/logo.png')))).toBe(sha(LOGO))
    // Raka: the files he had when he was removed, his own last edit kept, nothing from after
    expect(read(raka.root, 'intro.js')).toBe(teamRead('intro.js') + '// after removal\n')
    expect(read(raka.root, 'package.json')).toBe(PKG('^1.5.0'))
  })
})
