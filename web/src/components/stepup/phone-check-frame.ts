// The team page's side of the phone-check frame messages (web/src/components/stepup/Sms.tsx PhoneCheck), without React,
// so tests/unit/a-admin-step-up-sms.test.ts can drive it.
import { parsePhoneCheckMessage, PHONE_CHECK_MESSAGE, type PhoneCheckCloseReason } from '@mycel/shared/cloud-protocol/sms'

/** What one window message means for the check in the frame `frame` (at `origin`): only a message from that very
 * window, at that origin, about this check counts; anything else (another window or frame, another origin, another
 * check's nonce, not a phone-check message) is null. */
export type PhoneCheckAction = { do: 'ticket' } | { do: 'height'; px: number } | { do: 'done' } | { do: 'closed'; reason: PhoneCheckCloseReason; retryAfterSec?: number }
export function phoneCheckAction(e: { source: unknown; origin: string; data: unknown }, frame: unknown, origin: string, nonce: string): PhoneCheckAction | null {
  if (!frame || e.source !== frame || e.origin !== origin) return null
  const m = parsePhoneCheckMessage(e.data)
  if (!m) return null
  if (m.event === 'ready') return { do: 'ticket' }
  if (m.event === 'height') return { do: 'height', px: Math.min(900, Math.max(160, m.px)) }
  if (m.event === 'done') return m.nonce === nonce ? { do: 'done' } : null
  if (m.event === 'closed') return m.nonce === null || m.nonce === nonce ? { do: 'closed', reason: m.reason, ...(m.retryAfterSec ? { retryAfterSec: m.retryAfterSec } : {}) } : null
  return null
}

/** The ticket, to the frame's window only and only at the page's origin (a frame that navigated elsewhere gets nothing). */
export function sendTicket(win: Pick<Window, 'postMessage'>, origin: string, ticket: string): void {
  win.postMessage({ type: PHONE_CHECK_MESSAGE, v: 1, event: 'ticket', ticket }, origin)
}

/** The window `message` listener of one check: `ticket` on ready, `height`, and then `done` or `closed` once. The first
 * `done` or `closed` ends the check and later ones are ignored: a newer page follows a close reason an older team page
 * does not know (`bot_check`) with `closed` `failed`, and this page acts on the first one it can read. */
export function phoneCheckListener(o: {
  frame: () => (Pick<Window, 'postMessage'> | null | undefined)
  origin: string
  nonce: string
  ticket: (win: Pick<Window, 'postMessage'>) => void
  height: (px: number) => void
  done: () => void
  /** `retryAfterSec`: with `rate_limited`, when the limit lifts (a newer page) */
  closed: (reason: PhoneCheckCloseReason, retryAfterSec?: number) => void
}): (e: { source: unknown; origin: string; data: unknown }) => void {
  let finished = false
  return (e) => {
    const win = o.frame()
    const act = phoneCheckAction(e, win, o.origin, o.nonce)
    if (!act || !win) return
    if (act.do === 'ticket') o.ticket(win)
    else if (act.do === 'height') o.height(act.px)
    else if (finished) return
    else if (act.do === 'done') { finished = true; o.done() }
    else { finished = true; o.closed(act.reason, act.retryAfterSec) }
  }
}
