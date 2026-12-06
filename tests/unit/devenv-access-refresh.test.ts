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
import { _accessSettled, accessBatch, accessSeen, setSrtSystem } from '../../server/src/devenv/srt/runner'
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
  test('each path once, none inside another; too many become their folders', () => {
    expect(accessBatch(['/t/p/a', '/t/p/a', '/t/p/d', '/t/p/d/x', '/t/q/b'])).toEqual(['/t/p/a', '/t/p/d', '/t/q/b'])
    const many = Array.from({ length: 200 }, (_, i) => `/t/p/dir${i % 4}/f${i}`)
    expect(accessBatch(many, 64)).toEqual(['/t/p/dir0', '/t/p/dir1', '/t/p/dir2', '/t/p/dir3'])
    expect(accessBatch(many, 64).length).toBeLessThanOrEqual(64)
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
  async refreshAccess(paths) { refreshed.push([...paths]); return '' },
}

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
beforeEach(() => { refreshed.length = 0 })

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
})
