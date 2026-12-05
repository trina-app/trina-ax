// The owner's Welcome setup window (docs/decisions/20261205-admin-step-up-mfa.md, review of #1094 finding 2): the Welcome's
// setup endpoints (contract stepUp 'setup') answer the OWNER's sign-in without a step-up only while all of these hold:
//  - the Welcome row exists (made with the team, or at the first visit) with no finishedAt and no dismissedAt (a ✕, held
//    or not, closes it);
//  - the team is less than SETUP_WINDOW_MS old (the first owner account's creation);
//  - the owner has no step-up method yet (an authenticator, or Google that vouched for its 2-Step Verification): once
//    they have one, they use it like anyone else.
// Admins never get the window. A team without a row (made before the steps existed, or a row that does not read) has
// none. A leaf (the settings and users tables only), so http/route.ts reads it without loading the Welcome code;
// WELCOME_KEY must stay onboarding/welcome.ts WELCOME_SETTING (a test checks).
import type { Database } from 'bun:sqlite'

export const WELCOME_KEY = 'onboarding.welcome'
/** how long after the team was made the owner's setup window can last */
export const SETUP_WINDOW_MS = 7 * 24 * 3600_000

export function welcomeSetupOpen(ctx: { db: Database }, who: { id: string; role: string } | null | undefined, now = Date.now()): boolean {
  if (!who || who.role !== 'owner') return false
  try {
    const r = ctx.db.query('SELECT value FROM settings WHERE key = ?').get(WELCOME_KEY) as { value: string } | null
    if (!r) return false
    const v = JSON.parse(r.value) as Record<string, unknown> | null
    if (!v || typeof v !== 'object' || Array.isArray(v) || v.finishedAt || v.dismissedAt) return false
    const made = (ctx.db.query("SELECT MIN(created_at) AS at FROM users WHERE guest = 0").get() as { at: string | null }).at
    if (!made || now - Date.parse(made) >= SETUP_WINDOW_MS) return false
    const method = ctx.db.query(`SELECT 1 FROM users u WHERE u.id = ? AND (u.google_mfa_seen_at IS NOT NULL
      OR EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = u.id AND m.enabled_at IS NOT NULL))`).get(who.id)
    return !method
  } catch { return false }
}
