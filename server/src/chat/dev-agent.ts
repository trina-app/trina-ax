// Local Claude Code (docs/decisions/20261208-dev-mode-local-claude.md; wire types: shared/src/api/dev-agent.ts). A
// private chat sent from the desktop app runs the person's own `claude` in the chat's linked folder: the server owns the
// turn (chat/turn.ts runLocalClaude), sends DEVAGENT_RUN_CALL to the window that sent it, and takes the CLI's
// stream-json lines back (routes/dev-agent.ts) through the same parser and step code as its own Claude Code turns. The
// CLI's permission prompts come here too and show as a card on the call's step (Step.approval); the person answers in
// the chat. Its model calls go to the dev proxy route with the turn's dev token (proxy/model-proxy.ts issueDevToken).
import type { Database } from 'bun:sqlite'
import crypto from 'node:crypto'
import { TERMINAL_BRIDGE_VERSION_DEV_AGENT } from '@mycel/shared'
import { DEV_AGENT_ASK_MAX_MS, DEV_AGENT_ASK_POLL_MS, DEV_AGENT_DEFAULT_MODE, DEV_AGENT_NEW_CHAT_MODE, DevAgentMode, type DevAgentAllowance, type DevAgentAsk, type DevAgentAskResult, type DevAgentAnswers, type DevAgentChatSettings, type DevAgentEvents, type Step } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { engineOn } from '../admin/engine-choice'
import { isGuestUser } from '../credentials/guest-ai'
import { confidentialChat } from '../safe-ops/confidential'
import { teamAllowsAlways } from './always-allow'
import { cleanAnswers, questionProblem, questionResult, questionsOf, QUESTIONS_SKIPPED, shownQuestions } from './dev-agent-questions'
import type { TurnExec } from './turn'

// ---------------- the gate ----------------
type GateExec = Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'fromSlack'>

/** Why Local Claude Code does not run this turn, or null: it does. The person's own private chat, sent from the desktop
 * app of TERMINAL_BRIDGE_VERSION_DEV_AGENT (an older app never gets it), with the engine switched on; never a guest, a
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
  if (rt.relay.paneVersion(spec.userId, spec.windowId) < TERMINAL_BRIDGE_VERSION_DEV_AGENT) return 'desktop app too old'
  return null
}

// ---------------- the chat's mode (no migration: a chat_card_approvals row, gone with the chat) ----------------
const MODE_KIND = 'devagent_mode'

/** the mode set for the chat, or null when none is (a stored word this build does not know counts as none) */
function storedMode(db: Database, chatId: string): DevAgentMode | null {
  const m = db.query('SELECT detail FROM chat_card_approvals WHERE chat_id = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(chatId, MODE_KIND) as { detail: string } | null
  const parsed = m ? DevAgentMode.safeParse((JSON.parse(m.detail) as { mode?: unknown }).mode) : null
  return parsed?.success ? parsed.data : null
}

/** A chat with no mode set: a new Local Claude Code chat (no earlier answer of that engine; `except`: the answer now
 * starting) gets Auto-edit (docs/decisions/20261209-coding-chat-local-claude.md: edits inside the folder are checkpointed
 * and undoable; Bash and anything outside still ask); one that already ran on it keeps Ask, the mode it had. */
function defaultMode(db: Database, chatId: string, except: string | null): DevAgentMode {
  const ran = db.query("SELECT 1 FROM messages WHERE chat_id = ? AND role = 'assistant' AND engine = 'local-claude' AND id <> ? LIMIT 1").get(chatId, except ?? '')
  return ran ? DEV_AGENT_DEFAULT_MODE : DEV_AGENT_NEW_CHAT_MODE
}

/** The chat's mode (defaultMode when none was set) and the person's own "Always allow" rules (devAgentRules). Fails
 * closed: Ask and nothing allowed. `except`: the answer now starting (not an earlier one). */
export function devAgentSettings(db: Database, chatId: string, userId: string, except: string | null = null): DevAgentChatSettings {
  let mode: DevAgentMode = DEV_AGENT_DEFAULT_MODE
  try { mode = storedMode(db, chatId) ?? defaultMode(db, chatId, except) } catch { mode = DEV_AGENT_DEFAULT_MODE }
  return { mode, always: devAgentRules(db, userId) }
}

/** At a chat's first Local Claude Code turn with no mode set: keep the default it ran with, so it does not turn into
 * Ask once that answer exists. */
export function keepDevAgentMode(db: Database, chatId: string, userId: string, mode: DevAgentMode) {
  try { if (!storedMode(db, chatId)) setDevAgentMode(db, chatId, userId, mode) } catch {}
}

export function setDevAgentMode(db: Database, chatId: string, userId: string, mode: DevAgentMode) {
  db.transaction(() => {
    db.query('DELETE FROM chat_card_approvals WHERE chat_id = ? AND kind = ?').run(chatId, MODE_KIND)
    db.query('INSERT INTO chat_card_approvals (chat_id, user_id, kind, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(chatId, userId, MODE_KIND, '', JSON.stringify({ mode }), new Date().toISOString())
  })()
}

// ---------------- the person's "Always allow" (one Always: docs/decisions/20261123-one-always-allow.md) ----------------
// "항상 허용" on the card is the person's own, for good, in every Local Claude Code chat of theirs: one card_always_allow
// row per rule (kind `devagent:<rule>`, the store of every other card's Always; no migration), listed and removable in
// Settings › 트리나에게 허용한 것 (GET/DELETE /api/ai-allowances, id `devagent:<hash>`), ignored while the team's
// "Always allow" switch is off (then the card offers none).
const RULE_PREFIX = 'devagent:'

/** The person's Local Claude Code rules as they work now: none while the team's switch is off or the account is not
 * active. Fails closed. */
export function devAgentRules(db: Database, userId: string): string[] {
  try {
    if (!teamAllowsAlways(db)) return []
    return (db.query("SELECT c.kind FROM card_always_allow c JOIN users u ON u.id = c.user_id WHERE c.user_id = ? AND substr(c.kind, 1, 9) = ? AND u.status = 'active' AND u.deleted_at IS NULL ORDER BY c.created_at LIMIT 200").all(userId, RULE_PREFIX) as { kind: string }[])
      .map((r) => r.kind.slice(RULE_PREFIX.length))
  } catch { return [] }
}

/** Keep a rule for the person (their own answer on a card). Audited. False: not kept (the team's switch is off). */
export function addDevAgentRule(db: Database, userId: string, rule: string, turnId: string | null): boolean {
  if (!teamAllowsAlways(db) || !rule || rule.length > 300) return false
  const kind = RULE_PREFIX + rule
  const r = db.query('INSERT INTO card_always_allow (user_id, kind, created_at) VALUES (?, ?, ?) ON CONFLICT(user_id, kind) DO NOTHING').run(userId, kind, new Date().toISOString())
  if (r.changes) audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'devagent', on: true, via: 'card', turnId } })
  return true
}

/** a rule's id in Settings: a hash, so a command never goes in the address */
const ruleId = (kind: string) => `devagent:${crypto.createHash('sha256').update(kind).digest('hex').slice(0, 32)}`

/** The person's rules for Settings › 트리나에게 허용한 것, newest first (listed also while the team's switch is off). */
export function listDevAgentRules(db: Database, userId: string): DevAgentAllowance[] {
  return (db.query('SELECT kind, created_at FROM card_always_allow WHERE user_id = ? AND substr(kind, 1, 9) = ? ORDER BY created_at DESC').all(userId, RULE_PREFIX) as { kind: string; created_at: string }[])
    .map((r) => ({ kind: 'devagent' as const, id: ruleId(r.kind), rule: r.kind.slice(RULE_PREFIX.length), createdAt: r.created_at }))
}

/** Take one rule back by its id; false when it is not this person's or not there. Audited. */
export function dropDevAgentRule(db: Database, userId: string, id: string): boolean {
  const rows = db.query('SELECT kind FROM card_always_allow WHERE user_id = ? AND substr(kind, 1, 9) = ?').all(userId, RULE_PREFIX) as { kind: string }[]
  const kind = rows.find((r) => ruleId(r.kind) === id)?.kind
  if (!kind) return false
  db.query('DELETE FROM card_always_allow WHERE user_id = ? AND kind = ?').run(userId, kind)
  audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'devagent', on: false, via: 'settings' } })
  return true
}

// ---------------- what an ask covers ----------------
/** the CLI's tools that change files in the folder. Auto-edit lets them run only inside the chat's folder, and the
 * desktop app decides that (it knows the folder: desktop/src/common/dev-agent.ts editInFolder); one that reaches the
 * server was outside it (or not readable for certain) and is asked. Never an "Always allow" rule (a bare `Edit` would
 * cover every file on the computer). */
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
/** shell syntax that chains or substitutes commands: such a line is never covered by a prefix rule */
const CHAINED = /[;&|`<>]|\$\(|\n/

/** Programs that run code they are given (a script, `-c`, stdin), wrap another command, or reach another computer:
 * a prefix rule would cover anything, so "Always allow" keeps the exact line only. The same families as the terminal's
 * never-a-prefix lists (desktop/src/common/terminal-rules.ts RUNNERS and NEVER_CMDS, run-risk.ts INTERPRETERS, WEB,
 * REMOTES), which the server cannot import. */
const EXACT_PROGRAMS: ReadonlySet<string> = new Set([
  // runners and shells
  'node', 'nodejs', 'python', 'python2', 'python3', 'py', 'pythonw', 'ruby', 'perl', 'php', 'deno', 'bun', 'lua', 'luajit', 'rscript', 'r', 'osascript',
  'tclsh', 'wish', 'expect', 'jshell', 'irb', 'julia', 'swift', 'java', 'dotnet', 'pwsh', 'powershell', 'cmd',
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh',
  // package runners and installers (an install runs the package's own scripts)
  'npx', 'bunx', 'pnpx', 'uvx', 'pipx', 'pip', 'pip3', 'uv', 'brew', 'gem', 'corepack',
  // wrappers: the command they run is the rest of the line
  'eval', 'exec', 'source', '.', 'sudo', 'doas', 'su', 'pkexec', 'runas', 'env', 'xargs', 'parallel', 'watch', 'nohup', 'nice', 'ionice',
  'time', 'timeout', 'command', 'builtin', 'setsid', 'flock', 'chroot', 'caffeinate', 'script', 'unbuffer', 'stdbuf', 'make', 'gmake',
  // the network and other computers
  'curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'netcat', 'telnet', 'socat', 'ftp',
  // destructive or changing what runs
  'rm', 'rmdir', 'unlink', 'shred', 'srm', 'trash', 'rimraf', 'mv', 'cp', 'dd', 'truncate', 'ln', 'chmod', 'chown', 'chgrp', 'chflags', 'xattr',
  'kill', 'killall', 'pkill', 'launchctl', 'systemctl', 'crontab', 'defaults', 'diskutil', 'mkfs', 'mount', 'umount', 'docker', 'kubectl',
  'find', 'sed', 'awk', 'tee', 'git-filter-repo',
])
/** subcommands of these programs that run code, install, change history or reach another repository: exact line only */
const EXACT_SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  git: new Set(['push', 'reset', 'clean', 'checkout', 'restore', 'rebase', 'branch', 'tag', 'stash', 'rm', 'mv', 'filter-branch', 'gc', 'prune', 'reflog',
    'update-ref', 'remote', 'config', 'submodule', 'pull', 'fetch', 'clone', 'merge', 'cherry-pick', 'revert', 'am', 'apply', 'switch', 'worktree', 'commit', 'bisect', 'hook', 'daemon', 'credential']),
  npm: new Set(['i', 'install', 'ci', 'add', 'update', 'up', 'upgrade', 'uninstall', 'remove', 'rm', 'link', 'ln', 'exec', 'x', 'publish', 'unpublish', 'config', 'set', 'init', 'create', 'rebuild']),
  pnpm: new Set(['i', 'install', 'add', 'update', 'up', 'upgrade', 'remove', 'rm', 'link', 'dlx', 'exec', 'publish', 'config', 'create']),
  go: new Set(['run', 'install', 'get', 'generate', 'tool']),
  cargo: new Set(['install', 'run', 'script']),
  yarn: new Set(['add', 'install', 'upgrade', 'up', 'remove', 'link', 'dlx', 'exec', 'publish', 'config', 'create']),
}

/** a word that is a version-numbered runner (`python3.12`, `node22`) */
const VERSIONED_RUNNER = /^(python|pythonw|perl|ruby|lua|php|node)\d+(\.\d+)*$/

/** The "Always allow" rule a yes on this call would add, as Claude Code writes its rules: `Bash(<prefix>:*)` for a plain
 * command (its program and a subcommand word: `npm run`, `git status`); the exact line `Bash(<command>)` for a runner,
 * wrapper, network or destructive program, a program named by a path, and the subcommands above; the tool's name for
 * anything else. null: none offered (a chained command: only this one runs; an edit: see EDIT_TOOLS). */
export function alwaysRuleFor(tool: string, input: unknown): string | null {
  if (EDIT_TOOLS.has(tool)) return null
  if (tool !== 'Bash') return /^[A-Za-z][\w.-]{0,99}$/.test(tool) ? tool : null
  const cmd = typeof (input as { command?: unknown } | null)?.command === 'string' ? (input as { command: string }).command.trim() : ''
  if (!cmd || CHAINED.test(cmd)) return null
  const words = cmd.split(/\s+/)
  const prog = words[0]!
  if (!/^[\w./@+-]{1,100}$/.test(prog)) return null
  const name = prog.toLowerCase()
  const sub = words[1] && /^[a-z][\w:-]{0,40}$/.test(words[1]) ? words[1] : ''
  const exact = prog.includes('/') || EXACT_PROGRAMS.has(name) || VERSIONED_RUNNER.test(name) || (!!EXACT_SUBCOMMANDS[name] && (!sub || EXACT_SUBCOMMANDS[name]!.has(sub)))
    // a word that is a flag of the program's own before its subcommand (`git -C x`, `npm --prefix`): exact too
    || (!!EXACT_SUBCOMMANDS[name] && !!words[1]?.startsWith('-'))
  if (exact) {
    // (a line that ends like a prefix rule would read as one; a line too long for the rule column is not kept)
    if (cmd.length > 290 || /:\*$/.test(cmd)) return null
    return `Bash(${cmd})`
  }
  return `Bash(${prog}${sub ? ` ${sub}` : ''}:*)`
}

/** A rule of the person covers this call: the tool's name (never an edit tool), for a command a `Bash(<prefix>:*)` that it
 * starts with, or `Bash(<command>)` that is exactly it (never a chained command). A prefix rule never covers a line
 * that alwaysRuleFor would keep exact (a rule stored before that list, or one written by hand). */
export function ruleCovers(rule: string, tool: string, input: unknown): boolean {
  if (EDIT_TOOLS.has(tool)) return false
  if (tool !== 'Bash') return rule === tool
  const cmd = typeof (input as { command?: unknown } | null)?.command === 'string' ? (input as { command: string }).command.trim() : ''
  if (!cmd || CHAINED.test(cmd)) return false
  const m = /^Bash\((.+):\*\)$/.exec(rule)
  if (m) return (cmd === m[1] || cmd.startsWith(`${m[1]} `)) && alwaysRuleFor('Bash', { command: cmd }) === `Bash(${m[1]}:*)`
  const e = /^Bash\((.+)\)$/.exec(rule)
  return !!e && e[1] === cmd
}

/** The server's own answer to an ask without the person: Full access or a rule of the person allows it, else null (the
 * person is asked). */
export function autoAllowed(settings: DevAgentChatSettings, tool: string, input: unknown): 'mode' | 'rule' | null {
  if (settings.mode === 'full') return 'mode'
  // (Auto-edit: an edit inside the folder never gets here, the app allowed it; one that does is outside: asked)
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

/** Lines of a text, at most `n`, each cut at 300 characters; "…" when there were more. */
function headLines(text: string, n: number, prefix = ''): string[] {
  const lines = text.split('\n')
  const out = lines.slice(0, n).map((l) => prefix + (l.length > 300 ? `${l.slice(0, 299)}…` : l))
  if (lines.length > n) out.push(`${prefix}…`)
  return out
}

/** The card's longer look at the call (Step.approval.detail), lines kept: a command whole; an edit as "- old" and
 * "+ new" lines; a new file's first lines; any other tool's input as indented JSON. Cut to 4000 characters (the turn
 * hides secrets in it). Empty when there is nothing more to show than the one line. */
export function askDetail(tool: string, input: unknown): string {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  let lines: string[]
  if (tool === 'Bash') lines = str(o.command).includes('\n') ? headLines(str(o.command), 40) : []
  else if (tool === 'Edit') lines = [...headLines(str(o.old_string), 20, '- '), ...headLines(str(o.new_string), 20, '+ ')]
  else if (tool === 'MultiEdit') lines = (Array.isArray(o.edits) ? o.edits : []).slice(0, 5).flatMap((e: unknown, i: number) => {
    const x = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>
    return [...(i ? ['@@'] : []), ...headLines(str(x.old_string), 8, '- '), ...headLines(str(x.new_string), 8, '+ ')]
  })
  else if (tool === 'Write') lines = headLines(str(o.content), 30)
  else if (tool === 'NotebookEdit') lines = headLines(str(o.new_source), 20, '+ ')
  else { try { lines = (JSON.stringify(input, null, 2) ?? '').split('\n') } catch { lines = [] } ; if (lines.length <= 1 || lines.join('').length < 2) lines = [] }
  const text = lines.join('\n')
  return text.length > 4000 ? `${text.slice(0, 3999)}…` : text
}

/** JSON with object keys sorted (the same call's input asked again may list its keys in another order) */
export function stableJson(v: unknown): string {
  const seen = new WeakSet<object>()
  const norm = (x: unknown): unknown => {
    if (!x || typeof x !== 'object') return x
    if (seen.has(x)) return null
    seen.add(x)
    if (Array.isArray(x)) return x.map(norm)
    return Object.fromEntries(Object.keys(x).sort().map((k) => [k, norm((x as Record<string, unknown>)[k])]))
  }
  try { return JSON.stringify(norm(v)) ?? '' } catch { return '' }
}

// ---------------- one turn's run ----------------
export interface DevAgentDone { exitCode: number | null; sessionId?: string; cliVersion?: string; error?: string }
interface Ask { askId: string; tool: string; input: unknown; stepId: string | null; state: 'pending' | 'allowed' | 'denied' | 'expired'; always: boolean; by: 'person' | 'mode' | 'rule' | 'timeout'; deadline: number; waiters: Set<() => void>; timer: ReturnType<typeof setTimeout> | null; answers?: DevAgentAnswers; shownAnswers?: DevAgentAnswers }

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
  /** a batch came (an empty one is the app's heartbeat): the turn's stall guard counts it as a sign of life */
  alive?(): void
  /** a fresh dev token for the run (POST .../token); null: none */
  renewToken?(): { token: string; expiresAt: string } | null
  /** hides secrets in a preview */
  redact(s: string): string
  now?: () => number
  askMaxMs?: number
  askPollMs?: number
  /** the app's pane version: an app below TERMINAL_BRIDGE_VERSION_DEV_ASK gets question answers as a "no" with words */
  appVersion?: number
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
  /** a fresh dev token, while the run goes on */
  renewToken(): { token: string; expiresAt: string } | null {
    if (this.ended) return null
    return this.h.renewToken?.() ?? null
  }

  get openAsks(): number { return [...this.asks.values()].filter((a) => a.state === 'pending').length }

  /** One batch of lines (or the end). A batch already taken is ignored (`accepted` false); a gap is refused (the app
   * sends the missing batches first). */
  ingest(ev: DevAgentEvents): { accepted: boolean; next: number } | 'gap' | 'ended' {
    if (ev.seq < this.next) return { accepted: false, next: this.next }
    if (this.ended) return 'ended'
    if (ev.seq > this.next) return 'gap'
    this.next++
    this.h.alive?.()
    if ('lines' in ev) {
      for (const l of ev.lines) this.countTool(l)
      if (ev.lines.length) this.h.onLines(ev.lines)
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

  /** The CLI asks to run a tool. Answered at once by the mode or a rule of the person (their "Always allow"); else the card shows and this waits
   * up to the poll time: `pending` means ask again with the same askId (the card stays). After DEV_AGENT_ASK_MAX_MS with
   * no answer it is a no. */
  async ask(a: DevAgentAsk, settings: DevAgentChatSettings): Promise<DevAgentAskResult> {
    if (this.ended) return { behavior: 'deny', message: 'The answer has ended.' }
    let ask = this.asks.get(a.askId)
    // an askId asked again stands for the same call only: another tool or input under it is refused (never the earlier
    // call's answer for a different one)
    if (ask && (ask.tool !== a.tool || stableJson(ask.input) !== stableJson(a.input))) return { behavior: 'deny', message: 'This permission request does not match the earlier one with its id.' }
    if (!ask) {
      // an AskUserQuestion the card cannot show: a "no" with why, whatever the mode or the person's rules (allowed, the
      // CLI would go on without answers)
      const problem = questionProblem(a.tool, a.input)
      if (problem) return { behavior: 'deny', message: problem }
      const auto = questionsOf(a.tool, a.input) ? null : autoAllowed({ ...settings, mode: this.mode }, a.tool, a.input)
      const approval = this.approvalOf(a.askId, a.tool, a.input)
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

  /** what the card shows of a call: its one line and its longer look, secrets hidden; `noAlways` where an Always cannot
   * be kept (the team's switch off, an edit, a chained command: one Always rule, the card then offers none) */
  private approvalOf(askId: string, tool: string, input: unknown) {
    const detail = this.h.redact(askDetail(tool, input))
    // the CLI's AskUserQuestion: a question card (its questions as asked; the answers are the person's own words)
    const questions = questionsOf(tool, input)
    if (questions) {
      // every word of the card through the redactor (a token in an option's line too), cut to what the step keeps
      const shown = shownQuestions(questions, (s) => this.h.redact(s))
      return { askId, tool: tool.slice(0, 100), input: shown[0]!.question.slice(0, 2000), questions: shown, noAlways: true as const }
    }
    let keepable = false
    try { keepable = alwaysRuleFor(tool, input) !== null && teamAllowsAlways(this.h.db) } catch {}
    return { askId, tool: tool.slice(0, 100), input: this.h.redact(askPreview(tool, input)), ...(detail ? { detail } : {}), ...(keepable ? {} : { noAlways: true as const }) }
  }

  private resultOf(a: Ask): DevAgentAskResult {
    if (a.state === 'pending') return { behavior: 'pending' }
    if (a.answers) return a.state === 'allowed' ? questionResult(a.answers, this.h.appVersion ?? 0) : { behavior: 'deny', message: QUESTIONS_SKIPPED }
    if (a.state === 'allowed') return { behavior: 'allow', ...(a.always ? { always: true } : {}) }
    return { behavior: 'deny', message: a.state === 'expired' ? 'Nobody answered in time, so it did not run.' : 'The user said no.' }
  }

  /** The person's answer on the card (their own turn only: the route checks). false: no such open ask. */
  answer(askId: string, allow: boolean, always: boolean, answers?: DevAgentAnswers): boolean {
    const a = this.asks.get(askId)
    if (!a || a.state !== 'pending') return false
    // a question card: its answers (none: closed without answering, a no), never an Always
    const questions = questionsOf(a.tool, a.input)
    if (questions) {
      const kept = allow ? cleanAnswers(questions, shownQuestions(questions, (s) => this.h.redact(s)), answers) : null
      a.answers = kept?.answers ?? {}
      a.shownAnswers = kept ? Object.fromEntries(Object.entries(kept.shown).map(([q, v]) => [q, this.h.redact(v)])) : {}
      this.settle(a, kept ? 'allowed' : 'denied', false, 'person')
      return true
    }
    let alwaysAdded = false
    if (allow && always) {
      const rule = alwaysRuleFor(a.tool, a.input)
      if (rule) { try { alwaysAdded = addDevAgentRule(this.h.db, this.h.userId, rule, this.h.turnId) } catch {} }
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
    if (a.stepId) this.h.updateAsk(a.stepId, { ...this.approvalOf(a.askId, a.tool, a.input), state, ...(always ? { always: true as const } : {}), ...(a.shownAnswers && Object.keys(a.shownAnswers).length ? { answers: a.shownAnswers } : {}) })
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
