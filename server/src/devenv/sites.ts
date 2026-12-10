// Sites a person allows for the dev environment on srt (docs/DECISIONS.md "Dev environment: sites a person allows").
// The person decides, with no admin step (owner, 2026-11-06): when a command of her chat needs a site that is not
// allowed, the chat asks her (allow once, always allow, don't allow). "Always" goes into her own list here; "once" stays
// with the turn (a foreground command) or with the row (a job or dev server). She can also turn Full internet on for
// herself, after a warning. Both go only into the settings of HER runs (srt/runner.ts settingsFor), never into another
// person's runs.
//
// The team's No network (and the plan's offline) wins over all of it: then no site is asked for and nothing is added
// (srt/config.ts srtSettings). The team server's host names, IP addresses and local names are never allowed
// (userSiteProblem); the private, link-local and metadata ranges stay denied with every list and with Full internet.
import type { Database } from 'bun:sqlite'
import { audit } from '../admin/audit'
import { getSetting, setSetting } from '../admin/settings'
import { policyEpoch, teamAllowsWebAll } from '../tools/web-allow-all'
import { DEV_ENV_DEFAULT_DOMAINS, DEV_ENV_FULL_WARNING_VERSION, DEV_ENV_MAX_USER_SITES, mergeSites, siteCovers, userSiteProblem } from '@mycel/shared'

export interface UserSite { host: string; createdAt: string }

/** the sites this person allowed "always", oldest first */
export function userSites(db: Database, userId: string): UserSite[] {
  return (db.query('SELECT host, created_at FROM dev_env_site_grants WHERE user_id = ? ORDER BY created_at, host').all(userId) as { host: string; created_at: string }[])
    .map((r) => ({ host: r.host, createdAt: r.created_at }))
}

/** Add a site to the person's own list. 'full': the list has DEV_ENV_MAX_USER_SITES sites already. The caller checked
 * the host (userSiteProblem). */
export function grantUserSite(db: Database, userId: string, host: string): 'ok' | 'full' {
  const n = (db.query('SELECT COUNT(*) AS n FROM dev_env_site_grants WHERE user_id = ?').get(userId) as { n: number }).n
  const has = !!db.query('SELECT 1 FROM dev_env_site_grants WHERE user_id = ? AND host = ?').get(userId, host)
  if (!has && n >= DEV_ENV_MAX_USER_SITES) return 'full'
  db.query('INSERT OR IGNORE INTO dev_env_site_grants (user_id, host) VALUES (?, ?)').run(userId, host)
  return 'ok'
}

/** The person's own list of sites is full: a new site cannot be kept for good (the site card then offers no Always and
 * says so: ask registry finding, never a silent "once"). */
export function userSitesFull(db: Database, userId: string): boolean {
  return (db.query('SELECT COUNT(*) AS n FROM dev_env_site_grants WHERE user_id = ?').get(userId) as { n: number }).n >= DEV_ENV_MAX_USER_SITES
}

/** Remove a site from the person's own list; false when it was not there. */
export function removeUserSite(db: Database, userId: string, host: string): boolean {
  return db.query('DELETE FROM dev_env_site_grants WHERE user_id = ? AND host = ?').run(userId, host).changes > 0
}

/** settings key: the team's default for a person who never chose (docs/decisions/20261207-devenv-full-default-new-teams.md).
 * Absent: on (a team set up after that change); migration 481 saved false for every team that existed before it; the
 * admin turning the "allow all sites" policy off saves false too. */
export const FULL_DEFAULT_SETTING = 'devEnv.fullDefault'
const fullDefault = (db: Database) => getSetting<unknown>(db, FULL_DEFAULT_SETTING) !== false

/** Is Full internet on for this person, and does the team allow it now? Read each time, not only when it was turned on
 * (docs/decisions/20261207-devenv-net-one-card.md): the team's "allow all sites" policy (browserAllowAll and
 * webAllowAll, Admin › Team settings, tools/web-allow-all.ts) must be on. A saved choice wins (on: with the current
 * warning and the policy's current epoch, so a row written under an older policy never counts; off: off). No saved
 * choice: the team's default (FULL_DEFAULT_SETTING). */
export function fullInternet(db: Database, userId: string): boolean {
  if (!teamAllowsWebAll(db)) return false
  const r = db.query('SELECT full_internet, full_warning, epoch FROM dev_env_user_net WHERE user_id = ?').get(userId) as { full_internet: number; full_warning: number; epoch: number } | null
  if (!r) return fullDefault(db)
  return r.full_internet === 1 && r.full_warning === DEV_ENV_FULL_WARNING_VERSION && r.epoch === policyEpoch(db)
}

/** May this person turn Full internet on now? 'team_off': the team's policy is off. */
export const fullAllowedByTeam = (db: Database) => teamAllowsWebAll(db)

/** Turn the person's switch on or off. On only while the team allows it (read in the same transaction as the write,
 * with the epoch); returns the switch as it works afterwards. */
export function setFullInternet(db: Database, userId: string, on: boolean): boolean {
  return db.transaction(() => {
    if (on && !teamAllowsWebAll(db)) return fullInternet(db, userId)
    db.query(`INSERT INTO dev_env_user_net (user_id, full_internet, full_warning, epoch, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET full_internet = excluded.full_internet, full_warning = CASE WHEN excluded.full_internet = 1 THEN excluded.full_warning ELSE full_warning END,
      epoch = CASE WHEN excluded.full_internet = 1 THEN excluded.epoch ELSE epoch END, updated_at = excluded.updated_at`)
      .run(userId, on ? 1 : 0, on ? DEV_ENV_FULL_WARNING_VERSION : 0, policyEpoch(db), new Date().toISOString())
    return fullInternet(db, userId)
  })()
}

/** The team turned its "allow all sites" policy off (routes/admin.ts, with tools/web-allow-all.ts teamPolicyOff, in
 * the same transaction): every person's Full internet goes off, each audited. Returns the people it was on for. */
export function devEnvFullPolicyOff(db: Database, actor: string): string[] {
  const rows = db.query('SELECT user_id FROM dev_env_user_net WHERE full_internet = 1').all() as { user_id: string }[]
  const on = rows.map((r) => r.user_id).filter((u) => fullInternet(db, u))
  db.query('UPDATE dev_env_user_net SET full_internet = 0, updated_at = ? WHERE full_internet = 1').run(new Date().toISOString())
  // the team's default goes off with it: turning the policy on again later switches on nobody who never chose
  if (fullDefault(db)) audit(db, { actor, action: 'dev_env.full_off', target: null, detail: { via: 'policy', teamDefault: true } })
  setSetting(db, FULL_DEFAULT_SETTING, false)
  for (const u of on) audit(db, { actor, action: 'dev_env.full_off', target: u, detail: { via: 'policy' } })
  return on
}

/** The person's network part of a run: her own sites (checked again now: a site that became a team host name is left
 * out, not an error) and her Full switch. */
export interface PersonNet { sites: string[]; full: boolean }
export function personNet(db: Database, userId: string, teamHosts: readonly string[]): PersonNet {
  return { sites: userSites(db, userId).map((s) => s.host).filter((h) => !userSiteProblem(h, teamHosts)), full: fullInternet(db, userId) }
}

/** The once-allowed sites of a row (comma list), checked again. */
export const parseOnce = (v: string, teamHosts: readonly string[]) => v.split(',').map((h) => h.trim()).filter((h) => h && !userSiteProblem(h, teamHosts))
export const formatOnce = (hosts: Iterable<string>) => [...new Set(hosts)].join(',').slice(0, 4000)

/** Is this host allowed for a run now (any list, or Full internet)? */
export function siteAllowed(host: string, o: { teamSites: readonly string[]; person: PersonNet; once: Iterable<string> }): boolean {
  if (o.person.full) return true
  return mergeSites(DEV_ENV_DEFAULT_DOMAINS, o.teamSites, o.person.sites, [...o.once]).some((p) => siteCovers(p, host))
}

/** What a running job or dev server started with, for the tracker: the team's sites, the person's sites and Full. */
export interface NetSnapshot { full: boolean; sites: string[] }
export const netSnapshot = (teamSites: readonly string[], p: PersonNet): NetSnapshot => ({ full: p.full, sites: mergeSites(teamSites, p.sites) })
export function parseSnapshot(v: string): NetSnapshot | null {
  if (!v) return null
  try { const j = JSON.parse(v) as NetSnapshot; return typeof j.full === 'boolean' && Array.isArray(j.sites) ? j : null } catch { return null }
}

/** Did the network of a run get narrower since it started (a site removed, Full internet turned off)? A new site does
 * not count: the run does not need it, and stopping it would punish the person for saying yes. */
export function netNarrowed(started: NetSnapshot, now: NetSnapshot): boolean {
  if (started.full && !now.full) return true
  if (now.full) return false
  const have = new Set(now.sites)
  return started.sites.some((s) => !have.has(s))
}
