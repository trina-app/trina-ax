// What the server makes while a run of the run account lives is opened to it at once (QA 2026-12-07: a dev server in a
// shared project chat answered 404 for the index.html the AI had just saved; server/src/devenv/srt/runner.ts
// accessRefresh, server/src/policy/pinned.ts onTeamChange, SrtSystem.refreshAccess). The ACL pass itself runs in the
// Docker run-account suite (tests/linux/srt-axrun.ts P20); here: which writes are heard, which paths a live run sees,
// the batch, and that a write during a live run asks for the pass with that path.
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { API, DEV_ENV_DEFAULT_LIMITS } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { ACCESS_MAX_PATHS, _accessSettled, accessBatch, accessPathOk, accessSeen, hardlinksWarning, setSrtSystem } from '../../server/src/devenv/srt/runner'
import type { SpawnSpec, SrtSystem, UnitInfo } from '../../server/src/devenv/srt/system'
import type { DevEnvPlan } from '../../server/src/devenv/srt/plan'
import { chmodPinned, mkdirPinned, onTeamChange, renamePinned, writeAt, writeNewPinned } from '../../server/src/policy/pinned'
import { newConsent, saveTeamSetting, teamSetting } from '../../server/src/devenv/setting'
import { boxShellTool } from '../../server/src/devenv/tool'

setDefaultTimeout(30_000)

describe('which paths a live run sees, and the batch', () => {
  test('inside a folder it reads or writes, not inside one hidden there', () => {
    const v = [{ roots: ['/b/team/projects/p', '/b/team/shared'], hidden: ['/b', '/b/team/projects/p/secret'] }]
    expect(accessSeen('/b/team/projects/p/index.html', v)).toBe(true)
    expect(accessSeen('/b/team/projects/p', v)).toBe(true)
    expect(accessSeen('/b/team/shared/a/b.md', v)).toBe(true)
    // a sub-folder hidden from the run (a shared chat: one some of its people may not open), another project, a
    // sibling with the same prefix
    expect(accessSeen('/b/team/projects/p/secret/x.md', v)).toBe(false)
    expect(accessSeen('/b/team/projects/other/x.md', v)).toBe(false)
    expect(accessSeen('/b/team/projects/p2/x.md', v)).toBe(false)
    expect(accessSeen('/b/team/projects/p/x.md', [])).toBe(false)
  })
  test('each path once, none inside another; never their folders instead', () => {
    expect(accessBatch(['/t/p/a', '/t/p/a', '/t/p/d', '/t/p/d/x', '/t/q/b'])).toEqual(['/t/p/a', '/t/p/d', '/t/q/b'])
    const many = Array.from({ length: 200 }, (_, i) => `/t/p/dir${i % 4}/f${i}`)
    expect(accessBatch(many)).toHaveLength(200)
  })
  test('a pass never names the team folder, an area, a person\'s, project\'s or group\'s own folder, or .system', () => {
    const T = '/b/team'
    for (const p of ['/b/team', '/b/team/projects', '/b/team/projects/p', '/b/team/users/alice', '/b/team/groups/g', '/b/team/shared', '/b/team/.system/history/x', '/b/data/app.db', '/b/teamx/a/b']) expect([p, accessPathOk(T, p)]).toEqual([p, false])
    for (const p of ['/b/team/projects/p/index.html', '/b/team/projects/p/assets', '/b/team/users/alice/site/index.html', '/b/team/shared/a.md']) expect([p, accessPathOk(T, p)]).toEqual([p, true])
  })
  test('fs.protected_hardlinks off is said', () => {
    expect(hardlinksWarning(() => '1\n')).toBe('')
    expect(hardlinksWarning(() => '0\n')).toContain('fs.protected_hardlinks is 0')
    expect(hardlinksWarning(() => { throw new Error('no /proc') })).toBe('')
  })
})

describe('a file with more than one name never comes into the team folder by a rename (security review of #1187)', () => {
  test('a rename in from outside is refused (EXDEV), and the placing code refuses such a file before it renames or copies', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'linked-team-')))
    const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'linked-work-')))
    const { registerTeamRoot, renameInto, withDir } = await import('../../server/src/policy/pinned')
    registerTeamRoot(root)
    try {
      fs.mkdirSync(path.join(root, 'projects', 'p'), { recursive: true })
      fs.writeFileSync(path.join(work, 'out.txt'), 'made in a run')
      fs.linkSync(path.join(work, 'out.txt'), path.join(work, 'kept-name'))
      // renamePinned and renameInto both refuse, and nothing moved
      expect(() => renamePinned(path.join(work, 'out.txt'), path.join(root, 'projects', 'p', 'out.txt'))).toThrow(expect.objectContaining({ code: 'EXDEV' }))
      expect(() => withDir(root, ['projects', 'p'], (d) => renameInto(path.join(work, 'out.txt'), d, 'out.txt'))).toThrow(expect.objectContaining({ code: 'EXDEV' }))
      expect(fs.existsSync(path.join(root, 'projects', 'p', 'out.txt'))).toBe(false)
      expect(fs.readFileSync(path.join(work, 'out.txt'), 'utf8')).toBe('made in a run')
      // a file with one name still renames
      fs.writeFileSync(path.join(work, 'one.txt'), 'one')
      renamePinned(path.join(work, 'one.txt'), path.join(root, 'projects', 'p', 'one.txt'))
      expect(fs.readFileSync(path.join(root, 'projects', 'p', 'one.txt'), 'utf8')).toBe('one')
      // the placing code (copy on EXDEV): a new inode in the team folder, the run's other name reaches only its own
      // the placing code (team-files/place.ts) refuses a file with more than one name before it renames or copies: a
      // work file the run linked is never brought in, and nothing is left in the team folder
      const { stageInstall } = await import('../../server/src/team-files/place')
      await expect(stageInstall(root, ['projects', 'p'], path.join(work, 'out.txt'))).rejects.toThrow('not a regular file')
      expect(fs.readdirSync(path.join(root, 'projects', 'p'))).toEqual(['one.txt'])
      // and a second name made between that check and the rename (a live run): the pinned rename looks again after
      // it, puts the file back and refuses, so the inode never stays in the team folder
      const { __setRaceHook } = await import('../../server/src/policy/pinned')
      fs.writeFileSync(path.join(work, 'raced.txt'), 'raced')
      __setRaceHook((op: string) => { if (op === 'move' && !fs.existsSync(path.join(work, 'raced-2'))) fs.linkSync(path.join(work, 'raced.txt'), path.join(work, 'raced-2')) })
      try {
        expect(() => withDir(root, ['projects', 'p'], (d) => renameInto(path.join(work, 'raced.txt'), d, 'raced.txt'))).toThrow(expect.objectContaining({ code: 'EXDEV' }))
      } finally { __setRaceHook(null) }
      expect(fs.existsSync(path.join(root, 'projects', 'p', 'raced.txt'))).toBe(false)
      expect(fs.readFileSync(path.join(work, 'raced.txt'), 'utf8')).toBe('raced')
    } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }) }
  })
})

describe('the server\'s writes in a team folder are heard', () => {
  test('a write, a new file, a folder, a rename in and a chmod; nothing outside the team folder', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'access-team-')))
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'access-out-')))
    const { registerTeamRoot } = await import('../../server/src/policy/pinned')
    registerTeamRoot(root)
    const heard: string[] = []
    const off = onTeamChange((p) => heard.push(p))
    try {
      writeAt(root, ['projects', 'p', 'index.html'], new TextEncoder().encode('<h1>hi</h1>'), { createDirs: true })
      writeNewPinned(path.join(root, 'projects', 'p', 'new.md'), new TextEncoder().encode('x'))
      mkdirPinned(path.join(root, 'projects', 'p', 'assets'))
      fs.writeFileSync(path.join(outside, 'moved.html'), 'm', { mode: 0o600 })
      renamePinned(path.join(outside, 'moved.html'), path.join(root, 'projects', 'p', 'moved.html'))
      chmodPinned(path.join(root, 'projects', 'p', 'new.md'), 0o600)
      fs.writeFileSync(path.join(outside, 'not-team.txt'), 'x')
      for (const want of ['projects/p/index.html', 'projects/p/new.md', 'projects/p/assets', 'projects/p/moved.html']) {
        expect([want, heard.includes(path.join(root, want))]).toEqual([want, true])
      }
      expect(heard.some((p) => p.startsWith(outside))).toBe(false)
      // a listener that throws never stops a write
      const bad = onTeamChange(() => { throw new Error('listener') })
      writeAt(root, ['projects', 'p', 'again.md'], new TextEncoder().encode('y'), { createDirs: true })
      bad()
      expect(fs.readFileSync(path.join(root, 'projects', 'p', 'again.md'), 'utf8')).toBe('y')
    } finally { off(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }) }
  })
})

// ---- a live run: the server's write in its folder asks for the access pass with that path ----
const PLAN: DevEnvPlan = { format: 1, plan: 'team', maxRunning: 3, cpus: 1, memoryMiB: 1024, pids: 256, diskGiB: 4, network: 'open' }
const live = new Map<string, { resolve: (v: { code: number | null; signal: string | null }) => void; spec: SpawnSpec }>()
const refreshed: string[][] = []
const fake: SrtSystem = {
  spawn(spec) {
    let resolve!: (v: { code: number | null; signal: string | null }) => void
    const exited = new Promise<{ code: number | null; signal: string | null }>((r) => { resolve = r })
    live.set(spec.runId, { resolve, spec })
    return { pid: 999_999, exited }
  },
  async stop(runId) { const r = live.get(runId); if (r) { live.delete(runId); r.resolve({ code: null, signal: 'SIGTERM' }) } },
  async unit(runId): Promise<UnitInfo> { return live.has(runId) ? { state: 'active', result: '', memoryBytes: 1 << 20 } : { state: '', result: '', memoryBytes: null } },
  async units() { return [...live.keys()].map((id) => `trina-dev-${id}.scope`) },
  async forget() {},
  oomKills() { return 0 },
  cpuUsec() { return 0 },
  procs() { return [] },
  async selfTest() { return '' },
  async refreshAccess(paths) {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight)
    refreshed.push([...paths])
    await Bun.sleep(passMs)
    inFlight--
    return ''
  },
}
let inFlight = 0, maxInFlight = 0, passMs = 0

let h: Harness
let base = ''
beforeAll(async () => {
  process.env.MYCEL_DEV_ENV = '1'
  h = await startHarness({ name: 'devenv-access-refresh' })
  base = fs.mkdtempSync(path.join(fs.existsSync('/tmp') ? '/tmp' : os.tmpdir(), 'srtac-'))
  setSrtSystem(fake, { base, id: 'mycel', plan: PLAN })
  saveTeamSetting(h.ctx.db, { ...teamSetting(h.ctx.db), enabled: true, scope: { mode: 'writers', groupIds: [], userIds: [] }, network: 'open', limits: DEV_ENV_DEFAULT_LIMITS, extraDomains: [], consent: newConsent({ id: 'carol', name: 'Carol Park' }) })
})
afterAll(async () => {
  for (const r of live.values()) r.resolve({ code: null, signal: 'SIGKILL' })
  live.clear()
  await Bun.sleep(20)
  setSrtSystem(null)
  delete process.env.MYCEL_DEV_ENV
  await h.close()
  fs.rmSync(base, { recursive: true, force: true })
})
beforeEach(() => { refreshed.length = 0; maxInFlight = 0; passMs = 0 })

describe('a live run', () => {
  test('a file the server saves in the person\'s folder while a dev server runs is opened to it; one elsewhere is not', async () => {
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    const shell = boxShellTool({ ctx: h.ctx, project: null, userId: 'alice', turnId: 'turn-1', chatId: chat, signal: new AbortController().signal, confirm: async () => null, redact: (s) => s, queueStep: () => {} })
    const r = await shell.call({ command: 'python3 -m http.server 8000', background: true, port: 8000, log_name: 'web' })
    expect(r.isError).toBeUndefined()
    const spec = [...live.values()].at(-1)!.spec
    const view = JSON.parse(fs.readFileSync(path.join(base, 'devenv', 'run', `${spec.runId}.json`), 'utf8')).filesystem as { allowWrite: string[] }
    const root = h.ctx.files.fx.root
    const own = path.join(root, 'users', 'alice')
    expect(view.allowWrite.some((w) => own === w || own.startsWith(`${w}/`))).toBe(true)
    // the AI's file tool saves into alice's folder (the server's write, through the held folder)
    writeAt(root, ['users', 'alice', 'site', 'index.html'], new TextEncoder().encode('<h1>hi</h1>'), { createDirs: true })
    // and a file in another person's folder, which this run does not see
    writeAt(root, ['users', 'erin', 'private.md'], new TextEncoder().encode('erin'), { createDirs: true })
    await _accessSettled()
    const all = refreshed.flat()
    expect(all.some((p) => p === path.join(own, 'site') || p === path.join(own, 'site', 'index.html'))).toBe(true)
    expect(all.some((p) => p.includes(path.join('users', 'erin')))).toBe(false)
    // one pass for a burst of writes, not one per write
    expect(refreshed.length).toBeLessThanOrEqual(2)
    // once the run has ended, a write asks for nothing
    for (const l of live.values()) l.resolve({ code: 0, signal: null })
    live.clear()
    await Bun.sleep(50)
    refreshed.length = 0
    writeAt(root, ['users', 'alice', 'site', 'later.html'], new TextEncoder().encode('later'), { createDirs: true })
    await _accessSettled()
    expect(refreshed).toEqual([])
  })

  test('at most one pass at a time: writes while a slow pass runs go into the next one; too many at once wait for the next start; never a folder above them', async () => {
    const chat = (await h.api('alice').call(API.createChat, { body: {} })).id
    const shell = boxShellTool({ ctx: h.ctx, project: null, userId: 'alice', turnId: 'turn-2', chatId: chat, signal: new AbortController().signal, confirm: async () => null, redact: (s) => s, queueStep: () => {} })
    expect((await shell.call({ command: 'python3 -m http.server 8001', background: true, port: 8001, log_name: 'web2' })).isError).toBeUndefined()
    const root = h.ctx.files.fx.root
    const own = path.join(root, 'users', 'alice')
    // a pass takes 600 ms; the server writes a file every 50 ms for 2 s
    passMs = 600
    for (let i = 0; i < 40; i++) { writeAt(root, ['users', 'alice', 'burst', `f${i}.html`], new TextEncoder().encode(String(i)), { createDirs: true }); await Bun.sleep(50) }
    await _accessSettled()
    expect(maxInFlight).toBe(1)
    // a few passes, not one per window (2 s / 600 ms), and every name in one of them
    expect(refreshed.length).toBeLessThanOrEqual(5)
    const named = new Set(refreshed.flat())
    expect(named.has(path.join(own, 'burst')) || Array.from({ length: 40 }, (_, i) => path.join(own, 'burst', `f${i}.html`)).every((p) => named.has(p))).toBe(true)
    // the person's own folder itself, an area or the team folder is never named
    expect(refreshed.flat().some((p) => [own, path.join(root, 'users'), root].includes(p))).toBe(false)
    // more than the limit at once: none now (the next run's start opens them), never the folder above them instead
    refreshed.length = 0; passMs = 0
    for (let i = 0; i < ACCESS_MAX_PATHS + 10; i++) writeAt(root, ['users', 'alice', `many${i}.md`], new TextEncoder().encode('x'), { createDirs: true })
    await _accessSettled()
    expect(refreshed).toEqual([])
    for (const l of live.values()) l.resolve({ code: 0, signal: null })
    live.clear()
    await Bun.sleep(50)
  })
})
