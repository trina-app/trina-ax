// Local Claude Code (docs/decisions/20261208-dev-mode-local-claude.md; wire types: shared/src/api/dev-agent.ts). A
// private chat sent from the desktop app runs the person's own `claude` in the chat's linked folder: the server owns the
// turn (chat/turn.ts runLocalClaude), sends DEVAGENT_RUN_CALL to the window that sent it, and takes the CLI's
// stream-json lines back (routes/dev-agent.ts) through the same parser and step code as its own Claude Code turns. The
// CLI's permission prompts come here too and show as a card on the call's step (Step.approval); the person answers in
// the chat. Its model calls go to the dev proxy route with the turn's dev token (proxy/model-proxy.ts issueDevToken).
import type { Database } from 'bun:sqlite'
import { DEV_AGENT_BRIDGE_VERSION } from '@mycel/shared'
import { DEV_AGENT_ASK_MAX_MS, DEV_AGENT_ASK_POLL_MS, DEV_AGENT_DEFAULT_MODE, DevAgentMode, type DevAgentAsk, type DevAgentAskResult, type DevAgentChatSettings, type DevAgentEvents, type Step } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { engineOn } from '../admin/engine-choice'
import { isGuestUser } from '../credentials/guest-ai'
import { confidentialChat } from '../safe-ops/confidential'
import type { TurnExec } from './turn'

// ---------------- the gate ----------------
type GateExec = Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'fromSlack'>

/** Why Local Claude Code does not run this turn, or null: it does. The person's own private chat, sent from the desktop
 * app of DEV_AGENT_BRIDGE_VERSION (an older app never gets it), with the engine switched on; never a guest, a
 * confidential, shared, room or restricted chat, Slack, a scheduled run or a turn the server's recovery started (the same
 * limits as the terminal tools, chat/terminal-tools.ts terminalOff, and stricter: private chats only). */
export function devAgentOff(exec: GateExec): string | null {
  const { rt, spec } = exec
  if (!engineOn(rt.ctx, 'local-claude')) return 'engine off'
  if (exec.restricted || exec.templateRun) return 'restricted'
  if (spec.clientKind !== 'desktop') return 'not from the desktop app'
  if (spec.recovered) return 'resumed after a restart'
  if (exec.fromSlack) return 'slack'
  if (isGuestUser(rt.db, spec.userId)) return 'a guest'
  if (confidentialChat(rt.db, spec.chatId)) return 'confidential'
  if (exec.shared) return 'a shared chat'
  const chat = rt.store.chatRow(spec.chatId)
  if (!chat || chat.user_id !== spec.userId) return 'not the person\'s own chat'
  if (chat.room_id || chat.side_room_id) return 'a room'
  if (rt.db.query("SELECT 1 FROM messages WHERE chat_id = ? AND role = 'user' AND author_id IS NOT NULL AND author_id <> ? LIMIT 1").get(spec.chatId, spec.userId)) return 'others wrote here'
  if (!spec.windowId || !rt.hub.isWindowOpen(spec.userId, spec.windowId)) return 'no app window'
  if (rt.relay.paneVersion(spec.userId, spec.windowId) < DEV_AGENT_BRIDGE_VERSION) return 'desktop app too old'
  return null
}

// ---------------- the chat's settings (no migration: chat_card_approvals rows, gone with the chat) ----------------
const MODE_KIND = 'devagent_mode'
const ALWAYS_KIND = 'devagent_always'

/** The chat's mode (Ask when none was set) and its always-allowed rules. Fails closed: Ask and nothing allowed. */
export function devAgentSettings(db: Database, chatId: string): DevAgentChatSettings {
  try {
    const m = db.query('SELECT detail FROM chat_card_approvals WHERE chat_id = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(chatId, MODE_KIND) as { detail: string } | null
    const parsed = m ? DevAgentMode.safeParse((JSON.parse(m.detail) as { mode?: unknown }).mode) : null
    const always = (db.query('SELECT DISTINCT target FROM chat_card_approvals WHERE chat_id = ? AND kind = ? ORDER BY id LIMIT 200').all(chatId, ALWAYS_KIND) as { target: string }[]).map((r) => r.target)
    return { mode: parsed?.success ? parsed.data : DEV_AGENT_DEFAULT_MODE, always }
  } catch { return { mode: DEV_AGENT_DEFAULT_MODE, always: [] } }
}

export function setDevAgentMode(db: Database, chatId: string, userId: string, mode: DevAgentMode) {
  db.transaction(() => {
    db.query('DELETE FROM chat_card_approvals WHERE chat_id = ? AND kind = ?').run(chatId, MODE_KIND)
    db.query('INSERT INTO chat_card_approvals (chat_id, user_id, kind, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(chatId, userId, MODE_KIND, '', JSON.stringify({ mode }), new Date().toISOString())
  })()
}

function addAlways(db: Database, chatId: string, userId: string, rule: string) {
  if (devAgentSettings(db, chatId).always.includes(rule)) return
  db.query('INSERT INTO chat_card_approvals (chat_id, user_id, kind, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(chatId, userId, ALWAYS_KIND, rule.slice(0, 300), '{}', new Date().toISOString())
}

// ---------------- what an ask covers ----------------
/** the CLI's tools that change files in the folder (Auto-edit lets them run) */
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
/** shell syntax that chains or substitutes commands: such a line is never covered by a prefix rule */
const CHAINED = /[;&|`<>]|\$\(|\n/

/** The "Always allow" rule a yes on this call would add, as Claude Code writes its rules: `Bash(<prefix>:*)` for a
 * command (its program and a subcommand word: `npm run`, `git status`), the tool's name for anything else. null: none
 * offered (a chained command: only this one runs). */
export function alwaysRuleFor(tool: string, input: unknown): string | null {
  if (tool !== 'Bash') return /^[A-Za-z][\w.-]{0,99}$/.test(tool) ? tool : null
  const cmd = typeof (input as { command?: unknown } | null)?.command === 'string' ? (input as { command: string }).command.trim() : ''
  if (!cmd || CHAINED.test(cmd)) return null
  const words = cmd.split(/\s+/)
  const prog = words[0]!
  if (!/^[\w./@+-]{1,100}$/.test(prog)) return null
  const sub = words[1] && /^[a-z][\w:-]{0,40}$/.test(words[1]) ? ` ${words[1]}` : ''
  return `Bash(${prog}${sub}:*)`
}

/** A rule of the chat covers this call: the tool's name, or for a command a `Bash(<prefix>:*)` that it starts with
 * (never a chained command). */
export function ruleCovers(rule: string, tool: string, input: unknown): boolean {
  if (tool !== 'Bash') return rule === tool
  const m = /^Bash\((.+):\*\)$/.exec(rule)
  const cmd = typeof (input as { command?: unknown } | null)?.command === 'string' ? (input as { command: string }).command.trim() : ''
  if (!m || !cmd || CHAINED.test(cmd)) return false
  return cmd === m[1] || cmd.startsWith(`${m[1]} `)
}

/** The server's own answer to an ask without the person: the mode or a rule allows it (the CLI is started with the mode,
 * so this is the second check), else null (the person is asked). */
export function autoAllowed(settings: DevAgentChatSettings, tool: string, input: unknown): 'mode' | 'rule' | null {
  if (settings.mode === 'full') return 'mode'
  if (settings.mode === 'auto-edit' && EDIT_TOOLS.has(tool)) return 'mode'
  return settings.always.some((r) => ruleCovers(r, tool, input)) ? 'rule' : null
}

/** a short preview of the call for its card: a command, a path, else the input as JSON (the turn hides secrets in it) */
export function askPreview(tool: string, input: unknown): string {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const pick = typeof o.command === 'string' ? o.command : typeof o.file_path === 'string' ? o.file_path : typeof o.path === 'string' ? o.path : typeof o.url === 'string' ? o.url : null
  let s = pick ?? ''
  if (!pick) { try { s = JSON.stringify(input) ?? '' } catch { s = '' } }
  return `${tool}${s ? ` · ${s}` : ''}`.replace(/\s+/g, ' ').slice(0, 2000)
}

// ---------------- one turn's run ----------------
export interface DevAgentDone { exitCode: number | null; sessionId?: string; cliVersion?: string; error?: string }
interface Ask { askId: string; tool: string; input: unknown; stepId: string | null; state: 'pending' | 'allowed' | 'denied' | 'expired'; always: boolean; by: 'person' | 'mode' | 'rule' | 'timeout'; deadline: number; waiters: Set<() => void>; timer: ReturnType<typeof setTimeout> | null }

/** What the run needs from its turn (chat/turn.ts runLocalClaude gives it; tests give fakes). */
export interface DevAgentHost {
  db: Database
  chatId: string
  userId: string
  turnId: string
  /** the CLI's lines, in order */
  onLines(lines: string[]): void
  /** show or update the card on the call's step (`toolUseId`), or on a new step when the call has none; returns the step */
  showAsk(a: { toolUseId: string | null; tool: string; approval: NonNullable<Step['approval']> }): string | null
  updateAsk(stepId: string, approval: NonNullable<Step['approval']>): void
  /** an ask is open (true) or none is any more (false): the turn's stall guard waits meanwhile */
  waiting(on: boolean): void
  /** hides secrets in a preview */
  redact(s: string): string
  now?: () => number
  askMaxMs?: number
  askPollMs?: number
}

export class DevAgentRun {
  private next = 0
  private ended: DevAgentDone | null = null
  private endWaiters: ((d: DevAgentDone) => void)[] = []
  private asks = new Map<string, Ask>()
  /** tool calls by name, for the audit row (no input) */
  readonly toolCounts = new Map<string, number>()
  readonly answered = { allowed: 0, denied: 0, expired: 0, auto: 0 }
  mode: DevAgentMode
  constructor(private h: DevAgentHost, mode: DevAgentMode) { this.mode = mode }

  private now() { return (this.h.now ?? Date.now)() }
  get done(): DevAgentDone | null { return this.ended }
  get openAsks(): number { return [...this.asks.values()].filter((a) => a.state === 'pending').length }

  /** One batch of lines (or the end). A batch already taken is ignored (`accepted` false); a gap is refused (the app
   * sends the missing batches first). */
  ingest(ev: DevAgentEvents): { accepted: boolean; next: number } | 'gap' | 'ended' {
    if (ev.seq < this.next) return { accepted: false, next: this.next }
    if (this.ended) return 'ended'
    if (ev.seq > this.next) return 'gap'
    this.next++
    if ('lines' in ev) {
      for (const l of ev.lines) this.countTool(l)
      this.h.onLines(ev.lines)
    } else this.finish(ev.done)
    return { accepted: true, next: this.next }
  }

  /** the tool calls of the main AI in a line (assistant tool_use blocks) */
  private countTool(line: string) {
    if (!line.includes('"tool_use"')) return
    try {
      const ev = JSON.parse(line) as { type?: string; message?: { content?: { type?: string; name?: unknown }[] } }
      if (ev.type !== 'assistant') return
      for (const b of ev.message?.content ?? []) if (b?.type === 'tool_use' && typeof b.name === 'string') this.toolCounts.set(b.name.slice(0, 60), (this.toolCounts.get(b.name.slice(0, 60)) ?? 0) + 1)
    } catch {}
  }

  /** The run ended (the app's `done`, or the turn's stop): every open ask is a no, and the turn goes on to its end. */
  finish(d: DevAgentDone) {
    if (this.ended) return
    this.ended = d
    for (const a of this.asks.values()) if (a.state === 'pending') this.settle(a, 'denied', false, 'timeout')
    for (const w of this.endWaiters.splice(0)) w(d)
  }

  /** Resolves when the run ends, or with `{ exitCode: null, error: 'aborted' }` when `signal` aborts first. */
  wait(signal: AbortSignal): Promise<DevAgentDone> {
    if (this.ended) return Promise.resolve(this.ended)
    return new Promise((resolve) => {
      const onAbort = () => { this.finish({ exitCode: null, error: 'aborted' }); resolve(this.ended!) }
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
      this.endWaiters.push((d) => { signal.removeEventListener('abort', onAbort); resolve(d) })
    })
  }

  /** The CLI asks to run a tool. Answered at once by the mode or a rule of the chat; else the card shows and this waits
   * up to the poll time: `pending` means ask again with the same askId (the card stays). After DEV_AGENT_ASK_MAX_MS with
   * no answer it is a no. */
  async ask(a: DevAgentAsk, settings: DevAgentChatSettings): Promise<DevAgentAskResult> {
    if (this.ended) return { behavior: 'deny', message: 'The answer has ended.' }
    let ask = this.asks.get(a.askId)
    if (!ask) {
      const auto = autoAllowed({ ...settings, mode: this.mode }, a.tool, a.input)
      const approval = { askId: a.askId, tool: a.tool.slice(0, 100), input: this.h.redact(askPreview(a.tool, a.input)) }
      if (auto) {
        ask = { askId: a.askId, tool: a.tool, input: a.input, stepId: null, state: 'allowed', always: false, by: auto, deadline: 0, waiters: new Set(), timer: null }
        this.asks.set(a.askId, ask)
        this.answered.auto++
        return { behavior: 'allow' }
      }
      const stepId = this.h.showAsk({ toolUseId: a.toolUseId ?? null, tool: a.tool, approval: { ...approval, state: 'pending' } })
      ask = { askId: a.askId, tool: a.tool, input: a.input, stepId, state: 'pending', always: false, by: 'person', deadline: this.now() + (this.h.askMaxMs ?? DEV_AGENT_ASK_MAX_MS), waiters: new Set(), timer: null }
      const created = ask
      created.timer = setTimeout(() => { if (created.state === 'pending') this.settle(created, 'expired', false, 'timeout') }, this.h.askMaxMs ?? DEV_AGENT_ASK_MAX_MS)
      this.asks.set(a.askId, ask)
      if (this.openAsks === 1) this.h.waiting(true)
    }
    if (ask.state === 'pending') {
      const open = ask
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, this.h.askPollMs ?? DEV_AGENT_ASK_POLL_MS)
        function done() { clearTimeout(t); open.waiters.delete(done); resolve() }
        open.waiters.add(done)
      })
    }
    return this.resultOf(ask)
  }

  private resultOf(a: Ask): DevAgentAskResult {
    if (a.state === 'pending') return { behavior: 'pending' }
    if (a.state === 'allowed') return { behavior: 'allow', ...(a.always ? { always: true } : {}) }
    return { behavior: 'deny', message: a.state === 'expired' ? 'Nobody answered in time, so it did not run.' : 'The user said no.' }
  }

  /** The person's answer on the card (their own turn only: the route checks). false: no such open ask. */
  answer(askId: string, allow: boolean, always: boolean): boolean {
    const a = this.asks.get(askId)
    if (!a || a.state !== 'pending') return false
    let alwaysAdded = false
    if (allow && always) {
      const rule = alwaysRuleFor(a.tool, a.input)
      if (rule) { try { addAlways(this.h.db, this.h.chatId, this.h.userId, rule); alwaysAdded = true } catch {} }
    }
    this.settle(a, allow ? 'allowed' : 'denied', alwaysAdded, 'person')
    return true
  }

  private settle(a: Ask, state: 'allowed' | 'denied' | 'expired', always: boolean, by: Ask['by']) {
    const was = a.state
    a.state = state
    a.always = always
    a.by = by
    if (a.timer) clearTimeout(a.timer)
    if (state === 'allowed') this.answered.allowed++
    else if (state === 'expired') this.answered.expired++
    else this.answered.denied++
    if (a.stepId) this.h.updateAsk(a.stepId, { askId: a.askId, tool: a.tool.slice(0, 100), input: this.h.redact(askPreview(a.tool, a.input)), state, ...(always ? { always: true as const } : {}) })
    for (const w of [...a.waiters]) w()
    if (was === 'pending' && this.openAsks === 0) this.h.waiting(false)
  }

  /** the audit row's counts (never input or output) */
  summary() {
    return { tools: Object.fromEntries([...this.toolCounts].slice(0, 40)), asks: { ...this.answered } }
  }
}

/** The audit log's row for one Local Claude Code turn (Admin › Audit): who, which chat, the mode, how many calls of each
 * tool and what the asks came to, how it ended. Never a command, a path, a file or any output. */
export const DEV_AGENT_AUDIT_ACTION = 'ai.devmode'
export function auditDevAgent(db: Database, e: { userId: string; chatId: string; turnId: string; mode: DevAgentMode; run: DevAgentRun | null; result: string; exitCode?: number | null; cliVersion?: string }) {
  try {
    audit(db, { actor: e.userId, action: DEV_AGENT_AUDIT_ACTION, target: e.chatId, detail: { chatId: e.chatId, turnId: e.turnId, mode: e.mode, result: e.result.slice(0, 60), ...(e.run ? e.run.summary() : {}), ...(e.exitCode !== undefined ? { exitCode: e.exitCode } : {}), ...(e.cliVersion ? { cliVersion: e.cliVersion.slice(0, 40) } : {}) } })
  } catch { /* the audit write must not break the answer */ }
}
