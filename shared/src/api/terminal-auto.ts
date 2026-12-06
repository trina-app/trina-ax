// Auto mode for the AI's commands, the verdict check (docs/decisions/20261206-terminal-auto-mode.md, gate 1 of PR c).
// A verdict the team page relays on a call is only a claim: script in the page could add one. The desktop app's main
// process asks the team server itself, through the app's own session (never the page's script), whether the server
// gave this call a verdict and for which line; it runs with no click only when the answer names the same line. Kept out
// of browser.ts on purpose (the Chrome extension bundles it).
import { z } from 'zod'
import { endpoint } from './endpoint'

/** where the app asks (GET <path>/:callId) */
export const TERMINAL_VERDICT_PATH = '/api/terminal/verdicts'
/** the server's own record of one verdict: who let it through and the exact line (or path for terminal_write) */
export const TerminalVerdictRecord = z.object({
  by: z.enum(['hook', 'classifier']),
  tool: z.enum(['terminal_run', 'terminal_write']),
  line: z.string().max(4000),
})
export type TerminalVerdictRecord = z.infer<typeof TerminalVerdictRecord>

export const TERMINAL_AUTO = {
  /** the verdict the server gave one call of this person, once (single use); any other case is the same 404 */
  terminalVerdict: endpoint({ method: 'GET', path: `${TERMINAL_VERDICT_PATH}/:callId`, auth: 'user', owner: 'B', response: TerminalVerdictRecord, summary: 'Auto mode: the verdict the server gave this terminal call (the desktop app checks it before a run with no click; single use).' }),
} as const
