// Local Claude Code checkpoints, the app's side (docs/decisions/20261208-local-claude-checkpoints.md; the git recipe:
// common/checkpoints.ts). The runner (main/dev-agent.ts) calls `before` once the CLI may start and `after` once it
// ended: the folder is captured both times, and the diff stat between the two goes to the team server
// (POST /api/dev-agent/turns/:turnId/changes; paths and line counts, never content). The page's bridge
// (DesktopBridge.checkpoints, main.ts) reads a turn's full diff and undoes turns here, in the chat's own linked folder
// only (main.ts resolves it as the runner does). No Electron import.
import { devChangesPath, type DevChangesSkip, type DevDiffResult, type DevTurnChanges, type DevUndoResult } from '@mycel/shared/api/dev-checkpoints'
import { Checkpoints, type CaptureResult, type CheckpointOptions } from '../common/checkpoints'
import type { DevAgentHttp } from '../common/dev-agent'

/** what the runner calls (main/dev-agent.ts DevAgentDeps.checkpoints) */
export interface DevAgentCheckpointHooks {
  before(turnId: string, chatId: string, folder: string): Promise<void>
  after(turnId: string, team: DevAgentHttp): Promise<void>
  drop(turnId: string): void
}

export interface DevCheckpointsDeps {
  /** the environment git runs in (the person's PATH, as the CLI gets it) */
  env?: () => NodeJS.ProcessEnv
  log?: (msg: string, detail?: unknown) => void
  /** tests: the git recipe's options (time box, git program) */
  options?: CheckpointOptions
  /** tests: how often and how long a refused-for-now changes post is tried again */
  retryMs?: number
  retries?: number
}

interface Turn { chatId: string; folder: string; before: CaptureResult }

export class DevCheckpoints implements DevAgentCheckpointHooks {
  private turns = new Map<string, Turn>()
  /** chats whose Undo runs now */
  private undoing = new Set<string>()
  constructor(private d: DevCheckpointsDeps = {}) {}

  private cp() { return new Checkpoints({ ...this.d.options, ...(this.d.env ? { env: this.d.env() } : {}) }) }
  private log(msg: string, detail?: unknown) { this.d.log?.(msg, detail) }

  /** a turn of this chat runs between its two captures, or its Undo runs */
  busy(chatId: string): boolean {
    return this.undoing.has(chatId) || [...this.turns.values()].some((t) => t.chatId === chatId)
  }

  async before(turnId: string, chatId: string, folder: string) {
    const before = await this.cp().capture(folder, chatId)
    if ('skip' in before) this.log('local claude: no checkpoint before the turn', before.skip)
    this.turns.set(turnId, { chatId, folder, before })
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
    if ('skip' in t.before) return none(t.before.skip)
    const cp = this.cp()
    const after = await cp.capture(t.folder, t.chatId)
    if ('skip' in after) return none(after.skip, t.before.n)
    try { return await cp.stat(t.folder, t.chatId, t.before.n, after.n) } catch { return none('failed', t.before.n, after.n) }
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

  async undo(folder: string, chatId: string, before: number, force: boolean): Promise<DevUndoResult> {
    if (!validN(before)) return { ok: false, code: 'gone' }
    if (this.busy(chatId)) return { ok: false, code: 'busy' }
    this.undoing.add(chatId)
    try { return await this.cp().undo(folder, chatId, before, force) } finally { this.undoing.delete(chatId) }
  }

  /** the folder was unlinked (or another linked in its place): its checkpoints go */
  async forgetFolder(folder: string) {
    try { await this.cp().forget(folder) } catch (err) { this.log('local claude: checkpoints not removed', String(err).slice(0, 200)) }
  }
}

const validN = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 1e9
