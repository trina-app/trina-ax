// Local Claude Code checkpoints, the app's side (docs/decisions/20261208-local-claude-checkpoints.md; the git recipe:
// common/checkpoints.ts). The runner (main/dev-agent.ts) calls `before` once the CLI may start and `after` once it
// ended: the folder is captured both times, and the diff stat between the two goes to the team server
// (POST /api/dev-agent/turns/:turnId/changes; paths and line counts, never content). The page's bridge
// (DesktopBridge.checkpoints, main.ts) reads a turn's full diff and undoes turns here, in the chat's own linked folder
// only (main.ts resolves it as the runner does). No Electron import.
import fs from 'node:fs'
import path from 'node:path'
import { devChangesPath, type DevChangesSkip, type DevDiffResult, type DevTurnChanges, type DevUndoResult } from '@mycel/shared/api/dev-checkpoints'
import { Checkpoints, repoKeyOf, rewindFlagKnown, type CaptureResult, type CheckpointOptions } from '../common/checkpoints'
import type { DevAgentHttp } from '../common/dev-agent'

/** what the runner calls (main/dev-agent.ts DevAgentDeps.checkpoints) */
export interface DevAgentCheckpointHooks {
  /** a run or an Undo in this folder now (any chat): another run does not start there */
  busyFolder(folder: string): boolean
  before(turnId: string, chatId: string, folder: string): Promise<void>
  after(turnId: string, team: DevAgentHttp): Promise<void>
  drop(turnId: string): void
}

export interface DevCheckpointsDeps {
  /** the environment git runs in (the person's PATH, as the CLI gets it) */
  env?: () => NodeJS.ProcessEnv
  log?: (msg: string, detail?: unknown) => void
  /** the app's own dialog before "Undo anyway" overwrites files changed outside the answers (main.ts: a native
   * dialog), with the listed files it would delete apart from those it restores; false: not done. Absent (tests): no
   * dialog */
  confirmForce?: (o: { restores: string[]; removes: string[] }) => Promise<boolean>
  /** tests: the git recipe's options (time box, git program) */
  options?: CheckpointOptions
  /** tests: how often and how long a refused-for-now changes post is tried again */
  retryMs?: number
  retries?: number
}

interface Turn { chatId: string; folder: string; repo: string; before: CaptureResult | null }
const realOf = (p: string) => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }

export class DevCheckpoints implements DevAgentCheckpointHooks {
  private turns = new Map<string, Turn>()
  /** folders (real paths) whose Undo runs now */
  private undoing = new Set<string>()
  constructor(private d: DevCheckpointsDeps = {}) {}

  private cp() { return new Checkpoints({ ...this.d.options, ...(this.d.env ? { env: this.d.env() } : {}) }) }
  private log(msg: string, detail?: unknown) { this.d.log?.(msg, detail) }

  /** a run or an Undo in the same repository (a folder inside another linked one counts) */
  busyFolder(folder: string): boolean {
    const k = repoKeyOf(folder)
    return this.undoing.has(k) || [...this.turns.values()].some((t) => t.repo === k)
  }

  /** (the turn counts as running in its folder from here, before any wait: busyFolder) */
  async before(turnId: string, chatId: string, folder: string) {
    const t: Turn = { chatId, folder: realOf(folder), repo: repoKeyOf(folder), before: null }
    this.turns.set(turnId, t)
    t.before = await this.cp().capture(folder, chatId)
    if ('skip' in t.before) this.log('local claude: no checkpoint before the turn', t.before.skip)
  }

  drop(turnId: string) { this.turns.delete(turnId) }

  /** the CLI ended: capture again, and send what changed (or why there are no checkpoints) */
  async after(turnId: string, team: DevAgentHttp) {
    const t = this.turns.get(turnId)
    if (!t) return
    try {
      const changes = await this.changesOf(t)
      await this.send(turnId, changes, team)
    } catch (err) {
      this.log('local claude: changes not sent', String(err).slice(0, 200))
    } finally { this.turns.delete(turnId) }
  }

  private async changesOf(t: Turn): Promise<DevTurnChanges> {
    const none = (skipped: DevChangesSkip, before: number | null = null, after: number | null = null): DevTurnChanges => ({ before, after, files: [], count: 0, add: 0, del: 0, skipped })
    if (!t.before) return none('failed')
    if ('skip' in t.before) return none(t.before.skip)
    const cp = this.cp()
    const after = await cp.capture(t.folder, t.chatId, t.before.n)
    if ('skip' in after) return none(after.skip, t.before.n)
    return cp.stat(t.folder, t.chatId, t.before.n, after.n)
  }

  /** POST the changes; a turn that is still being written answers 409: tried again a few times */
  private async send(turnId: string, changes: DevTurnChanges, team: DevAgentHttp) {
    const tries = this.d.retries ?? 10
    for (let i = 0; i < tries; i++) {
      const c = new AbortController()
      const timer = setTimeout(() => c.abort(), 30_000)
      try {
        const res = await team.post(devChangesPath(turnId), JSON.stringify(changes), { 'content-type': 'application/json', accept: 'application/json' }, c.signal)
        if (res.ok) return
        if (res.status !== 409 && res.status !== 429 && res.status < 500) { this.log('local claude: changes refused', res.status); return }
      } catch { /* the network: try again */ } finally { clearTimeout(timer) }
      await new Promise((ok) => setTimeout(ok, this.d.retryMs ?? 1000))
    }
  }

  // ---------------- the page (DesktopBridge.checkpoints; main.ts checked the window, the person and the folder) --------

  async diff(folder: string, chatId: string, before: number, after: number): Promise<DevDiffResult> {
    if (!validN(before) || !validN(after)) return { ok: false, code: 'gone' }
    return this.cp().diff(folder, chatId, before, after)
  }

  /** Undo, refused while a run or another Undo is in this folder; "Undo anyway" only after the app's own dialog, which
   * names the files changed outside the answers (asked again here, never taken from the page) */
  async undo(folder: string, chatId: string, before: number, force: boolean): Promise<DevUndoResult> {
    if (!validN(before)) return { ok: false, code: 'gone' }
    if (this.busyFolder(folder)) return { ok: false, code: 'busy' }
    const f = repoKeyOf(folder)
    this.undoing.add(f)
    try {
      const cp = this.cp()
      if (!force) return await cp.undo(folder, chatId, before, false)
      const check = await cp.undo(folder, chatId, before, false)
      if (check.ok || check.code !== 'changed') return check
      if (this.d.confirmForce) {
        const removes = new Set(check.removes ?? [])
        if (!(await this.d.confirmForce({ restores: check.files.filter((f) => !removes.has(f)), removes: [...removes] }))) return { ok: false, code: 'cancelled' }
      }
      return await cp.undo(folder, chatId, before, true)
    } finally { this.undoing.delete(f) }
  }

  /** the folder was unlinked (or another linked in its place): its checkpoints go, never another folder's */
  async forgetFolder(folder: string) {
    try { await this.cp().forget(folder) } catch (err) { this.log('local claude: checkpoints not removed', String(err).slice(0, 200)) }
  }
}

const validN = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 1e9

/** checked per program and version: this CLI takes the hidden --resume-session-at */
const rewindCache = new Map<string, boolean>()
/**
 * Does this `claude` take `--resume-session-at` (common/checkpoints.ts withRewind)? `claude --help` does not list it, so
 * the app asks the CLI itself: `-p --resume-session-at probe` without --resume, which a CLI that knows the flag refuses
 * at once with "requires --resume" (one that does not says "unknown option"); its API address is a closed local port.
 */
export function rewindFlagOk(o: { spawn: typeof import('node:child_process').spawn; file: string; pre: string[]; env: NodeJS.ProcessEnv; cwd: string; key: string; timeoutMs?: number }): Promise<boolean> {
  const c = rewindCache.get(o.key)
  if (c !== undefined) return Promise.resolve(c)
  return new Promise((resolve) => {
    let out = ''
    let done = false
    const finish = (v: boolean | null) => { if (done) return; done = true; clearTimeout(t); if (v !== null) rewindCache.set(o.key, v); resolve(!!v) }
    let child: ReturnType<typeof o.spawn>
    try { child = o.spawn(o.file, [...o.pre, '-p', '--resume-session-at', 'probe'], { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false }) } catch { return resolve(false) }
    const t = setTimeout(() => { try { child.kill('SIGKILL') } catch {} finish(null) }, o.timeoutMs ?? 20_000)
    child.stdout?.on('data', (d: Buffer) => { out += d.toString('utf8') })
    child.stderr?.on('data', (d: Buffer) => { out += d.toString('utf8') })
    child.on('error', () => finish(null))
    child.on('close', () => finish(rewindFlagKnown(out)))
  })
}
