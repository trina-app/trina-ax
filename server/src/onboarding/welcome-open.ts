// The owner's Welcome steps are still open (docs/decisions/20261205-admin-step-up-mfa.md, review 2 finding 1): their
// setup endpoints (contract stepUp 'setup') answer an owner's or admin's sign-in without a step-up only while this
// holds. Open: the Welcome row exists (made when the team was made, or at the first visit), with no finishedAt and no
// dismissedAt (a ✕, held or not, closes it here: the setup no longer leads anywhere). A team without a row (made before
// the steps existed, or a row that does not read) is not open. A leaf (the settings table only), so http/route.ts reads
// it without loading the Welcome code; WELCOME_KEY must stay onboarding/welcome.ts WELCOME_SETTING (a test checks).
import type { Database } from 'bun:sqlite'

export const WELCOME_KEY = 'onboarding.welcome'

export function welcomeSetupOpen(ctx: { db: Database }): boolean {
  try {
    const r = ctx.db.query('SELECT value FROM settings WHERE key = ?').get(WELCOME_KEY) as { value: string } | null
    if (!r) return false
    const v = JSON.parse(r.value) as Record<string, unknown> | null
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false
    return !v.finishedAt && !v.dismissedAt
  } catch { return false }
}
