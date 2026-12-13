// The frames the team app lets in for the admin step-up's text message (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 6): the hosting service's phone-check page, framed by the team page itself, and Google's reCAPTCHA frames
// that page opens inside itself. The desktop app's subframe guard (desktop/src/main/security.ts guardAppView) asks
// this; the team app's CSP names only the page (server/src/routes/web-static.ts appCsp: the reCAPTCHA frames are the
// page's, under its own CSP). The phone app keeps its own copy of the rule (mobile/src/protocol.ts navigationDecision).
// Subframes only: a top-level navigation to any of these opens outside the app, as before.
import { PHONE_CHECK_ORIGIN } from './service-hosts'

/** where reCAPTCHA's frames live (its anchor and challenge frames) */
export const RECAPTCHA_FRAME_PREFIXES = ['https://www.google.com/recaptcha/', 'https://recaptcha.google.com/recaptcha/', 'https://www.gstatic.com/recaptcha/'] as const
/** the page's path at PHONE_CHECK_ORIGIN (shared/src/cloud-protocol/sms.ts PHONE_CHECK_PAGE_PATH) */
const PAGE_PATH = '/phone-check'

/** an https address (http too for the parent: a team page on this machine or an office address) without credentials */
const parse = (url: string | null | undefined, http = false): URL | null => {
  if (!url) return null
  try { const u = new URL(url); return (u.protocol === 'https:' || (http && u.protocol === 'http:')) && !u.username && !u.password ? u : null } catch { return null }
}
const isRecaptcha = (u: URL) => RECAPTCHA_FRAME_PREFIXES.some((p) => u.href.startsWith(p))
const isPage = (u: URL) => !!PHONE_CHECK_ORIGIN && u.origin === PHONE_CHECK_ORIGIN && u.pathname === PAGE_PATH

/**
 * A subframe at `url`, inside a frame at `parentUrl`, is part of the phone check: the page itself with the team page
 * (one of `teamOrigins`) as its parent, or a reCAPTCHA frame inside the page (or inside another reCAPTCHA frame).
 * Anything else, or no parent to tell by, is not.
 */
export function phoneCheckSubframe(url: string, parentUrl: string | null | undefined, teamOrigins: readonly string[]): boolean {
  const u = parse(url), parent = parse(parentUrl, true)
  if (!u || !parent) return false
  if (isPage(u)) return teamOrigins.includes(parent.origin)
  if (isRecaptcha(u)) return isPage(parent) || isRecaptcha(parent)
  return false
}
