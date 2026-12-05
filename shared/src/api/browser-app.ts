// The desktop app's own additions to the browser.call channel (docs/decisions/20261202-folder-sync.md). Kept out of
// browser.ts on purpose: the Chrome extension bundles browser.ts (chrome-extension/inputs.ts fingerprints it), and these
// parts are never sent to or read by an extension, so a change here never forces a Web Store release. The server, the
// team page (desktop-bridge.ts, ws.ts) and the desktop app use these schemas; a linked Chrome keeps browser.ts's.
import { z } from 'zod'
import { BrowserCall, BrowserCallTool, BrowserResult } from './browser'

/** The folder sync at the start of a turn: the server asks the desktop app that sent the turn to keep the chat's folder
 * in step before the AI starts. Never a tool the AI sees or calls; sent only to an app of TERMINAL_BRIDGE_VERSION_SYNC or
 * more, never to a linked Chrome (server/src/realtime/browser-relay.ts). */
export const FOLDER_SYNC_CALL = 'folder_sync'
/** what a browser.call to the desktop app may name: a browser tool, a terminal tool, or the turn's folder sync */
export const AppCallTool = z.union([BrowserCallTool, z.literal(FOLDER_SYNC_CALL)])
export type AppCallTool = z.infer<typeof AppCallTool>
export const AppBrowserCall = BrowserCall.extend({ tool: AppCallTool })
export type AppBrowserCall = z.infer<typeof AppBrowserCall>

/** the folder sync before a terminal run: how many files came from the team and how many went; offline: the team server
 * could not be reached; combine: files someone else changed too, which the AI combines first (the step names their last
 * names: everyone in the project chat can open the project folder). An older app leaves it out. */
export const TerminalSyncCounts = z.object({ got: z.number().int().nonnegative(), sent: z.number().int().nonnegative(), offline: z.literal(true).optional(), combine: z.array(z.string().max(1000)).max(20).optional() })
const terminalOf = BrowserResult.shape.terminal.unwrap()
export const AppBrowserResult = BrowserResult.extend({ terminal: terminalOf.extend({ sync: TerminalSyncCounts.optional() }).optional() })
export type AppBrowserResult = z.infer<typeof AppBrowserResult>
