// The audit log's rows for what the AI did on a person's computer besides its terminal (chat/terminal-tools.ts
// `ai.terminal`): its browser tools (the desktop app's browser and the person's own Chrome profiles) and its calls to an
// app on the computer (local-app connections, integrations/connections/local.ts). Admins read them in Admin › Audit
// (listAudit, source admin), one row per call, in the shape of the terminal's: the person (actor), the chat (target),
// the tool, what it acted on and the result. Never the page, a screenshot, typed text, a form value, a script or the
// app's answer; an address as a step shows it (host and path, no query or id-like part) with the person's stored keys
// and typed secrets hidden.
import type { Database } from 'bun:sqlite'
import { stepUrl } from '@mycel/shared'
import { audit } from '../admin/audit'
import { browserUrl } from '../realtime/private-net'

export const BROWSER_AUDIT_ACTION = 'ai.browser'
export const LOCAL_APP_AUDIT_ACTION = 'ai.local_app'

/** What a call ended in: done; failed (the browser or the app said so); not run (a server rule, a card the person
 * declined, a site nobody allowed); stopped (the person pressed Stop in their browser). */
export type AiActionResult = 'ok' | 'error' | 'not_run' | 'stopped'

/** the most addresses one row keeps (a batch may open several) */
const URLS_MAX = 10
/** the longest address kept */
const URL_MAX = 300

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** An address as the row keeps it: as a step shows it (shared stepUrl: host and path, no scheme, user, query, fragment
 * or id-like segment), then the person's own secrets hidden. null: not an address a step shows (data:, file:, …). */
export function auditUrl(raw: string, redact: (s: string) => string): string | null {
  // an address without a scheme ("bank.example.com/transfer") opens as https, as the browser tools read it
  // (realtime/private-net.ts browserUrl); stepUrl needs the scheme
  const b = browserUrl(raw)
  const u = stepUrl(b.ok && b.href ? b.href : raw, URL_MAX)
  return u ? redact(u).slice(0, URL_MAX) : null
}

/** A tool call's own result as one of the four, from what it gives back (its summary is the tool_events line). */
export function resultOf(r: { isError?: boolean; summary?: string } | null): AiActionResult {
  if (!r) return 'error'
  if (!r.isError) return 'ok'
  const s = r.summary ?? ''
  if (/pressed Stop in their browser/.test(s)) return 'stopped'
  // "-> error: …" / "-> error answer": it ran and failed; anything else after the arrow is a refusal before it ran
  return /->\s*error\b/.test(s) || !/->/.test(s) ? 'error' : 'not_run'
}

/** Why a call did not run, as its summary says it after the arrow (already free of the person's stored keys), cut. */
export function reasonOf(summary: string | undefined, redact: (s: string) => string): string | undefined {
  const m = summary ? /->\s*(.+)$/s.exec(summary) : null
  if (!m) return undefined
  // an address it names (a site not allowed) as a step shows it: its query may carry what a form would send
  const said = m[1]!.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'()]+/gi, (u) => stepUrl(u, 120) ?? '…')
  return redact(said.replace(/\s+/g, ' ').trim()).slice(0, 200)
}

const urlArgs = (tool: string, args: Record<string, unknown>): string[] => {
  const out: string[] = []
  if (typeof args.url === 'string' && !(tool === 'navigate' && (args.url === 'back' || args.url === 'forward'))) out.push(args.url)
  if (tool === 'browser_batch' && Array.isArray(args.actions)) for (const a of args.actions) if (isObj(a) && typeof a.name === 'string' && isObj(a.input)) out.push(...urlArgs(a.name, a.input))
  return out
}

/** The steps a call names, by name only: computer's action ("left_click", "type"), navigate's back/forward, a batch's
 * steps in order. Never the text typed or a field's value. */
function actionsOf(tool: string, args: Record<string, unknown>): string[] {
  const word = (v: unknown) => (typeof v === 'string' && /^[a-z_]{1,40}$/.test(v) ? v : null)
  if (tool === 'computer') { const a = word(args.action); return a ? [a] : [] }
  if (tool === 'navigate' && (args.url === 'back' || args.url === 'forward')) return [args.url]
  if (tool === 'browser_batch' && Array.isArray(args.actions)) {
    return args.actions.filter(isObj).slice(0, 30).map((a) => {
      const n = word(a.name) ?? '?'
      const sub = n === 'computer' && isObj(a.input) ? word(a.input.action) : null
      return sub ? `${n}:${sub}` : n
    })
  }
  return []
}

interface Who { db: Database; userId: string; chatId: string; turnId: string; redact: (s: string) => string }

function write(w: Who, action: string, detail: Record<string, unknown>) {
  try {
    audit(w.db, { actor: w.userId, action, target: w.chatId, detail: { chatId: w.chatId, turnId: w.turnId, ...Object.fromEntries(Object.entries(detail).filter(([, v]) => v !== undefined)) } })
  } catch {
    /* the audit write must not break the answer (a read-only database during a backup) */
  }
}

/** One row per AI browser tool call (`ai.browser`). `where`: the desktop app's own browser, or the person's Chrome
 * profile by its label. */
export function auditBrowser(w: Who, e: { tool: string; args: unknown; result: AiActionResult; where?: { app: true } | { profile: string }; summary?: string }) {
  const args = isObj(e.args) ? e.args : {}
  const urls = [...new Set(urlArgs(e.tool, args).map((u) => auditUrl(u, w.redact)).filter((u): u is string => !!u))].slice(0, URLS_MAX)
  const actions = actionsOf(e.tool, args)
  write(w, BROWSER_AUDIT_ACTION, {
    tool: e.tool,
    result: e.result,
    ...(urls.length === 1 ? { url: urls[0] } : urls.length ? { urls } : {}),
    ...(actions.length ? { actions } : {}),
    ...(e.where && 'app' in e.where ? { browser: 'app' } : e.where ? { browser: 'chrome', profile: w.redact(e.where.profile).slice(0, 80) } : {}),
    ...(e.result === 'not_run' ? { reason: reasonOf(e.summary, w.redact) } : {}),
  })
}

/** One row per AI call to an app on the person's computer (`ai.local_app`): the app's name, the tool, an address the
 * call names (an app that drives a browser), the result. Never its other arguments or its answer. */
export function auditLocalApp(w: Who, e: { app: string; connectionId?: string; tool: string; args: unknown; result: AiActionResult; summary?: string }) {
  const args = isObj(e.args) ? e.args : {}
  const url = typeof args.url === 'string' ? auditUrl(args.url, w.redact) : null
  write(w, LOCAL_APP_AUDIT_ACTION, {
    app: w.redact(e.app).slice(0, 100),
    ...(e.connectionId ? { connectionId: e.connectionId } : {}),
    tool: e.tool.slice(0, 100),
    result: e.result,
    ...(url ? { url } : {}),
    ...(e.result === 'not_run' ? { reason: reasonOf(e.summary, w.redact) } : {}),
  })
}
