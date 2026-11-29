// The person's computer, asked by the server (docs/decisions/20261129-mcp-connect-browser-profile.md). Kept out of
// chrome.ts and chrome-native.ts: those are part of the extension's bundle (chrome-extension/inputs.ts), this is not.
import { z } from 'zod'
import { chromeProfileLabel } from '../chrome-native'

// ---------------- the person's computer, asked by the server (docs/decisions/20261129-mcp-connect-browser-profile.md) --
// The person's own MCP app (connect_browser_profile) or their own chat's AI asks their open desktop app to list this
// computer's browser profiles or to link one (app-led linking, docs/decisions/20261128-chrome-app-led-linking.md). The
// server sends `chrome.computer` (shared/src/api/ws.ts) to one desktop window of theirs; the page runs the app's own
// chromeProfiles.list / connect and answers `chrome.computer.answer` on that window's WebSocket.
export const ChromeComputerBrowser = z.enum(['chrome', 'edge', 'brave'])
/** a profile folder as Local State names it ("Default", "Profile 2") */
export const ChromeProfileDir = z.string().min(1).max(120).regex(/^[^\u0000-\u001f\u007f/\\]+$/)
export const ChromeComputerAsk = z.discriminatedUnion('op', [
  z.object({ id: z.string().min(1).max(100), op: z.literal('list') }),
  z.object({ id: z.string().min(1).max(100), op: z.literal('connect'), browser: ChromeComputerBrowser, dir: ChromeProfileDir }),
])
export type ChromeComputerAsk = z.infer<typeof ChromeComputerAsk>
export const ChromeComputerProfile = z.object({
  browser: ChromeComputerBrowser,
  dir: ChromeProfileDir,
  name: z.string().max(200),
  email: z.string().max(254).optional(),
  installed: z.boolean(),
})
export type ChromeComputerProfile = z.infer<typeof ChromeComputerProfile>
/** what the app did for `connect`: opened the store page (no extension yet), the pair page, nothing (`failed`; `unavailable`:
 * the app cannot pair in this run, e.g. no helper on this system), or this page cannot (`unsupported`: no app bridge) */
export const ChromeComputerOutcome = z.enum(['store', 'pair', 'failed', 'unavailable', 'unsupported'])
export type ChromeComputerOutcome = z.infer<typeof ChromeComputerOutcome>
export const ChromeComputerAnswer = z.object({
  id: z.string().min(1).max(100),
  /** `list`: the profiles (at most 60) */
  profiles: z.array(ChromeComputerProfile).max(60).optional(),
  /** `connect` */
  outcome: ChromeComputerOutcome.optional(),
})
export type ChromeComputerAnswer = z.infer<typeof ChromeComputerAnswer>

/** The browser's name a link keeps ("Chrome on Mac") starts with this */
export const CHROME_BROWSER_NAMES = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave' } as const

/** The link a profile of this computer already has: the same browser and account, else the same browser and name (what
 * the app named it). Settings › Browser and the server's connect_browser_profile use it alike. */
export function linkOfProfile<L extends { label: string; email: string | null; browser: string | null }>(p: { browser: 'chrome' | 'edge' | 'brave'; name: string; email?: string }, links: readonly L[]): L | undefined {
  const name = CHROME_BROWSER_NAMES[p.browser]
  const label = chromeProfileLabel(p.name, name, p.email)
  const sameBrowser = (l: L) => !l.browser || l.browser.toLowerCase().startsWith(name.toLowerCase())
  return (p.email ? links.find((l) => sameBrowser(l) && l.email?.toLowerCase() === p.email!.toLowerCase()) : undefined)
    ?? links.find((l) => sameBrowser(l) && l.label === label)
}
