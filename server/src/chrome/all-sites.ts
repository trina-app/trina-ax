// "Allow all sites in this profile" (docs/decisions/20261129-chrome-profile-allow-all.md): a linked browser profile's
// own choice (chrome_links.all_sites), Rule A: final until the person changes it in Settings › Browser. It counts while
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

/** The profile's "all sites" holds now (its row, the team's switches); `chatId`: the chat of the call, if any. */
export function linkAllowsAll(db: Database, l: Pick<LinkRow, 'all_sites' | 'only_listed'>, chatId?: string | null): boolean {
  if (l.all_sites !== 1 || l.only_listed === 1 || !teamAllowsProfileAll(db)) return false
  return !(chatId && confidentialChat(db, chatId))
}

/** A site "all sites" covers with no card: any public host but banking, payment and crypto (those still need their own
 * Allow, as the extension says) and office-network addresses (the office card). */
export const coveredByAll = (host: string): boolean => !sensitiveName(host.replace(/:\d+$/, ''))
