// The Chromes people link to this team (docs/decisions/20261128-trina-in-chrome.md): one-time codes the signed-in
// team page makes for the extension that opened it, and the link each code turns into. Only hashes are kept: a code's
// and a token's sha256, and the challenge the extension made (the sha256 of a secret only it holds, PKCE: a copied
// code is useless without that secret). A person links many browser profiles (one per extension install), each with
// its own name and site rules. Pure database code; the routes are routes/chrome.ts, the live connections chrome/links.ts.
import type { Database } from 'bun:sqlite'
import crypto from 'node:crypto'
import { CHROME_CODE_TTL_MS, CHROME_LINK_IDLE_DAYS, CHROME_LINKS_MAX } from '@mycel/shared/api'
import { cutLabel } from '@mycel/shared/chrome-native'
import { newId } from '../db'

const sha256hex = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
/** the challenge a verifier answers: base64url of its sha256 (the extension computes the same) */
export const challengeOf = (verifier: string) => crypto.createHash('sha256').update(verifier).digest('base64url')
export const newSecret = () => crypto.randomBytes(32).toString('base64url')
const iso = (ms: number) => new Date(ms).toISOString()

/** `app_profile`: the computer's profile the desktop app linked (ChromeAppProfile), null for a link from the extension's
 * own icon that no desktop app placed. `profile_tag`: the tag the team's Connect page keeps in that browser profile's own
 * storage (ChromeProfileTag), null for a link the desktop app made. */
export interface LinkRow { id: string; user_id: string; label: string; version: string | null; only_listed: number; all_sites: number; history_off: number; created_at: string; last_seen_at: string | null; email: string | null; browser: string | null; app_profile: string | null; profile_tag?: string | null }
const COLS = 'id, user_id, label, version, only_listed, all_sites, history_off, created_at, last_seen_at, email, browser, app_profile, profile_tag'

/** live codes a person holds at once: the desktop app links several profiles one after the other ("모두 연결") */
export const LIVE_CODES_MAX = 5

/** A new code for this person's extension. Each is bound to its own challenge; past LIVE_CODES_MAX the oldest goes.
 * `appProfile`: the profile of the computer the desktop app opened for it (kept on the link it becomes). `profileTag`:
 * the browser profile's own tag, from the team's Connect page in that profile (never from the desktop app's page). */
/** `mfaAt`: when the sign-in that asks for the code entered its second factor (sessions.mfa_at; migration 476_b) */
export function mintCode(db: Database, userId: string, challenge: string, now = Date.now(), appProfile: string | null = null, profileTag: string | null = null, mfaAt: string | null = null): { code: string; expiresAt: string } {
  const code = newSecret()
  const expiresAt = iso(now + CHROME_CODE_TTL_MS)
  db.transaction(() => {
    db.query('DELETE FROM chrome_pair_codes WHERE user_id = ? AND (expires_at <= ? OR challenge = ?)').run(userId, iso(now), challenge)
    db.query(`DELETE FROM chrome_pair_codes WHERE id IN (SELECT id FROM chrome_pair_codes WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ${LIVE_CODES_MAX - 1})`).run(userId)
    db.query('INSERT INTO chrome_pair_codes (id, user_id, code_hash, challenge, created_at, expires_at, app_profile, profile_tag, mfa_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(newId(), userId, sha256hex(code), challenge, iso(now), expiresAt, appProfile, profileTag, mfaAt)
  }).immediate()
  return { code, expiresAt }
}

/** The browser of a profile the desktop app named ("chrome", "edge", "brave" in its key), as the link's browser name:
 * "Edge on Mac". The extension's own guess ("Chrome on Mac" from its user agent) keeps its system part; the app's key
 * knows the browser for sure (QA run 3, A-07: an Edge profile read "Chrome"). */
export function browserOfKey(appProfile: string | null, guessed: string | null | undefined): string | null {
  const b = appProfile ? /^[0-9a-f]{32}:(chrome|edge|brave)\//.exec(appProfile)?.[1] as keyof typeof NAMES | undefined : undefined
  if (!b) return guessed ?? null
  const on = guessed ? / on (Mac|Windows|Linux)$/.exec(guessed)?.[0] ?? '' : ''
  return `${NAMES[b]}${on}`
}
const NAMES = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave' } as const
/** the name a link gets when nobody named it: the browser and the system, maybe numbered */
const AUTO_LABEL = /^(Chrome|Edge|Brave)( on (Mac|Windows|Linux))?( \d+)?$/

/**
 * Spend a code with its verifier: the person's new link and its token (shown once), or null (unknown, spent, expired,
 * a verifier that does not answer the challenge, or the person is no longer active). Spent at the first try whatever
 * the verifier: a guessed code is gone for its owner too, never tried twice. 'full' past CHROME_LINKS_MAX (nothing is
 * removed).
 * One browser profile keeps one link (docs/decisions/20261130-browser-relink-and-phone.md): the link renewed (its sites
 * and settings kept) is, in this order, the one whose token the install still holds (`previous`); the one of the same
 * profile of the same computer (the code's app profile, or `found`: the profile the person's desktop app found holding
 * the extension's one-time mark, routes/chrome.ts); the one with the same profile tag (the team's Connect page keeps it
 * in that profile's own storage, which outlives the extension). Else one more profile of the person.
 */
export function redeemCode(db: Database, o: { code: string; verifier: string; label: string; version: string; previous?: string; email?: string; browser?: string; found?: string | null }, now = Date.now()): { link: LinkRow; token: string; replaced: string | null } | 'full' | null {
  return db.transaction(() => {
    const row = db.query('DELETE FROM chrome_pair_codes WHERE code_hash = ? RETURNING user_id, challenge, expires_at, app_profile, profile_tag, mfa_at').get(sha256hex(o.code)) as { user_id: string; challenge: string; expires_at: string; app_profile: string | null; profile_tag: string | null; mfa_at: string | null } | null
    if (!row || row.expires_at <= iso(now)) return null
    const a = Buffer.from(row.challenge), b = Buffer.from(challengeOf(o.verifier))
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
    const u = db.query('SELECT status, deleted_at, guest FROM users WHERE id = ?').get(row.user_id) as { status: string; deleted_at: string | null; guest: number } | null
    if (!u || u.status !== 'active' || u.deleted_at || u.guest === 1) return null
    // the profile of the computer: the app named it for the code, else the person's app found the extension's mark there
    const appProfile = row.app_profile ?? o.found ?? null
    const tag = row.profile_tag
    const own = (sql: string, v: string) => db.query(`SELECT id FROM chrome_links WHERE ${sql} = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`).get(v, row.user_id) as { id: string } | null
    const held = o.previous ? db.query('SELECT id FROM chrome_links WHERE token_hash = ? AND user_id = ?').get(sha256hex(o.previous), row.user_id) as { id: string } | null : null
    const prev = held ?? (appProfile ? own('app_profile', appProfile) : null) ?? (tag ? own('profile_tag', tag) : null)
    const count = (db.query('SELECT COUNT(*) AS n FROM chrome_links WHERE user_id = ?').get(row.user_id) as { n: number }).n
    if (!prev && count >= CHROME_LINKS_MAX) return 'full'
    const token = newSecret()
    const browser = browserOfKey(appProfile, o.browser)
    // a name another profile of the person has ("Your Chrome" in Chrome and Edge): the browser the app named tells them
    // apart ("Your Chrome (Edge)") before a number does
    const kind = appProfile ? /^[0-9a-f]{32}:(chrome|edge|brave)\//.exec(appProfile)?.[1] as keyof typeof NAMES | undefined : undefined
    // a link renewed for its profile (the extension came back without its token) keeps a name of its own (the person may
    // have renamed it in Settings; review); only the browser's automatic one ("Chrome on Mac 2") gives way to the
    // profile's. The install that still holds its token sends the name the person chose on Connect, as before.
    const had = prev && !held ? (db.query('SELECT label FROM chrome_links WHERE id = ?').get(prev.id) as { label: string } | null)?.label : undefined
    const kept = had && !AUTO_LABEL.test(had) ? had : undefined
    const label = kept ?? distinctLabel(db, row.user_id, o.label, prev?.id ?? null, kind ? NAMES[kind] : undefined)
    if (prev) {
      // the second factor as the sign-in that made this code had it (renewed with the link)
      db.query('UPDATE chrome_links SET token_hash = ?, label = ?, version = ?, last_seen_at = ?, email = COALESCE(?, email), browser = COALESCE(?, browser), app_profile = COALESCE(?, app_profile), profile_tag = COALESCE(?, profile_tag), mfa_at = ? WHERE id = ?').run(sha256hex(token), label, o.version, iso(now), o.email ?? null, browser, appProfile, tag, row.mfa_at, prev.id)
      // another link that claimed this same profile (made before the profile was known) is the same browser profile
      if (appProfile) db.query('UPDATE chrome_links SET app_profile = NULL WHERE app_profile = ? AND user_id = ? AND id != ?').run(appProfile, row.user_id, prev.id)
      if (tag) db.query('UPDATE chrome_links SET profile_tag = NULL WHERE profile_tag = ? AND user_id = ? AND id != ?').run(tag, row.user_id, prev.id)
      return { link: linkOf(db, row.user_id, prev.id)!, token, replaced: prev.id }
    }
    const link: LinkRow = { id: newId(), user_id: row.user_id, label, version: o.version, only_listed: 0, all_sites: 0, history_off: 0, created_at: iso(now), last_seen_at: iso(now), email: o.email ?? null, browser, app_profile: appProfile, profile_tag: tag }
    db.query('INSERT INTO chrome_links (id, user_id, token_hash, label, version, created_at, last_seen_at, email, browser, app_profile, profile_tag, mfa_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(link.id, link.user_id, sha256hex(token), link.label, link.version, link.created_at, link.last_seen_at, link.email, link.browser, link.app_profile, tag, row.mfa_at)
    return { link, token, replaced: null }
  }).immediate()
}

/** Whose desktop app to ask for the extension's mark, without spending the code: a live code of an active member that
 * names no profile, answered by its verifier, when the install's own token (`previous`) names none of their links.
 * null: no need. */
export function codeNeedsFind(db: Database, o: { code: string; verifier: string; previous?: string }, now = Date.now()): string | null {
  const r = db.query('SELECT c.user_id, c.app_profile, c.expires_at, c.challenge FROM chrome_pair_codes c JOIN users u ON u.id = c.user_id WHERE c.code_hash = ? AND u.status = \'active\' AND u.deleted_at IS NULL AND u.guest = 0').get(sha256hex(o.code)) as { user_id: string; app_profile: string | null; expires_at: string; challenge: string } | null
  if (!r || r.app_profile || r.expires_at <= iso(now)) return null
  // only the extension that holds the verifier makes the person's app look (a code alone does not)
  const a = Buffer.from(r.challenge), b = Buffer.from(challengeOf(o.verifier))
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  if (o.previous && db.query('SELECT 1 FROM chrome_links WHERE token_hash = ? AND user_id = ?').get(sha256hex(o.previous), r.user_id)) return null
  return r.user_id
}

/** `label`, or with its browser ("Your Chrome (Edge)", `browser`: the one the desktop app named) or a number ("Chrome on
 * Mac 2") when another of the person's links already has that name (ignoring case): two profiles that would both be "Chrome on Mac" never look alike in Settings or to the AI. At most 60 units. */
export function distinctLabel(db: Database, userId: string, label: string, exceptId: string | null = null, browser?: string): string {
  const taken = new Set((db.query('SELECT id, label FROM chrome_links WHERE user_id = ?').all(userId) as { id: string; label: string }[])
    .filter((r) => r.id !== exceptId).map((r) => r.label.trim().toLowerCase()))
  if (!taken.has(label.trim().toLowerCase())) return label
  // the browser first, unless the name is the browser's own ("Edge on Mac")
  if (browser && !label.toLowerCase().startsWith(`${browser.toLowerCase()} on `)) {
    const tail = ` (${browser})`
    const v = `${cutLabel(label, 60 - tail.length)}${tail}`
    if (!taken.has(v.toLowerCase())) return v
  }
  for (let n = 2; n <= CHROME_LINKS_MAX + 1; n++) {
    const tail = ` ${n}`
    const v = `${cutLabel(label, 60 - tail.length)}${tail}`
    if (!taken.has(v.toLowerCase())) return v
  }
  return label
}

/** The live link a token belongs to, for an active member (not a guest), or null. */
export function linkByToken(db: Database, token: string, now = Date.now()): LinkRow | null {
  const row = db.query(`SELECT l.id, l.user_id, l.label, l.version, l.only_listed, l.all_sites, l.history_off, l.created_at, l.last_seen_at, l.email, l.browser, l.app_profile, l.profile_tag FROM chrome_links l JOIN users u ON u.id = l.user_id
    WHERE l.token_hash = ? AND u.status = 'active' AND u.deleted_at IS NULL AND u.guest = 0`).get(sha256hex(token)) as LinkRow | null
  if (!row) return null
  if (Date.parse(row.last_seen_at ?? row.created_at) < now - CHROME_LINK_IDLE_DAYS * 86_400_000) return null
  return row
}

export function touchLink(db: Database, linkId: string, version: string | null, now = Date.now()) {
  db.query('UPDATE chrome_links SET last_seen_at = ?, version = COALESCE(?, version) WHERE id = ?').run(iso(now), version, linkId)
}

export function linksOf(db: Database, userId: string): LinkRow[] {
  return db.query(`SELECT ${COLS} FROM chrome_links WHERE user_id = ? ORDER BY created_at ASC`).all(userId) as LinkRow[]
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Text people read (a scheduled task's instruction on the Scheduled page and on its card) with the person's own browser
 * profile ids shown as the profiles' names. The AI learns each profile with its id (chat/prompt.ts profileRow) and may
 * write it into what it keeps ("the "Work" profile (id 01a2…)", QA A-77); the stored text keeps the id, so a run still
 * finds the profile after a rename (chrome/profiles.ts pickProfile takes a name or an id), and nobody sees it.
 * "(id X)" goes when the name is already there, else becomes ("Name"); a bare "id X" or X becomes "Name".
 */
export function profileIdsAsNames(db: Database, userId: string, text: string): string {
  if (!text) return text
  const links = (db.query('SELECT id, label FROM chrome_links WHERE user_id = ?').all(userId) as { id: string; label: string }[]).filter((l) => l.id && text.includes(l.id))
  for (const l of links) {
    const id = escapeRe(l.id), name = `"${l.label.replace(/"/g, "'")}"`
    const idWord = new RegExp(`(?:(?:browser\\s+)?profile\\s+)?\\bid\\b\\s*[:=]?\\s*${id}`, 'i')
    const named = () => text.replace(new RegExp(id, 'g'), '').toLowerCase().includes(l.label.toLowerCase())
    text = text.replace(new RegExp(`\\s*\\(([^()]*${id}[^()]*)\\)`, 'g'), (_m, inner: string) => {
      const rest = inner.replace(idWord, '').replace(new RegExp(id, 'g'), '').replace(/^[\s;,]+|[\s;,]+$/g, '')
      const has = named()
      return rest ? ` (${has ? '' : `${name}; `}${rest})` : has ? '' : ` (${name})`
    })
    // a function, so "$&" or "$'" in a profile's name is shown as written (a string replacement would expand them)
    text = text.replace(new RegExp(`(?:\\bid\\b\\s*[:=]?\\s*)?${id}`, 'gi'), () => name)
  }
  return text
}

/** End one link of this person (false: not theirs or gone). */
export function unlink(db: Database, userId: string, linkId: string): boolean {
  const gone = db.query('DELETE FROM chrome_links WHERE id = ? AND user_id = ?').run(linkId, userId).changes > 0
  if (gone) forgetHistoryYesWithoutLinks(db, userId)
  return gone
}

/** The person's one history yes for all their profiles (user_chrome_history_yes, migration 491) goes with their last
 * linked profile: a profile linked later (perhaps holding Chrome's permission from long ago) asks again instead of being
 * searched without a word (docs/decisions/20261215-history-one-ask-all-profiles.md). No `userId`: every person. */
function forgetHistoryYesWithoutLinks(db: Database, userId?: string): void {
  // the one question's Always allow (user_chrome_everything, migration 493) goes the same way
  for (const table of ['user_chrome_history_yes', 'user_chrome_everything']) {
    if (userId !== undefined) db.query(`DELETE FROM ${table} WHERE user_id = ? AND NOT EXISTS (SELECT 1 FROM chrome_links WHERE user_id = ?)`).run(userId, userId)
    else db.query(`DELETE FROM ${table} WHERE user_id NOT IN (SELECT user_id FROM chrome_links)`).run()
  }
}

/** Told when links end outside a route (the runtime closes their live connections at once: chrome/links.ts). */
const ended: ((ids: string[]) => void)[] = []
export function onLinksEnded(l: (ids: string[]) => void): () => void { ended.push(l); return () => { const i = ended.indexOf(l); if (i >= 0) ended.splice(i, 1) } }
const tellEnded = (ids: string[]) => { if (ids.length) for (const l of ended) try { l(ids) } catch { /* the next ping closes it */ } }

/** End every link and code of a person (their sessions all ended: sign out everywhere, password, disabled, deleted). */
export function unlinkAll(db: Database, userId: string): string[] {
  db.query('DELETE FROM chrome_pair_codes WHERE user_id = ?').run(userId)
  const ids = (db.query('DELETE FROM chrome_links WHERE user_id = ? RETURNING id').all(userId) as { id: string }[]).map((r) => r.id)
  forgetHistoryYesWithoutLinks(db, userId)
  tellEnded(ids)
  return ids
}

/** Spent and expired codes, links unused for CHROME_LINK_IDLE_DAYS. */
export function sweepChrome(db: Database, now = Date.now()): string[] {
  db.query('DELETE FROM chrome_pair_codes WHERE expires_at <= ?').run(iso(now))
  const cut = iso(now - CHROME_LINK_IDLE_DAYS * 86_400_000)
  const ids = (db.query('DELETE FROM chrome_links WHERE COALESCE(last_seen_at, created_at) < ? RETURNING id').all(cut) as { id: string }[]).map((r) => r.id)
  if (ids.length) forgetHistoryYesWithoutLinks(db)
  tellEnded(ids)
  return ids
}

// user_browser_target (migration 464) is no longer read: every turn gets the person's linked profiles, and in the
// desktop app its own browser as one more (docs/decisions/20261128-browser-profiles-every-turn.md). Its rows stay for a
// build rolled back to one that reads them; account deletion still clears them (chat/account-cleanup.ts)

export function linkOf(db: Database, userId: string, linkId: string): LinkRow | null {
  return db.query(`SELECT ${COLS} FROM chrome_links WHERE id = ? AND user_id = ?`).get(linkId, userId) as LinkRow | null
}

/** The sites the AI may use in this profile without asking, sorted. */
export function linkSites(db: Database, linkId: string): string[] {
  return (db.query('SELECT site FROM chrome_link_sites WHERE link_id = ? ORDER BY site').all(linkId) as { site: string }[]).map((r) => r.site)
}

/** Keep a site for this profile (an Always on the Chrome site card, or the person adding it in Settings). */
export function addLinkSite(db: Database, linkId: string, site: string, now = Date.now()): boolean {
  return db.query('INSERT OR IGNORE INTO chrome_link_sites (link_id, site, created_at) VALUES (?, ?, ?)').run(linkId, site, iso(now)).changes > 0
}

export function removeLinkSite(db: Database, linkId: string, site: string): boolean {
  return db.query('DELETE FROM chrome_link_sites WHERE link_id = ? AND site = ?').run(linkId, site).changes > 0
}

/** How the AI treats a site nobody allowed yet in a profile: `ask` (the site card; the default), `all` ("Allow all sites
 * in this profile": no site card, Rule A) or `listed` ("Only these sites": refused). */
export type LinkSiteMode = 'ask' | 'all' | 'listed'
export const siteModeOf = (l: Pick<LinkRow, 'only_listed' | 'all_sites'>): LinkSiteMode => (l.only_listed === 1 ? 'listed' : l.all_sites === 1 ? 'all' : 'ask')

/** `onlyListed` and `allSites` exclude each other: turning one on turns the other off (one row, one transaction). */
/** `history`: the AI may search that profile's browsing history (history_off = 0) or not. */
export function updateLink(db: Database, userId: string, linkId: string, o: { label?: string; onlyListed?: boolean; allSites?: boolean; history?: boolean; appProfile?: string }): boolean {
  const l = linkOf(db, userId, linkId)
  if (!l) return false
  db.transaction(() => {
    if (o.label !== undefined) db.query('UPDATE chrome_links SET label = ? WHERE id = ?').run(o.label, linkId)
    if (o.onlyListed !== undefined) db.query('UPDATE chrome_links SET only_listed = ?, all_sites = CASE WHEN ? THEN 0 ELSE all_sites END WHERE id = ?').run(o.onlyListed ? 1 : 0, o.onlyListed ? 1 : 0, linkId)
    if (o.allSites !== undefined) db.query('UPDATE chrome_links SET all_sites = ?, only_listed = CASE WHEN ? THEN 0 ELSE only_listed END WHERE id = ?').run(o.allSites ? 1 : 0, o.allSites ? 1 : 0, linkId)
    if (o.history !== undefined) db.query('UPDATE chrome_links SET history_off = ? WHERE id = ?').run(o.history ? 0 : 1, linkId)
    // one profile of one computer is one link: the key moves here from any other link of this person
    if (o.appProfile !== undefined) {
      db.query('UPDATE chrome_links SET app_profile = NULL WHERE app_profile = ? AND user_id = ? AND id != ?').run(o.appProfile, userId, linkId)
      db.query('UPDATE chrome_links SET app_profile = ? WHERE id = ?').run(o.appProfile, linkId)
    }
  })()
  return true
}

/** "이 프로필에서 모든 사이트 허용" pressed on a card (the chat's site card, the address card, an MCP app's ask page):
 * on for this profile of this person. false: not theirs, or already on. */
export function allowAllInLink(db: Database, userId: string, linkId: string): boolean {
  return db.query('UPDATE chrome_links SET all_sites = 1, only_listed = 0 WHERE id = ? AND user_id = ? AND all_sites = 0').run(linkId, userId).changes > 0
}

/** Does `host` fall under one of these sites (the site itself or a subdomain; a key with a port matches only it)? */
export function siteCovers(sites: readonly string[], host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, '')
  const bare = h.replace(/:\d+$/, '')
  return sites.some((s) => s === h || s === bare || bare.endsWith('.' + s))
}
