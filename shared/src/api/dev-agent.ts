// Local Claude Code (docs/decisions/20261208-dev-mode-local-claude.md): a private chat sent from the desktop app runs the
// person's own `claude` CLI in the chat's linked folder. The server owns the turn; the desktop app runs the CLI and
// sends its stream-json lines back here; the CLI's model calls go through the app's loopback forwarder to the dev proxy
// route on this server, with the team's AI account. Kept out of browser.ts on purpose (the Chrome extension bundles it).
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { binary, empty, endpoint, stream } from './endpoint'

/** The server asks the desktop window that sent the turn to start the CLI (browser.call tool; args DevAgentRunArgs).
 * The app answers at once (started, or why not: no linked folder, no `claude`, a CLI below the tested version); the turn
 * then waits for the events. Sent only to an app of TERMINAL_BRIDGE_VERSION_DEV_AGENT, never to a linked Chrome. */
export const DEVAGENT_RUN_CALL = 'devagent.run'
/** Stop on the page: the app ends the CLI's process group (args { turnId }). */
export const DEVAGENT_STOP_CALL = 'devagent.stop'

/** What runs without asking, per chat (the composer's picker): Ask (every Bash, Edit and Write asks), Auto-edit (edits
 * in the folder run, Bash asks), Full access (nothing asks; set only with `confirmFull`). */
export const DevAgentMode = z.enum(['ask', 'auto-edit', 'full'])
export type DevAgentMode = z.infer<typeof DevAgentMode>
export const DEV_AGENT_DEFAULT_MODE: DevAgentMode = 'ask'
/** A new Local Claude Code chat's mode (docs/decisions/20261209-coding-chat-local-claude.md): Auto-edit. A chat that ran
 * on it before with no mode set keeps DEV_AGENT_DEFAULT_MODE. */
export const DEV_AGENT_NEW_CHAT_MODE: DevAgentMode = 'auto-edit'

/** `claude --effort`'s levels (CLI 2.1.339 lists these). An app of TERMINAL_BRIDGE_VERSION_DEV_ASK takes all five; an
 * older one only low and high, so the server sends it the nearest (devAgentEffortForApp). */
export const DEV_AGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type DevAgentEffort = (typeof DEV_AGENT_EFFORTS)[number]
/** what an older app's schema takes */
export const DEV_AGENT_EFFORTS_V7: readonly DevAgentEffort[] = ['low', 'high']
/** A level the app does not know (a later server's) reads as the nearest it knows, never as a failed run: a word after
 * `max` is max, anything else none. */
const RunEffort = z.preprocess((v) => (v === null || v === undefined ? null : typeof v === 'string' && (DEV_AGENT_EFFORTS as readonly string[]).includes(v) ? v : typeof v === 'string' && /^(x+high|ultra|maximum)$/i.test(v) ? 'max' : null), z.enum(DEV_AGENT_EFFORTS).nullable())

/** The effort to send to an app of `paneVersion` (null: none). An app below TERMINAL_BRIDGE_VERSION_DEV_ASK (8) parses
 * only low / high: medium is none (the CLI's own default), xhigh and max are high. */
export function devAgentEffortForApp(e: DevAgentEffort | null, paneVersion: number): DevAgentEffort | null {
  if (!e || paneVersion >= 8) return e
  return e === 'low' ? 'low' : e === 'medium' ? null : 'high'
}

/** One question of Claude Code's AskUserQuestion tool (its input `questions`, 1-4), as the card shows it. */
export const DevAgentQuestion = z.object({
  question: z.string().min(1).max(1000),
  header: z.string().max(100).optional(),
  multiSelect: z.boolean().optional(),
  options: z.array(z.object({ label: z.string().min(1).max(300), description: z.string().max(1000).optional() })).max(8),
})
export type DevAgentQuestion = z.infer<typeof DevAgentQuestion>
/** The answers as Claude Code reads them (updatedInput.answers): the question's text → the chosen labels joined with
 * ", " (several choices) or the typed "Other" text. */
export const DevAgentAnswers = z.record(z.string().max(1000), z.string().max(2000))
export type DevAgentAnswers = z.infer<typeof DevAgentAnswers>
/** the CLI's question tool */
export const ASK_USER_QUESTION_TOOL = 'AskUserQuestion'

/** The dev proxy route: ANTHROPIC_BASE_URL of the CLI points (through the app's forwarder) here, and the CLI adds
 * /v1/messages (its /v1/messages/count_tokens the forwarder sends to /v1/messages/count-tokens). Every request carries
 * the person's session (the app's own) and the turn's dev token in DEV_TOKEN_HEADER. */
export const DEV_PROXY_PATH = '/api/dev-proxy'
export const DEV_TOKEN_HEADER = 'x-mycel-dev-token'
/** the largest model request the dev route takes (the app's request limit is a little above it) */
export const DEV_PROXY_BODY_MAX = 50 * 1024 * 1024
/** the oldest `claude` the app runs (stream-json and --permission-prompt-tool as tested) */
export const DEV_AGENT_MIN_CLI = '2.1.0'
/** how long an ask waits for the person in all; then it is a no */
export const DEV_AGENT_ASK_MAX_MS = 10 * 60_000
/** one POST .../ask waits at most this long (the relay answers a request with no head in 100 s): `pending` means ask
 * again with the same askId */
export const DEV_AGENT_ASK_POLL_MS = 50_000
/** a dev token lives this long; the app gets a fresh one (POST tokenPath) every DEV_TOKEN_RENEW_MS while the CLI runs,
 * and the previous one stops working DEV_TOKEN_GRACE_MS later (a model call sent just before the renewal still lands) */
export const DEV_TOKEN_TTL_MS = 15 * 60_000
export const DEV_TOKEN_RENEW_MS = 10 * 60_000
export const DEV_TOKEN_GRACE_MS = 30_000
/** the team context's size limit (DevAgentRunArgs.teamContext) */
export const DEV_TEAM_CONTEXT_MAX = 40_000
/** the MCP server name the app gives the team's tools in the CLI: the CLI calls them `mcp__mycel_team__<name>` (the
 * server reads them as its own `mcp__team__<name>`). The CLI's own permission prompt never asks for them
 * (--allowedTools): each one's own card on the team server decides, as for the server engine */
export const DEV_TEAM_MCP_SERVER = 'mycel_team'
export const DEV_TEAM_TOOL_PREFIX = `mcp__${DEV_TEAM_MCP_SERVER}__`
/** one MCP message of the CLI to the team tools (JSON-RPC 2.0); a tool call answers as an event stream */
export const DEV_TEAM_MCP_MAX = 24 * 1024 * 1024

/** while the CLI's process is alive the app sends an empty batch this often (a long silent command is not a stalled
 * turn: the turn's stall guard counts any batch as a sign of life) */
export const DEV_AGENT_HEARTBEAT_MS = 60_000

/** DEVAGENT_RUN_CALL's args. `token`: the turn's dev token (DEV_TOKEN_HEADER), valid for this turn and person only and
 * revoked at its end and on Stop; never written to the CLI's environment, argv or disk (the app's forwarder adds it).
 * `resume`: the CLI session id this chat continues (--resume), null for a fresh one. `model`: an alias or id for
 * --model (null: the CLI's own). `effort`: --effort (null: none). */
export const DevAgentRunArgs = z.object({
  turnId: Uuid7,
  chatId: Uuid7,
  token: z.string().min(20).max(200),
  mode: DevAgentMode,
  message: z.string().max(200_000),
  resume: z.string().max(100).nullable(),
  model: z.string().max(100).nullable(),
  effort: RunEffort,
  /** where the app sends things (the team's own paths, through its session) */
  proxyPath: z.literal(DEV_PROXY_PATH),
  eventsPath: z.string().max(200),
  askPath: z.string().max(200),
  /** POST here for a fresh dev token before this one ends (DEV_TOKEN_RENEW_MS); an app that has none uses `token` alone */
  tokenPath: z.string().max(200).optional(),
  minCliVersion: z.string().max(40),
  /** the person undid earlier turns (docs/decisions/20261208-local-claude-checkpoints.md): `at` is the CLI's last message
   * to keep (--resume-session-at with --fork-session); with none, or a CLI older than REWIND_MIN_CLI, the app starts a
   * fresh session and puts `note` before the message */
  rewind: z.object({ at: z.string().regex(/^[A-Za-z0-9-]{1,100}$/).nullable(), note: z.string().max(1000) }).optional(),
  /** the team's tools for this turn (docs/decisions/20261208-local-claude-team-tools.md): the app serves them to the CLI
   * as MCP server DEV_TEAM_MCP_SERVER and forwards each message here (POST, the turn's dev token). Absent: an older
   * server, no team tools */
  mcpPath: z.string().max(200).optional(),
  /** the team's context for the CLI's instructions (company profile, team skills, connected services): the app passes it
   * with --append-system-prompt-file (a file of mode 0600 in its data, deleted at the end). Absent: none */
  teamContext: z.string().max(DEV_TEAM_CONTEXT_MAX).optional(),
})
export type DevAgentRunArgs = z.infer<typeof DevAgentRunArgs>
export const DevAgentStopArgs = z.object({ turnId: Uuid7 })

/** one stream-json line of the CLI, as it printed it */
const Line = z.string().max(4 * 1024 * 1024)
/** POST /api/dev-agent/turns/:turnId/events: the CLI's lines in order (`seq` counts batches from 0; a batch sent again
 * is ignored), or its end. An empty `lines` is the app's heartbeat (DEV_AGENT_HEARTBEAT_MS). */
export const DevAgentEvents = z.union([
  z.object({ seq: z.number().int().min(0), lines: z.array(Line).max(2000) }).strict(),
  z.object({
    seq: z.number().int().min(0),
    done: z.object({
      exitCode: z.number().int().nullable(),
      /** the CLI's session id (its init / result line), for --resume next time */
      sessionId: z.string().max(100).optional(),
      cliVersion: z.string().max(40).optional(),
      /** why it did not run or ended badly (no folder, no claude, too old, killed): a short code or line, no output */
      error: z.string().max(500).optional(),
    }).strict(),
  }).strict(),
])
export type DevAgentEvents = z.infer<typeof DevAgentEvents>
/** POST /api/dev-agent/turns/:turnId/token: a fresh dev token for the running turn (the previous one ends soon after) */
export const DevAgentToken = z.object({ token: z.string().min(20).max(200), expiresAt: z.string().max(40) })
export type DevAgentToken = z.infer<typeof DevAgentToken>
/** `next`: the seq the server expects next (a lower one was already taken) */
export const DevAgentEventsResult = z.object({ accepted: z.boolean(), next: z.number().int().min(0) })

/** POST /api/dev-agent/turns/:turnId/ask: the CLI's permission prompt (--permission-prompt-tool, served by the app):
 * `toolUseId` is the call's id, so the card sits on that call's step. */
export const DevAgentAsk = z.object({
  askId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  tool: z.string().min(1).max(100),
  input: z.unknown(),
  toolUseId: z.string().max(100).optional(),
}).strict()
export type DevAgentAsk = z.infer<typeof DevAgentAsk>
/** `pending`: nobody answered yet, ask again with the same askId. `allow` / `deny` as Claude Code's permission prompt
 * tool answers; `always`: the person allowed this for good (their own "Always allow" rule, in every Local Claude Code
 * chat of theirs). */
export const DevAgentAskResult = z.object({ behavior: z.enum(['allow', 'deny', 'pending']), always: z.boolean().optional(), message: z.string().max(2000).optional(),
  /** AskUserQuestion answered on the card (an app of TERMINAL_BRIDGE_VERSION_DEV_ASK adds them to the call's input as
   * `answers`; an older app gets a "deny" whose message carries them) */
  answers: DevAgentAnswers.optional() })
export type DevAgentAskResult = z.infer<typeof DevAgentAskResult>
/** the person's answer on the card (the page) */
export const DevAgentAnswer = z.object({ allow: z.boolean(), always: z.boolean().optional(),
  /** a question card's answers (AskUserQuestion): each asked question's text → its answer */
  answers: DevAgentAnswers.optional() }).strict()

/** a chat's Local Claude Code settings: the chat's mode, and what the person's own "Always allow" covers in all their
 * Local Claude Code chats (tool names, `Bash(<prefix>:*)`; empty while the team's "Always allow" switch is off) */
export const DevAgentChatSettings = z.object({ mode: DevAgentMode, always: z.array(z.string().max(300)).max(200) })
export type DevAgentChatSettings = z.infer<typeof DevAgentChatSettings>
/** PUT: 'full' needs `confirmFull: true` (the composer's second confirm) */
export const DevAgentModeBody = z.object({ mode: DevAgentMode, confirmFull: z.literal(true).optional() }).strict()

export const DEV_AGENT = {
  devAgentEvents: endpoint({ method: 'POST', path: '/api/dev-agent/turns/:turnId/events', auth: 'user', owner: 'B', body: DevAgentEvents, response: DevAgentEventsResult, summary: 'Local Claude Code: the desktop app sends the CLI\'s stream-json lines (or its end) of a running turn of this person.' }),
  devAgentAsk: endpoint({ method: 'POST', path: '/api/dev-agent/turns/:turnId/ask', auth: 'user', owner: 'B', body: DevAgentAsk, response: DevAgentAskResult, summary: 'Local Claude Code: the CLI asks to run a tool; the card shows in the chat and this waits (up to 50 s per request, 10 min in all) for the person.' }),
  devAgentToken: endpoint({ method: 'POST', path: '/api/dev-agent/turns/:turnId/token', auth: 'user', owner: 'B', response: DevAgentToken, summary: 'Local Claude Code: the desktop app gets a fresh dev token for a running turn of this person (the previous one stops working 30 s later).' }),
  devAgentTeamMcp: endpoint({ method: 'POST', path: '/api/dev-agent/turns/:turnId/mcp', auth: 'user', owner: 'B', body: binary(DEV_TEAM_MCP_MAX), response: stream(false), summary: 'Local Claude Code: one MCP message (JSON-RPC 2.0) of the CLI to the team\'s tools of a running turn of this person, with the turn\'s dev token; a tool call answers as an event stream (keep-alive comments while a card waits).' }),
  devAgentAnswer: endpoint({ method: 'POST', path: '/api/dev-agent/turns/:turnId/asks/:askId/answer', auth: 'user', owner: 'B', body: DevAgentAnswer, response: empty, status: 204, summary: 'Local Claude Code: the person answers an ask card of their own running turn.' }),
  getDevAgentChat: endpoint({ method: 'GET', path: '/api/chats/:id/dev-agent', auth: 'user', owner: 'B', response: DevAgentChatSettings, summary: 'Local Claude Code: the chat\'s permission mode and the person\'s always-allowed tools (the chat\'s owner only).' }),
  setDevAgentMode: endpoint({ method: 'PUT', path: '/api/chats/:id/dev-agent', auth: 'user', owner: 'B', body: DevAgentModeBody, response: DevAgentChatSettings, summary: 'Local Claude Code: set the chat\'s permission mode (full access needs confirmFull).' }),
  devProxyMessages: endpoint({ method: 'POST', path: `${DEV_PROXY_PATH}/v1/messages`, auth: 'user', owner: 'B', body: binary(DEV_PROXY_BODY_MAX), response: stream(false), summary: 'Local Claude Code: the CLI\'s model request with the turn\'s dev token, answered with the team\'s AI account (streamed).' }),
  // (the CLI's /v1/messages/count_tokens: the app's forwarder sends it here, contract paths take no underscore)
  devProxyCountTokens: endpoint({ method: 'POST', path: `${DEV_PROXY_PATH}/v1/messages/count-tokens`, auth: 'user', owner: 'B', body: binary(DEV_PROXY_BODY_MAX), response: stream(false), summary: 'Local Claude Code: the CLI\'s token count with the turn\'s dev token.' }),
} as const
