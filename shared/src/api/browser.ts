// In-app browser (desktop app's Browser pane, driven over CDP; tab 5). The server sends browser.call over the
// WebSocket to the window that sent the turn and waits for browser.result. When WebSockets are blocked (company
// proxies) the window long-polls these endpoints instead. Owner: B (server/src/routes/browser.ts).
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { binary, endpoint, empty, stream } from './endpoint'

/** Tool names as the engine sees them (same set as the Claude desktop app; ported from Saram desktop/pane-tools). */
export const BrowserToolName = z.enum([
  'navigate', 'read_page', 'find', 'get_page_text', 'computer', 'form_input', 'javascript_tool',
  'read_console_messages', 'read_network_requests', 'resize_window',
  'tabs_context', 'tabs_create', 'tabs_select', 'tabs_close', 'browser_batch', 'preview_start', 'file_upload',
])
export type BrowserToolName = z.infer<typeof BrowserToolName>
/** The desktop terminal's tools (shared/src/terminal-tools.ts): sent on the same browser.call channel, only to a desktop
 * window whose pane version is TERMINAL_BRIDGE_VERSION or more (docs/decisions/20261130-desktop-terminal-ai.md);
 * terminal_files, and every terminal tool in a shared chat, only TERMINAL_BRIDGE_VERSION_SHARED or more
 * (docs/decisions/20261201-terminal-shared-heavy-jobs.md) */
export const TerminalToolName = z.enum(['terminal_read', 'terminal_run', 'terminal_stop', 'terminal_files'])
export type TerminalToolName = z.infer<typeof TerminalToolName>
/** What a terminal tool call ended in (the audit log's result): read; ran (the person approved, the line was typed);
 * declined (the person said no); timeout (no answer); guard (refused before the question); interrupted / closed
 * (terminal_stop); refused (the person's tab, or one they typed in); cancelled (the answer was stopped); copied
 * (terminal_files: the person approved, and the files went in or out); error. */
export const TerminalOutcome = z.enum(['read', 'ran', 'declined', 'timeout', 'guard', 'interrupted', 'closed', 'refused', 'cancelled', 'copied', 'error'])
export type TerminalOutcome = z.infer<typeof TerminalOutcome>
/** The folder sync at the start of a turn (docs/decisions/20261202-folder-sync.md): the server asks the desktop app that
 * sent the turn to keep the chat's folder in step before the AI starts. Never a tool the AI sees or calls; sent only to
 * an app of TERMINAL_BRIDGE_VERSION_SYNC or more. */
export const FOLDER_SYNC_CALL = 'folder_sync'
/** what a browser.call may name: a browser tool, a terminal tool for the desktop app, or the turn's folder sync */
export const BrowserCallTool = z.union([BrowserToolName, TerminalToolName, z.literal(FOLDER_SYNC_CALL)])
export type BrowserCallTool = z.infer<typeof BrowserCallTool>

/** A site or host as the desktop app's site permissions key it: host[:port] in lower case, without "www." (also a
 * registrable domain such as naver.com, which covers its subdomains there). */
export const BrowserSiteKey = z.string().min(1).max(260).regex(/^[a-z0-9.\-\[\]:_]+$/)
/** At most this many sites in one call (a person's sites for good are listed with every call). */
export const BROWSER_CALL_SITES_MAX = 2000

export const BrowserCall = z.object({
  /** unique per call; the window must not run the same callId twice (dedupe after reconnects) */
  callId: z.string().min(1).max(100),
  turnId: Uuid7,
  chatId: Uuid7,
  tool: BrowserCallTool,
  /** tool input exactly as the engine sent it (validated by the desktop app against its own schemas) */
  args: z.record(z.string(), z.unknown()),
  /** epoch ms after which the server stops waiting */
  deadline: z.number().int(),
  /** terminal tools: the person the call is for; the desktop app refuses it when another person is signed in there */
  user: z.string().min(1).max(100).optional(),
  /** terminal tools: the team's Always switch is off (or the place keeps no Always): the bar offers no "Always allow"
   * and nothing runs without a click. It can only narrow (docs/decisions/20261201-terminal-always-allow.md) */
  alwaysOff: z.literal(true).optional(),
  /** public sites the person already allowed for this call (their sites for good, the address the server's card or their
   * own message just approved): the desktop app opens them for this answer without its own site card (one Always per
   * person, docs/decisions/20261125-one-site-always-desktop-browser.md). An older desktop app ignores it. */
  sites: z.array(BrowserSiteKey).max(BROWSER_CALL_SITES_MAX).optional(),
  /** office-network addresses the person already allowed (the server's office card, for good or for this answer) */
  office: z.array(BrowserSiteKey).max(BROWSER_CALL_SITES_MAX).optional(),
  /** the person's "Allow all websites" is on: every public site is allowed (the person's Chrome reads it; the desktop app
   * keeps its own copy of the setting) */
  anySite: z.literal(true).optional(),
  /** the run this call belongs to (a chat, or a scheduled task's run): the person's Chrome gives each run its own background
   * window and tab group named after it, and one run never sees another's tabs (docs/decisions/20261128-trina-in-chrome.md) */
  run: z.object({ id: z.string().min(1).max(100), title: z.string().max(80),
    /** the turn was sent from this profile's side panel (docs/decisions/20261129-chrome-side-panel.md): the run works in
     * the person's own window, on the tab they are on (its tab group there), not in a background window. An older
     * extension ignores it */
    here: z.literal(true).optional(),
    /** with `here`: the site of the page the person asked about there counts as allowed for the call (exactly that host,
     * not its subdomains); not sent for a profile limited to its own sites. An older extension ignores it */
    pageSite: z.literal(true).optional() }).optional(),
  /** a terminal tool's call in a shared, project-shared or side chat (docs/decisions/20261201-terminal-shared-heavy-jobs.md):
   * the chat's title (secrets hidden, at most 120 characters), so the desktop's bar says the run is for that shared
   * chat. Absent in the person's own private chat. Sent only to an app of TERMINAL_BRIDGE_VERSION_SHARED or more (an
   * older app ignores it) */
  shared: z.object({ chat: z.string().max(120) }).optional(),
  /** terminal_files: the team page's own window id, put on the call by the page when it hands the call to its app (never
   * by the server). The app sends it as x-mycel-window with each `out` file and the server compares it with the call's
   * window. The page sets it, so it is no security check of its own: the ticket is the protection
   * (docs/decisions/20261201-terminal-shared-heavy-jobs.md) */
  window: z.string().min(8).max(64).optional(),
})
export type BrowserCall = z.infer<typeof BrowserCall>

export const BrowserResultContent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string().max(2_000_000) }),
  /** screenshots: base64 PNG/JPEG; shareToChat = the AI asked to show it in the answer */
  z.object({ type: z.literal('image'), mime: z.enum(['image/png', 'image/jpeg', 'image/webp']), data: z.string().max(20_000_000), shareToChat: z.boolean().optional() }),
])
export const BrowserResult = z.object({
  callId: z.string().min(1).max(100),
  ok: z.boolean(),
  content: z.array(BrowserResultContent).max(20),
  error: z.string().max(4000).optional(),
  /** what the person answered "Always allow" to on the desktop app's site cards during this call (hosts): the server
   * keeps it as the person's own allowance, so it holds on every computer and on the server's cards too. An older
   * server ignores it. */
  always: z.object({ sites: z.array(BrowserSiteKey).max(50).optional(), office: z.array(BrowserSiteKey).max(50).optional() }).optional(),
  /** the person's Chrome did nothing because the call needs this site (host) and nobody allowed it: the server asks the
   * person on its site card and sends the call again (docs/decisions/20261128-trina-in-chrome.md). `office`: an
   * office-network address. */
  needSite: z.object({ host: BrowserSiteKey, office: z.boolean().optional() }).optional(),
  /** the person stopped this call's run in their Chrome (the popup's Stop, closing its window or the debugging bar): an
   * MCP app's connection pauses its browser calls (docs/decisions/20261128-mcp-browser-tools.md). An older extension
   * leaves it out. */
  stopped: z.boolean().optional(),
  /** a terminal tool's outcome, for the team's audit log (server/src/chat/terminal-tools.ts): what happened and in which
   * tab, never the tab's output. An older app leaves it out. */
  terminal: z.object({
    outcome: TerminalOutcome,
    tab: z.string().max(40).optional(),
    /** read and stop: whose tab it was (the person's or the AI's) */
    tabBy: z.enum(['person', 'ai']).optional(),
    /** a run that went without a question: the person's rule(s) that covered it, or 'read-only' (Claude Code's
     * read-only set in the folder) (docs/decisions/20261201-terminal-always-allow.md). Missing: the person clicked Run */
    rule: z.string().max(1000).optional(),
    /** the rules the person added with this answer's "Always allow" (the folder shortened) */
    added: z.array(z.object({ pattern: z.string().max(1000), folder: z.string().max(1000) })).max(10).optional(),
    /** rules the person removed on this computer since their last terminal result (the pane or Settings), sent once */
    removed: z.array(z.object({ pattern: z.string().max(1000), folder: z.string().max(1000) })).max(50).optional(),
    /** the folder sync before the run (docs/decisions/20261202-folder-sync.md): how many files came from the team and
     * how many went; offline: the team server could not be reached. Counts only, never names (the step shows it to
     * everyone in the chat). An older app leaves it out. */
    sync: z.object({ got: z.number().int().nonnegative(), sent: z.number().int().nonnegative(), offline: z.literal(true).optional() }).optional(),
  }).optional(),
})
export type BrowserResult = z.infer<typeof BrowserResult>

/** `pane`: the desktop app's in-app browser version (DesktopBridge.browser.version, BROWSER_BRIDGE_VERSION), as on
 * /api/ws: the server offers file_upload only to a window that said 1 or more (an older app cannot parse it) */
export const PollQuery = z.object({ windowId: z.string().min(8).max(64), waitMs: z.coerce.number().int().min(0).max(25_000).optional(), pane: z.coerce.number().int().min(0).max(1000).optional() })

/** A file the AI attaches in the in-app browser (file_upload): the desktop app fetches it once from
 * GET /api/browser/uploads/:ticket (BROWSER.upload) through the team page's session, checks its size and sha256, and
 * sets it on the page's file field (docs/decisions/20261126-browser-file-upload.md). */
export const BROWSER_UPLOAD_PATH = '/api/browser/uploads'
/** a ticket: 32 random bytes, base64url */
export const BrowserUploadTicket = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
/** at most this many files and bytes in one file_upload call */
export const BROWSER_UPLOAD_MAX_FILES = 20
export const BROWSER_UPLOAD_MAX_BYTES = 100_000_000

/**
 * terminal_files (shared/src/terminal-tools.ts TerminalFilesInput; docs/decisions/20261201-terminal-shared-heavy-jobs.md).
 * The server sends browser.call { tool: 'terminal_files', args } with exactly one of:
 *   - `in`: team files for the chat's folder on the computer, each as a single-use download ticket of file_upload
 *     ({ name, ticket, size, sha256 }; GET BROWSER_UPLOAD_PATH/:ticket through the team page's session, as file_upload);
 *     the app asks on its bar, writes each with `wx` (never overwrites: a taken name gets " (2)").
 *   - `out`: files of the chat's folder on the computer for the team, each with a single-use upload ticket
 *     ({ path, ticket }; path relative to the chat's folder); the app asks on its bar, reads the file and sends its bytes
 *     once with PUT TERMINAL_FILES_PATH/:ticket (application/octet-stream) through the team page's session. The server
 *     keeps the bytes for the call, and saves them where the chat saves files once the call's result comes; the tool's
 *     result names the saved paths.
 * Its result is a normal BrowserResult with terminal.outcome 'copied' (or declined, timeout, guard, error).
 */
export const TERMINAL_FILES_PATH = '/api/terminal/files'
/** at most this many bytes in one terminal_files `out` file, and this many waiting on the whole server */
export const TERMINAL_FILES_OUT_MAX_BYTES = 100_000_000
export const TERMINAL_FILES_OUT_PENDING_BYTES = 300_000_000
/** at most this many files in one terminal_files call (in or out) */
export const TERMINAL_FILES_MAX = 20
/** what PUT TERMINAL_FILES_PATH/:ticket answers: the bytes the server kept for the call */
export const TerminalFileReceived = z.object({ size: z.number().int().nonnegative(), sha256: z.string().regex(/^[0-9a-f]{64}$/) })
export type TerminalFileReceived = z.infer<typeof TerminalFileReceived>

export const BROWSER = {
  pollCalls: endpoint({ method: 'GET', path: '/api/browser/calls', auth: 'user', owner: 'B', query: PollQuery, response: z.object({ calls: z.array(BrowserCall) }), summary: 'Long-poll fallback: pending browser.call for this window (waits up to waitMs).' }),
  /** the bytes behind a file_upload ticket (single use, the person's own, until the call's deadline); any failure is 404 */
  browserUpload: endpoint({ method: 'GET', path: `${BROWSER_UPLOAD_PATH}/:ticket`, auth: 'user', owner: 'B', response: stream(false), summary: 'One file of a file_upload call for the desktop app (application/octet-stream, single use).' }),
  /** one file of a terminal_files `out` call from the desktop app (single use, the person's own, until the call's
   * deadline, at most TERMINAL_FILES_OUT_MAX_BYTES); any ticket failure is 404, a body over the cap 413 */
  terminalFileOut: endpoint({ method: 'PUT', path: `${TERMINAL_FILES_PATH}/:ticket`, auth: 'user', owner: 'B', body: binary(TERMINAL_FILES_OUT_MAX_BYTES), response: TerminalFileReceived, summary: 'One file of a terminal_files out call from the desktop app (application/octet-stream, single use); the server saves it where the chat saves files when the call ends.' }),
  postResult: endpoint({ method: 'POST', path: '/api/browser/results', auth: 'user', owner: 'B', body: BrowserResult, response: empty, status: 204, summary: 'Long-poll fallback: browser.result.' }),
} as const
