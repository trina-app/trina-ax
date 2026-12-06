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
// (doneShownAt), and never after a ✕, under every other condition of the setup window (the owner, no method, a team
// under 7 days old: one predicate). Writes never get it. A team without a row (made before the steps existed, or a row that does not read) has
// none. A leaf (the settings and users tables only), so http/route.ts reads it without loading the Welcome code;
// WELCOME_KEY must stay onboarding/welcome.ts WELCOME_SETTING (a test checks).
import type { Database } from 'bun:sqlite'

export const WELCOME_KEY = 'onboarding.welcome'
/** how long after the team was made the owner's setup window can last */
export const SETUP_WINDOW_MS = 7 * 24 * 3600_000
/** how long after the Welcome was finished its end screen may still read the setup status without a step-up */
export const DONE_WINDOW_MS = 3600_000

/** both windows are the owner's own (who walks through the Welcome): never an admin's */
export const theOwner = (who: { id: string; role: string } | null | undefined): who is { id: string; role: string } => !!who && who.role === 'owner'

type Ctx = { db: Database; services?: { sessions?: unknown } }
/** the server's clock (the sessions service's, which tests move), else the wall clock */
const nowOf = (ctx: Ctx): number => (ctx.services?.sessions as { now?: () => number } | undefined)?.now?.() ?? Date.now()

/** The Welcome's stored row as an object, else null (none, or one that does not read). */
export function welcomeRow(db: Database): Record<string, unknown> | null {
  try {
    const r = db.query('SELECT value FROM settings WHERE key = ?').get(WELCOME_KEY) as { value: string } | null
    if (!r) return null
    const v = JSON.parse(r.value) as Record<string, unknown> | null
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch { return null }
}

/** What both windows need (one predicate, review of fix/admin-step-up-qa B1): the owner, a Welcome row not dismissed, a
 * team under SETUP_WINDOW_MS old, and an owner with no step-up method yet. The row is returned for the caller's own
 * finished / not finished check. */
function ownerWindowRow(ctx: { db: Database }, who: { id: string; role: string } | null | undefined, now: number): Record<string, unknown> | null {
  if (!theOwner(who)) return null
  try {
    const v = welcomeRow(ctx.db)
    if (!v || v.dismissedAt) return null
    const made = (ctx.db.query("SELECT MIN(created_at) AS at FROM users WHERE guest = 0").get() as { at: string | null }).at
    if (!made || now - Date.parse(made) >= SETUP_WINDOW_MS) return null
    const method = ctx.db.query(`SELECT 1 FROM users u WHERE u.id = ? AND (u.google_mfa_seen_at IS NOT NULL
      OR EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = u.id AND m.enabled_at IS NOT NULL))`).get(who.id)
    return method ? null : v
  } catch { return null }
}

/** The owner's end screen right after finishing the Welcome: the setup reads answer without a step-up (never writes),
 * under every condition of the setup window except "not finished". */
export function welcomeDoneWindowOpen(ctx: Ctx, who: { id: string; role: string } | null | undefined, now = nowOf(ctx)): boolean {
  const v = ownerWindowRow(ctx, who, now)
  if (!v || v.doneShownAt || typeof v.finishedAt !== 'string') return false
  const at = Date.parse(v.finishedAt)
  return Number.isFinite(at) && now >= at && now - at < DONE_WINDOW_MS
}

export function welcomeSetupOpen(ctx: Ctx, who: { id: string; role: string } | null | undefined, now = nowOf(ctx)): boolean {
  const v = ownerWindowRow(ctx, who, now)
  return !!v && !v.finishedAt
}

/** The Welcome's own team group (the group named after the team that its start made), else null: what the setup window
 * may add people to (routes/admin.ts updateGroup) and give the team link (auth/team-links.ts). */
export function welcomeTeamGroupId(db: Database): string | null {
  const g = welcomeRow(db)?.teamGroup as { id?: unknown } | undefined
  return g && typeof g.id === 'string' ? g.id : null
}

/** The skills the Welcome shared (the team link may open one of them) */
export function welcomeSharedSkills(db: Database): string[] {
  const sh = welcomeRow(db)?.shared as { skills?: unknown } | undefined
  return Array.isArray(sh?.skills) ? sh!.skills.map((x) => (x as { path?: unknown })?.path).filter((p): p is string => typeof p === 'string') : []
}

/** When the Welcome started (its row's startedAt), else null */
export function welcomeStartedAt(db: Database): string | null {
  const v = welcomeRow(db)?.startedAt
  return typeof v === 'string' ? v : null
}
