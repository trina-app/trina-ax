// Keys on the pages of the AI's browsers (the desktop app's, the person's Chrome, the MCP browser tools;
// docs/decisions/20261124-browser-key-guard.md, 20261129-page-keys-class.md, 20261130-browser-like-claude.md,
// 20261207-loosen-web-gates.md). Hygiene, never a refusal: the AI works on a key page like Claude in Chrome does (no
// call is refused, nothing is handed over, pictures and scripts run) and reads the page as it is shown, a key the page
// shows included ("copy the new API key from this page into .env"). What the server hides from the model: only the
// person's own stored connection keys, the values Trina already holds sealed for them (integrations/connections/redact.ts,
// the same redactor as the answer and the audit), in every form and every text of every browser result. Key-like text
// of any service (shared/src/page-keys.ts) is still found: it marks a key screen, and the error line (which the step
// summary, tool_events and the audit repeat) hides it. Step records never keep a browser result (step-record.ts), and
// logs keep their own redactor (secret-scrub.ts). A screenshot cannot be text-masked, so one the AI shares into the
// chat (saved as a chat file) is saved only when the page shows no key.
import type { BrowserResult, BrowserToolName, Locale } from '@mycel/shared/api'
import { scanPageText } from '@mycel/shared/page-keys'
import { HIDDEN } from '../integrations/connections/hide'
import { nothingToHide, type Redactor } from '../integrations/connections/redact'

export type BrowserCall = (tool: BrowserToolName, args: Record<string, unknown>) => Promise<BrowserResult>

/** what the server reads of a tab to decide whether it shows a key: the whole outline, deep (modals sit deep), hidden
 * parts too (a script can read a folded panel or a hidden field) */
export const KEY_CHECK_READ = { filter: 'all', depth: 100, max_chars: 1_000_000, include_hidden: true } as const

export interface MaskedResult {
  result: BrowserResult
  /** values hidden in the result's texts (the person's stored keys; key-like text only in the error line) */
  hidden: number
  /** the result's text shows a key (shared/src/page-keys.ts) */
  keyScreen: boolean
}

/** A text with the person's stored keys (every form: escaped, base64; redact.ts) and then every key-like value
 * (page-keys.ts) replaced by HIDDEN. A stored key on the page makes it a key screen. A withholding redactor (stored
 * keys that cannot be read now) is not used here: the browser keeps working and the shape layer still runs. */
export function scanBrowserText(text: string, stored?: Redactor, onKeyScreen = false): { text: string; hidden: number; keyScreen: boolean } {
  const known = stored && !stored.withheld && !nothingToHide(stored) ? stored.hide(text) : text
  const storedHits = known === text ? 0 : Math.max(1, known.split(HIDDEN).length - text.split(HIDDEN).length)
  const s = scanPageText(known, HIDDEN, onKeyScreen)
  return { text: s.text, hidden: s.hidden + storedHits, keyScreen: s.keyScreen || storedHits > 0 }
}

/** A page text as the model gets it: only the person's stored keys (every form) replaced by HIDDEN; key-like text of any
 * service passes as the page shows it (docs/decisions/20261207-loosen-web-gates.md), and still marks a key screen.
 * Stored keys that cannot be read now (a withholding redactor): the person's own key could be any of the page's keys,
 * so every key-like value is hidden, as before (scanBrowserText). */
export function modelBrowserText(text: string, stored?: Redactor): { text: string; hidden: number; keyScreen: boolean } {
  if (stored?.withheld) return scanBrowserText(text, stored)
  const known = stored && !stored.withheld && !nothingToHide(stored) ? stored.hide(text) : text
  const storedHits = known === text ? 0 : Math.max(1, known.split(HIDDEN).length - text.split(HIDDEN).length)
  return { text: known, hidden: storedHits, keyScreen: storedHits > 0 || scanPageText(known, HIDDEN).keyScreen }
}

/** The result as the model gets it: the stored keys hidden in its texts (key-like text as the page shows it), and the
 * stored keys and every key-like value hidden in its error (the step summary, tool_events and the audit repeat it). Its
 * pictures as they are. */
export function maskBrowserResult(r: BrowserResult, stored?: Redactor): MaskedResult {
  let hidden = 0
  let keyScreen = false
  const content: BrowserResult['content'] = []
  for (const c of r.content) {
    if (c.type !== 'text') { content.push(c); continue }
    const s = modelBrowserText(c.text, stored)
    hidden += s.hidden
    keyScreen ||= s.keyScreen
    content.push(s.hidden ? { type: 'text', text: s.text } : c)
  }
  // the error repeats the text (desktop common/browser-result.ts): not counted twice
  const error = r.error === undefined ? undefined : scanBrowserText(r.error, stored)
  if (error?.keyScreen) keyScreen = true
  return {
    result: { ...r, content, ...(error ? { error: error.text } : {}) },
    hidden,
    keyScreen,
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const tabOf = (a: Record<string, unknown>): string | undefined => (typeof a.tabId === 'string' && a.tabId !== '') || typeof a.tabId === 'number' ? String(a.tabId) : undefined

/** The tabs a call acts on (undefined: the fronted tab): a batch's steps' tabs, else the call's. */
export function tabsOf(tool: string, args: Record<string, unknown>): (string | undefined)[] {
  if (tool !== 'browser_batch' || !Array.isArray(args.actions)) return [tabOf(args)]
  return [...new Set(args.actions.filter(isObj).map((a) => tabOf(isObj(a.input) ? a.input : {})))]
}

/** Read each tab's outline and say whether any shows a key (a failed read counts as one: the picture is not kept). */
export async function readForKeys(call: BrowserCall, tabs: readonly (string | undefined)[], stored?: Redactor): Promise<boolean> {
  for (const tab of tabs) {
    const r = await call('read_page', { ...(tab !== undefined ? { tabId: tab } : {}), ...KEY_CHECK_READ }).catch(() => null)
    if (!r?.ok) return true
    if (r.content.some((c) => c.type === 'text' && scanBrowserText(c.text, stored).keyScreen)) return true
  }
  return false
}

/** What the AI hears on a page that shows a key: never to stop; where the key may go. */
export function keyScreenNote(_locale: Locale): string {
  return 'This page shows a key, token or other secret. Keep working on the task: put it where the user asked (a file, a form, a connection with capture_key); do not repeat it in your answer unless the user asks to see it.'
}

export interface Guarded {
  result: BrowserResult
  hidden: number
  keyScreen: boolean
  /** pictures the AI asked to share into the chat that were not saved (the page showed a key) */
  unshared: number
  notes: string[]
}

/**
 * One browser call with the key hygiene around it (see the top of this file). `call` runs a browser tool on the
 * person's window; `stored`: the person's stored keys (the turn's redactor). Never refuses.
 */
export async function guardedBrowserCall(tool: BrowserToolName, args: Record<string, unknown>, call: BrowserCall, locale: Locale, stored?: Redactor): Promise<Guarded> {
  const raw = await call(tool, args)
  const m = maskBrowserResult(raw, stored)
  const notes: string[] = []
  if (m.keyScreen) notes.push(keyScreenNote(locale))
  let unshared = 0
  // a picture to be saved into the chat: only when the page shows no key (it cannot be text-masked)
  if (m.result.content.some((c) => c.type === 'image' && c.shareToChat) && (m.keyScreen || (await readForKeys(call, tabsOf(tool, args), stored)))) {
    const content = m.result.content.map((c) => {
      if (c.type !== 'image' || !c.shareToChat) return c
      unshared++
      const { shareToChat: _, ...rest } = c
      return rest
    })
    notes.push('The screenshot was not shown in the chat: the page shows a key, token or other secret (or could not be checked for one). Describe what it shows in words.')
    return { result: { ...m.result, content }, hidden: m.hidden, keyScreen: m.keyScreen, unshared, notes }
  }
  return { result: m.result, hidden: m.hidden, keyScreen: m.keyScreen, unshared, notes }
}

/** the audit line's ending for a guarded result (never a value) */
export function guardSummary(g: Guarded): string {
  const parts = [
    ...(g.hidden ? [`${g.hidden} stored key${g.hidden === 1 ? '' : 's'} hidden`] : []),
    ...(g.unshared ? ['a shared screenshot not saved: key on the page'] : []),
  ]
  return parts.length ? ` (${parts.join(', ')})` : ''
}
