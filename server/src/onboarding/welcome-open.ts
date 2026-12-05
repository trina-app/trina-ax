// The owner's Welcome setup window (docs/decisions/20261205-admin-step-up-mfa.md, review of #1094 finding 2): the Welcome's
// setup endpoints (contract stepUp 'setup') answer the OWNER's sign-in without a step-up only while all of these hold:
//  - the Welcome row exists (made with the team, or at the first visit) with no finishedAt and no dismissedAt (a ✕, held
//    or not, closes it);
//  - the team is less than SETUP_WINDOW_MS old (the first owner account's creation);
//  - the owner has no step-up method yet (an authenticator, or Google that vouched for its 2-Step Verification): once
//    they have one, they use it like anyone else.
// Admins never get the window.
//
// The done window (QA 2026-12-05): right after the Welcome is finished its end screen ("준비 끝났어요") reads the same
// status (the team link, the team's connections, the settings) to say what the setup did. Those READS (GET 'setup'
// endpoints, http/route.ts) answer the owner for DONE_WINDOW_MS after finishedAt, until the end screen was marked seen
// (doneShownAt), and never after a ✕. Writes never get it. A team without a row (made before the steps existed, or a row that does not read) has
// none. A leaf (the settings and users tables only), so http/route.ts reads it without loading the Welcome code;
// WELCOME_KEY must stay onboarding/welcome.ts WELCOME_SETTING (a test checks).
import type { Database } from 'bun:sqlite'

export const WELCOME_KEY = 'onboarding.welcome'
/** how long after the team was made the owner's setup window can last */
export const SETUP_WINDOW_MS = 7 * 24 * 3600_000
/** how long after the Welcome was finished its end screen may still read the setup status without a step-up */
export const DONE_WINDOW_MS = 3600_000

/** both windows are the owner's own (who walks through the Welcome): never an admin's */
const theOwner = (who: { id: string; role: string } | null | undefined): who is { id: string; role: string } => !!who && who.role === 'owner'

function welcomeRow(db: Database): Record<string, unknown> | null {
  const r = db.query('SELECT value FROM settings WHERE key = ?').get(WELCOME_KEY) as { value: string } | null
  if (!r) return null
  const v = JSON.parse(r.value) as Record<string, unknown> | null
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null
}

/** The owner's end screen right after finishing the Welcome: the setup reads answer without a step-up (never writes). */
export function welcomeDoneWindowOpen(ctx: { db: Database }, who: { id: string; role: string } | null | undefined, now = Date.now()): boolean {
  if (!theOwner(who)) return false
  try {
    const v = welcomeRow(ctx.db)
    if (!v || v.dismissedAt || v.doneShownAt || typeof v.finishedAt !== 'string') return false
    const at = Date.parse(v.finishedAt)
    return Number.isFinite(at) && now >= at && now - at < DONE_WINDOW_MS
  } catch { return false }
}

export function welcomeSetupOpen(ctx: { db: Database }, who: { id: string; role: string } | null | undefined, now = Date.now()): boolean {
  if (!theOwner(who)) return false
  try {
    const v = welcomeRow(ctx.db)
    if (!v || v.finishedAt || v.dismissedAt) return false
    const made = (ctx.db.query("SELECT MIN(created_at) AS at FROM users WHERE guest = 0").get() as { at: string | null }).at
    if (!made || now - Date.parse(made) >= SETUP_WINDOW_MS) return false
    const method = ctx.db.query(`SELECT 1 FROM users u WHERE u.id = ? AND (u.google_mfa_seen_at IS NOT NULL
      OR EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = u.id AND m.enabled_at IS NOT NULL))`).get(who.id)
    return !method
  } catch { return false }
}
