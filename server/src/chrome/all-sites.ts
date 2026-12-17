// "Allow all sites in this profile" (docs/decisions/20261129-chrome-profile-allow-all.md): a linked browser profile's
// own choice (chrome_links.all_sites), Rule A: final until the person changes it in Settings › AI browser. It counts while
// the team lets people allow things for good (Admin › Team AI settings: "Always allow" and "Allow all websites"), never
// in a confidential chat. One rule for the in-app AI (chat/tools.ts, tools/url-gate.ts) and the person's own MCP apps
// (connectors/remote-mcp/browser.ts).
import type { Database } from 'bun:sqlite'
import { sensitiveName } from '@mycel/shared/sensitive-sites'
import { teamAllowsAlways } from '../chat/always-allow'
import { teamAllowsWebAll } from '../tools/web-allow-all'
import { confidentialChat } from '../safe-ops/confidential'
import type { LinkRow } from './store'

/** The team lets a person allow every site in a profile (and offer it on a card). */
export const teamAllowsProfileAll = (db: Database): boolean => teamAllowsAlways(db) && teamAllowsWebAll(db)

/** "Don't ask for sites in any profile" (docs/decisions/20261130-browser-all-profiles.md): the person's own row
 * (user_chrome_all_profiles), on for every profile of theirs, linked now or later, unless one is limited to its list. */
export function allProfilesOn(db: Database, userId: string): boolean {
  return !!db.query('SELECT 1 FROM user_chrome_all_profiles WHERE user_id = ?').get(userId)
}

/** Turn it on or off for this person. true: it changed. Audited by the caller (one action per surface). */
export function setAllProfiles(db: Database, userId: string, on: boolean, via: 'settings' | 'card' | 'address_card' | 'mcp-ask' | 'panel' | 'history'): boolean {
  if (on) return db.query('INSERT OR IGNORE INTO user_chrome_all_profiles (user_id, via, created_at) VALUES (?, ?, ?)').run(userId, via, new Date().toISOString()).changes > 0
  return db.query('DELETE FROM user_chrome_all_profiles WHERE user_id = ?').run(userId).changes > 0
}

/** The profile's "all sites" holds now (its row or the person's "any profile" row, the team's switches); `chatId`: the
 * chat of the call, if any. A profile limited to its own list never (that is how one profile is narrowed). */
export function linkAllowsAll(db: Database, l: Pick<LinkRow, 'all_sites' | 'only_listed' | 'user_id'>, chatId?: string | null): boolean {
  if (l.only_listed === 1 || !teamAllowsProfileAll(db)) return false
  if (l.all_sites !== 1 && !allProfilesOn(db, l.user_id)) return false
  return !(chatId && confidentialChat(db, chatId))
}

/** A site "all sites" covers with no card: any public host but banking, payment and crypto (those still need their own
 * Allow, as the extension says) and office-network addresses (the office card). */
export const coveredByAll = (host: string): boolean => !sensitiveName(host.replace(/:\d+$/, ''))
