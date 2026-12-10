// The person's computer, asked by the server (docs/decisions/20261129-mcp-connect-browser-profile.md). Kept out of
// chrome.ts and chrome-native.ts: those are part of the extension's bundle (chrome-extension/inputs.ts), this is not.
import { z } from 'zod'
import { chromeProfileLabel } from '../chrome-native'
export { appProfileKey } from '../chrome-native'
import { ChromeAppProfile, ChromeMark } from './chrome'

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
  /** which profile of this computer holds the extension's one-time mark (docs/decisions/20261130-browser-relink-and-phone.md) */
  z.object({ id: z.string().min(1).max(100), op: z.literal('find'), mark: ChromeMark }),
  /** open a linked profile that is closed, so its extension connects and the AI's browser call goes on (docs/decisions/
   * 20261207-browser-profile-opens-itself.md). `page`: its extension knows the wake page (pair.html#wake, which steps
   * aside by itself), else the app opens a plain window of the profile. */
  z.object({ id: z.string().min(1).max(100), op: z.literal('open'), browser: ChromeComputerBrowser, dir: ChromeProfileDir, page: z.boolean() }),
])
export type ChromeComputerAsk = z.infer<typeof ChromeComputerAsk>
export const ChromeComputerProfile = z.object({
  browser: ChromeComputerBrowser,
  dir: ChromeProfileDir,
  name: z.string().max(200),
  email: z.string().max(254).optional(),
  installed: z.boolean(),
  /** this computer's key for it (ChromeAppProfile); an older app sends none */
  key: ChromeAppProfile.optional(),
})
export type ChromeComputerProfile = z.infer<typeof ChromeComputerProfile>
/** what the app did for `connect`: opened the store page (no extension yet), the pair page, nothing (`failed`; `unavailable`:
 * the app cannot pair in this run, e.g. no helper on this system), or this page cannot (`unsupported`: no app bridge, or
 * an app too old for `open`); for `open`: `opened` (the profile, its extension there), else `failed` or `unsupported` */
export const ChromeComputerOutcome = z.enum(['store', 'pair', 'failed', 'unavailable', 'unsupported', 'opened'])
export type ChromeComputerOutcome = z.infer<typeof ChromeComputerOutcome>
export const ChromeComputerAnswer = z.object({
  id: z.string().min(1).max(100),
  /** `list`: the profiles (at most 60) */
  profiles: z.array(ChromeComputerProfile).max(60).optional(),
  /** `connect` */
  outcome: ChromeComputerOutcome.optional(),
  /** `find`: the profile (its key) that holds the mark, null when none here does; absent: this app cannot look */
  found: ChromeAppProfile.nullable().optional(),
})
export type ChromeComputerAnswer = z.infer<typeof ChromeComputerAnswer>

/** The browser's name a link keeps ("Chrome on Mac") starts with this */
export const CHROME_BROWSER_NAMES = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave' } as const

/** The link a profile of this computer already has. A link the desktop app made knows its profile (`appProfile`): it is
 * that profile's and no other's, whatever the names (QA run 2). Only a link made from the extension's own icon (no
 * `appProfile`: the browser never says which profile it is) is matched as before: the same browser and account, else
 * the same browser and name (what the app named it). Settings › AI browser, the MCP list and connect_browser_profile use
 * it alike. First of all, the link the profile's own extension told the desktop app it holds (`linkId`, docs/decisions/
 * 20261205-chrome-install-connects-itself.md). */
export function linkOfProfile<L extends { id?: string; label: string; email: string | null; browser: string | null; appProfile?: string | null }>(p: { browser: 'chrome' | 'edge' | 'brave'; name: string; email?: string; key?: string; linkId?: string }, links: readonly L[]): L | undefined {
  if (p.linkId) { const held = links.find((l) => l.id === p.linkId); if (held) return held }
  if (p.key) { const own = links.find((l) => l.appProfile === p.key); if (own) return own }
  const name = CHROME_BROWSER_NAMES[p.browser]
  const label = chromeProfileLabel(p.name, name, p.email)
  const sameBrowser = (l: L) => !l.browser || l.browser.toLowerCase().startsWith(name.toLowerCase())
  const guess = links.filter((l) => !l.appProfile)
  return (p.email ? guess.find((l) => sameBrowser(l) && l.email?.toLowerCase() === p.email!.toLowerCase()) : undefined)
    ?? guess.find((l) => sameBrowser(l) && l.label === label)
}
