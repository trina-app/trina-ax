import { z } from 'zod'

/** model_not_found, endpoint_unreachable, provider_error, output_limit, provider_busy (the provider's own 429): the API
 * engine (server/src/engine/api-agent.ts) only */
/** totals of one sub-agent (Claude Code AgentOutput / task_progress): tool calls, working time, tokens */
export const AgentStats = z.object({ toolUses: z.number().int().nonnegative().optional(), ms: z.number().nonnegative().optional(), tokens: z.number().int().nonnegative().optional() })
export type AgentStats = z.infer<typeof AgentStats>
export const EngineErrorCode = z.enum(['auth', 'rate_limit', 'context', 'timeout', 'refused', 'crash', 'model_not_found', 'endpoint_unreachable', 'provider_error', 'output_limit', 'provider_busy'])
export const EngineEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), delta: z.string() }),
  z.object({ type: z.literal('thinking'), delta: z.string() }),
  /** input: the tool input as the engine sent it (server-side only: step labels, audit; never sent to clients raw).
   * parentId: the call was made by a sub-agent, the one the engine's Agent call with this id started (Claude Code
   * parent_tool_use_id); absent for the main AI */
  z.object({ type: z.literal('tool_start'), id: z.string(), name: z.string(), summary: z.string(), input: z.unknown().optional(), parentId: z.string().optional() }),
  /** output: the tool result text (capped), e.g. WebSearch links for the search card. sources: a web search's hits as
   * the engine's structured result gives them (Claude Code's tool_use_result): the search server's own, never text a
   * model wrote (server/src/chat/turn.ts searchSources); a sub-agent's search alike. agent: what the sub-agent of an
   * Agent call did (Claude Code's AgentOutput; absent when it failed: its result is then a plain string). searchAction:
   * what a Codex web search did when it was not a query (its item's action: a result opened, or looked inside). notRun:
   * the engine refused the call before any tool ran (Claude Code: a tool name it does not have, input it rejected): the
   * AI's own slip, which it tries again; no step is shown for it (server/src/chat/turn.ts). autoBlocked: Claude Code's
   * auto mode review refused the call (docs/decisions/20261206-terminal-auto-mode.md): its reason as Claude Code gave it
   * (a category such as "[Destructive or Unwanted Actions]" and a sentence); no tool ran, the AI goes on */
  z.object({ type: z.literal('tool_end'), id: z.string(), ok: z.boolean(), summary: z.string().optional(), output: z.string().optional(),
    sources: z.array(z.object({ title: z.string(), url: z.string() })).optional(), parentId: z.string().optional(), agent: AgentStats.optional(),
    searchAction: z.enum(['open', 'find']).optional(), notRun: z.literal(true).optional(), autoBlocked: z.string().max(2000).optional() }),
  /** a sub-agent is still working (Claude Code system/task_progress): its totals so far; id = the Agent call's id */
  z.object({ type: z.literal('agent_progress'), id: z.string(), stats: AgentStats }),
  /** the engine's own report of what it was started with (Claude Code system/init): checked against the lockdown */
  z.object({ type: z.literal('init'), tools: z.array(z.string()), agents: z.array(z.string()), mcpServers: z.array(z.string()).optional(), plugins: z.array(z.string()).optional() }),
  z.object({ type: z.literal('session'), sessionId: z.string() }),
  /** the main AI's session was compacted (Claude Code's compact_boundary / microcompact_boundary system line): it no
   * longer holds all the text it saw earlier (server/src/chat/carried-reads.ts) */
  z.object({ type: z.literal('compacted') }),
  /** costUnknown: the provider gave no cost and the model has no list price (never recorded as free); requestId: the
   * provider's id of the request (OpenRouter's generation id), for the log; running: one model call's tokens while
   * the run goes on (Claude Code's stream), an estimate the run's own total replaces when it comes; continues: the run
   * goes on after this call (it asked for a tool, or it was a sub-agent's; Claude Code, the API engine), so a used-up budget may stop it there */
  z.object({ type: z.literal('usage'), inputTokens: z.number(), outputTokens: z.number(), costUsd: z.number().optional(), costUnknown: z.boolean().optional(), requestId: z.string().optional(), running: z.boolean().optional(), continues: z.boolean().optional(),
    /** the model that answered (a running call's message_start model; the API engine's model) */
    model: z.string().max(200).optional(),
    /** a run's total split by model (Claude Code result.modelUsage; input = input + cache read + cache creation) */
    byModel: z.array(z.object({ model: z.string().max(200), inputTokens: z.number(), outputTokens: z.number(), costUsd: z.number().optional() })).max(20).optional() }),
  /** status: the provider's HTTP status, when there was one */
  /** retryAt: a limit's reset time as the engine itself told it (Claude Code's rate_limit_event resetsAt, "limit
   * reached|<epoch>"), server/src/chat/turn.ts limitError; weekly: the engine said a weekly (or longer) limit without a
   * time. Absent: not known. */
  z.object({ type: z.literal('error'), code: EngineErrorCode, message: z.string(), status: z.number().int().optional(), retryAt: z.string().optional(), weekly: z.literal(true).optional() }),
  /** the engine stopped at the per-answer limit of tool rounds (Claude Code --max-turns: the team's answerStepLimit;
   * the API engine's rounds):
   * not an error, the answer so far stands and the person may continue (server/src/chat/turn.ts stopReason) */
  z.object({ type: z.literal('limit'), kind: z.literal('turns') }),
  z.object({ type: z.literal('done') }),
])
export type EngineEvent = z.infer<typeof EngineEvent>
export type EngineErrorCode = z.infer<typeof EngineErrorCode>

/** How the engine authenticates to the model.
 * - managed: the team's AI connections (server/src/credentials: Claude subscription tokens, API keys, ChatGPT
 *   sign-ins) stay with the server; the engine talks to the server's model proxy with a per-turn token and the proxy
 *   puts the real credential of the connection chosen for the turn on the request (production, cloud, Linux, the
 *   office "subscription" choice; docs/DECISIONS.md "AI 연결").
 * - subscription, proxy: older names of managed, read as managed (server/src/app-config.ts normalizeAuthMode), so a
 *   server rolled back to the previous release still starts with a server.json the newer installer wrote.
 * - local-login: the engine uses the CLI's own existing login on this machine (dev / office; no credential here). */
export const AuthMode = z.enum(['proxy', 'local-login', 'subscription', 'managed'])
export type AuthMode = z.infer<typeof AuthMode>

// ---------------- launcher protocol (server <-> native launcher, JSON lines over launcher.sock) ----------------
export const LaunchRequest = z.object({
  op: z.literal('run'),
  turnId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  chatDir: z.string(),
  cmd: z.string(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  /** written to <chatDir>/.turn/token (0600); the bridge reads and deletes it */
  token: z.string(),
  /** written to <chatDir>/.turn/system.md (0600); deleted after the engine's first output */
  systemPrompt: z.string(),
  /** session file to restore before the turn */
  sessionRestore: z.object({ dir: z.string(), name: z.string(), b64: z.string() }).optional(),
  /** collect the session file (dir/name or one level below dir) after the turn; removeDir deletes dir afterwards */
  sessionCollect: z.object({ dir: z.string(), name: z.string(), removeDir: z.boolean() }).optional(),
  timeoutMs: z.number().int().positive(),
  /** written to the engine's stdin, then stdin is closed (unless stdinOpen) */
  stdin: z.string(),
  /** keep the engine's stdin open after `stdin`: the server may then write {"op":"input","line"} lines into it, each one
   * plain-text user message checked by the launcher too (native/cmd/mycel-launcher/input.go). Only a launcher whose
   * status lists "input" in `ops` knows it; an older one ignores the flag and closes stdin as before. */
  stdinOpen: z.literal(true).optional(),
  /** extra files written under chatDir before the run (e.g. a per-turn engine config) */
  files: z.array(z.object({ rel: z.string(), content: z.string() })).optional(),
  /** per-turn model proxy token. The launcher hands it to the engine on an inherited pipe (fd 3, read once by Claude
   * Code: CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR / CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR), never in argv or the
   * environment, which other processes of the engine account can read (KERN_PROCARGS2). */
  modelToken: z.object({ kind: z.enum(['oauth', 'api-key']), value: z.string().min(1).max(512) }).optional(),
  /** Codex as the engine account: the launcher copies the account's Codex login (--codex-auth-dir) into
   * <chatDir>/.codex for this turn and writes a refreshed one back after it (one Codex turn at a time). Older
   * "agent-own" setup, kept for the F1 fallback (docs/DECISIONS.md "AI 연결" D11) and the one-time migration. */
  codexAuth: z.boolean().optional(),
  /** managed Codex turn: the launcher writes this placeholder auth.json into a fresh <chatDir>/.codex (0600) and
   * removes the folder after the turn. It carries only this turn's proxy token (access token / API key) and fixed
   * placeholders; the launcher refuses anything that looks like a real ChatGPT login (credentials D9). */
  codexHome: z.object({ authJson: z.string().max(16 * 1024) }).optional(),
  /** F1 only: the AI connection the turn's real Codex login belongs to (one turn per connection at a time) */
  credentialId: z.string().max(64).optional(),
})
export type LaunchRequest = z.infer<typeof LaunchRequest>
export const LaunchEvent = z.discriminatedUnion('ev', [
  z.object({ ev: z.literal('started'), pid: z.number(), pgid: z.number() }),
  z.object({ ev: z.literal('stdout'), b64: z.string() }),
  z.object({ ev: z.literal('stderr'), b64: z.string() }),
  /** signal: "stopped" | "timeout", and on Linux "oom" (the turn cgroup's memory limit) | "disk_limit" (the chat folder
   * grew past the turn disk limit; the launcher emptied it) — linux-runtime spec 3.3.7 */
  z.object({ ev: z.literal('exit'), code: z.number(), signal: z.string().optional(), session: z.object({ b64: z.string() }).optional() }),
  z.object({ ev: z.literal('error'), message: z.string() }),
  /** the answer to an {"op":"input"} line: taken, or refused with why (input.go). SocketLauncher keeps it for its
   * input() promise; it never reaches the turn's event stream */
  z.object({ ev: z.literal('input'), id: z.string().optional(), ok: z.boolean(), error: z.string().optional() }),
  /** something the server should audit (e.g. a refreshed Codex login that was not written back) */
  z.object({ ev: z.literal('note'), message: z.string() }),
])
export type LaunchEvent = z.infer<typeof LaunchEvent>

// ---------------- launcher requests besides turns (linux-runtime spec 3.3.2, both platforms) ----------------
/** {"op":"status"} from the server account -> one `status` line, then the launcher closes the connection: the engine
 * sandbox (bwrap + Landlock + seccomp on Linux, sandbox-exec on macOS), the per-turn cgroups and the firewall state the
 * launcher checks before each turn (docs/INSTALL-LINUX.md). Lenient on purpose: an older or macOS launcher may leave
 * fields out (the diagnostics then show them as unknown); unknown fields pass through. */
export const LauncherStatus = z.object({
  ev: z.literal('status'),
  os: z.string(),
  /** "bwrap" | "sandbox-exec" | "none" */
  sandbox: z.string(),
  liveTurns: z.number().int().nonnegative().optional(),
  /** the launcher stops or is about to (an update's prepare-stop, SIGTERM, a restart): it refuses new turns; "update" | "update-root" | "shutdown" | "restart" */
  stopping: z.string().optional(),
  /** requests this launcher knows besides turns that a server looks for: "restart" (Admin's "AI only" restart,
   * docs/decisions/20261127-restart.md), "input" (lines into a running engine's stdin: LaunchRequest.stdinOpen). Absent
   * from older launchers. */
  ops: z.array(z.string()).optional(),
  dedicated: z.boolean().optional(),
  bwrapVersion: z.string().nullable().optional(),
  /** Landlock ABI the kernel offers (0 = none) */
  landlockAbi: z.number().int().nonnegative().nullable().optional(),
  /** "off" | "best-effort" | "required" | "required-scoped" */
  landlockMode: z.string().nullable().optional(),
  /** Landlock ABI 6+: abstract unix sockets and signals scoped to the turn (Linux 6.12+) */
  scoped: z.boolean().optional(),
  seccomp: z.boolean().optional(),
  /** "allowed" | "denied" */
  listen: z.string().optional(),
  /** "private": every turn has its own network namespace (only the model proxy forwarded); older launchers leave it out */
  net: z.string().optional(),
  kernel: z.string().optional(),
  /** "delegated" | "none" | "off" */
  cgroup: z.string().optional(),
  maxLiveTurns: z.number().int().nonnegative().optional(),
  plan: z.string().optional(),
  turnMemoryMaxMiB: z.number().int().optional(),
  planError: z.string().optional(),
  /** run/firewall.json as the launcher reads it; `live`: whether the rules are in effect right now (the launcher's test
   * as the engine account before each turn, QA TC-310), `liveProblem` why not. Launchers before it leave both out. */
  firewall: z.object({ loaded: z.boolean(), at: z.string().nullable().optional(), rules: z.number().int().optional(), problem: z.string().optional(),
    live: z.boolean().optional(), liveProblem: z.string().optional() }).nullable().optional(),
}).passthrough()
export type LauncherStatus = z.infer<typeof LauncherStatus>
/** {"op":"forget","chatId"}: delete <agent root>/<chatId> (the server cannot: the folder is the engine account's).
 * Answer {"ev":"forgot","ok"} or {"ev":"error","message"} ("busy: …" while a turn of that chat runs). */
export const LauncherForget = z.object({ op: z.literal('forget'), chatId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) })
export type LauncherForget = z.infer<typeof LauncherForget>
