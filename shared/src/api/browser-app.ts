// The desktop app's own additions to the browser.call channel (docs/decisions/20261202-folder-sync.md). Kept out of
// browser.ts on purpose: the Chrome extension bundles browser.ts (chrome-extension/inputs.ts fingerprints it), and these
// parts are never sent to or read by an extension, so a change here never forces a Web Store release. The server, the
// team page (desktop-bridge.ts, ws.ts) and the desktop app use these schemas; a linked Chrome keeps browser.ts's.
import { z } from 'zod'
import { BrowserCall, BrowserCallTool, BrowserResult } from './browser'
import { DEVAGENT_RUN_CALL, DEVAGENT_STOP_CALL } from './dev-agent'

/** The folder sync at the start of a turn: the server asks the desktop app that sent the turn to keep the chat's folder
 * in step before the AI starts. Never a tool the AI sees or calls; sent only to an app of TERMINAL_BRIDGE_VERSION_SYNC or
 * more, never to a linked Chrome (server/src/realtime/browser-relay.ts). */
export const FOLDER_SYNC_CALL = 'folder_sync'
/** Auto mode for the AI's commands (docs/decisions/20261206-terminal-auto-mode.md), at the start of a turn the server
 * would run in Auto: it asks the desktop app that sent the turn for its own mode on that computer and the chat folder's
 * facts for the review (TerminalTurnReport). Never a tool the AI sees or calls; sent only to an app of
 * TERMINAL_BRIDGE_VERSION_AUTO or more over the WebSocket, never to a linked Chrome. */
export const TERMINAL_TURN_CALL = 'terminal_turn'
/** Auto mode's rule check (Rule A): Claude Code's PreToolUse hook asks, through the server, whether an exact rule of the
 * person or the read-only set covers a terminal_run line on that computer (TerminalCheckAnswer). Read-only: it never
 * runs anything. Same limits as TERMINAL_TURN_CALL. */
export const TERMINAL_CHECK_CALL = 'terminal_check'
/** Auto mode's file write (shared/src/terminal-tools.ts TerminalWriteInput): one text file in the chat's folder. An
 * app-only call, never a Chrome tool. Sent only to an app of TERMINAL_BRIDGE_VERSION_AUTO or more, in an Auto turn. */
export const TERMINAL_WRITE_CALL = 'terminal_write'
/** A run the review refused (PR c): the app shows its own block card ("자동 모드가 막았어요", the reason, the line) with
 * 닫기 and 실행; 실행 runs that exact line once as the person's own click (args: { command, reason }). The turn does not
 * wait for it; the result says whether it ran. */
export const TERMINAL_BLOCKED_CALL = 'terminal_blocked'
/** Claude Code's permission prompt in an Auto turn (`--permission-prompt-tool`: the pause after 20 refused runs, an ask
 * rule): the app asks on its own run card and runs nothing (args: { command }); a yes is kept by the app itself for that
 * line, so the run that follows goes with no second question. Result: PromptAnswer. */
export const TERMINAL_PROMPT_CALL = 'terminal_prompt'
/** the calls only the desktop app's own window takes over the WebSocket (never a linked Chrome, never the long-poll) */
// (and Local Claude Code's run and stop, ./dev-agent.ts)
export const APP_ONLY_CALLS: readonly string[] = [FOLDER_SYNC_CALL, TERMINAL_TURN_CALL, TERMINAL_CHECK_CALL, TERMINAL_WRITE_CALL, TERMINAL_BLOCKED_CALL, TERMINAL_PROMPT_CALL, DEVAGENT_RUN_CALL, DEVAGENT_STOP_CALL]
/** what a browser.call to the desktop app may name: a browser tool, a terminal tool, the turn's folder sync, or Auto
 * mode's turn-start report and rule check */
export const AppCallTool = z.union([BrowserCallTool, z.literal(FOLDER_SYNC_CALL), z.literal(TERMINAL_TURN_CALL), z.literal(TERMINAL_CHECK_CALL), z.literal(TERMINAL_WRITE_CALL), z.literal(TERMINAL_BLOCKED_CALL), z.literal(TERMINAL_PROMPT_CALL), z.literal(DEVAGENT_RUN_CALL), z.literal(DEVAGENT_STOP_CALL)])
export type AppCallTool = z.infer<typeof AppCallTool>
/** a terminal_run that reached the server in an Auto turn: Claude Code let it through, by Trina's hook (an exact rule or
 * the read-only set) or by its classifier. The desktop app runs it with no click only while its own mode on that
 * computer is Auto and none of its floors applies; else it asks as today. An older app ignores it. */
export const TerminalAutoVerdict = z.object({ verdict: z.literal('allowed'), by: z.enum(['hook', 'classifier']) })
export type TerminalAutoVerdict = z.infer<typeof TerminalAutoVerdict>
export const AppBrowserCall = BrowserCall.extend({ tool: AppCallTool, auto: TerminalAutoVerdict.optional() })
export type AppBrowserCall = z.infer<typeof AppBrowserCall>

/** the folder sync before a terminal run: how many files came from the team and how many went; offline: the team server
 * could not be reached; combine: files someone else changed too, which the AI combines first (the step names their last
 * names: everyone in the project chat can open the project folder). An older app leaves it out. */
export const TerminalSyncCounts = z.object({ got: z.number().int().nonnegative(), sent: z.number().int().nonnegative(), offline: z.literal(true).optional(), combine: z.array(z.string().max(1000)).max(20).optional() })
/** The chat folder's facts for the review (autoMode.environment): its name, the remotes in its .git/config (read, never
 * a git run; credentials taken out by the app) and whether the repository is public. */
export const TerminalFolderFacts = z.object({
  name: z.string().min(1).max(200),
  remotes: z.array(z.string().min(1).max(500)).max(10),
  visibility: z.enum(['public', 'private', 'unknown']),
})
export type TerminalFolderFacts = z.infer<typeof TerminalFolderFacts>
/** TERMINAL_TURN_CALL's answer: the computer's own mode for the AI's commands (매번 묻기 'ask', 자동 'auto'), and the
 * chat folder's facts when the chat has a folder. */
export const TerminalTurnReport = z.object({ mode: z.enum(['ask', 'auto']), folder: TerminalFolderFacts.optional() })
export type TerminalTurnReport = z.infer<typeof TerminalTurnReport>
/** TERMINAL_CHECK_CALL's answer: an exact rule (`rule`) or the read-only set (`read-only`) covers the line, and no floor
 * applies (received code, leaving the folder, a whole-home walk, no folder). `allow: false`: the review decides. */
export const TerminalCheckAnswer = z.object({ allow: z.boolean(), by: z.enum(['rule', 'read-only']).optional() })
export type TerminalCheckAnswer = z.infer<typeof TerminalCheckAnswer>
const terminalOf = BrowserResult.shape.terminal.unwrap()
export const AppBrowserResult = BrowserResult.extend({
  terminal: terminalOf.extend({
    sync: TerminalSyncCounts.optional(),
    /** what let a run go (the audit's `by`): a rule, the read-only set, Auto mode's verdict, or the person's click. An
     * older app leaves it out. */
    by: z.enum(['rule', 'read-only', 'verdict', 'person']).optional(),
  }).optional(),
  turn: TerminalTurnReport.optional(),
  check: TerminalCheckAnswer.optional(),
  /** TERMINAL_PROMPT_CALL's answer: the person's yes or no on the app's own card */
  prompt: z.object({ allow: z.boolean() }).optional(),
  /** DEVAGENT_RUN_CALL's answer (with ok): the CLI started (`started`), with its version; ok false + error: why not */
  devagent: z.object({ started: z.boolean(), cliVersion: z.string().max(40).optional() }).optional(),
})
export type AppBrowserResult = z.infer<typeof AppBrowserResult>
