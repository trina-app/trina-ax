// Claude Code with the locked profile (design tab 2 "엔진 잠금"; owner 2026-10-21: built-in WebSearch allowed).
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CLAUDE_AGENT_TOOL, ENGINE_BUILTIN_ALLOWED, FILE_TOOLS, TEAM_TOOL_PREFIX, type AuthMode, type LaunchRequest } from '@mycel/shared'
import type { Effort } from '@mycel/shared/api'
import { engineTimeZone } from '../system/time-zone'

/** sub-agents running at the same time in one answer (Claude Code: 20; docs/DECISIONS.md "Sub-agents"). One answer's
 * tool calls are handled one at a time (mcp/socket.ts) and share the turn's memory limit, so more would mostly add
 * model cost. Claude Code refuses the fifth ("Concurrent subagent limit reached"); the AI is told the number. */
export const MAX_CONCURRENT_SUBAGENTS = 4

/** environment switches that close file mentions, attachments, CLAUDE.md, bundled skills, background tasks, telemetry */
export const CLAUDE_LOCK_ENV: Record<string, string> = {
  CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
  CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1',
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  // without it Claude Code puts `git status`, the branch and recent commits of whatever repository the chat folder
  // sits in into the model's context (seen in the lockdown run: the server's own checkout and its commit messages)
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
  DISABLE_AUTOUPDATER: '1',
  // sub-agents (docs/DECISIONS.md "Sub-agents"), on every turn whether or not it has the Agent tool: only the two
  // definitions the server passes (--agents; Claude Code's built-in Explore, Plan, claude-code-guide ... are off), no
  // fork (a fork gets the main session's whole tool set, ask_user included), no grandchildren, every child on the
  // turn's model (Claude cannot pick another one: the Agent tool then has no model input), at most 4 at a time.
  // Background tasks stay off (above): a child runs in the foreground, inside this answer and its limits.
  CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1',
  CLAUDE_CODE_FORK_SUBAGENT: '0',
  CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1',
  CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1',
  CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: String(MAX_CONCURRENT_SUBAGENTS),
  // a definition's `memory` field switches Read / Write / Edit on (review S6): one more layer under autoMemoryEnabled
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
}
/**
 * Claude Code's built-in tools that are denied outright (--disallowedTools), on top of --tools naming only WebSearch
 * (and Agent). A deny rule holds in every permission mode and in every sub-agent; it is the second layer under the
 * tool list, for whatever a Claude Code change, a definition's `tools` (Glob / Grep come back to a child that lists
 * them and not Bash) or a fork would bring back. Glob and Grep must be here with Bash: denying Bash alone makes them
 * default tools again. Every name exists in the pinned 2.1.305 (plan review, 2026-10-30); Agent(fork) is the fork.
 * Not here: WebSearch and Agent (offered per turn, denied below when not), EndConversation and SubagentHandback
 * (cannot be removed).
 */
export const CLAUDE_BUILTIN_DENIED = ['Artifact', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EnterPlanMode',
  'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'ListAgents', 'ListMcpResourcesTool', 'LSP', 'Monitor', 'NotebookEdit',
  'PowerShell', 'PushNotification', 'Read', 'ReadMcpResourceTool', 'RemoteTrigger', 'ReportFindings', 'ScheduleWakeup', 'SendFeedback',
  'SendMessage', 'SendUserFile', 'ShareOnboardingGuide', 'Skill', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskOutput', 'TaskStop', 'TaskUpdate',
  'TodoWrite', 'ToolSearch', 'WaitForMcpServers', 'WebFetch', 'Workflow', 'Write', 'Agent(fork)']
// Claude Code ships built-in plugins that load even with --setting-sources "" (seen in the lockdown runs: 2.1.304
// cc-plugin-agents-md would feed AGENTS.md files into the context; 2.1.333 added cc-plugin-privacy and cc-plugin-verbs).
// Settings have no "all built-in plugins off" (a wildcard in enabledPlugins makes the settings invalid), so EVERY
// built-in plugin is named off: the registry of the pinned binary (2.1.333's own list, below) plus whatever the binary
// in use lists itself (claudeBuiltinPlugins, asked once per binary). One that still loads stops the turn
// (chat/subagents.ts initProblem). An id the binary does not know is ignored by it.
export const CLAUDE_BUILTIN_PLUGINS_OFF = ['cc-plugin-sec-default', 'cc-plugin-agents-md', 'cc-plugin-telemetry', 'cc-plugin-privacy',
  'cc-plugin-hipaa-default', 'cc-plugin-plugin-authoring', 'cc-plugin-mods-guide', 'cc-plugin-tips', 'cc-plugin-mermaid', 'cc-plugin-responsive-mode',
  'cc-plugin-diff', 'cc-plugin-promos', 'cc-plugin-title-mark', 'cc-plugin-terminal-progress', 'cc-plugin-example-prompts', 'cc-plugin-verbs',
  'cc-plugin-you-should-know', 'cc-plugin-easel', 'claude-platform', 'cc-plugin-keep-awake'].map((p) => `${p}@builtin`)
const LOCK_SETTINGS_BASE = { autoMemoryEnabled: false, disableAllHooks: true, includeGitInstructions: false }
const pluginsOff = (ids: readonly string[]) => Object.fromEntries([...new Set(ids)].sort().map((p) => [p, false]))
/**
 * Auto mode for the AI's commands (docs/decisions/20261206-terminal-auto-mode.md; plan
 * docs/AGENTS/plan/20261206-0947-terminal-auto-mode.md "Spike result"): the turn runs in Claude Code's own auto mode, and
 * the terminal tools that change the person's computer are left out of --allowedTools, so the review Anthropic runs on
 * the turn's own requests decides each call. Everything else stays locked as in a dontAsk turn.
 */
export const AUTO_REVIEWED_TOOLS: readonly string[] = ['terminal_run', 'terminal_write']
/** Trina's own rule check (Rule A): an MCP tool of the team server that only Claude Code's PreToolUse hook calls. It is
 * listed by the server in an Auto turn and always denied to the model (--disallowedTools), so the AI never sees it. */
export const TERMINAL_CHECK_TOOL = 'terminal_check'
/** Claude Code's permission prompt in an Auto turn (--permission-prompt-tool): the team server's tool that asks on the
 * desktop app's own run card (chat/terminal-auto.ts). Like the hook's tool, never offered to the model. */
export const PERMISSION_PROMPT_TOOL = 'permission_prompt'
/** the tools only Claude Code itself calls (hook, prompt): denied to the model in every turn */
export const ENGINE_ONLY_TOOLS: readonly string[] = [TERMINAL_CHECK_TOOL, PERMISSION_PROMPT_TOOL]
/** how long the hook waits for the rule check (seconds); the server answers within TERMINAL_CHECK_WAIT_MS. A failed or
 * late check lets the call go on to the review (onFailure 'continue'): never a run, only a review */
export const TERMINAL_CHECK_HOOK_TIMEOUT_S = 20
/** One Auto turn's settings: the review's environment lines (chat/terminal-auto.ts autoEnvironment) */
export interface ClaudeAuto { environment: string[] }
/**
 * The inline --settings of an Auto turn: hooks on (the spike: disableAllHooks true turned ours off too) with exactly one
 * hook, ours, inline. --setting-sources '' keeps every hook of a settings file out (the user's, the project's, a chat
 * folder's .claude), and --restricted keeps the rest of the lock (tests/engine/lockdown-claude.ts "only our hook ran").
 * The hook calls the team server's TERMINAL_CHECK_TOOL with the line; it never rewrites the call (no updatedInput):
 * the line shown is the line run. autoMode comes from these settings only, never from a project file.
 */
export function claudeAutoSettings(base: Record<string, unknown>, auto: ClaudeAuto): Record<string, unknown> {
  return {
    ...base,
    disableAllHooks: false,
    hooks: { PreToolUse: [{ matcher: TEAM_TOOL_PREFIX + 'terminal_run', hooks: [{ type: 'mcp_tool', server: 'team', tool: TERMINAL_CHECK_TOOL, input: { command: '${tool_input.command}' }, timeout: TERMINAL_CHECK_HOOK_TIMEOUT_S, onFailure: 'continue' }] }] },
    autoMode: { environment: ['$defaults', ...auto.environment] },
  }
}
/** the locked settings with the known built-in plugins off (claudeLockSettings adds the binary's own list) */
export const CLAUDE_LOCK_SETTINGS = { ...LOCK_SETTINGS_BASE, enabledPlugins: pluginsOff(CLAUDE_BUILTIN_PLUGINS_OFF) }
/**
 * Claude Code's own tool search (docs/decisions/20261201-parity-batch1.md): the large and rarely needed tools of our MCP
 * server (ON_DEMAND_TOOLS, mcp/protocol.ts listedTools) are listed by name only and loaded with ToolSearch when a
 * request needs one, as Claude Code does with every MCP server; the everyday tools carry `anthropic/alwaysLoad` and go
 * with every request as before. ToolSearch only reads the tool list the engine already has. Not with an
 * Anthropic-compatible gateway: its models may not take the tool references a search answers with.
 */
export const CLAUDE_TOOL_SEARCH = 'ToolSearch'
export const claudeToolSearch = (conf: Pick<ClaudeConf, 'authMode' | 'gatewayModels'>): boolean => conf.authMode === 'local-login' || !conf.gatewayModels
/** the context the server budgets for a Claude Code turn (chat/prompt.ts contextTokensFor), and the window gateway
 * turns hold Claude Code's auto-compaction to: 2.1.323+ assumes 1M for a model id it does not know (every gateway id),
 * and CLAUDE_CODE_DISABLE_1M_CONTEXT alone does not bring an unknown model back to 200K (the 2.1.333 binary says so) */
export const CLAUDE_CONTEXT_TOKENS = 200_000
/** the environment of a gateway turn's context: no 1M, auto-compaction within the server's budget */
export const GATEWAY_CONTEXT_ENV: Record<string, string> = { CLAUDE_CODE_DISABLE_1M_CONTEXT: '1', CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(CLAUDE_CONTEXT_TOKENS) }
/** exactly what the engine may call */
export const CLAUDE_ALLOWED_TOOLS = [...Object.keys(FILE_TOOLS).map((t) => TEAM_TOOL_PREFIX + t), ...ENGINE_BUILTIN_ALLOWED]

export interface ClaudeConf {
  bin: string
  authMode: AuthMode
  /** unused by proxy modes (HOME is <chat>/.home, inside the sandbox); local-login uses the real home */
  agentHome: string
  /** managed mode: the model proxy's address (the kind of credential is the turn's AI connection's, per attempt) */
  modelProxy?: { baseUrl: string }
  /** managed mode with an Anthropic-compatible gateway (app-config engine.anthropicGateway): its model ids. A turn
   * nobody chose a model for runs on `default`; Claude Code's aliases and its small fast model name the others. */
  gatewayModels?: { default: string; opus?: string; sonnet?: string; haiku?: string }
  /** local-login in office mode: the engine's model requests go to the local proxy's checked HTTP path and its login
   * refresh through the proxy's CONNECT tunnel (per-turn token; the sandbox allows no other network, security round
   * 4b, TC-359) */
  connectProxy?: boolean
}

/** HTTPS_PROXY of a turn that tunnels through the local proxy: the per-turn token is the proxy password */
export const turnProxyUrl = (port: number, token: string) => `http://turn:${token}@127.0.0.1:${port}`

/** Office mode with the Mac user's login (TC-359): the environment that sends the engine's model requests to the local
 * proxy's checked HTTP path (the engine's own login on them, the turn's token in OWN_LOGIN_TURN_HEADER) and only its
 * login refresh through the CONNECT tunnel. NO_PROXY keeps the plain-HTTP calls off the tunnel. */
export function ownLoginEnv(tunnel: OwnLoginTunnel): Record<string, string> {
  return {
    HTTPS_PROXY: turnProxyUrl(tunnel.port, tunnel.token),
    NO_PROXY: '127.0.0.1,localhost',
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${tunnel.port}`,
    ANTHROPIC_CUSTOM_HEADERS: `x-mycel-turn: ${tunnel.token}`,
    // the login refresh's tunnel ends at the proxy's refresh terminator (proxy/refresh-terminator.ts): its CA, in the
    // turn folder (the launcher writes it), is trusted by this engine only
    ...(tunnel.caPem ? { NODE_EXTRA_CA_CERTS: '{TURN_DIR}/refresh-ca.pem' } : {}),
  }
}
/** office own-login: the proxy port, this attempt's proxy token and the refresh terminator's CA */
export interface OwnLoginTunnel { port: number; token: string; caPem?: string | null }
/** the launch files of an office own-login turn (the refresh CA) */
const ownLoginFiles = (tunnel: OwnLoginTunnel | undefined) => (tunnel?.caPem ? [{ rel: '.turn/refresh-ca.pem', content: tunnel.caPem }] : [])

/** Claude names its project folder after the cwd with every non-alphanumeric character replaced by '-' */
export const projectSlug = (dir: string) => {
  let parent = path.dirname(dir)
  try { parent = fs.realpathSync(parent) } catch {}
  return path.join(parent, path.basename(dir)).replace(/[^a-zA-Z0-9]/g, '-')
}

export function sessionLocation(conf: ClaudeConf, chatDir: string) {
  if (conf.authMode === 'local-login') {
    const dir = path.join(os.homedir(), '.claude', 'projects', projectSlug(chatDir))
    return { restoreDir: dir, collectDir: dir }
  }
  const projects = path.join(chatDir, '.claude', 'projects')
  return { restoreDir: path.join(projects, 'restored'), collectDir: projects }
}

/** The model of a subscription-mode turn nobody chose a model for. With an injected token (our per-turn token on fd 3)
 * Claude Code cannot tell the plan and starts on Sonnet, where the Mac's stored Max login starts on Opus (Claude Code
 * 2.1.305/2.1.306, seen on the staging install 2026-10-22: every turn was claude-sonnet-*). A team default, chat or
 * personal model still wins; company-key mode keeps Claude Code's own default (API pricing). */
export const SUBSCRIPTION_DEFAULT_MODEL = 'opus'

/** The depth a person chose (Effort) as Claude Code's --effort: 보통 (and nothing chosen) sends no flag, so the model
 * keeps its own default (medium on the 5.5 models). xhigh and max are never offered (they burn the limits). */
export const CLAUDE_EFFORT: Record<Effort, 'low' | 'high' | undefined> = { quick: 'low', normal: undefined, thorough: 'high' }

/** Claude Code gives up on an MCP tool call after this (ask_user / browser site confirmations wait up to 15 minutes). */
export const MCP_TOOL_TIMEOUT_MS = 1_800_000

/** The launcher fills {CHAT_DIR}, {TURN_DIR} ... into the files of a request: text that holds such a name (a team rule,
 * a skill's description in the sub-agents' instructions) keeps it as written, not the chat folder's path. */
export const launcherLiteral = (s: string) => s.replace(/\{(MCP_CONFIG|SYSTEM_PROMPT_FILE|TURN_DIR|CHAT_DIR|BRIDGE|TOOLS_SOCK)\}/g, '{\u200b$1}')

const flagKnown = new Map<string, boolean>()
const flagAsked = new Set<string>()
/** Whether the engine `bin` takes a flag, from the text `ask` gets from it. Known after the first ask, which runs in
 * the background: until then (and when it could not tell: asked again next time) the answer is false, so an engine
 * without the flag is never handed one (an unknown flag would fail the turn). Only a real answer is kept. */
function knowsFlag(flag: string, bin: string, ask: (bin: string) => Promise<string>, test: (text: string) => boolean): boolean {
  const key = `${flag}\0${bin}`
  const known = flagKnown.get(key)
  if (known !== undefined) return known
  if (!flagAsked.has(key)) {
    flagAsked.add(key)
    void ask(bin).then((text) => { flagKnown.set(key, test(text)) }, () => { flagAsked.delete(key) })
  }
  return false
}
/** `bin <args>`, off the event loop, in a bare environment (no server variables, a temp folder), within 5 s. `failing`:
 * the command is meant to fail (a refused argument): its exit code does not count, its output and error text are the
 * answer. A time-out or a program that did not start (e.code a string, e.g. ENOENT) is no answer either way. */
const askEngine = (args: string[], failing = false) => (bin: string) => new Promise<string>((ok, no) => {
  const child = execFile(bin, args, { timeout: 5000, env: { PATH: '/usr/bin:/bin' }, cwd: os.tmpdir() },
    (e, out, err) => (e && (!failing || e.killed || typeof e.code === 'string') ? no(e) : ok(`${out}\n${err}`)))
  child.stdin?.end() // nothing to read: a program that reads its input does not wait for it
})
const askHelp = askEngine(['--help'])
/** Does this Claude Code take `--effort` (its own --help lists it)? */
export function claudeKnowsEffort(bin: string, ask: (bin: string) => Promise<string> = askHelp): boolean {
  return knowsFlag('--effort', bin, ask, (help) => /--effort\b/.test(help))
}
/** `-p --thinking-display x`: refused at argument parsing, before any network call. A Claude Code with the flag (hidden
 * from --help) lists its choices ("Allowed choices are summarized, omitted, highlights"); one without says "unknown
 * option". */
const askThinkingDisplay = askEngine(['-p', '--thinking-display', 'x'], true)
/** Does this Claude Code take `--thinking-display summarized` (QA AP-033, docs/decisions/20261120-ap033-thinking-display.md)? */
export function claudeKnowsThinkingDisplay(bin: string, ask: (bin: string) => Promise<string> = askThinkingDisplay): boolean {
  return knowsFlag('--thinking-display', bin, ask, (text) => /Allowed choices are[^\n]*\bsummarized\b/.test(text))
}

/** `<id>@builtin` ids in what `claude plugin list --json --available` printed (installed and available, on or off) */
export function builtinPluginIds(text: string): string[] {
  const ids = new Set<string>()
  for (const m of text.matchAll(/"([A-Za-z0-9][A-Za-z0-9._-]{0,80}@builtin)"/g)) if (ids.size < 200) ids.add(m[1]!)
  return [...ids]
}
const pluginsListed = new Map<string, string[]>()
const pluginsAsked = new Set<string>()
/** the binary's own built-in plugin list, in an empty home and config folder (no login, no network: nonessential
 * traffic off), within 5 s; the user's or server's plugins never come into it */
const askPlugins = (bin: string) => new Promise<string>((ok, no) => {
  let home: string
  try { home = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-plugins-')) } catch (e) { no(e); return }
  const done = (f: () => void) => { try { fs.rmSync(home, { recursive: true, force: true }) } catch {} f() }
  const child = execFile(bin, ['plugin', 'list', '--json', '--available'], { timeout: 5000, cwd: home, env: { PATH: '/usr/bin:/bin', HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, 'config'), DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1' } },
    (e, out) => done(() => (e ? no(e) : ok(out))))
  child.stdin?.end()
})
/**
 * Every built-in plugin to switch off for `bin`: the known list, plus the ones the binary lists itself (asked in the
 * background the first time; a changed file is asked again). Until the answer comes the known list stands alone, and a
 * plugin it misses stops the turn at the init check (initProblem), so nothing runs with it.
 */
export function claudeBuiltinPlugins(bin: string, ask: (bin: string) => Promise<string> = askPlugins): string[] {
  let key = bin
  try { const st = fs.statSync(bin); key = `${fs.realpathSync(bin)}\0${st.size}\0${st.mtimeMs}` } catch {}
  const listed = pluginsListed.get(key)
  if (!listed && !pluginsAsked.has(key)) {
    pluginsAsked.add(key)
    void ask(bin).then((text) => { pluginsListed.set(key, builtinPluginIds(text)) }, () => { pluginsAsked.delete(key) })
  }
  return [...new Set([...CLAUDE_BUILTIN_PLUGINS_OFF, ...(listed ?? [])])]
}
/** the `--settings` of a launch of `bin`: hooks, auto memory and git instructions off, every built-in plugin off */
export function claudeLockSettings(bin: string, ask?: (bin: string) => Promise<string>) {
  return { ...LOCK_SETTINGS_BASE, enabledPlugins: pluginsOff(claudeBuiltinPlugins(bin, ask)) }
}

export function buildClaudeLaunch(i: {
  turnId: string; chatDir: string; token: string; systemPrompt: string; message: string
  sessionId: string; resume: boolean; stash: Buffer | null; model?: string; maxTurns: number; timeoutMs: number; proxyToken?: string
  /** the kind of the turn's AI connection: the engine then behaves as with that kind of credential (subscription
   * defaults for a Claude subscription token, x-api-key for an API key); default oauth */
  tokenKind?: 'oauth' | 'api-key'
  /** office mode (local-login): the proxy port, this attempt's proxy token and the refresh CA (ownLoginEnv) */
  tunnel?: OwnLoginTunnel
  /** our MCP tools besides the six file tools offered to this turn (remember, ask_user, browser tools, make_file ...) */
  extraTools?: string[]
  /** False for approved local-folder templates; normal chat keeps the existing built-in search. */
  webSearch?: boolean
  /** Claude Code's Agent tool for this turn (docs/DECISIONS.md "Sub-agents"): the `--agents` definitions
   * (chat/subagents.ts) and the instructions every sub-agent gets (prompt.ts buildSubagentPrompt); absent = none */
  subagents?: { agents: Record<string, unknown>; prompt: string }
  /** `--effort`, when this engine knows the flag (claudeKnowsEffort): the depth a person chose (CLAUDE_EFFORT: 빠르게
   * low, 꼼꼼하게 high, 보통 none), or low for a quick one-turn pick (Find work files' pick from names; measured
   * 2026-11-15, it cut Haiku's thinking about a third) */
  effort?: 'low' | 'high'
  /** Auto mode for the AI's commands (chat/terminal-auto.ts decides; never set for a gateway, an API key or the office
   * login until each passes the review end to end): --permission-mode auto, AUTO_REVIEWED_TOOLS out of --allowedTools,
   * our one hook and the review's environment in the inline settings */
  auto?: ClaudeAuto
  /** the launcher takes input lines (native.ts launcherTakesInput): the message goes in as a stream-json user line and
   * stdin stays open, so the person's next message can reach this answer at its next tool boundary (chat/steer.ts;
   * docs/decisions/20261207-steer-running-answer.md). Claude Code replays every user line it reads
   * (--replay-user-messages): the server closes stdin once each line it wrote came back and a result followed */
  input?: boolean
}, conf: ClaudeConf): LaunchRequest {
  const web = i.webSearch !== false
  const sub = !!i.subagents
  const auto = i.auto
  // the hook's tool goes to the hook only: never offered to the model, in an Auto turn or any other
  const offered = (i.extraTools ?? []).filter((t) => !ENGINE_ONLY_TOOLS.includes(t) && !(auto && AUTO_REVIEWED_TOOLS.includes(t)))
  const engineOnly = (i.extraTools ?? []).filter((t) => ENGINE_ONLY_TOOLS.includes(t))
  const promptTool = !!auto && engineOnly.includes(PERMISSION_PROMPT_TOOL)
  // a gateway has no "Claude Code default": the turn names the gateway's default model
  const gw = conf.authMode !== 'local-login' ? conf.gatewayModels : undefined
  const model = i.model ?? gw?.default
  const search = claudeToolSearch(conf)
  const args = [
    '-p', ...(i.input ? ['--input-format', 'stream-json', '--replay-user-messages'] : []), '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--include-hook-events',
    '--tools', [...(web ? ENGINE_BUILTIN_ALLOWED : []), ...(sub ? [CLAUDE_AGENT_TOOL] : []), ...(search ? [CLAUDE_TOOL_SEARCH] : [])].join(','),
    '--allowedTools', [...CLAUDE_ALLOWED_TOOLS.filter(t => web || t !== 'WebSearch'), ...offered.map((t) => TEAM_TOOL_PREFIX + t), ...(sub ? [CLAUDE_AGENT_TOOL] : []), ...(search ? [CLAUDE_TOOL_SEARCH] : [])].join(','),
    '--disallowedTools', [...CLAUDE_BUILTIN_DENIED.filter((t) => !search || t !== CLAUDE_TOOL_SEARCH), ...(web ? [] : ['WebSearch']), ...(sub ? [] : [CLAUDE_AGENT_TOOL]), ...engineOnly.map((t) => TEAM_TOOL_PREFIX + t)].join(','),
    '--strict-mcp-config', '--mcp-config', '{MCP_CONFIG}',
    '--setting-sources', '',
    '--settings', JSON.stringify(auto ? claudeAutoSettings(claudeLockSettings(conf.bin), auto) : claudeLockSettings(conf.bin)),
    // restricted mode (2.1.248+): no command-running tools or WebFetch, no user / project / local settings files, and
    // the Agent tool's isolation "remote" (a cloud session, which a Mac's own login could open through the office
    // tunnel) runs as a local child instead (plan review M4; read from the 2.1.305 code)
    '--restricted',
    '--disable-slash-commands',
    // Auto: Claude Code's own auto mode; a call the review flags is refused with its reason and the AI goes on. What
    // asks (the pause after 20 blocks in one answer, an ask rule) goes to the desktop app's own run card
    '--permission-mode', auto ? 'auto' : 'dontAsk',
    ...(promptTool ? ['--permission-prompt-tool', TEAM_TOOL_PREFIX + PERMISSION_PROMPT_TOOL] : []),
    '--append-system-prompt-file', '{SYSTEM_PROMPT_FILE}',
    ...(sub ? ['--agents', '{TURN_DIR}/agents.json', '--append-subagent-system-prompt-file', '{TURN_DIR}/subagent.md'] : []),
    '--max-turns', String(i.maxTurns),
    ...(model ? ['--model', model] : []),
    ...(i.effort && claudeKnowsEffort(conf.bin) ? ['--effort', i.effort] : []),
    // the readable thinking summary for the Thinking step (QA AP-033): Claude Opus 5.5 and later return empty thinking
    // text by default, and Claude Code in -p mode sends no display of its own. Display only: the model thinks and is
    // billed the same
    ...(claudeKnowsThinkingDisplay(conf.bin) ? ['--thinking-display', 'summarized'] : []),
    ...(i.resume ? ['--resume', i.sessionId] : ['--session-id', i.sessionId]),
  ]
  // temp files stay in the chat folder: with only TMPDIR, Claude Code still creates /tmp/claude-<uid> and
  // /tmp/cc-socks-<uid>, so CLAUDE_CODE_TMPDIR is set too (macOS spike 2026-10-21)
  const tmp = path.join(i.chatDir, '.tmp') // created by the launcher
  const env: Record<string, string> = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, ...CLAUDE_LOCK_ENV,
    MCP_TOOL_TIMEOUT: String(MCP_TOOL_TIMEOUT_MS),
    // on by name, not Claude Code's "auto": the model proxy is not Anthropic's own address, where auto stays off
    ENABLE_TOOL_SEARCH: search ? 'true' : 'false' }
  const tz = engineTimeZone() // the team's time zone (system/time-zone.ts): a Linux server itself runs in UTC
  if (tz) env.TZ = tz
  if (conf.authMode === 'local-login') {
    // dev/test: the CLI's own login. Its macOS keychain entry is tied to the default config dir and the
    // user, so HOME stays the real home and CLAUDE_CONFIG_DIR is not set in this mode.
    env.HOME = os.homedir()
    for (const k of ['USER', 'LOGNAME']) if (process.env[k]) env[k] = process.env[k]!
    // office mode: the only way out of the sandbox is the proxy port (the token is useless to any process outside this
    // turn's engine session: the proxy checks the TCP peer through the launcher); model requests go to its checked
    // HTTP path, only the login refresh tunnels (TC-359)
    if (i.tunnel) Object.assign(env, ownLoginEnv(i.tunnel))
  } else {
    // managed: everything of the CLI stays in the chat folder (the only place the sandbox lets the
    // engine write); the launcher creates .home. The per-turn proxy token goes to the launcher, which hands it to the
    // engine on an inherited pipe (fd 3), never in the environment (other processes of the engine account can read it).
    env.HOME = path.join(i.chatDir, '.home')
    env.CLAUDE_CONFIG_DIR = path.join(i.chatDir, '.claude')
    env.ANTHROPIC_BASE_URL = conf.modelProxy!.baseUrl
    if (gw) {
      // every model Claude Code picks by itself (opus / sonnet / haiku, a sub-agent's, the small fast model for its side
      // requests) is one of the gateway's: never a claude-* id, which the proxy refuses (docs/DECISIONS.md
      // "Anthropic-compatible gateway")
      env.ANTHROPIC_DEFAULT_OPUS_MODEL = gw.opus ?? gw.default
      env.ANTHROPIC_DEFAULT_SONNET_MODEL = gw.sonnet ?? gw.default
      env.ANTHROPIC_DEFAULT_HAIKU_MODEL = gw.haiku ?? gw.default
      env.ANTHROPIC_SMALL_FAST_MODEL = gw.haiku ?? gw.default
      // Claude Code 2.1.323+ assumes a 1M context for a model id it does not know (every gateway id) and would compact
      // only near 1M; gateway models are smaller, and the server budgets CLAUDE_CONTEXT_TOKENS: back to that, as before
      Object.assign(env, GATEWAY_CONTEXT_ENV)
    }
  }
  const loc = sessionLocation(conf, i.chatDir)
  const modelToken = conf.authMode !== 'local-login' && i.proxyToken ? { kind: i.tokenKind ?? 'oauth', value: i.proxyToken } : undefined
  return {
    op: 'run', turnId: i.turnId, chatDir: i.chatDir, cmd: conf.bin, args, env, token: i.token, systemPrompt: i.systemPrompt,
    stdin: i.input ? `${firstInputLine(i.message)}\n` : i.message, ...(i.input ? { stdinOpen: true as const } : {}), timeoutMs: i.timeoutMs, ...(modelToken ? { modelToken } : {}),
    // written by the launcher into .turn (0600) before the engine starts, removed with it when the turn ends
    ...((i.subagents || i.tunnel?.caPem) ? { files: [...(i.subagents ? [{ rel: '.turn/agents.json', content: launcherLiteral(JSON.stringify(i.subagents.agents)) }, { rel: '.turn/subagent.md', content: launcherLiteral(i.subagents.prompt) }] : []), ...ownLoginFiles(i.tunnel)] } : {}),
    ...(i.resume && i.stash ? { sessionRestore: { dir: loc.restoreDir, name: `${i.sessionId}.jsonl`, b64: i.stash.toString('base64') } } : {}),
    sessionCollect: { dir: loc.collectDir, name: `${i.sessionId}.jsonl`, removeDir: true },
  }
}

/** The message of a launch with input (buildClaudeLaunch `input`): one stream-json user line of text, as Claude Code
 * reads it. No priority: it is the turn's own message. JSON.stringify escapes every line break, so it is one line. */
export const firstInputLine = (message: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: message }] } })

/**
 * The file list's reader (server/src/file-list/engine-reader.ts): one model answer with NO tools at all, from the
 * server's own instructions (they replace Claude Code's: --system-prompt-file) and one stream-json user message of text
 * and image blocks the server made from team files. Same binary, lock environment, launcher and model proxy as a chat
 * turn; no MCP server (--strict-mcp-config without a config), no built-in tool (--tools '' and every built-in denied),
 * no web search, no sub-agents, one round (--max-turns 1), no session kept.
 */
export function buildClaudeReaderLaunch(i: {
  turnId: string; chatDir: string; token: string; systemPrompt: string; message: string; model: string; timeoutMs: number
  proxyToken?: string; tokenKind?: 'oauth' | 'api-key'; tunnel?: OwnLoginTunnel
}, conf: ClaudeConf): LaunchRequest {
  const gw = conf.authMode !== 'local-login' ? conf.gatewayModels : undefined
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--tools', '',
    '--disallowedTools', [...CLAUDE_BUILTIN_DENIED, 'WebSearch', CLAUDE_AGENT_TOOL].join(','),
    '--strict-mcp-config',
    '--setting-sources', '',
    '--settings', JSON.stringify(claudeLockSettings(conf.bin)),
    '--restricted',
    '--disable-slash-commands',
    '--permission-mode', 'dontAsk',
    '--system-prompt-file', '{SYSTEM_PROMPT_FILE}',
    '--max-turns', '1',
    '--no-session-persistence',
    // with a gateway its own small model (the proxy forwards only the gateway's ids)
    '--model', gw ? (gw.haiku ?? gw.default) : i.model,
  ]
  const tmp = path.join(i.chatDir, '.tmp') // created by the launcher
  const env: Record<string, string> = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, ...CLAUDE_LOCK_ENV }
  const tz = engineTimeZone()
  if (tz) env.TZ = tz
  if (conf.authMode === 'local-login') {
    env.HOME = os.homedir()
    for (const k of ['USER', 'LOGNAME']) if (process.env[k]) env[k] = process.env[k]!
    if (i.tunnel) Object.assign(env, ownLoginEnv(i.tunnel))
  } else {
    env.HOME = path.join(i.chatDir, '.home')
    env.CLAUDE_CONFIG_DIR = path.join(i.chatDir, '.claude')
    env.ANTHROPIC_BASE_URL = conf.modelProxy!.baseUrl
    if (gw) {
      env.ANTHROPIC_DEFAULT_OPUS_MODEL = gw.opus ?? gw.default
      env.ANTHROPIC_DEFAULT_SONNET_MODEL = gw.sonnet ?? gw.default
      env.ANTHROPIC_DEFAULT_HAIKU_MODEL = gw.haiku ?? gw.default
      env.ANTHROPIC_SMALL_FAST_MODEL = gw.haiku ?? gw.default
      Object.assign(env, GATEWAY_CONTEXT_ENV)
    }
  }
  const modelToken = conf.authMode !== 'local-login' && i.proxyToken ? { kind: i.tokenKind ?? 'oauth', value: i.proxyToken } : undefined
  const files = ownLoginFiles(i.tunnel)
  return { op: 'run', turnId: i.turnId, chatDir: i.chatDir, cmd: conf.bin, args, env, token: i.token, systemPrompt: i.systemPrompt, stdin: i.message, timeoutMs: i.timeoutMs, ...(modelToken ? { modelToken } : {}), ...(files.length ? { files } : {}) }
}
