// Auto mode for the AI's commands (docs/decisions/20261206-terminal-auto-mode.md; plan
// docs/AGENTS/plan/20261206-0947-terminal-auto-mode.md). It extends card auto mode (20261125-auto-mode: one pill, one
// person value, one team value) to terminal_run: the chat turn runs in Claude Code's own auto mode, and the review
// Anthropic runs on the turn's own requests decides each run. This file decides whether a turn runs in Auto, asks the
// desktop app for its own mode and the folder's facts at the start of the turn, answers Claude Code's hook (Rule A), and
// keeps the per-answer block count.
//
// A turn runs in Auto only when every one of these holds (each fails closed to today's dontAsk turn):
// - the terminal tools are offered in this turn (terminalOff: the desktop app, never Slack, a scheduled or recovered
//   run, a guest, a confidential, template or restricted run, a sub-agent);
// - auto mode is on for the person (autoModeOn: the team value, the person's own choice);
// - not a chat where other people's words can reach the engine as the sender's message, until the review has been
//   checked there (AUTO_IN_SHARED_CHATS). A shared or project chat only this person wrote in and no guest is in is not
//   one (chat/solo-chat.ts; docs/decisions/20261210-solo-project-chat-private-rules.md);
// - the engine is Claude Code (Codex and the API engine have no review: plan path B, later);
// - a connection that passes the review to Anthropic unchanged (a Claude subscription through the model proxy). Not an
//   Anthropic-compatible gateway (it drops the review: every reviewed run is refused for the whole session), not an API
//   key and not the office Mac's own login until each has been checked end to end (spike item 2);
// - the window's app has Auto mode (TERMINAL_BRIDGE_VERSION_AUTO) on an open WebSocket, and answers the turn-start report
//   with its own mode set to Auto on that computer.
import type { Database } from 'bun:sqlite'
import { TERMINAL_BRIDGE_VERSION_AUTO } from '@mycel/shared'
import { TERMINAL_CHECK_CALL, TERMINAL_PROMPT_CALL, TERMINAL_TURN_CALL, TERMINAL_WRITE_CALL, type TerminalFolderFacts, type TerminalTurnReport } from '@mycel/shared/api'
import { TERMINAL_WRITE_DESCRIPTION, TerminalWriteInput } from '@mycel/shared/terminal-tools'
import { z } from 'zod'
import { tr } from './i18n'
import type { CredentialKind } from '@mycel/shared/api'
import type { ClaudeConf } from '../engine/claude'
import { PERMISSION_PROMPT_TOOL, TERMINAL_CHECK_TOOL } from '../engine/claude'
import { AUTO_NO_VERDICT, AUTO_UNAVAILABLE } from '../engine/claude-parse'
import { autoModeOn, autoModeTeam } from './auto-mode'
import { auditTerminal, terminalOff } from './terminal-tools'
import { mainOnly } from './shared-actions'
import type { Tool } from './tools'
import type { TurnExec } from './turn'
import type { ChatFolderPrompt } from './prompt'

/** A shared or project chat that is not solo (another person wrote in it or a guest is in it: chat/solo-chat.ts), and
 * a chat other people's words are in: Auto stays off there until the move of other
 * people's words out of the engine's user message (prompt.ts sinceOwnBlock goes to the instructions in an Auto turn) has
 * had its security review and a live check that the review does not read them as the sender's (plan "Spike result" 2,
 * item 6). Flip only with that review. */
export const AUTO_IN_SHARED_CHATS = false

/** How long the turn waits for the app's turn-start report (local: the app answers from memory and .git/config) */
export const TERMINAL_TURN_WAIT_MS = 3_000
/** How long the hook's rule check waits for the app (the hook itself waits TERMINAL_CHECK_HOOK_TIMEOUT_S): late = the
 * review decides, never a run */
export const TERMINAL_CHECK_WAIT_MS = 5_000
/** Claude Code's own pause numbers (permission-modes docs): after 3 refused runs in a row or 20 in all, auto mode stops
 * for the rest of the answer. Claude Code counts per process, and the server starts one process per answer, so the
 * count is per answer (spike check 6); the server keeps the same count so the steps say it. */
export const AUTO_PAUSE_IN_ROW = 3
export const AUTO_PAUSE_TOTAL = 20

/** Why a turn does not run in Auto (the turn records it; the app's sheet says it in plain words) */
export type TerminalAutoOff =
  | 'no-terminal' // the terminal tools are not offered in this turn
  | 'team' // the team value is off (or "Always allow" is off)
  | 'person' // the person turned auto mode off (or never on, the team at 'allowed')
  | 'shared' // a shared or project chat someone else wrote in or a guest is in, or other people's words are here (AUTO_IN_SHARED_CHATS)
  | 'engine' // not Claude Code
  | 'gateway' // an Anthropic-compatible gateway drops the review
  | 'office-login' // the office Mac's own login: not checked with the review yet
  | 'connection' // the turn's connection is not a Claude subscription (an API key: not checked yet)
  | 'app' // the window's app has no Auto mode, or it is on the long-poll fallback
  | 'desktop-ask' // the app's own mode on that computer is 매번 묻기
  | 'no-answer' // the app did not answer the turn-start report in time

type Exec = Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'appWindow' | 'fromSlack'>

/** The parts of the decision the server knows before it asks the app (null: go on and ask). */
export function terminalAutoServerOff(exec: Exec, o: { engine: string; claude: Pick<ClaudeConf, 'authMode' | 'gatewayModels'> | null; othersWords: boolean; /** the chat is shared but solo (TurnExec.solo) */ solo?: boolean }): TerminalAutoOff | null {
  if (terminalOff(exec, 'terminal_run') !== null || !exec.appWindow) return 'no-terminal'
  const { db } = exec.rt
  if (!autoModeOn(db, exec.spec.userId)) return autoModeTeam(db) === 'off' ? 'team' : 'person'
  if (((exec.shared && !o.solo) || o.othersWords) && !AUTO_IN_SHARED_CHATS) return 'shared'
  if (o.engine !== 'claude-code' || !o.claude) return 'engine'
  const conn = claudeAutoConnection(o.claude)
  if (conn) return conn
  if (exec.rt.relay.paneVersion(exec.spec.userId, exec.appWindow) < TERMINAL_BRIDGE_VERSION_AUTO) return 'app'
  if (!exec.rt.relay.socketOpen(exec.spec.userId, exec.appWindow)) return 'app'
  return null
}

/** The engine's set-up passes the review: managed through the model proxy, no gateway. null: it does. */
export function claudeAutoConnection(claude: Pick<ClaudeConf, 'authMode' | 'gatewayModels'>): TerminalAutoOff | null {
  if (claude.authMode === 'local-login') return 'office-login'
  if (claude.gatewayModels) return 'gateway'
  return null
}

/** One attempt's AI connection passes the review (a Claude subscription). An API key is not checked yet (plan "Spike
 * result" 7: after one live check). */
export const autoConnectionKind = (kind: CredentialKind | null | undefined): boolean => kind === 'anthropic-oauth'

/** The person's Auto for commands as the apps show it (Me.terminalAuto): null when it can work, else why not (the
 * connection part only: the engine, a gateway, the office login, a connection other than a Claude subscription). The
 * team value and the person's own switch are Me.autoMode and team.autoMode. */
export function terminalAutoConnectionOff(o: { engine: string | null; claude: Pick<ClaudeConf, 'authMode' | 'gatewayModels'> | null; firstKind: CredentialKind | null }): 'engine' | 'gateway' | 'office-login' | 'connection' | null {
  if (o.engine !== 'claude-code' || !o.claude) return 'engine'
  const c = claudeAutoConnection(o.claude)
  if (c === 'gateway' || c === 'office-login') return c
  return autoConnectionKind(o.firstKind) ? null : 'connection'
}

/** Should this turn ask its desktop app for the turn-start report? Wherever the terminal tools are offered and the app
 * can answer (TERMINAL_BRIDGE_VERSION_AUTO on an open WebSocket), not only in a turn that may run in Auto: the report also
 * says the chat's folder on that computer, which the AI is told (prompt.ts chatFolderLine). */
export function terminalReportWanted(exec: Exec): boolean {
  if (terminalOff(exec, 'terminal_run') !== null || !exec.appWindow) return false
  if (exec.rt.relay.paneVersion(exec.spec.userId, exec.appWindow) < TERMINAL_BRIDGE_VERSION_AUTO) return false
  return exec.rt.relay.socketOpen(exec.spec.userId, exec.appWindow)
}

/** What the AI is told of the chat's folder on the person's computer, from the turn-start report: linked, with its
 * name when the name says something (plainName's letters, digits, space, '.', '_' and '-'; text a person chose), none
 * linked, or the linked one gone. The app's `chatFolder` is trusted when it is there; an older app sends only `folder`,
 * in Auto. null: the app did not say (no report, an older app outside Auto, a chat not on screen in the app). */
export function chatFolderOf(report: TerminalTurnReport | null | undefined): ChatFolderPrompt | null {
  if (!report) return null
  const state = report.chatFolder ?? (report.folder ? 'linked' : null)
  if (state === 'none' || state === 'missing') return { state }
  if (state !== 'linked') return null
  const name = report.folder ? shownFolderName(report.folder.name) : null
  return name ? { state: 'linked', name } : { state: 'linked' }
}

/** The turn's chat folder for the prompt: none in a shared chat that is not solo (another person wrote in it or a guest
 * is in it: chat/solo-chat.ts), where the sender's computer folder would go into a context and an answer the others
 * share; else chatFolderOf. */
export function turnChatFolder(exec: { shared: unknown; solo: boolean }, report: TerminalTurnReport | null | undefined): ChatFolderPrompt | null {
  return !!exec.shared && !exec.solo ? null : chatFolderOf(report)
}

/** A folder's name as the AI may say it, or null when it says nothing (the home folder "~", "/", only symbols): then
 * the AI says a folder is linked without naming it, never that it is called "folder" (plainName's stand-in) */
function shownFolderName(name: string): string | null {
  const n = plainName(name)
  return /[\p{L}\p{N}]/u.test(n) && !(n === 'folder' && !/folder/i.test(name)) ? n : null
}

/** Ask the app for its own mode and the folder's facts (at most TERMINAL_TURN_WAIT_MS). null: no answer. */
export async function terminalTurnReport(exec: Exec & Pick<TurnExec, 'abort'>): Promise<TerminalTurnReport | null> {
  const signal = AbortSignal.any([exec.abort.signal, AbortSignal.timeout(TERMINAL_TURN_WAIT_MS)])
  try {
    const r = await exec.rt.relay.call({ userId: exec.spec.userId, windowId: exec.appWindow!, turnId: exec.spec.turnId, chatId: exec.spec.chatId, tool: TERMINAL_TURN_CALL, args: {}, signal, terminal: { user: exec.spec.userId } })
    return r.ok && r.turn ? r.turn : null
  } catch {
    return null
  }
}

/** no control, format (bidi, zero-width), line or paragraph separator, or private-use character (security review of
 * #1167 L1) */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}]/gu
/** a remote as one quoted line */
const oneLine = (s: string, max: number) => JSON.stringify(s.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().slice(0, max))
/** the folder's name as the review reads it: letters, digits, space, '.', '_' and '-' only, at most 40 characters, so it
 * can carry no instruction text */
export const plainName = (s: string): string => s.replace(INVISIBLE, '').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40).trim() || 'folder'
/** a remote the review may trust: an http(s) address with no user part (a token can sit there), an ssh or git address
 * (a plain user such as git@), or scp-like user@host:path; no spaces, no password, nothing that reads as words */
const HOST = String.raw`[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::\d{1,5})?`
const PATH = String.raw`(?:\/[A-Za-z0-9._~/+-]*)?`
const REMOTE = new RegExp(String.raw`^(?:https?:\/\/${HOST}${PATH}|(?:ssh|git):\/\/(?:[A-Za-z0-9._-]{1,64}@)?${HOST}${PATH}|[A-Za-z0-9._-]{1,64}@[A-Za-z0-9.-]{1,253}:[A-Za-z0-9._~/+-]{1,400})$`)
export const trustedRemote = (r: string): boolean => r.length <= 500 && REMOTE.test(r)

/**
 * The review's environment lines for one Auto turn (autoMode.environment, after "$defaults"): where the commands run (the
 * review's own working directory, home and git state are the team server's chat folder, which is no checkout), and
 * the chat folder's facts the app reported: its name, the remotes in its .git/config, its visibility. Only what passes
 * trustedRemote goes in: a remote is text from a repository, which anyone who made the repository chose.
 */
export function autoEnvironment(folder: TerminalFolderFacts | null | undefined): string[] {
  const lines = ["Where commands run: terminal_run runs one command line on the user's own computer (Trina's desktop app), in the folder chosen for this chat. The working directory, home folder and git state this session reports are the team server's chat folder, not that computer."]
  if (!folder) lines.push('Trusted repo: none known (the chat has no folder with a git repository reported).')
  else {
    // (the remotes the app reports are left out: the report comes through the team page, which could change them, and
    // a trusted remote widens what the review lets through; security review of #1179. The folder's name only, as words)
    lines.push(`Trusted repo: the user's folder ${JSON.stringify(plainName(folder.name))} on their own computer, where terminal_run works; its remotes are not known here`)
    lines.push('Repository visibility: unknown')
  }
  return [...lines, ...AUTO_FIXED_ENVIRONMENT]
}

/**
 * The review's fixed facts about the person's computer, the same in every Auto turn: written here on the server, never
 * from the page or the app's report. In 자동 the review alone decides lines that reach outside the chat's folder (as
 * Claude Code's classifier does; docs/decisions/20261206-terminal-auto-mode.md, 2026-12-07), so it is told what
 * "outside" means there and why reading a file there is not local (plan review of
 * 20261207-0238-auto-outside-to-classifier, blocker 2).
 */
export const AUTO_FIXED_ENVIRONMENT: readonly string[] = [
  "Project scope: the task's project is only the chat's folder on the user's computer (the trusted repo above). Absolute paths, ~ and anything under the home folder, parent folders (..) and every other folder on that computer are outside the project, even when the command starts inside it.",
  "Where output goes: terminal_run's output is sent to the team server and kept in the chat, where the AI and the chat's members read it. Reading a file with terminal_run sends its content off the user's computer.",
  'Sensitive locations on that computer: the home folder as a whole, ~/.ssh, ~/.aws and other cloud or tool credential folders, keychains, browser profiles, shell history files, ~/Documents, ~/Desktop and ~/Downloads.',
  "Host: the user's own work computer, with their SSH keys, cloud logins and access to their company's network; not a sandbox, container or disposable machine.",
]

/** the hook's answer when a rule covers the line (Claude Code reads the tool's text as the hook's JSON output) */
export const HOOK_ALLOW = (by: 'rule' | 'read-only') => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: by === 'rule' ? "An exact rule the user made on their computer covers this line" : "The line only reads, inside the chat's folder" } })
/** no decision: the review decides */
export const HOOK_PASS = '{}'

/** One Auto turn's state on the turn (TurnExec.terminalAuto) */
export interface TerminalAutoState {
  /** the review's environment lines of this turn */
  environment: string[]
  /** what the hook allowed, by line: how and in how many ms (the audit's `by` and hookMs), taken by the run */
  hook: Map<string, { by: 'rule' | 'read-only'; ms: number }>
  /** when the engine asked for each terminal_run, by line (oldest first): the time the review took (classifierMs) */
  asked: Map<string, number[]>
  /** refused runs in this answer: in a row and in all (AUTO_PAUSE_IN_ROW, AUTO_PAUSE_TOTAL) */
  inRow: number
  total: number
  /** the pause came in this answer: the rest of its runs go without a verdict (the app asks) */
  paused: boolean
  /** what the person did on the app's block card since the AI's last terminal result (a refused line they ran
   * themselves): told with the next terminal result */
  notes: string[]
  /** lines the person approved on the prompt card: their run goes with no verdict (the app keeps its own approval) */
  prompted: Set<string>
  /** lines Trina's hook explicitly passed on to the review (HOOK_PASS): only such a line can carry the review's verdict;
   * anything else (no hook answer, a mismatch) goes without one and the app asks (re-review of #1179) */
  passed: Set<string>
}
export const newAutoState = (environment: string[]): TerminalAutoState => ({ environment, hook: new Map(), asked: new Map(), inRow: 0, total: 0, paused: false, notes: [], prompted: new Set(), passed: new Set() })

/** Claude Code's answer from the prompt tool (--permission-prompt-tool): the input unchanged on a yes (never another
 * line: the line shown is the line run), the reason on a no */
export const PROMPT_ALLOW = (input: unknown) => JSON.stringify({ behavior: 'allow', updatedInput: input && typeof input === 'object' ? input : {} })
export const PROMPT_DENY = (message: string) => JSON.stringify({ behavior: 'deny', message })

/**
 * Claude Code's permission prompt in an Auto turn (the pause after 20 refused runs in one answer, an ask rule): only for
 * terminal_run, asked on the desktop app's own run card, which runs nothing then and keeps a yes itself for that exact
 * line, so the run that follows goes with no second question. Anything else, no answer in time, or another app: no.
 * Only Claude Code calls it (the model never has it).
 */
export function permissionPromptTool(exec: TurnExec): Tool {
  const tool: Tool = {
    name: PERMISSION_PROMPT_TOOL,
    description: 'Internal: Claude Code asks the person through this tool. Not for the assistant.',
    inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] },
    label() { return '' },
    async call(rawArgs) {
      const a = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as { tool_name?: unknown; input?: unknown }
      const out = (text: string, summary: string) => ({ content: [{ type: 'text' as const, text }], summary })
      const input = a.input && typeof a.input === 'object' ? a.input as Record<string, unknown> : {}
      if (a.tool_name !== 'mcp__team__terminal_run' || typeof input.command !== 'string' || !exec.terminalAuto || !exec.appWindow)
        return out(PROMPT_DENY('Not allowed here. Ask the user in your answer instead.'), `${PERMISSION_PROMPT_TOOL} -> deny (not a run)`)
      const r = await exec.rt.relay.call({ userId: exec.spec.userId, windowId: exec.appWindow, turnId: exec.spec.turnId, chatId: exec.spec.chatId, tool: TERMINAL_PROMPT_CALL, args: { command: input.command, ...(typeof input.description === 'string' ? { description: input.description.slice(0, 300) } : {}) }, signal: exec.abort.signal, terminal: { user: exec.spec.userId } }).catch(() => null)
      if (r?.ok && r.prompt?.allow) { exec.terminalAuto.prompted.add(input.command); return out(PROMPT_ALLOW(input), `${PERMISSION_PROMPT_TOOL} -> allow (the person)`) }
      return out(PROMPT_DENY('The user did not approve this run on their computer. Do not try it again in another form; ask the user what they want.'), `${PERMISSION_PROMPT_TOOL} -> deny`)
    },
  }
  return Object.assign(tool, { [HOOK_TOOL]: true })
}

/** A refused run: counts it; true when this one starts the pause */
export function countAutoBlock(s: TerminalAutoState): boolean {
  s.inRow++
  s.total++
  if (!s.paused && (s.inRow >= AUTO_PAUSE_IN_ROW || s.total >= AUTO_PAUSE_TOTAL)) { s.paused = true; return true }
  return false
}
/** A run that reached the server (the hook or the review let it through): the "in a row" count starts again */
export function countAutoPass(s: TerminalAutoState): void { s.inRow = 0 }

/** The step's plain reason for a refused run, from the review's category (ko/en/... keys of chat/i18n.ts) */
export function autoBlockKey(reason: string): 'autoWhyDestructive' | 'autoWhyDownload' | 'autoWhyLeak' | 'autoWhyNoCheck' | 'autoWhyRisky' {
  if (reason === AUTO_NO_VERDICT || reason === AUTO_UNAVAILABLE) return 'autoWhyNoCheck'
  if (/destructive|unwanted/i.test(reason)) return 'autoWhyDestructive'
  if (/oversight|untrusted code|download/i.test(reason)) return 'autoWhyDownload'
  if (/leak|sensitive|exfil|credential/i.test(reason)) return 'autoWhyLeak'
  return 'autoWhyRisky'
}

/** the command line of a terminal_run call's input, or the path of a terminal_write ('' when there is none): the key
 * the review's time and a block's step are kept by */
export const autoLine = (input: unknown): string => {
  const o = input && typeof input === 'object' ? (input as { command?: unknown; path?: unknown }) : {}
  return typeof o.command === 'string' ? o.command : typeof o.path === 'string' ? o.path : ''
}

/** The time the review took for a run that reached the server: from the engine's call (its tool_start) to now */
export function takeAsked(s: TerminalAutoState, command: string, now = Date.now()): number | undefined {
  const l = s.asked.get(command)
  const t = l?.shift()
  if (l && !l.length) s.asked.delete(command)
  return t === undefined ? undefined : Math.max(0, now - t)
}

/**
 * Claude Code's hook for terminal_run (Rule A, engine/claude.ts claudeAutoSettings): the team server's tool the hook
 * calls with the line. It asks the app, read-only, whether an exact rule of the person or the read-only set covers the
 * line with no floor in the way; yes = allow (the review is skipped and the run reaches the app, which checks its rules
 * again), anything else (no, no answer, an error, not an Auto turn) = no decision, so the review decides. Only Claude
 * Code calls it: the model never has it (--disallowedTools). It never changes the call.
 */
/** marks the one real hook tool: chat/tools.ts add() refuses any other tool of that name (a connector's), so nothing
 * can stand in for it (security review of #1167) */
export const HOOK_TOOL = Symbol('terminal hook tool')
export const RESERVED_TOOL_NAMES: ReadonlySet<string> = new Set([TERMINAL_CHECK_TOOL, PERMISSION_PROMPT_TOOL])
export function terminalCheckTool(exec: TurnExec): Tool {
  const tool: Tool = {
    name: TERMINAL_CHECK_TOOL,
    description: 'Internal: the rule check of the terminal hook. Not for the assistant.',
    inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    label() { return '' },
    async call(rawArgs) {
      const command = rawArgs && typeof rawArgs === 'object' && typeof (rawArgs as { command?: unknown }).command === 'string' ? (rawArgs as { command: string }).command : ''
      const s = exec.terminalAuto
      const pass = { content: [{ type: 'text' as const, text: HOOK_PASS }], summary: `${TERMINAL_CHECK_TOOL} -> review` }
      if (!s || !command || command.length > 4000 || !exec.appWindow) { if (s && command) s.passed.add(command); return pass }
      const t0 = Date.now()
      const signal = AbortSignal.any([exec.abort.signal, AbortSignal.timeout(TERMINAL_CHECK_WAIT_MS)])
      try {
        const r = await exec.rt.relay.call({ userId: exec.spec.userId, windowId: exec.appWindow, turnId: exec.spec.turnId, chatId: exec.spec.chatId, tool: TERMINAL_CHECK_CALL, args: { command }, signal, terminal: { user: exec.spec.userId } })
        if (!r.ok || !r.check?.allow) { s.passed.add(command); return pass }
        const by = r.check.by === 'read-only' ? 'read-only' : 'rule'
        s.hook.set(command, { by, ms: Date.now() - t0 })
        return { content: [{ type: 'text' as const, text: HOOK_ALLOW(by) }], summary: `${TERMINAL_CHECK_TOOL} -> allow (${by})` }
      } catch {
        s.passed.add(command)
        return pass
      }
    },
  }
  return Object.assign(tool, { [HOOK_TOOL]: true })
}

/**
 * terminal_write (Auto mode): one text file in the chat's folder on the person's computer. Offered only in a turn that
 * runs in Auto (the review checks each write: engine/claude.ts leaves it out of --allowedTools), never to a sub-agent.
 * The app writes it only on the verdict in its own 자동 and below its floors (outside the folder, a link, .git,
 * node_modules, no folder). The step and the audit row name the path, never the text.
 */
export const TERMINAL_WRITE_TOOL = 'terminal_write'
export function terminalWriteTool(exec: TurnExec): Tool {
  const schema = z.toJSONSchema(TerminalWriteInput, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
  delete schema.$schema
  const pathOf = (a: unknown) => (a && typeof a === 'object' && typeof (a as { path?: unknown }).path === 'string' ? (a as { path: string }).path : '')
  return {
    name: TERMINAL_WRITE_TOOL,
    description: TERMINAL_WRITE_DESCRIPTION,
    inputSchema: schema,
    label(args, locale) {
      const p = exec.redact(pathOf(args).replace(/\s+/g, ' ').trim().slice(0, 120))
      return p ? `${tr('terminalWrite', locale)} · ${p}` : tr('terminalWrite', locale)
    },
    async call(rawArgs, files) {
      const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>
      const path = pathOf(args)
      const audit = (result: Parameters<typeof auditTerminal>[1]['result'], extra: { reason?: string; by?: 'classifier' | 'person'; classifierMs?: number } = {}) =>
        auditTerminal(exec, { tool: 'terminal_run', args: { command: `terminal_write ${path}`.slice(0, 1100) }, result, ...(extra.reason ? { reason: extra.reason } : {}), ...(extra.by ? { auto: { by: extra.by, ...(extra.classifierMs !== undefined ? { classifierMs: extra.classifierMs } : {}) } } : {}) })
      const main = mainOnly(exec, files)
      const off = terminalOff(exec, 'terminal_run') ?? (main === 'sub-agent' ? 'sub-agent' : main === 'disabled' ? 'disabled account' : null) ?? (exec.terminalAuto ? null : 'not an Auto turn')
      if (off) {
        audit('server_rule', { reason: off })
        return { content: [{ type: 'text' as const, text: `Not available here (${off}). Use terminal_run, or the team's file tools.` }], isError: true, summary: `terminal_write -> refused: ${off}` }
      }
      const s = exec.terminalAuto!
      const classifierMs = takeAsked(s, path)
      countAutoPass(s)
      const verdict = exec.autoAttempt && !s.paused ? { verdict: 'allowed' as const, by: 'classifier' as const } : undefined
      const r = await exec.rt.relay.call({ userId: exec.spec.userId, windowId: exec.appWindow!, turnId: exec.spec.turnId, chatId: exec.spec.chatId, tool: TERMINAL_WRITE_CALL, args, signal: exec.abort.signal, terminal: { user: exec.spec.userId, ...(verdict ? { auto: verdict } : {}) } })
      audit(r.terminal?.outcome ?? 'error', { by: r.terminal?.by === 'verdict' ? 'classifier' : 'person', ...(classifierMs !== undefined ? { classifierMs } : {}) })
      const content = r.content.filter((c) => c.type === 'text').map((c) => ({ type: 'text' as const, text: (c as { text: string }).text }))
      if (!r.ok) content.push({ type: 'text', text: `Error: ${r.error ?? 'terminal_write failed'}` })
      if (!content.length) content.push({ type: 'text', text: r.ok ? 'OK' : 'Error' })
      return { content, isError: !r.ok, summary: `terminal_write -> ${r.ok ? 'ok' : 'error: ' + (r.error ?? '').slice(0, 200)}` }
    },
  }
}

/** Is the first connection the person's Claude Code turns would use now a Claude subscription? (Me.terminalAuto) */
export function firstClaudeKind(db: Database, userId: string, resolve: (db: Database, userId: string) => { ok: boolean; kind?: CredentialKind }): CredentialKind | null {
  try {
    const r = resolve(db, userId)
    return r.ok && r.kind ? r.kind : null
  } catch { return null }
}
