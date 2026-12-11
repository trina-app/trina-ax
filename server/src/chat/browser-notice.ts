// The in-app browser's one notice in a shared project or shared chat (docs/decisions/20261126-shared-chat-own-tools.md;
// the same notice a connection has since docs/decisions/20261123-shared-connector-warning-once.md): the first time a
// person's AI uses their own browser there, "Other people in this chat can also see what the AI gets from your browser."
// with one button, Continue. Their press is kept per person and place (`p:<project id>` or `c:<chat id>`, tool-allow.ts
// warnPlace) in card_always_allow, whose rows are per person and need no connection (connector_tool_allow, where a
// connection's notice is kept, needs one), so no migration. Settings › Allowed for Trina lists it beside the
// connections' notices and can reset it (the notice then shows again). Not an Always: the team's "Always allow" switch
// does not end it, and listAlways never shows it (its kind is not a card's).
//
// The asker's own Google Drive and Slack keep their notice here too (docs/decisions/20261126-shared-chat-everything.md):
// they have no connection row either. Since docs/decisions/20261130-shared-notice-once-team-change-always.md they are
// once per person, like a connection's: kind `seen:<service>:*` (rows kept per place before, `seen:<service>:<place>`,
// count the same), Settings id `oseen:<service>:*` (removing it removes them all).
// The desktop terminal the same way, once per person (docs/decisions/20261201-terminal-shared-heavy-jobs.md): kind
// `seen:terminal:*`, Settings id `oseen:terminal:*`.
// The browser too since docs/decisions/20261210-solo-project-chat-private-rules.md (it came again in every new project
// or shared chat): kind `seen:browser:*`, Settings id `oseen:browser:*`; a row kept per place before counts the same,
// and an old `bseen:<place>` id still removes its row. In a chat only the person wrote in with no guest no notice comes
// at all (chat/turn.ts confirmSharedConnection, chat/solo-chat.ts).
import type { Database } from 'bun:sqlite'
import type { ConnectorToolAllowance, Locale } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { tr } from './i18n'

/** the notice's key in a turn (its pending notice and its yes or no in this answer) */
export const BROWSER_NOTICE = '\u0000browser'
/** card_always_allow.kind of a kept notice: this prefix and the place */
const KIND = 'seen:browser:'
const PLACE = /^[pc]:[^\s]{1,200}$/
/** the asker's own services with a notice of their own (no connection row): Google Drive, Slack, and their desktop
 * terminal */
export type OwnService = 'drive' | 'slack' | 'terminal'
const OWN_SERVICES: readonly OwnService[] = ['drive', 'slack', 'terminal']
/** a notice kept the same way: an own service's, or a team CLI tool's (`cli:<tool>`, kind `seen:cli:<tool>:*`;
 * devenv/team-cli/tool.ts lists and removes those) */
export type NoticeKey = OwnService | `cli:${string}`
const kindOf = (what: 'browser' | NoticeKey) => `seen:${what}:`
/** the place of an own service's one kept notice: every shared chat and project */
const ALL = '*'

/** The person went on from the browser's notice (or that of their own `what`) in any shared chat or project (an active
 * account). `_place`: kept for callers; every notice is once per person now. */
export function browserWarnSeen(db: Database, userId: string, _place: string, what: 'browser' | NoticeKey = 'browser'): boolean {
  return !!db.query("SELECT 1 FROM card_always_allow c JOIN users u ON u.id = c.user_id WHERE c.user_id = ? AND substr(c.kind, 1, ?) = ? AND u.status = 'active' AND u.deleted_at IS NULL LIMIT 1").get(userId, kindOf(what).length, kindOf(what))
}

/** Keep that the person went on from it (their own press). Audited. */
export function keepBrowserWarnSeen(db: Database, userId: string, place: string, turnId: string | null, what: 'browser' | NoticeKey = 'browser'): void {
  if (!PLACE.test(place)) return
  const r = db.query('INSERT INTO card_always_allow (user_id, kind, created_at) VALUES (?, ?, ?) ON CONFLICT(user_id, kind) DO NOTHING').run(userId, kindOf(what) + ALL, new Date().toISOString())
  if (r.changes) audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: what === 'browser' ? 'browser_warned' : `${what}_warned`, place, on: true, via: 'card', turnId } })
}

/** The service's name as Settings lists it */
const serviceName = (what: 'browser' | OwnService, locale: Locale) => (what === 'browser' ? tr('browserName', locale) : what === 'drive' ? 'Google Drive' : what === 'slack' ? 'Slack' : tr('terminalName', locale))
/** every notice kept once per person (the browser's too since 2026-12-10) */
const ONCE: readonly ('browser' | OwnService)[] = ['browser', ...OWN_SERVICES]

/** The person's kept notices, as Settings lists a connection's (ConnectorToolAllowance with `warned`): one row per
 * service, id `oseen:<service>:*` */
export function listBrowserWarned(db: Database, userId: string, locale: Locale): ConnectorToolAllowance[] {
  return ONCE.flatMap((what) => {
    const k = kindOf(what)
    return (db.query('SELECT kind, created_at FROM card_always_allow WHERE user_id = ? AND substr(kind, 1, ?) = ? ORDER BY created_at DESC').all(userId, k.length, k) as { kind: string; created_at: string }[])
      // once per service (the newest), whatever places it was kept in
      .slice(0, 1).map((r) => ({ kind: 'connector_tool' as const, id: `oseen:${what}:${ALL}`, connection: serviceName(what, locale), tool: '', shared: true as const, warned: '', createdAt: r.created_at }))
  })
}

/** Take one back by its id (`bseen:<place>`, or `oseen:<service>:<place>`); false when it is not this person's or not
 * there. Audited. */
export function dropBrowserWarned(db: Database, userId: string, id: string): boolean {
  if (id.startsWith('oseen:')) {
    const at = id.indexOf(':', 6)
    const what = id.slice(6, at) as 'browser' | OwnService
    const place = at > 0 ? id.slice(at + 1) : ''
    if (!ONCE.includes(what) || (place !== ALL && !PLACE.test(place))) return false
    // every kept row of it (the one row, and rows kept per place before 2026-11-30)
    const n = place === ALL
      ? db.query('DELETE FROM card_always_allow WHERE user_id = ? AND substr(kind, 1, ?) = ?').run(userId, kindOf(what).length, kindOf(what)).changes
      : db.query('DELETE FROM card_always_allow WHERE user_id = ? AND kind = ?').run(userId, kindOf(what) + place).changes
    if (n) audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: `${what}_warned`, place, on: false, via: 'settings' } })
    return n > 0
  }
  if (!id.startsWith('bseen:')) return false
  const place = id.slice(6)
  if (!PLACE.test(place)) return false
  const n = db.query('DELETE FROM card_always_allow WHERE user_id = ? AND kind = ?').run(userId, KIND + place).changes
  if (n) audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'browser_warned', place, on: false, via: 'settings' } })
  return n > 0
}
