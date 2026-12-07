// The AI gives up on a page that does not open (owner's report 2026-12-07, docs/decisions/20261207-app-browser-open-timeout.md):
// in one answer, a page (its host) whose open failed OPEN_FAILS_MAX times is not opened again: the result of the last
// failure says to stop and tell the user, and a further open of it is refused without running. Browser steps that keep
// failing one after another get the same kind of note. Every browser call pauses the stall guard and each failure is a
// sign of life, so nothing else ends an answer that keeps retrying a page that never opens. Same in the desktop app's
// browser and in the person's Chrome.
import { urlsOf } from '../realtime/browser-tools'

/** failed opens of one page in one answer before it is given up */
export const OPEN_FAILS_MAX = 2
/** failed browser calls in a row (any tool) before the AI is told to stop */
export const FAILS_IN_A_ROW_MAX = 4
/** the tools whose failure is a page that did not open */
const OPENS = new Set(['navigate', 'preview_start'])

/** the host an address opens, lower case, without www. ('' when it is not an address) */
export function openHost(url: string): string {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`)
    return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase().replace(/^www\./, '') : ''
  } catch { return '' }
}

export const GIVE_UP_NOTE = (host: string, n: number) => `This page (${host}) has now failed to open ${n} times in this answer. Do not try to open it again in this answer (another try is refused): stop using the browser for it and tell the user in plain words what failed (the error above) and what they can do: open the page themselves in their own browser and tell you when it is open, or try again later.`
export const GIVE_UP_REFUSAL = (host: string, n: number) => `Not run: ${host} already failed to open ${n} times in this answer, so it is not tried again. Stop now and tell the user what failed and what they can do (open the page themselves in their own browser, or try again later). Do not try other ways to open it.`
export const IN_A_ROW_NOTE = (n: number) => `${n} browser steps in a row have failed. Stop trying: tell the user what you were doing, what failed, and what they can do themselves.`

/** One answer's record of browser failures (TurnExec.browserGiveUp). */
export class BrowserGiveUp {
  private opens = new Map<string, number>()
  private inARow = 0

  /** the refusal for a call that would open a page given up in this answer, else null */
  refusal(tool: string, args: Record<string, unknown>): string | null {
    for (const url of urlsOf(tool, args)) {
      const host = openHost(url)
      const n = host ? this.opens.get(host) ?? 0 : 0
      if (n >= OPEN_FAILS_MAX) return GIVE_UP_REFUSAL(host, n)
    }
    return null
  }

  /** A call's end: `ok` it worked; `stopped` the person stopped it; `error` and `text` what came back. Only a page
   * that did not load counts against its host (no answer in time, a network or server error), never a refusal, a
   * declined card, a blocked address or a mistyped name. A navigate inside browser_batch counts the same way. Returns a
   * note for the AI, or null. */
  after(tool: string, args: Record<string, unknown>, r: { ok: boolean; stopped?: boolean; error?: string; text?: string }): string | null {
    if (r.ok) { this.inARow = 0; return null }
    if (r.stopped) return null
    this.inARow++
    const host = failedOpenHost(tool, args, `${r.error ?? ''}\n${r.text ?? ''}`)
    if (host) {
      const n = (this.opens.get(host) ?? 0) + 1
      this.opens.set(host, n)
      if (n >= OPEN_FAILS_MAX) return GIVE_UP_NOTE(host, n)
    }
    return this.inARow >= FAILS_IN_A_ROW_MAX ? IN_A_ROW_NOTE(this.inARow) : null
  }
}

/** Chromium errors that say nothing about the site answering: a mistyped or unknown name, a bad address, a block */
const NOT_THE_SITE = /ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_INVALID_URL|ERR_UNKNOWN_URL_SCHEME|ERR_BLOCKED_BY_[A-Z_]+|ERR_DISALLOWED_URL_SCHEME/

/** the words of a page that did not load: the app's own wait ran out (pane.ts load), the server's wait for the browser
 * ran out (browser-relay.ts relayTimeoutError), or a load error from the network or the site (app and extension:
 * "Could not load <url>: ERR_…") */
export function isLoadFailure(words: string): boolean {
  if (/The page did not open: /.test(words)) return true
  if (/browser tool (navigate|preview_start|browser_batch) timed out/.test(words)) return true
  const m = /Could not load \S+: (\S+)/.exec(words)
  return !!m && !NOT_THE_SITE.test(m[1]!)
}

/** the host of the page a failed call could not load, or null (not an open, or not a load failure) */
function failedOpenHost(tool: string, args: Record<string, unknown>, words: string): string | null {
  if (!isLoadFailure(words)) return null
  if (OPENS.has(tool)) return urlsOf(tool, args).map(openHost).find(Boolean) ?? null
  if (tool !== 'browser_batch' || !Array.isArray(args.actions)) return null
  // the batch stopped at its failed action ("[2/3] navigate failed:"): that action's address
  const at = /\[(\d+)\/\d+\] (navigate|preview_start) failed:/.exec(words)
  const a = at ? (args.actions as { name?: unknown; input?: Record<string, unknown> }[])[Number(at[1]) - 1] : undefined
  if (!a || typeof a.name !== 'string' || !OPENS.has(a.name) || !a.input) return null
  return urlsOf(a.name, a.input).map(openHost).find(Boolean) ?? null
}
