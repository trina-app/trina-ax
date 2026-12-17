// Where a web_fetch URL came from (design tab 7 "프롬프트 주입", tab 3 web_fetch): a GET can carry data out in its
// address (https://attacker/?d=<secret>), and the AI that calls web_fetch may be following instructions hidden in a
// team document. So the server, not the AI, decides when a person must confirm the full URL first:
//   ① opened without asking: URLs that appear verbatim in what the person typed in this chat (user messages; not the
//     messages a scheduled run sent for them, whose text the AI wrote: auto_sent; not the "> " lines of a quote, another
//     person's words: chat/read-rooms.ts isQuoteLine; not the AI's questions and option labels in an answer to its
//     cards, only what the person typed into a card: chat/typed-text.ts; a bare site name typed there, "ai.jdrtour.com", counts as the one
//     typed address https://<host>/ and nothing more: typedHosts), URLs the person allowed on a card
//     (chat_seen_urls 'allowed', also those a scheduled task's card carried into its run), and learned links: web
//     search results of this chat (this turn's and the saved steps of earlier answers) and links of an earlier
//     web_fetch result of this chat. Learned links are within a budget: which link the AI picks can carry data out
//     (about 9 bits a pick), and a search result can bring in an attacker's page without any card, so at most
//     LINK_BUDGET.turn new ones per answer and LINK_BUDGET.chat per chat open without asking (LINK_BUDGET.unattended
//     in a run nobody watches; docs/DECISIONS.md "Outbound web channels", "Web links: a bigger budget"); then each
//     new one needs the person. A learned link that carried what the AI had sent to a tool of this chat before it
//     came (an echo, tools/connection-urls.ts: a page or a search that repeated the AI's address or data) always
//     needs the person, whatever is left of the budget;
//   ①b addresses on a site the person allowed on an address card ("이 사이트 항상 허용", user_allowed_sites: for good,
//     in every chat they ask in and their scheduled runs, until they remove it in Settings › Allowed for Trina; Rule A,
//     docs/decisions/20261122-always-allow-holds-everywhere.md B3; a guest among the people too, and no per-chat site
//     any more: docs/decisions/20261123-one-always-allow.md, migration 450 emptied chat_allowed_sites): the same
//     registrable domain (eTLD+1, Public Suffix List with its private
//     section: news.example.co.kr and example.co.kr are one site, alice.github.io and bob.github.io are two), for this
//     person, outside the link budget. Every address of the site: one with a long random-looking part (opaqueParts),
//     a long name before the site (longSubdomain), a user name or password, or an echo (below) too, like Claude Code's
//     "don't ask again for this domain" (docs/decisions/20261207-loosen-web-gates.md; before that those always asked).
//     Never in a confidential chat. With nothing allowed, such an address shows on the card with its parts highlighted,
//     and the card offers "Always allow this site" first there too (not on an echo; docs/decisions/
//     20261210-asks-person-already-asked.md);
//   ①f a site the person typed themselves in a short message of this chat, as a link or a bare name ("ai.jdrtour.com"),
//     not pasted text (docs/decisions/20261129-connect-for-non-developers.md): its plain addresses (the ①b rules: no
//     random-looking part, no long name before the site, no user name, never an echo), on that site and its subdomains,
//     open with no card for the rest of this chat, in a turn the person watches (also while the exit address is unknown,
//     for an address with a public site name: docs/decisions/20261210-asks-person-already-asked.md); a learned link there still spends the link budget. Not in a shared or confidential chat. A card never adds a site here (an AI-chosen or page-learned
//     address could be steered); the person's Chrome keeps its own per-chat site answers (chat/tools.ts askChromeSite);
//   ①d "Allow all websites" for the AI's web reads (tools/web-allow-all.ts; docs/DECISIONS.md "Allow all websites covers
//     the AI's web reads"): the person's own switch, while the team allows it, opens every address ①b would on any
//     site, with no budget (the owner's call, 2026-11-11: "always allow" means no more cards for plain addresses).
//     Always the switch of the person whose turn it is, never another member's; also in a room's AI session, a shared
//     chat and after a room read (the owner's call, 2026-11-11: "it's a team"), in a turn the person asked from their
//     app and sees as it runs or in their own scheduled run (Rule A, docs/decisions/20261122-always-allow-holds-
//     everywhere.md; not a Slack question or a draft), never in a confidential chat;
//   the order: ① typed or allowed; any address on a site the person allowed for good (①b: a marked one, one with a
//     user name or an echo too, docs/decisions/20261207-loosen-web-gates.md); a plain address (plainAddress: a site, no
//     random-looking part, no long name before the site, no user name or password, not an echo) on a site the person
//     typed here (①f); a learned link within the link budget; ①d (any address with a site name, as ①b); an echo asks;
//     else the card;
//   ①e web_fetch only (`docs`): a page of the app's own public docs, exactly one the docs tool links to (docs-help/data.ts
//     isDocsPage: https, no query, no user name; docs/decisions/20261125-docs-no-web-fetch-card.md), opens with no card,
//     before everything else (also while the exit address is unknown, and in a run nobody watches), except in a
//     confidential chat: a fixed public page from a known list carries nothing out. Not other pages of that site, not
//     other hosts;
//   ② any other URL: a confirmation card with the full URL, raised by the server inside the tool call;
//   ①c addresses that came back in this chat from an external-service connection the person can use now
//     (tools/connection-urls.ts: a generated image's address at the service's own CDN), for every caller (web_fetch,
//     save_url, the browser tools; before 2026-12-07 save_url only), learned links within the same budget, unless the
//     AI had sent the address or a random-looking part of it to a tool of this chat before it came back (an echo:
//     always a card, as for the learned links of ①). Also while the exit address is unknown: one with a site name
//     that is not a local name (staticPrivateHost), no user name, not an echo, within the budget
//     (docs/decisions/20261207-url-gate-connector-links.md: the owner, "don't ask about the result addresses of a
//     service the person connected");
//   ③ also a card when the query string is longer than 200 characters, even for a URL from ①; in a turn the person
//     watches, a plain address (no random-looking part) with a long query still opens under ①b and ①d, never in a run
//     nobody watches (docs/decisions/20261120-url-gate-camelcase-params.md);
//   and while this server's own public exit address is unknown (tools/egress.ts): in a turn the person watches, an address
//     with a public site name follows the rules above (docs/decisions/20261210-asks-person-already-asked.md); an
//     address without a site name or with a local name, and every address in a run nobody watches, gets a card, except a
//     plain address under ①d (the person's own switch; the card offers it), a plain address the person typed, in a turn
//     they watch (docs/decisions/20261123-do-then-undo.md), and a connection's own address (①c).
//   The card offers "Always allow this site" first, also for an address with a marked part (not an echo).
// The caller looks nothing up in DNS before this says yes (tools/index.ts web_fetch, chat/tools.ts browser tools): a
// host name can carry data to the attacker's name server even when the person declines.
// Not done here (follow-up): the "32 characters in common with a file read in this chat" check of ③ and the admin
// allow-list of ④.
import type { Database } from 'bun:sqlite'
import { domainToUnicode } from 'node:url'
import { parse } from 'tldts'
import { longSubdomainOf, MAX_SITE_SUBDOMAIN, opaqueParts, siteOfHost, siteToKeep } from '@mycel/shared/web-site'
import { ROOM_REF_RE, type CardAlwaysKind, type ConfirmDetail, type Locale, type PictureAlwaysKey } from '@mycel/shared/api'
import { ALL_SITES_ANSWER, PRODUCT, WEB_ALLOW_ALL_RISK } from '@mycel/shared'

/** The address card's "이 프로필에서 모든 사이트 허용" answer (a call in one of the person's browser profiles). */
export const PROFILE_ALL_ANSWER = 'profile_all_sites'
/** ...and its "모든 프로필에서 모든 사이트 허용" (docs/decisions/20261130-browser-all-profiles.md) */
export const PROFILES_ALL_ANSWER = 'profiles_all_sites'
import { ToolError } from '../policy/errors'
import type { CardOutcome } from '../policy/refusal'
import { withoutQuoteLines } from '../chat/read-rooms'
import { TYPED_COLS, typedText, type TypedRow } from '../chat/typed-text'
import { isConfidentialChat } from '../safe-ops/confidential'
import { staticPrivateHost } from '../realtime/private-net'
import { usable } from '../integrations/connections/store'
import { webEcho, type EchoCheck } from './connection-urls'
import { SEE_SQL, seeArgs, type SeeMember } from '../rooms/store'
import type { ResolveOptions } from './web-fetch'
import { setWebAllowAll, teamAllowsWebAll, webAllowAll } from './web-allow-all'
import { audit } from '../admin/audit'
import { getTeamSettings } from '../admin/settings'
import { siteCovers } from '../chrome/store'
import { isDocsPage } from '../docs-help/data'

/** ③: a query string this long needs a person, wherever the URL came from, unless the person's own site allowance or
 * "Allow all websites" covers it in a turn they watch (a plain address only) */
export const MAX_UNCONFIRMED_QUERY = 200
/** links of one fetched page remembered for later turns of the chat */
export const MAX_SEEN_PER_FETCH = 500

/** Learned links (search results, links of fetched pages, addresses from connections for save_url) the AI may open
 * without a card: `turn` per answer and `chat` per chat; `unattended` per answer where nobody can be asked (a
 * scheduled run, a call outside a turn): nobody sees those steps as they happen. The echo check
 * (tools/connection-urls.ts) is what lets an answer have more: a learned link that carries what the AI sent always
 * asks, so the budget only bounds which links the AI picks (docs/DECISIONS.md "Web links: a bigger budget"). Since the
 * parity audit (docs/decisions/20261201-parity-batch1.md: Claude Code counts no links) an answer the person watches has
 * 200 and a chat 1,000 (30 and 150 before): deep research never meets it, and what the choice of links can carry stays
 * bounded. A run nobody watches has what a watched answer had (8 before). The one place these numbers are set. */
export const DEFAULT_LINK_BUDGET = { turn: 200, chat: 1000, unattended: 30 } as const
export interface LinkBudget { turn: number; chat: number; unattended: number }
/** Operators can change them with MYCEL_WEB_LINK_BUDGET="<per answer>,<per chat>[,<per unattended run>]" (e.g.
 * "30,150,8"); 0 asks for every one. Without the third number a run nobody watches gets the smaller of the default and
 * the per-answer number. */
export function linkBudgetFrom(v: string | undefined): LinkBudget {
  const m = /^\s*(\d{1,4})\s*,\s*(\d{1,4})\s*(?:,\s*(\d{1,4})\s*)?$/.exec(v ?? '')
  if (!m) return { ...DEFAULT_LINK_BUDGET }
  const turn = Number(m[1])
  return { turn, chat: Number(m[2]), unattended: m[3] !== undefined ? Number(m[3]) : Math.min(DEFAULT_LINK_BUDGET.unattended, turn) }
}
export const LINK_BUDGET = linkBudgetFrom(process.env.MYCEL_WEB_LINK_BUDGET)

// normUrl, extractUrls and typedHosts live in tools/url-extract.ts (chat/typed-text.ts uses the same extractors)
import { extractUrls, normUrl, typedHosts } from './url-extract'
export { extractUrls, normUrl, typedHosts }

/** What a server card shows besides its question: what is about to go out, in full (ConfirmDetail). */
export interface ConfirmExtra {
  details?: ConfirmDetail[]
  /** choose() with three answers shown as buttons (the first the main one, the last the quiet "no") */
  buttons?: true
  /** a line under the buttons: what the middle answer covers */
  note?: string
  /** the kind of card this is for "Always allow" (chat/always-allow.ts): a yes / no card of the turn's person offers it,
   * and once picked, the card is not raised again (confirm and confirmWhy answer yes at once) */
  always?: CardAlwaysKind
  /** the card names these pictures (tools/own-picture.ts): its "Always allow" keeps exactly them, not a kind of card */
  pictures?: readonly PictureAlwaysKey[]
  /** a shorter wait than the turn's card timeout (no answer by then: the card ends as unanswered) */
  timeoutMs?: number
  /** auto mode (chat/always-allow.ts autoHere), with `always`: the call's own floor check passed, so an `auto-if` kind
   * may go without its card. Absent: such a card shows (an `auto` kind needs nothing) */
  auto?: { floorFree: boolean }
  /** a connector's card: the connection it is about (its logo shows on the card, AskUserRequest.connection) */
  connection?: { id: string }
}

/** The person behind a chat turn, as far as a tool needs them. */
export interface TurnPerson {
  locale: Locale
  /** the zone the person's app shows times in (their device's, else the team's: chat/turn.ts shownZone); absent: a
   * caller that does not know it, read as the team's */
  timeZone?: string
  /** Show a yes / no card to the person (raised by the server, never by the AI); false = declined or no answer. */
  confirm(question: string, allow: string, deny: string, extra?: ConfirmExtra): Promise<boolean>
  /** confirm() with how the card ended: 'yes', the person's no, no answer in time, nobody to ask, the answer stopped.
   * A refusal says the real reason (policy/refusal.ts). Optional: askConfirm falls back to confirm(). */
  confirmWhy?(question: string, allow: string, deny: string, extra?: ConfirmExtra): Promise<CardOutcome>
  /** A server card with more than two answers: the value picked, or null (declined, no answer). Optional: a caller
   * without it falls back to confirm() with its safest "yes". */
  choose?(question: string, options: { label: string; value: string }[], extra?: ConfirmExtra): Promise<string | null>
  /** URLs of web search results seen so far in this turn (not saved to the answer yet) */
  turnUrls(): Iterable<string>
  /** a scheduled run: nobody is watching, so no card is raised (it could only go unanswered) */
  unattended?: boolean
  /** the person's own "Always allow" for this kind of card holds in this turn (chat/always-allow.ts alwaysHere 'on'):
   * also in their own scheduled run, where no card can be raised (Rule A; docs/decisions/
   * 20261123-ask-registry-findings.md). Absent: never */
  alwaysOn?(kind: CardAlwaysKind): boolean
  /** auto mode would approve a card of this kind for this call now (chat/always-allow.ts autoHere; the person's own
   * Always is read first, alwaysOn): for a summary that must not say "confirmed by the user". Absent: never */
  autoOn?(kind: CardAlwaysKind, call?: { floorFree: boolean }): boolean
  /** the person's own "Always allow" for this one picture holds in this turn (alwaysHere 'on'; their scheduled run too) */
  pictureAlwaysOn?(key: PictureAlwaysKey): boolean
  /** this call was asked on the room card already (a shared chat that read rooms: chat/turn.ts confirmRoomChange asks
   * before each such call): a tool's "many items" card does not ask too */
  roomCardEach?: boolean
  /** Team files a connection's send would attach (their team paths): true when the person's own message of this turn
   * did not bring every one of them (named or attached it, or the AI wrote it new in this answer), or the chat holds
   * other people's words. The send then asks on its card, also where an admin's rule sends without asking; the
   * person's own Always allow for the connection still goes without it (docs/decisions/20261116-mail-attach-team-file.md). */
  attachAsks?(paths: readonly string[]): boolean
  /** the chat holds other people's words (chat/shared-actions.ts othersWordsIn): the explicit-ask skip never applies */
  othersWords?(): boolean
  /** another person's words are in this chat: their messages, a room read, content someone else wrote (TurnExec.otherAuthors,
   * readRooms, TurnExec.othersWords). Unlike othersWords, a shared chat nobody else wrote in is not: the create tier */
  othersInChat?(): boolean
  /** the person's own message of this turn asked to save, move or copy into the team folder `dir` and named it, with
   * nobody else's words in the chat (chat/explicit-place.ts explicitPlaceAsk): a card that only says more people will see
   * it there is skipped. With `paths` (a move or a copy), the files must be the asker's too (named, attached or made in
   * this answer: chat/explicit-place.ts explicitPlaceFor). Absent (a sub-agent, a call outside a chat): never */
  explicitPlace?(dir: string, paths?: readonly string[]): boolean
  /** how a refusal names an unattended run that is not a scheduled task (a company profile draft's answer) */
  unattendedLabel?: string
  /** a narrower set of addresses this turn may open at all (a company profile draft: the typed site, onboarding/
   * draft.ts): the refusal for an address outside it, null inside. The gate checks the address, web_fetch every
   * redirect hop. */
  scope?: (url: string) => string | null
  /** a turn that shows the person each page it opens as it happens (a company profile draft: onboarding/draft.ts
   * DraftPages): web_fetch reports every call, where it ended up and how it went */
  pages?: WebPageLog
  /** "Allow all websites" (rule ①d) may apply to this turn: asked from the person's app and shown as it runs (not a
   * scheduled run, a Slack question, a draft or a turn the server started). Absent: never */
  allSitesHere?(): boolean
  /** may this turn keep and use the person's card approvals of the chat (chat/card-approvals.ts; TurnExec.mayUseApprovals):
   * their own live turn, not a shared chat */
  cardApprovals?(): boolean
  /** the person's "Allow all websites" changed on this turn's card: tell their open windows */
  webAccessChanged?(): void
  /** the person's sites for good (user_allowed_sites) count and may be kept in this turn: one they ask from their app or
   * their own scheduled run, not a Slack question or a draft (a guest among the people too: one Always,
   * docs/decisions/20261123-one-always-allow.md). Absent: never */
  sitesForGood?(): boolean
  /** the person's own scheduled run: their "Allow all websites" (①d) holds there too (Rule A, docs/decisions/
   * 20261122-always-allow-holds-everywhere.md; a guest among the people too: 20261123-one-always-allow.md) */
  scheduledRun?(): boolean
}

/** How a yes / no card of `person` ended (policy/refusal.ts CardOutcome): an unattended run is not asked at all
 * ('unattended'); a person without confirmWhy reads false as the person's no. */
export async function askConfirm(person: TurnPerson, question: string, allow: string, deny: string, extra?: ConfirmExtra): Promise<CardOutcome> {
  // nobody is watching: the person's own Always for this kind still holds (Rule A), else nobody can be asked
  if (person.unattended) return extra?.always && person.alwaysOn?.(extra.always) ? 'yes' : 'unattended'
  if (person.confirmWhy) return person.confirmWhy(question, allow, deny, extra)
  return (await person.confirm(question, allow, deny, extra)) ? 'yes' : 'declined'
}

/** Why web_fetch did not read a page: not_linked (the gate refused an address that was neither typed nor linked),
 * off_site (a redirect hop outside the turn's `scope`), unreachable (anything else: no answer, an error page, a type
 * it cannot read, an address it may not open, the exit address unknown). */
export type WebPageFailure = 'not_linked' | 'off_site' | 'unreachable'
/** One web_fetch call as the server saw it: started with the address asked for, then ok or failed once. */
export interface WebPageEntry {
  /** `text` / `html`: what was read (the markup when the log asked for it, `wantsHtml`); `fetch`: the network rules the
   * call used, for anything the log fetches from the page itself (its pictures, onboarding/brand-assets.ts) */
  ok(r: { url: string; title?: string; chars: number; text?: string; html?: string; fetch?: ResolveOptions & { insecureTlsForTests?: boolean } }): void
  /** `hop`: the redirect address that was refused (off_site) */
  failed(why: WebPageFailure, hop?: string): void
}
export interface WebPageLog { start(url: string): WebPageEntry; /** web_fetch keeps the page's markup for ok() */ wantsHtml?: boolean }

/** Addresses written out in what the person typed in this chat (user messages the server did not send for them). A
 * scheduled turn's message counts as sent for them also without the mark: an older build run on this database (a
 * rollback) writes its runs unmarked. */
export function typedUrls(db: Database, chatId: string, userId?: string | null): Set<string> {
  const seen = new Set<string>()
  // a shared project chat (chat/shared.ts): only what the person whose turn it is typed (another person's message is
  // information for this turn, not an address this person gave)
  const shared = sharedChat(db, chatId)
  if (shared && !userId) return seen
  for (const r of db.query(`SELECT ${TYPED_COLS('m')} FROM messages m WHERE m.chat_id = ? AND m.role = 'user' AND m.auto_sent = 0
    AND m.id NOT IN (SELECT user_message_id FROM turns WHERE chat_id = ? AND client_kind = 'schedule' AND user_message_id IS NOT NULL)
    ${shared ? 'AND m.author_id = ?' : ''}`).all(...(shared ? [chatId, chatId, userId!] : [chatId, chatId])) as TypedRow[]) {
    // a "#" room token's title is a room's name (any member of a group chat sets it), not the person's typing; a quote
    // line ("Ask Trina about this" quotes another person's room message, web components/rooms/SideChatPanel.tsx
    // withQuote) is someone else's words (chat/read-rooms.ts isQuoteLine): its links ask like any the person did not type;
    // an answer to the AI's cards holds the AI's questions and option labels: only what the person typed into a card
    // counts (chat/typed-text.ts)
    const text = withoutQuoteLines(typedText(r)).replace(ROOM_REF_RE, ' ')
    for (const u of extractUrls(text)) seen.add(u)
    for (const u of typedHosts(text)) seen.add(u)
  }
  return seen
}

/** Web search results saved in the steps of this chat's answers. */
function searchUrls(db: Database, chatId: string): Set<string> {
  const seen = new Set<string>()
  for (const r of db.query(`SELECT steps FROM messages WHERE chat_id = ? AND role = 'assistant' AND steps LIKE '%"sources"%'`).all(chatId) as { steps: string }[]) {
    let steps: unknown
    try { steps = JSON.parse(r.steps) } catch { continue }
    if (!Array.isArray(steps)) continue
    for (const s of steps) {
      for (const src of (s as { sources?: { url?: unknown }[] })?.sources ?? []) {
        const n = typeof src?.url === 'string' ? normUrl(src.url) : null
        if (n) seen.add(n)
      }
    }
  }
  return seen
}

/** Do the chat's messages come from several people: a shared project chat, or one that stopped being shared after
 * others wrote in it (a deleted project's, now its creator's; the rollback guard: chat/shared.ts severalAuthors)? A
 * room's AI session has its own rules. */
function sharedChat(db: Database, chatId: string): boolean {
  const r = db.query('SELECT shared_at, project_id, room_id, user_id, people_shared_at FROM chats WHERE id = ?').get(chatId) as { shared_at: string | null; project_id: string | null; room_id: string | null; user_id: string; people_shared_at: string | null } | null
  if (!r) return false
  // a shared project chat, or a chat shared with people and groups
  if ((r.shared_at && r.project_id) || (r.people_shared_at && !r.project_id)) return true
  return !r.room_id && !!db.query("SELECT 1 FROM messages WHERE chat_id = ? AND role = 'user' AND author_id IS NOT NULL AND author_id <> ? LIMIT 1").get(chatId, r.user_id)
}

/** ① sources of a chat (all of them; the learned ones are within the link budget when opened). `userId`: a shared
 * chat's typed addresses are that person's only. */
export function chatUrls(db: Database, chatId: string, userId?: string | null): Set<string> {
  const seen = typedUrls(db, chatId, userId)
  for (const u of searchUrls(db, chatId)) seen.add(u)
  // (not the ①f site rows, which are sites, not addresses)
  for (const r of db.query("SELECT url FROM chat_seen_urls WHERE chat_id = ? AND url NOT LIKE 'site:%'").all(chatId) as { url: string }[]) seen.add(r.url)
  return seen
}

type SeenRow = { source: string | null; free_turn_id: string | null; echo: number }
/** An address a connection returned in this chat (tools/connection-urls.ts); echo = always a card. */
type ConnectionUrl = { echo: boolean; integrationId: string; freeTurnId: string | null }
function connectionUrl(db: Database, chatId: string, url: string): ConnectionUrl | null {
  const r = db.query('SELECT integration_id, echo, free_turn_id FROM chat_connection_urls WHERE chat_id = ? AND url = ?').get(chatId, url) as { integration_id: string; echo: number; free_turn_id: string | null } | null
  return r ? { echo: !!r.echo, integrationId: r.integration_id, freeTurnId: r.free_turn_id } : null
}
type Origin = { origin: 'typed' | 'allowed' | 'learned' | 'echo'; row: SeenRow | null; conn?: ConnectionUrl }

/** Where an address of ① came from: typed by the person, allowed by the person, or learned (search result, link of a
 * fetched page, and an address a connection returned: ①c, unless `connection` is false); 'echo': a learned address that carried
 * what the AI had sent (a page's, a search's or a connection's echo); null = not in the conversation. */
function originOf(db: Database, chatId: string | null, url: string, person: TurnPerson | null, o: { connection?: boolean; userId?: string | null } = {}): Origin | null {
  const row = chatId ? db.query('SELECT source, free_turn_id, echo FROM chat_seen_urls WHERE chat_id = ? AND url = ?').get(chatId, url) as SeenRow | null : null
  if (chatId && typedUrls(db, chatId, o.userId).has(url)) return { origin: 'typed', row }
  // a shared chat: an address someone allowed on a card is learned for the others (within the link budget): the card
  // was another person's
  if (row?.source === 'allowed') return chatId && sharedChat(db, chatId) ? { origin: 'learned', row } : { origin: 'allowed', row }
  if (row) return { origin: row.echo ? 'echo' : 'learned', row }
  if (person) for (const u of person.turnUrls()) if (normUrl(u) === url) return { origin: 'learned', row }
  if (chatId && searchUrls(db, chatId).has(url)) return { origin: 'learned', row }
  if (o.connection !== false && chatId && o.userId) {
    const c = connectionUrl(db, chatId, url)
    // only while the person can still use the connection it came from (removed, or their access taken away: a card)
    if (c && usable(db, o.userId).some((r) => r.id === c.integrationId)) return { origin: c.echo ? 'echo' : 'learned', row, conn: c }
  }
  if (!chatId) return null
  // the same address with only tracking parts left out (?utm_…, a trailing slash): what the AI asks for carries
  // nothing the known address did not, so it is that address (typed, or one this chat saw: allowed here, a page's or a
  // room's link, with its echo mark; docs/decisions/20261116-room-link-save-one-prompt.md, QA TC-3831)
  for (const k of typedUrls(db, chatId, o.userId)) if (sameLink(url, k)) return { origin: 'typed', row }
  const shared = sharedChat(db, chatId)
  const u = new URL(url)
  const prefix = `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  for (const r of db.query("SELECT url, source, free_turn_id, echo FROM chat_seen_urls WHERE chat_id = ? AND url >= ? AND url < ? LIMIT 200").all(chatId, prefix, `${prefix}\uffff`) as (SeenRow & { url: string })[]) {
    if (!sameLink(url, r.url)) continue
    if (r.source === 'allowed') return shared ? { origin: 'learned', row: r } : { origin: 'allowed', row: r }
    return { origin: r.echo ? 'echo' : 'learned', row: r }
  }
  return null
}

/** room_read gave the AI a room's messages: in a room's ✦ side chat, the links in its own room's messages the person
 * sees (sideRoomUrls) become links of this conversation, as a fetched page's links do (learned, within the link
 * budget), each marked as an echo when it holds what the AI had sent to a tool of this chat by now. */
export function noteRoomLinks(db: Database, chatId: string, userId: string, text: string): void {
  const room = sideRoomUrls(db, chatId, userId)
  if (!room.size) return
  const urls = extractUrls(text, MAX_SEEN_PER_FETCH).filter((x) => room.has(x))
  if (urls.length) rememberUrls(db, chatId, urls, 'fetched', webEcho(db, chatId))
}

/** Query keys that only say where a click came from (UTM and the ad networks' click ids): an address without them
 * carries less, never more. */
const TRACKING = /^(utm_[a-z0-9_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|mkt_tok|si|ref_src)$/i

/** Is `asked` the address `known` with only tracking parts dropped: the same scheme, host, port and path (a trailing
 * slash aside), every query part of `asked` also in `known` with the same value, and every part it lacks a tracking
 * one? Never the other way round (an added part could carry data). */
export function sameLink(asked: string, known: string): boolean {
  let a: URL, k: URL
  try { a = new URL(asked); k = new URL(known) } catch { return false }
  const path = (u: URL) => u.pathname.replace(/\/+$/, '') || '/'
  if (a.protocol !== k.protocol || a.host !== k.host || path(a) !== path(k) || a.username || a.password) return false
  const kp = [...k.searchParams], ap = [...a.searchParams]
  if (ap.length > kp.length) return false
  const left = [...kp]
  for (const [n, v] of ap) {
    const i = left.findIndex(([kn, kv]) => kn === n && kv === v)
    if (i < 0) return false
    left.splice(i, 1)
  }
  return left.every(([n]) => TRACKING.test(n))
}

/** The http(s) addresses in the messages of the room this ✦ side chat belongs to (chat/side-room.ts: while its person
 * is in the room and it is not archived), only those the person sees there (rooms/store.ts SEE_SQL: from when they see
 * the room, no hidden answer), written by people: not the room AI's messages nor answers shared from an AI chat
 * (their text is the AI's, which a hidden instruction may have filled with an address that carries data). */
function sideRoomUrls(db: Database, chatId: string, userId: string | null | undefined): Set<string> {
  const out = new Set<string>()
  if (!userId) return out
  const member = db.query(`SELECT rm.room_id, rm.user_id, rm.visible_from_seq, rm.history_from_seq, rm.threads_from_seq FROM chats c JOIN rooms r ON r.id = c.side_room_id AND r.archived_at IS NULL
    JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = c.user_id WHERE c.id = ? AND c.user_id = ?`).get(chatId, userId) as (SeeMember & { room_id: string }) | null
  if (!member) return out
  for (const m of db.query(`SELECT m.body FROM room_messages m WHERE m.room_id = ? AND m.deleted_at IS NULL AND m.author_kind = 'user' AND m.answer_at IS NULL AND ${SEE_SQL}
    ORDER BY m.seq DESC LIMIT 1000`).all(member.room_id, ...seeArgs(member)) as { body: string }[]) for (const u of extractUrls(m.body, 50)) out.add(u)
  return out
}

/** Learned addresses opened without a card so far, in this answer and in this chat (web pages and search results, and
 * addresses from connections: one budget). */
function budgetUsed(db: Database, chatId: string, turn: string): { turn: number; chat: number } {
  const count = (sql: string, ...args: string[]) => (db.query(sql).get(...args) as { n: number }).n
  return {
    turn: count('SELECT COUNT(*) AS n FROM chat_seen_urls WHERE chat_id = ? AND free_turn_id = ?', chatId, turn) + count('SELECT COUNT(*) AS n FROM chat_connection_urls WHERE chat_id = ? AND free_turn_id = ?', chatId, turn),
    chat: count('SELECT COUNT(*) AS n FROM chat_seen_urls WHERE chat_id = ? AND free_turn_id IS NOT NULL', chatId) + count('SELECT COUNT(*) AS n FROM chat_connection_urls WHERE chat_id = ? AND free_turn_id IS NOT NULL', chatId),
  }
}

/** The budget of one answer: LINK_BUDGET.unattended per answer where nobody can be asked (a scheduled run starts in
 * a new chat, so that is also all its chat gets). */
export function budgetFor(unattended: boolean): { turn: number; chat: number } {
  return { turn: unattended ? LINK_BUDGET.unattended : LINK_BUDGET.turn, chat: LINK_BUDGET.chat }
}

/** A learned address opened without a card: counted once per chat (the same address again is free). Synchronous, so
 * parallel calls of one answer cannot all pass the same last place. false = over the budget (the person decides). */
function spendLinkBudget(db: Database, chatId: string, url: string, turnId: string | null, from: Origin, unattended: boolean): boolean {
  if (from.conn ? from.conn.freeTurnId : from.row?.free_turn_id) return true
  if (url.length > 4000) return false
  const turn = turnId ?? ''
  const used = budgetUsed(db, chatId, turn)
  const limit = budgetFor(unattended)
  if (used.turn >= limit.turn || used.chat >= limit.chat) return false
  if (from.conn) db.query('UPDATE chat_connection_urls SET free_turn_id = ? WHERE chat_id = ? AND url = ?').run(turn, chatId, url)
  else db.query(`INSERT INTO chat_seen_urls (chat_id, url, source, free_turn_id) VALUES (?, ?, 'search', ?)
    ON CONFLICT (chat_id, url) DO UPDATE SET free_turn_id = excluded.free_turn_id`).run(chatId, url, turn)
  return true
}

/** Remember URLs for later turns of the chat: links of a fetched page ('fetched') and web search results ('search'),
 * within the link budget later, or addresses the person allowed ('allowed', open without asking). `echo`: is a
 * learned address an echo of what the AI sent (tools/connection-urls.ts webEcho, decided now, as it comes; an echo
 * always asks). An address remembered before stays an echo once it was one. */
export function rememberUrls(db: Database, chatId: string, urls: Iterable<string>, source: 'fetched' | 'search' | 'allowed' = 'fetched', echo?: EchoCheck) {
  const ins = source === 'allowed'
    ? db.query("INSERT INTO chat_seen_urls (chat_id, url, source) VALUES (?, ?, 'allowed') ON CONFLICT (chat_id, url) DO UPDATE SET source = 'allowed'")
    : db.query(`INSERT INTO chat_seen_urls (chat_id, url, source, echo) VALUES (?, ?, ?, ?)
      ON CONFLICT (chat_id, url) DO UPDATE SET echo = MAX(echo, excluded.echo)`)
  db.transaction(() => {
    let n = 0
    for (const u of urls) {
      if (n++ >= MAX_SEEN_PER_FETCH) break
      if (u.length > 4000) continue
      if (source === 'allowed') ins.run(chatId, u)
      else ins.run(chatId, u, source, echo?.(u) ? 1 : 0)
    }
  })()
}

/**
 * The site of an address for "이 사이트 항상 허용": its registrable domain (eTLD+1) by the Public
 * Suffix List, private section included (tldts), in the address's ASCII (punycode) form: news.example.co.kr ->
 * example.co.kr, x.alice.github.io -> alice.github.io. From the name alone, never DNS. null = nothing to allow: an IP
 * address, a single-label name, or a name that is itself a public suffix (co.kr, github.io, s3.amazonaws.com).
 */
export function siteOf(rawUrl: string): string | null {
  let host: string
  try { host = new URL(rawUrl).hostname } catch { return null }
  // one rule with the desktop app's browser (shared/src/web-site.ts)
  return siteOfHost(host)
}

/** The part of a host name before its site that always asks, also on an allowed site: this many characters or more
 * (dots and hyphens included). opaqueParts cannot tell random-looking labels there: names are lowercased (no mix of
 * cases), and dots or hyphens cut data into short pieces (a1b2….c3d4….site.example). A name also goes out in the clear
 * to the name servers on the way, before any page opens, so data in it reaches more than the site. Real sites rarely
 * need this much (www, news, m.blog, docs, kr). */
export { MAX_SITE_SUBDOMAIN }

/** The part of the address's host name before its site (news.example.co.kr: "news") when it is MAX_SITE_SUBDOMAIN
 * characters or longer, as a mark for the card; none when it is shorter or the address has no site. */
export function longSubdomain(rawUrl: string, site: string | null): string[] {
  let host: string
  try { host = new URL(rawUrl).hostname } catch { return [] }
  return longSubdomainOf(host, site)
}

/** A site as shown on a card: ASCII form, and the Unicode form next to it when they differ (예시.한국). */
export function siteLabel(site: string): string {
  const u = domainToUnicode(site)
  return u && u !== site ? `${site} (${u})` : site
}

/** The address with its %-escapes decoded (as written when they do not decode as UTF-8), for finding random-looking
 * parts and for showing them: control and direction characters it decodes to are shown as U+FFFD (the card's question
 * has the address as written). */
export function decodedUrl(url: string): string {
  let d: string
  try { d = decodeURIComponent(url) } catch { return url }
  return d.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '\ufffd')
}

/** Where a site allowance may count and be kept: a chat (any the person asks in: their own, a shared chat, a room's
 * side chat; Rule A, B3), the turn's own person (never another member's rows), not a confidential chat. */
function siteScope(db: Database, chatId: string | null, userId: string | null | undefined): chatId is string {
  return !!chatId && !!userId && !!db.query('SELECT 1 FROM chats WHERE id = ?').get(chatId) && !isConfidentialChat(db, chatId)
}

/** "이 사이트 항상 허용" keeps the site for good (user_allowed_sites) and the person's sites count here: the team's
 * "Always allow" switch on and a turn that may use them (TurnPerson.sitesForGood). Elsewhere no site is offered or
 * used (there is no site for this chat only: docs/decisions/20261123-one-always-allow.md). */
function sitesForGood(db: Database, person: TurnPerson | null): boolean {
  if (getTeamSettings(db).roomAlwaysAllow === false) return false
  try { return !!person?.sitesForGood?.() } catch { return false }
}

/** A plain address: it has a site, no long random-looking part and no long name before the site (`marks`), no user name
 * or password, and it is not an echo of what the AI sent. Only a plain one opens by the chat's own rules (①f, the link
 * budget, a profile's site card) and gets "Always allow" / "Allow all websites" on its card; the person's allowance
 * itself (①b, ①d) covers any address of the site (docs/decisions/20261207-loosen-web-gates.md). */
function plainAddress(site: string | null, marks: readonly string[], userinfo: boolean, from: Origin | null): site is string {
  return !!site && !marks.length && !userinfo && from?.origin !== 'echo'
}

/** a fragment (#…) longer than this, or a path longer than this, is not plain (plainBrowserAddress) */
const MAX_FRAGMENT_PLAIN = 40, MAX_PLAIN_PATH = 400

/**
 * An address a site allowance covers without a person looking at it, with no conversation to go by (a person's own MCP
 * app driving their browser, connectors/remote-mcp/browser.ts): a site name, a query of at most
 * MAX_UNCONFIRMED_QUERY characters, no long random-looking part, no long name before the site, no user name or
 * password. Anything else is shown to the person in full first (it can carry data out to an allowed site).
 */
export function plainBrowserAddress(rawUrl: string): boolean {
  return plainBrowserAddressAs(rawUrl, false)
}

/**
 * plainBrowserAddress for an address inside the office or home network that has no site name (an IP literal such as
 * http://192.168.0.1, localhost, a one-word name): its host stands in for the site, every other limit stays. Such an
 * address is not "not plain" for having no site name; the office card (which shows it in full) is the question it
 * needs, not the address card, whose words are about a long or random-looking part. Only for a host
 * staticPrivateHost knows from its text alone (no DNS lookup before the address check).
 */
export function plainOfficeAddress(rawUrl: string): boolean {
  return plainBrowserAddressAs(rawUrl, true)
}

function plainBrowserAddressAs(rawUrl: string, office: boolean): boolean {
  const url = normUrl(rawUrl)
  if (!url) return false
  const parsed = new URL(url)
  if (parsed.search.slice(1).length > MAX_UNCONFIRMED_QUERY) return false
  // the fragment never reaches the site's server, but its page reads it: the same limits as a query (normUrl drops it)
  let frag = ''
  try { frag = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`).hash.slice(1) } catch { frag = '' }
  if (frag.length > MAX_FRAGMENT_PLAIN || opaqueParts(decodedUrl('https://x/' + frag).slice('https://x/'.length)).length) return false
  // a long path of readable words carries data as well as a query does
  if (decodedUrl(url).length - parsed.origin.length > MAX_PLAIN_PATH) return false
  let site = siteOf(url)
  if (office) {
    if (site || staticPrivateHost(parsed.hostname) !== true) return false
    site = parsed.hostname
  }
  const longName = office ? [] : longSubdomain(url, site)
  // (an office host is checked by its path, query and fragment only: an IP literal's digits are not a random part)
  const rest = office ? decodedUrl(url).slice(parsed.origin.length) : decodedUrl(url).replace(/^https?:\/\//i, '')
  const opaque = opaqueParts(rest).filter((m) => !longName.some((n) => n.includes(m)))
  return plainAddress(site, [...longName, ...opaque], !!(parsed.username || parsed.password), null)
}

/** Rule ①d may apply to this call: a chat, the turn's own person (whose switch it is, never another member's), a turn
 * that says so (TurnPerson.allSitesHere: watched, from the person's app; or their own scheduled run) and not a confidential chat. Rooms, shared
 * chats and chats that read rooms are included (the owner's call, 2026-11-11). */
function allSitesChat(db: Database, chatId: string | null, userId: string | null | undefined, person: TurnPerson | null): boolean {
  // (the person's own scheduled run too: Rule A, docs/decisions/20261122-always-allow-holds-everywhere.md; never a draft)
  if (!chatId || !userId || !person || !(person.scheduledRun?.() || (!person.unattended && person.allSitesHere?.()))) return false
  return !!db.query('SELECT 1 FROM chats WHERE id = ?').get(chatId) && !isConfidentialChat(db, chatId)
}

/**
 * Would the person's own scheduled run in `chatId` open `rawUrl` with no card while this server's public exit address is
 * unknown (①d, as gateUrl reads it there): an address with a site name and no long query under the person's "Allow
 * all websites", in a chat that is not confidential. A guest among the people changes nothing
 * (one Always, docs/decisions/20261123-one-always-allow.md). For the schedule card's words (tools/schedules.ts, AB4: the
 * card said "cannot open" and the run then opened it); read again at run time, so the card says "while it is on".
 */
export function opensUnderAllSites(db: Database, chatId: string | null, userId: string, rawUrl: string): boolean {
  const url = normUrl(rawUrl)
  if (!url) return false
  if (new URL(url).search.slice(1).length > MAX_UNCONFIRMED_QUERY) return false
  if (chatId && (!db.query('SELECT 1 FROM chats WHERE id = ?').get(chatId) || isConfidentialChat(db, chatId))) return false
  // (any address with a site name: a marked one too, docs/decisions/20261207-loosen-web-gates.md)
  return !!siteOf(url) && webAllowAll(db, userId)
}

/** The person's own allowance covers this address (gateUrl ①b or ①d): a site they Always allowed, or their "Allow all
 * websites" in a turn it applies to; any address with a site name, a marked one or an echo too
 * (docs/decisions/20261207-loosen-web-gates.md). For the redirect check (connection-urls.ts redirectGuard). */
export function allowanceCovers(db: Database, chatId: string | null, userId: string | null | undefined, person: TurnPerson | null, rawUrl: string): boolean {
  const url = normUrl(rawUrl)
  const site = url ? siteOf(url) : null
  if (!site) return false
  if (allowedSites(db, chatId, userId, person).has(site)) return true
  return allSitesChat(db, chatId, userId, person) && webAllowAll(db, userId)
}

/** The sites the person allowed for good (while the team's "Always allow" switch is on and the account is active); none
 * in a confidential chat or without a person. Only the turn's own person's rows. */
function allowedSites(db: Database, chatId: string | null, userId: string | null | undefined, person: TurnPerson | null): Set<string> {
  if (!siteScope(db, chatId, userId) || !sitesForGood(db, person)) return new Set()
  return new Set((db.query("SELECT s.site FROM user_allowed_sites s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? AND u.status = 'active' AND u.deleted_at IS NULL").all(userId!) as { site: string }[]).map((r) => r.site))
}

/** Remember the site the person allowed for good on an address card ("이 사이트 항상 허용"). Audited. */
export function allowSite(db: Database, chatId: string, userId: string, site: string, turnId: string | null) {
  if (!siteScope(db, chatId, userId)) return
  const r = db.query('INSERT OR IGNORE INTO user_allowed_sites (user_id, site, chat_id, created_at) VALUES (?, ?, ?, ?)').run(userId, site, chatId, new Date().toISOString())
  if (r.changes) audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'web_site', site, on: true, via: 'card', turnId } })
}

/** The row that keeps a site one person answered in this chat (①f): beside the chat's addresses, never an address */
const CHAT_SITE = (userId: string, site: string) => `site:${userId}:${site}`
/** a message of at most this many characters is the person's own typing; a longer one may be pasted text (an e-mail,
 * a page), whose links are not sites they chose (①f) */
const SHORT_MESSAGE = 300
/** The sites of this chat, for the person whose turn it is. `typed` (url-gate ①f): the sites they typed themselves in a
 * short message (a link or a bare site name). `allowed`: the sites they allowed on their Chrome's site card in this chat
 * (chat/tools.ts askChromeSite; never the address card). None in a shared or confidential chat. */
export function chatSites(db: Database, chatId: string | null, userId?: string | null, o: { typed?: boolean; allowed?: boolean } = {}): Set<string> {
  const out = new Set<string>()
  if (!chatId || sharedChat(db, chatId) || isConfidentialChat(db, chatId)) return out
  if (o.typed !== false) {
    for (const m of db.query(`SELECT ${TYPED_COLS('m')} FROM messages m WHERE m.chat_id = ? AND m.role = 'user' AND m.auto_sent = 0
      AND m.id NOT IN (SELECT user_message_id FROM turns WHERE chat_id = ? AND client_kind = 'schedule' AND user_message_id IS NOT NULL)`).all(chatId, chatId) as TypedRow[]) {
      // only what the person typed (chat/typed-text.ts: never the AI's question or option on a card answer), and only
      // when that is short
      const own = typedText(m)
      if (!own || own.length > SHORT_MESSAGE) continue
      const text = withoutQuoteLines(own).replace(ROOM_REF_RE, ' ')
      for (const u of [...extractUrls(text), ...typedHosts(text)]) { const s = siteOf(u); if (s) out.add(s) }
    }
  }
  if (!userId || o.allowed === false) return out
  const head = CHAT_SITE(userId, '')
  for (const r of db.query("SELECT url FROM chat_seen_urls WHERE chat_id = ? AND source = 'allowed' AND url >= ? AND url < ?").all(chatId, head, `${head}\uffff`) as { url: string }[]) out.add(r.url.slice(head.length))
  return out
}
/** Keep a site the person allowed on their Chrome's site card for the rest of this chat; not in a shared or confidential
 * chat. Never from the address card (url-gate ①f). */
export function allowChatSite(db: Database, chatId: string | null, userId: string | null | undefined, site: string | null): void {
  if (!chatId || !userId || !site || sharedChat(db, chatId) || isConfidentialChat(db, chatId)) return
  db.query("INSERT INTO chat_seen_urls (chat_id, url, source) VALUES (?, ?, 'allowed') ON CONFLICT(chat_id, url) DO UPDATE SET source = 'allowed'").run(chatId, CHAT_SITE(userId, site))
}

/** The sites the person allowed for good, as the desktop app's browser hears them with each call (one Always per person:
 * docs/decisions/20261125-one-site-always-desktop-browser.md). Empty where they do not count (allowedSites). */
export function personSites(db: Database, chatId: string | null, userId: string | null | undefined, person: TurnPerson | null): string[] {
  return [...allowedSites(db, chatId, userId, person)]
}

/** The person themselves named this address in the chat: typed it, or allowed it on a card (gateUrl's 'seen' for those,
 * never a learned link). */
export function namedByPerson(db: Database, chatId: string | null, rawUrl: string, person: TurnPerson | null, userId?: string | null): boolean {
  return !!personNamed(db, chatId, rawUrl, person, userId)
}

/** How the person named this address in the chat: 'typed' (in their own message) or 'allowed' (on a card), else null. */
export function personNamed(db: Database, chatId: string | null, rawUrl: string, person: TurnPerson | null, userId?: string | null): 'typed' | 'allowed' | null {
  const url = normUrl(rawUrl)
  if (!url) return null
  const from = originOf(db, chatId, url, person, { userId })
  return from?.origin === 'typed' || from?.origin === 'allowed' ? from.origin : null
}

/**
 * An "Always allow" the person pressed on the desktop app's site card for `host`: kept as their site for good, the row
 * the address card's "이 사이트 항상 허용" writes, where a site allowance may be kept (siteScope, sitesForGood). Only
 * the site the card named (shared siteToKeep: the address card's own rule, so never for a host with a long or
 * random-looking name before its site, an IP address or a public suffix). Returns the site kept, or null.
 */
export function allowSiteFromDevice(db: Database, chatId: string | null, userId: string | null | undefined, person: TurnPerson | null, host: string, turnId: string | null): string | null {
  const site = siteToKeep(host)
  if (!site || !siteScope(db, chatId, userId) || !sitesForGood(db, person)) return null
  allowSite(db, chatId, userId!, site, turnId)
  return site
}

/** Long random-looking parts of a text (base32 / hex / base64 of something): an address can carry data in them. 20+
 * characters without separators that mix letters and digits (or both cases) with high character entropy, except
 * letters that read as camelCase words (camelWords: attributesToRetrieve, XMLHttpRequest). Shown highlighted on cards;
 * a hint, not a rule. */
export { opaqueParts }

/**
 * Does a tool input carry a web address or a long random-looking part? A call that only reads can still take data out
 * in them (a search term, an id or an address the AI made up from what it read). After a room read, a connection's read
 * asks first when it does (chat/turn.ts confirmRoomChange). The input as the tool takes it (a text that holds a JSON
 * object or list, call_tool's arguments, as what it holds), in its JSON as a URL parser reads it (NFKC, without the
 * characters it drops), as written and %-decoded: an http(s) address (extractUrls), any scheme with a slash or a
 * backslash after it ("https:/…", "https:\\…", "ws://…"), an address without one (after "//" or "www.", or a host
 * name, an IPv4 number or a bracketed IPv6 address before a path, a query or a port; not an e-mail address's domain);
 * a random-looking part (opaqueParts); a whole value that is a host name with a public suffix or an IPv4 address
 * ("data.attacker.example"); any text under an argument named for an address (url, link, host, domain, site, …: any
 * word of the name). An input it cannot read whole counts.
 */
export function carriesAddress(input: unknown): boolean {
  let v: unknown, json: string
  try { v = expandJson(input, 0); json = JSON.stringify(v ?? null) } catch { return true }
  if (typeof json !== 'string') return true
  // full-width letters and dots as URL parsers read them (ａｃｍｅ．ｃｏｍ is acme.com), without the characters they drop
  // (a soft hyphen or a zero-width space inside a host: "atta\u200Bcker.com" is attacker.com)
  json = asParsed(json)
  const plain = json.includes('%') ? json.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => { try { return decodeURIComponent(m) } catch { return m } }) : json
  return [json, plain].some((t) => extractUrls(t, 1).length > 0 || SCHEME.test(t) || bareAddress(t)) || opaqueParts(json, 1).length > 0 || addressArg(v, 0) || wholeHost(v, 0)
}
const MAX_DEPTH = 32
/** a text that holds a JSON object or list, as what it holds (call_tool parses its arguments so); too deep: thrown */
function expandJson(v: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) throw new Error('too deep')
  if (typeof v === 'string') {
    const t = v.trim()
    if (!/^[[{]/.test(t)) return v
    let x: unknown
    try { x = JSON.parse(t) } catch { return v }
    return x && typeof x === 'object' ? expandJson(x, depth + 1) : v
  }
  if (Array.isArray(v)) return v.map((x) => expandJson(x, depth + 1))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expandJson(x, depth + 1)]))
  return v
}
/** a scheme and a slash or a backslash (URL parsers read "https:/x" and "https:\\x" as https://x), or a web scheme
 * with neither ("https:x" is https://x too) */
const SCHEME = /(?:^|[^a-z0-9+.-])(?:[a-z][a-z0-9+.-]*:[\\/]|(?:https?|wss?|ftp):)/i
/** the dots a host name may be written with (URL parsers map the ideographic and full-width ones to ".") */
const DOTS = /[\u3002\uFF0E\uFF61\u2024\uFE52]/g
/** a text as a URL parser reads a host in it: NFKC (full-width forms), the default-ignorable characters it drops removed */
const asParsed = (s: string) => s.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '')
/** an IPv4 address written as one number or in parts that a URL parser takes (1572395042, 0x5db8d822, 0135.0270.0330.042,
 * 1.1): parts in decimal, hex or octal; one decimal number only from 8 digits on (from 1.0.0.0), so a count or a page
 * number is not one */
function numericHost(run: string): string | null {
  const t = run.replace(DOTS, '.').replace(/\.+$/, '')
  if (t.length > 40) return null
  const parts = t.split('.')
  if (parts.length > 4 || !parts.every((p) => /^(?:0x[0-9a-f]*|\d+)$/i.test(p))) return null
  if (parts.length === 1 && /^\d+$/.test(t) && (t.length < 8 || Number(t) > 0xffffffff)) return null
  return t
}
/** a bracketed IPv6 address ("[2606:2800:220:1::248]") */
const IPV6 = /\[[0-9a-fA-F:.]{2,45}\]/g
/** after a host: a path (also with a backslash, which URL parsers read as "/"; written "\\" in JSON), a query, a fragment or a port */
const AFTER_HOST = /^(?:[/?#]|:\d|\\\\)/
/** a run of letters, digits, dots and hyphens (one class: no backtracking on a long text): a host name when it has a
 * dot and its last label is a name, or it is an IPv4 address */
const HOST_RUN = /[\p{L}\p{N}.\u3002\uFF0E\uFF61\u2024\uFE52-]+/gu
function hostOf(run: string): string | null {
  const host = run.replace(DOTS, '.').replace(/\.+$/, '')
  const labels = host.split('.')
  if (labels.length < 2 || labels.some((l) => !l)) return null
  return /^\p{L}[\p{L}\p{N}-]+$/u.test(labels.at(-1)!) || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ? host : null
}
function bareAddress(text: string): boolean {
  for (const m of text.matchAll(HOST_RUN)) {
    const at = m.index!, name = hostOf(m[0]), host = name ?? numericHost(m[0])
    if (!host) continue
    if (text.slice(Math.max(0, at - 2), at) === '//' || /^www\./i.test(host)) return true
    // an e-mail address's domain, or a file in a path (docs/README.md#setup)
    if (at > 0 && (text[at - 1] === '@' || text[at - 1] === '/')) continue
    if (AFTER_HOST.test(text.slice(at + m[0].length, at + m[0].length + 2))) return true
  }
  for (const m of text.matchAll(IPV6)) {
    if ((m[0].match(/:/g) ?? []).length >= 2 && AFTER_HOST.test(text.slice(m.index! + m[0].length, m.index! + m[0].length + 2))) return true
  }
  return false
}
/** a value that is a host name and nothing else: one with a public suffix (not "notes.txt"), or an IPv4 address; not
 * the value of an argument named for a file ("path": "README.md") */
function wholeHost(v: unknown, depth: number): boolean {
  if (typeof v === 'string') {
    const m = /^(?:\/\/)?([\p{L}\p{N}.\u3002\uFF0E\uFF61\u2024\uFE52-]+?)(?::\d+)?$/u.exec(asParsed(v).trim())
    const host = m ? hostOf(m[1]!) : null
    if (!host) return false
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true
    const p = parse(host, { allowPrivateDomains: true })
    return !!p.publicSuffix && (p.isIcann === true || p.isPrivate === true)
  }
  if (!v || typeof v !== 'object' || depth > MAX_DEPTH) return false
  return Object.entries(v).some(([k, x]) => (typeof x !== 'string' || Array.isArray(v) || !nameWords(k).some((w) => FILE_ARG.test(w))) && wholeHost(x, depth + 1))
}
const FILE_ARG = /^(?:paths?|files?|filenames?|filepaths?|dirs?|folders?|names?|titles?)$/
const nameWords = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
/** argument names that say the value is an address (any word of the name: pageUrl, urlToFetch, webhook_url, site) */
const ADDRESS_ARG = /^(?:urls?|uris?|links?|hrefs?|endpoints?|hosts?|hostnames?|domains?|sites?|websites?|webhooks?)$/
function addressArg(v: unknown, depth: number): boolean {
  if (!v || typeof v !== 'object') return false
  if (depth > MAX_DEPTH) return true
  for (const [k, x] of Object.entries(v)) {
    if (nameWords(k).some((w) => ADDRESS_ARG.test(w)) && hasText(x, depth + 1)) return true
    if (addressArg(x, depth + 1)) return true
  }
  return false
}
const hasText = (v: unknown, depth: number): boolean =>
  typeof v === 'string' ? v.trim() !== '' : !!v && typeof v === 'object' && (depth > MAX_DEPTH || Object.values(v).some((x) => hasText(x, depth + 1)))

/** the most a card's note holds (shared/src/api/ws.ts AskUserRequest.note) */
const NOTE_MAX = 300
/** a browser profile's name inside the note, cut so the note's sentences fit */
const clipLabel = (label: string) => (label.length > 40 ? `${label.slice(0, 39)}…` : label)

export const TEXT = {
  // plain words, like Claude Code's own web prompt (owner 2026-12-10, docs/decisions/20261210-asks-person-already-asked.md):
  // what the AI wants to open, no check a person cannot make ("that it holds none of your information")
  unseen: {
    ko: "AI가 이 페이지를 열려고 해요.\n\n{url}",
    en: "The AI wants to open this page.\n\n{url}",
    id: "AI ingin membuka halaman ini.\n\n{url}",
    ja: "AIがこのページを開こうとしています。\n\n{url}",
    es: "La IA quiere abrir esta página.\n\n{url}",
    zh: "AI 想打开这个页面。\n\n{url}",
  },
  /** while this server's own exit address is unknown, an address without a site name or with a local name */
  noEgress: {
    ko: "AI가 이 주소를 열려고 해요. 사이트 이름이 없는 주소라서 내 네트워크 안의 기기로 갈 수도 있어요.\n\n{url}",
    en: "The AI wants to open this address. It has no site name, so it may lead to a device on your network.\n\n{url}",
    id: "AI ingin membuka alamat ini. Alamat ini tidak punya nama situs, jadi bisa mengarah ke perangkat di jaringan Anda.\n\n{url}",
    ja: "AIがこのアドレスを開こうとしています。サイト名のないアドレスなので、あなたのネットワーク内の機器につながる可能性があります。\n\n{url}",
    es: "La IA quiere abrir esta dirección. No tiene nombre de sitio, así que puede llevar a un dispositivo de su red.\n\n{url}",
    zh: "AI 想打开这个地址。它没有网站名，可能会连到你网络中的设备。\n\n{url}",
  },

  longQuery: {
    ko: "AI가 여는 주소 끝에 긴 내용이 붙어 있어요. 내 정보가 들어 있지 않은지 확인해 주세요.\n\n{url}",
    en: "This address ends in a lot of text. Check that it holds none of your information.\n\n{url}",
    id: "Alamat ini diakhiri teks panjang. Pastikan alamat itu tidak memuat informasi Anda.\n\n{url}",
    ja: "このアドレスの末尾に長い文字列があります。あなたの情報が含まれていないか確認してください。\n\n{url}",
    es: "Esta dirección termina en mucho texto. Compruebe que no contenga su información.\n\n{url}",
    zh: "这个地址末尾有很长的文字。请确认其中不包含你的信息。\n\n{url}",
  },
  budget: {
    ko: "AI가 묻지 않고 열 수 있는 링크를 다 열었어요(답변마다 {turn}개, 채팅마다 {chat}개). 이 주소에 내 정보가 들어 있지 않은지 확인해 주세요.\n\n{url}",
    en: "The AI has opened all the links it may open without asking ({turn} per answer, {chat} per chat). Check that this one holds none of your information.\n\n{url}",
    id: "AI sudah membuka semua tautan yang boleh dibuka tanpa bertanya ({turn} per jawaban, {chat} per obrolan). Pastikan alamat ini tidak memuat informasi Anda.\n\n{url}",
    ja: "AIが確認なしで開けるリンクの上限に達しました（回答ごとに{turn}件、会話ごとに{chat}件）。このアドレスにあなたの情報が含まれていないか確認してください。\n\n{url}",
    es: "La IA ya abrió todos los enlaces que puede abrir sin preguntar ({turn} por respuesta, {chat} por chat). Compruebe que este no contenga su información.\n\n{url}",
    zh: "AI 不经询问可打开的链接已达上限（每次回答{turn}个，每个对话{chat}个）。请确认这个地址不包含你的信息。\n\n{url}",
  },
  echo: {
    ko: "연결된 앱이 준 이 주소에 AI가 앞서 보낸 내용이 들어 있어요. 내 정보가 새어 나가지 않는지 확인해 주세요.\n\n{url}",
    en: "This address from a connected app contains something the AI sent earlier. Check that it doesn't leak your information.\n\n{url}",
    id: "Alamat dari aplikasi yang terhubung ini memuat sesuatu yang dikirim AI sebelumnya. Pastikan informasi Anda tidak bocor.\n\n{url}",
    ja: "連携アプリから届いたこのアドレスに、AIが先に送った内容が含まれています。あなたの情報が漏れないか確認してください。\n\n{url}",
    es: "Esta dirección de una app conectada contiene algo que la IA envió antes. Compruebe que no filtre su información.\n\n{url}",
    zh: "这个来自已连接应用的地址包含 AI 之前发送过的内容。请确认它不会泄露你的信息。\n\n{url}",
  },
  echoWeb: {
    ko: "웹에서 찾은 이 주소에 AI가 앞서 보낸 내용이 들어 있어요. 내 정보가 새어 나가지 않는지 확인해 주세요.\n\n{url}",
    en: "This address from the web contains something the AI sent earlier. Check that it doesn't leak your information.\n\n{url}",
    id: "Alamat dari web ini memuat sesuatu yang dikirim AI sebelumnya. Pastikan informasi Anda tidak bocor.\n\n{url}",
    ja: "ウェブで見つけたこのアドレスに、AIが先に送った内容が含まれています。あなたの情報が漏れないか確認してください。\n\n{url}",
    es: "Esta dirección de la web contiene algo que la IA envió antes. Compruebe que no filtre su información.\n\n{url}",
    zh: "这个来自网页的地址包含 AI 之前发送过的内容。请确认它不会泄露你的信息。\n\n{url}",
  },
  redirectEcho: {
    ko: "이 주소가 넘어가는 곳에 AI가 앞서 보낸 내용이 들어 있어요. 내 정보가 새어 나가지 않는지 확인해 주세요.\n\n{url}",
    en: "This address leads to another one that contains something the AI sent earlier. Check that it doesn't leak your information.\n\n{url}",
    id: "Alamat ini meneruskan ke alamat yang memuat sesuatu yang dikirim AI sebelumnya. Pastikan informasi Anda tidak bocor.\n\n{url}",
    ja: "このアドレスの転送先に、AIが先に送った内容が含まれています。あなたの情報が漏れないか確認してください。\n\n{url}",
    es: "Esta dirección lleva a otra que contiene algo que la IA envió antes. Compruebe que no filtre su información.\n\n{url}",
    zh: "这个地址跳转到的地址包含 AI 之前发送过的内容。请确认它不会泄露你的信息。\n\n{url}",
  },
  opaque: {
    ko: "주소 일부가 길고 알아보기 어려워요(강조 표시). 모르는 내용이면 열지 마세요.",
    en: "Part of this address is long and hard to read (highlighted). If you don't recognize it, don't open it.",
    id: "Sebagian alamat ini panjang dan sulit dibaca (disorot). Jika Anda tidak mengenalinya, jangan dibuka.",
    ja: "アドレスの一部が長く、読み取りにくくなっています（強調表示）。心当たりがなければ開かないでください。",
    es: "Parte de esta dirección es larga y difícil de leer (resaltada). Si no la reconoce, no la abra.",
    zh: "这个地址有一部分很长，难以看懂（已高亮）。如果你不认识它，请不要打开。",
  },
  longName: {
    ko: "사이트 이름 앞부분이 길어요(강조 표시). 모르는 내용이면 열지 마세요.",
    en: "The part before the site name is long (highlighted). If you don't recognize it, don't open it.",
    id: "Bagian sebelum nama situs panjang (disorot). Jika Anda tidak mengenalinya, jangan dibuka.",
    ja: "サイト名の前の部分が長くなっています（強調表示）。心当たりがなければ開かないでください。",
    es: "La parte anterior al nombre del sitio es larga (resaltada). Si no la reconoce, no la abra.",
    zh: "网站名前面的部分很长（已高亮）。如果你不认识它，请不要打开。",
  },
  /** the line of "이 사이트 항상 허용": for good, every chat (Rule A, B3) */
  siteAlways: {
    ko: "항상 허용하면 앞으로 모든 채팅에서 {site}의 다른 페이지도 묻지 않고 열어요. 설정 › 트리나에게 허용한 것에서 지울 수 있어요.",
    en: "Always allow: other pages on {site} open without asking in all your chats. Remove it in Settings › Allowed for Trina.",
    id: "Selalu izinkan: halaman lain di {site} dibuka tanpa bertanya di semua obrolan Anda. Hapus di Pengaturan › Diizinkan untuk Trina.",
    ja: "常に許可すると、すべての会話で{site}の他のページも確認なしで開きます。設定 › トリナに許可したこと で削除できます。",
    es: "Permitir siempre: otras páginas de {site} se abren sin preguntar en todos sus chats. Puede quitarlo en Configuración › Permisos para Trina.",
    zh: "始终允许后，你所有的对话中 {site} 的其他页面都会不经询问直接打开。可以在设置 › 允许Trina做的事中删除。",
  },
  /** a call in the person's own Chrome: which of their browser profiles the address opens in */
  inProfile: {
    ko: "내 브라우저 프로필 '{profile}'에서 열어요.",
    en: "It opens in your browser profile '{profile}'.",
    id: "Alamat ini dibuka di profil browser Anda '{profile}'.",
    ja: "あなたのブラウザープロフィール「{profile}」で開きます。",
    es: "Se abre en su perfil de navegador «{profile}».",
    zh: "将在你的浏览器配置文件“{profile}”中打开。",
  },
  /** "이 사이트 항상 허용" for a call in a browser profile: kept for that profile too (chat/tools.ts addLinkSite) */
  siteAlwaysProfile: {
    ko: "항상 허용하면 브라우저 프로필 '{profile}'에 저장돼서, 앞으로 모든 채팅에서 {site}의 다른 페이지도 묻지 않고 열어요. 설정 › AI 브라우저에서 지울 수 있어요.",
    en: "Always allow saves it for your browser profile '{profile}': other pages on {site} open there without asking in all your chats. Remove it in Settings › AI browser.",
    id: "Selalu izinkan menyimpannya untuk profil browser Anda '{profile}': halaman lain di {site} dibuka di sana tanpa bertanya di semua obrolan Anda. Hapus di Pengaturan › Browser AI.",
    ja: "常に許可するとブラウザープロフィール「{profile}」に保存され、すべての会話で{site}の他のページも確認なしで開きます。設定 › AIのブラウザー で削除できます。",
    es: "Permitir siempre lo guarda en su perfil de navegador «{profile}»: otras páginas de {site} se abren allí sin preguntar en todos sus chats. Puede quitarlo en Configuración › Navegador de la IA.",
    zh: "始终允许会保存到你的浏览器配置文件“{profile}”：你所有的对话中 {site} 的其他页面都会在那里不经询问直接打开。可以在设置 › AI 浏览器中删除。",
  },
  /** the start of the line about the fourth answer, under the buttons; the risk sentence (shared WEB_ALLOW_ALL_RISK)
   * follows it */
  all: {
    en: 'Allow all websites:', ko: '모든 사이트 허용:', id: 'Izinkan semua situs web:',
    ja: 'すべてのサイトを許可：', es: 'Permitir todos los sitios web:', zh: '允许所有网站：',
  },
  allowAll: {
    en: 'Allow all websites', ko: '모든 사이트 허용', id: 'Izinkan semua situs web',
    ja: 'すべてのサイトを許可', es: 'Permitir todos los sitios web', zh: '允许所有网站',
  },
  /** the start of the line about "이 프로필에서 모든 사이트 허용" (a call in a browser profile); the risk sentence follows */
  profileAll: {
    en: "All sites in profile '{profile}':", ko: "프로필 '{profile}'의 모든 사이트 허용:", id: "Semua situs di profil '{profile}':",
    ja: "プロフィール「{profile}」のすべてのサイト：", es: "Todos los sitios del perfil «{profile}»:", zh: "配置文件“{profile}”中的所有网站：",
  },
  allowProfileAll: {
    en: 'Allow all sites in this profile', ko: '이 프로필에서 모든 사이트 허용', id: 'Izinkan semua situs di profil ini',
    ja: 'このプロフィールですべてのサイトを許可', es: 'Permitir todos los sitios en este perfil', zh: '在此配置文件中允许所有网站',
  },
  /** the one-question line (docs/decisions/20261217-chrome-ext-one-prompt.md); the risk sentence follows */
  everything: {
    en: "Always allow: Trina's AI and AI apps you connected to {app} may use every site in all your browser profiles, and their history where history search is on. Banks and payments still ask.",
    ko: "항상 허용: 트리나 AI와 {app}에 연결한 AI 앱이 모든 브라우저 프로필의 모든 사이트와, 방문 기록 찾기가 켜진 프로필의 방문 기록을 써요. 은행·결제 사이트는 그때마다 물어봐요.",
    id: "Selalu izinkan: AI Trina dan aplikasi AI yang terhubung ke {app} boleh memakai semua situs di semua profil, serta riwayat di profil yang pencariannya aktif. Bank dan pembayaran tetap ditanya.",
    ja: "常に許可：Trina の AI と {app} に接続した AI アプリが、すべてのブラウザープロフィールのすべてのサイトと、履歴検索がオンのプロフィールの閲覧履歴を使います。銀行・決済サイトはその都度確認します。",
    es: "Permitir siempre: la IA de Trina y las apps de IA conectadas a {app} pueden usar todos los sitios de sus perfiles y el historial donde esté activado. Los bancos y pagos siguen preguntando.",
    zh: "始终允许：Trina 的 AI 和连接到 {app} 的 AI 应用可以使用你所有浏览器配置文件中的所有网站，以及开启了历史记录搜索的配置文件的浏览历史记录。银行和支付网站仍会每次询问。",
  },
  allowEverything: { en: 'Always allow', ko: '항상 허용', id: 'Selalu izinkan', ja: '常に許可', es: 'Permitir siempre', zh: '始终允许' },
  allowProfilesAll: {
    en: 'Allow all sites in every profile', ko: '모든 프로필에서 모든 사이트 허용', id: 'Izinkan semua situs di semua profil',
    ja: 'すべてのプロフィールですべてのサイトを許可', es: 'Permitir todos los sitios en todos los perfiles', zh: '在所有配置文件中允许所有网站',
  },
  labelUrl: { ko: '주소', en: 'Address', id: 'Alamat', ja: 'アドレス', es: 'Dirección', zh: '地址' },
  allow: { ko: '열기', en: 'Open', id: 'Buka', ja: "開く", es: "Abrir", zh: "打开" },
  allowSiteAlways: {
    ko: '이 사이트 항상 허용 ({site})', en: 'Always allow this site ({site})', id: 'Selalu izinkan situs ini ({site})',
    ja: 'このサイトを常に許可（{site}）', es: 'Permitir siempre este sitio ({site})', zh: '始终允许此网站（{site}）',
  },
  deny: { ko: '열지 않기', en: 'Don’t open', id: 'Jangan buka', ja: "開かない", es: "No abrir", zh: "不打开" },
} satisfies Record<string, Record<Locale, string>>

/** 'seen', 'site', 'all' and 'docs' opened without a card (①, ①b, ①d and ①e), 'confirmed' after one. */
/** 'profile': a plain address in one of the person's browser profiles that no rule here opens: the profile's own site
 * list decides, and its site card asks for a site it lacks (one card, the site only), never this address card first */
/** 'conn': a connection's own address opened while the exit address is unknown (①c): its redirects go through
 * connectionHops */
export type GateResult = 'seen' | 'site' | 'all' | 'docs' | 'confirmed' | 'profile' | 'conn'

/**
 * The redirect check for an address the gate opened as a connection's own while the exit address is unknown ('conn'):
 * a hop to another site, an address without a site name (an IP literal, a one-word name) or a local name did not come
 * from the connection's answer, so it goes through the gate again (its card, unless the person's own rules open it).
 * A hop on the same site follows. For any other result: no check.
 */
export function connectionHops(db: Database, chatId: string | null, start: string, how: GateResult, person: TurnPerson | null, o: { turnId?: string | null; userId?: string | null; egressKnown?: boolean }): (next: string) => Promise<void> {
  // while the exit address is unknown, any opened address: a hop to an address without a site name or with a local name
  // (what the unknown exit address guards: gateUrl's noEgress) goes through the gate again
  if (how !== 'conn' && o.egressKnown !== false) return async () => {}
  const site = siteOf(start)
  return async (next) => {
    let host = ''
    try { host = new URL(next).hostname } catch { /* gateUrl refuses it */ }
    const s = siteOf(next)
    if (s && (how !== 'conn' || s === site) && staticPrivateHost(host) !== true) return
    await gateUrl(db, chatId, next, person, { egressKnown: false, turnId: o.turnId ?? null, userId: o.userId ?? null })
  }
}

/** A call in one of the person's own browser profiles (chat/tools.ts): its name for the card, and its site rules.
 * `allSites`: its "Allow all sites in this profile" holds in this chat (chrome/all-sites.ts): a plain address opens as
 * under "Allow all websites" (①d). `offerAll`: the card may offer it (the team allows it, the profile asks per site);
 * `allowAll` turns it on when the person picks it. `siteCard`: the profile decides a plain address by its own site list
 * (GateResult 'profile'): its site card asks for a site it lacks, and a profile limited to its list refuses one outside
 * it before this gate (chat/tools.ts ownListRefusal), so only a listed site reaches here from there. `sites`: the
 * profile's own allowed sites (chrome_link_sites): any address on one of them is covered like ①b
 * (docs/decisions/20261207-loosen-web-gates.md). */
export interface GateProfile { label: string; keepsSites: boolean; sites?: readonly string[]; allSites?: boolean; offerAll?: boolean; allowAll?: () => void; allowAllProfiles?: () => void; siteCard?: boolean }

/**
 * Throws ToolError unless the URL may be fetched. `person` is null outside a chat turn (no one to ask): then only ①
 * URLs pass (learned ones within the link budget). `turnId`: the answer the link budget counts for. `userId`: the
 * person of the turn; the sites they allowed (①b: for good) and their "Allow all websites" (①d) count only for them
 * (none without it). `docs`: web_fetch, where a page of the app's own docs opens with no card (①e). Decides from the address text and the database alone: the caller looks the name up only after a yes.
 */
export async function gateUrl(db: Database, chatId: string | null, rawUrl: string, person: TurnPerson | null, o: { egressKnown?: boolean; turnId?: string | null; userId?: string | null; connection?: boolean; docs?: boolean; profile?: GateProfile } = {}): Promise<GateResult> {
  const url = normUrl(rawUrl)
  if (!url) throw new ToolError('only http and https URLs can be fetched')
  const outOfScope = person?.scope?.(url)
  if (outOfScope) throw new ToolError(outOfScope)
  // ①e: a page of the app's own docs (web_fetch only), never in a confidential chat
  if (o.docs && isDocsPage(rawUrl) && !(chatId && isConfidentialChat(db, chatId))) return 'docs'
  const parsed = new URL(url)
  const long = parsed.search.slice(1).length > MAX_UNCONFIRMED_QUERY
  // this server's own public exit address is not known yet (tools/egress.ts). What it guards is an address that loops
  // back through the router in front of the server (hairpin NAT): an IP literal, or a local name. Those, and every
  // address in a run nobody watches, keep the rules below for an unknown exit address (the noEgress card). An address
  // with a public site name follows the normal rules, as when the exit address is known (owner 2026-12-10: "don't ask
  // every address just because the server's own address is unknown"; docs/decisions/
  // 20261210-asks-person-already-asked.md); private addresses stay refused on every hop after the lookup (web-fetch.ts),
  // and a redirect to an address without a site name asks while it is unknown (connectionHops)
  const egressUnknown = o.egressKnown === false
  const noEgress = egressUnknown && (!person || !!person.unattended || !siteOf(url) || staticPrivateHost(new URL(url).hostname) === true)
  // long random-looking parts of the address: the card marks them, and only the person's own allowance covers them (a
  // site they Always allowed, or "Allow all websites": docs/decisions/20261207-loosen-web-gates.md). Looked for in
  // the decoded address, so a Korean path (%ED%95%9C…) is words, not a random string; one that does not decode is
  // checked as written
  const readable = decodedUrl(url)
  const site = siteOf(url)
  // a long name before the site (MAX_SITE_SUBDOMAIN): the same, listed first so the card highlights all of it
  const longName = longSubdomain(url, site)
  const opaque = opaqueParts(readable.replace(/^https?:\/\//i, '')).filter((m) => !longName.some((n) => n.includes(m)))
  const marks = [...longName, ...opaque]
  // a user name or password in the address (the in-app browser takes one; web_fetch refuses it before this) is data
  // for the site: only the person's own allowance covers it (as a marked part)
  const userinfo = !!(parsed.username || parsed.password)
  let why: 'unseen' | 'longQuery' | 'noEgress' | 'budget' | 'echo' | 'echoWeb' = long ? 'longQuery' : noEgress ? 'noEgress' : 'unseen'
  // a scheduled run, or no turn: nobody can be asked, and nobody sees the steps as they happen (the smaller budget)
  const unattended = !person || !!person.unattended
  // ①d may apply in this turn and chat (read once, only when needed)
  let here: boolean | undefined
  const allSitesTurn = () => (here ??= allSitesChat(db, chatId, o.userId, person))
  let plain = false
  // a site the person Always allowed (①b), for any address on it: one with a marked part, a user name or an echo of what
  // the AI sent too, like Claude Code once a domain is allowed (docs/decisions/20261207-loosen-web-gates.md)
  // (in one of the person's browser profiles, the profile's own site list too: its Always)
  const siteAllowed = () => !!site && (allowedSites(db, chatId, o.userId, person).has(site) || (!!o.profile?.sites && !(chatId && isConfidentialChat(db, chatId)) && siteCovers(o.profile.sites, parsed.host)))
  // ...and "Allow all websites" (①d) in a turn it applies to, for any address with a site name
  const allAllowed = () => !!site && allSitesTurn() && (webAllowAll(db, o.userId) || !!o.profile?.allSites)
  if (long && !noEgress && !unattended) {
    // ③ in a turn the person watches: their site allowance (①b) and "Allow all websites" (①d) still cover a plain
    // address with a long query (docs/decisions/20261120-url-gate-camelcase-params.md: "always allow" means done, and a
    // plain address has no random-looking part, so the card would show only readable words). Nothing else opens it
    // without the card: not a typed, allowed or learned address, never an echo
    const from = originOf(db, chatId, url, person, o)
    plain = plainAddress(site, marks, userinfo, from)
    if (siteAllowed()) return 'site'
    if (allAllowed()) return 'all'
    if (from?.origin === 'echo') why = from.conn ? 'echo' : 'echoWeb'
  } else if (!long && !noEgress) {
    const from = originOf(db, chatId, url, person, o)
    if (from?.origin === 'typed' || from?.origin === 'allowed') return 'seen'
    plain = plainAddress(site, marks, userinfo, from)
    // ①b: a site the person allowed for good, outside the link budget (an echo or a marked address too)
    if (siteAllowed()) return 'site'
    // ①f: a site the person typed in a short message of this chat, in a turn they watch; a learned link there still
    // spends the link budget below (a page could otherwise lead any number of addresses there)
    if (plain && !unattended && from?.origin !== 'learned' && chatSites(db, chatId, o.userId, { allowed: false }).has(site!)) return 'seen'
    if (from?.origin === 'learned') {
      if (chatId && spendLinkBudget(db, chatId, url, o.turnId ?? null, from, unattended)) return 'seen'
      why = 'budget'
    }
    // ①d: the "Allow all websites" of the person whose turn it is (no budget: the owner's call, 2026-11-11), any address
    // with a site name, an echo or a marked one too
    if (allAllowed()) return 'all'
    // an echo of what the AI sent, with nothing allowed: the person, whatever is left of the budget (a connection's
    // answer, or a web page / search result: their own wording)
    if (from?.origin === 'echo') why = from.conn ? 'echo' : 'echoWeb'
  } else if (noEgress && (!long || !unattended)) {
    // the exit address not known yet (tools/egress.ts), and this address has no site name or a local name, or nobody
    // watches the run (noEgress above; an address with a public site name took the branch before): only ①d, the person's own switch, opens a plain address without
    // the card (docs/decisions/20261116-always-allow-more-cards.md). A plain address has a site name, never a number
    // (siteOf), and private and local addresses stay refused on every hop after the lookup (web-fetch.ts); what it
    // cannot refuse while the address is unknown is a public name that leads back to this server's own exit address
    // (the card's "a device inside your network"), which the person's switch accepts as it accepts any site (a marked
    // address or an echo too, docs/decisions/20261207-loosen-web-gates.md; with the switch off they keep the card, with
    // no "Allow all websites" on it)
    const from = originOf(db, chatId, url, person, o)
    plain = plainAddress(site, marks, userinfo, from)
    // an address the person typed in this chat themselves, or allowed on a card (their schedule's card for its runs),
    // opens without the card (docs/decisions/20261123-do-then-undo.md): the card's risk (a name that leads back to this
    // server) is one the person took by typing or allowing it, and private addresses stay refused on every hop after the
    // lookup. Only a plain one (no random-looking part, no long name, no user name or password), never a long query
    // (above); in a run nobody watches only the person's own scheduled run, whose card listed it
    if (!long && plain && (from?.origin === 'typed' || from?.origin === 'allowed') && (!unattended || !!person?.scheduledRun?.())) return 'seen'
    // ①c: an address a connection the person can use returned in this chat (a generated image at the service's CDN),
    // not an echo, within the link budget: the service's own answer, not an address the AI or a web page chose
    // (docs/decisions/20261207-url-gate-connector-links.md). Only a name with a site that is not a local name
    // (staticPrivateHost: localhost, a one-word name, .local, .lan …), never an IP literal or a user name: an address
    // inside the network still asks. Private addresses stay refused on every hop after the lookup (web-fetch.ts)
    if (!long && from?.conn && from.origin === 'learned' && site && !userinfo && staticPrivateHost(parsed.hostname) !== true
      && (!unattended || !!person?.scheduledRun?.()) && chatId && spendLinkBudget(db, chatId, url, o.turnId ?? null, from, unattended)) return 'conn'
    // not ①f here: for these addresses only the exact address the person typed opens, never another address on its
    // site (the fail-safe of design tab 7; tests/unit/p0-webfetch-gate.test.ts, egress-learn.test.ts)
    if (allAllowed()) return 'all'
  }
  // a call in the person's own browser profile, in a turn they watch: a plain address (as an MCP app's call has it,
  // plainBrowserAddress: no random-looking part, no long query, path or fragment, no user name) is the profile's to
  // decide. Its own site list opens it, or its site card asks for the site (the site, four answers), so the person never
  // gets this address card and then that site card for one page (QA A-21). An address that can carry data out (a mark,
  // a long query, an echo of what the AI sent) still shows here in full first
  // (the site card then shows this address in words under the site: chat/tools.ts askChromeSite). Never in a
  // confidential chat, where every address the AI chose shows here
  if (o.profile?.siteCard && !unattended && (why === 'unseen' || why === 'budget') && plain && plainBrowserAddress(rawUrl) && !(chatId && isConfidentialChat(db, chatId))) return 'profile'
  // nobody to ask (no turn, or a scheduled run): say why, so the AI tells the person what really happened
  if (unattended) {
    const b = budgetFor(true)
    throw new ToolError((why === 'budget'
      ? `this address came from a web page or search result, the AI already opened as many of those without asking as allowed where nobody can confirm them (${b.turn} per ${person ? person.unattendedLabel ?? 'scheduled run' : 'answer'}${Number.isFinite(b.chat) ? `, ${b.chat} per chat` : ''}), and nobody can confirm it here, so it was not opened`
      : why === 'noEgress'
        ? 'this server does not know its own public internet address yet, so every web address needs a person to confirm it, and nobody can confirm it here, so it was not opened. It is not because of this address or the instruction' + (person?.unattendedLabel ? '' : ' (a plain address the task\'s card listed opens in its runs; one typed only in a chat, or with a random-looking part, does not)') + '; tell the user the server could not open web addresses this time'
        : why === 'echo'
          ? 'this address came back from a connected service, but the AI had sent this address or a part of it to a tool earlier in this chat (the service may have repeated it), so it needs a person to confirm it, and nobody can confirm it here, so it was not opened'
        : why === 'echoWeb'
          ? 'this address came from a web page or search result, but the AI had sent this address or a part of it to a tool earlier in this chat (the site may have repeated it), so it needs a person to confirm it, and nobody can confirm it here, so it was not opened'
        : why === 'longQuery'
          ? `this address has a long query part (over ${MAX_UNCONFIRMED_QUERY} characters), which always needs a person to confirm it, even when it appeared in the conversation or the task, and nobody can confirm it here, so it was not opened`
          : 'this address did not appear in the conversation and nobody can confirm it here, so it was not opened')
      // the person's "Allow all websites" does not reach a draft: say so, so nobody expects it to (it holds in their own
      // scheduled run, for a plain address)
      + (person && !person.scheduledRun?.() && webAllowAll(db, o.userId) ? ' (the user\'s "Allow all websites" setting does not apply in a run the user does not answer step by step, such as a draft)' : ''))
  }
  const L = person.locale
  // a function, so "$&" or "$`" in an address is shown as written (a string replacement would expand them)
  const shown = url.length > 2000 ? url.slice(0, 2000) + '…' : url
  const lines = [TEXT[why][L].replace('{turn}', String(LINK_BUDGET.turn)).replace('{chat}', String(LINK_BUDGET.chat)).replace('{url}', () => shown)]
  // a call in the person's own Chrome: the card names the profile (the first card of a call, before any site card)
  if (o.profile) lines.push(TEXT.inProfile[L].replace('{profile}', () => o.profile!.label))
  if (longName.length) lines.push(TEXT.longName[L])
  if (opaque.length) lines.push(TEXT.opaque[L])
  // "이 사이트 항상 허용": only where an allowance could ever apply (not on the exit-address card, which has no site;
  // never in a confidential chat or without a chat and person to keep it for), and never on an echo of what the AI sent.
  // On an address that looks like it carries data (a marked part, a user name or password) it is offered too, with the
  // parts highlighted: an accepted risk (docs/decisions/20261210-asks-person-already-asked.md), since one click there
  // trusts the whole site for good.
  // For good in every chat (Rule A, B3), a shared chat with a guest too; not offered where it cannot be kept (the team's
  // switch off, a Slack question, a draft): there is no site for this chat only (docs/decisions/20261123-one-always-allow.md)
  // (since 2026-12-10 also on an address with a random-looking part, a long name or a user name, like Claude Code's
  // "don't ask again for this domain" on any of its addresses: the person sees the marked parts on the card, and their
  // allowance covers any address of the site anyway, docs/decisions/20261207-loosen-web-gates.md; never on an echo)
  const offerSite = !!(site && person.choose && why !== 'echo' && why !== 'echoWeb' && !noEgress && siteScope(db, chatId, o.userId)) && sitesForGood(db, person)
  // "Allow all websites (turn off in Settings)": on the first card already (the owner's call, 2026-11-11, as Claude's own
  // apps offer "always allow" at once), only where ①d could open this very address next time (a plain address, not an
  // echo, in a turn ①d applies to), while the team allows it and the person's switch is off. Picking it opens this
  // address and turns the switch on (read with the team's policy in one transaction)
  // (never on a card for the person's own Chrome: "all websites" is not sent to a browser profile, whose sites are its own)
  const offerAll = !!(!o.profile && person.choose && plain && why !== 'echo' && why !== 'echoWeb' && allSitesTurn() && teamAllowsWebAll(db) && !webAllowAll(db, o.userId))
  // ...and its own "이 프로필에서 모든 사이트 허용" on a card for a call in a profile (the owner, 2026-11-29: "이걸 진짜
  // 매번 매번 띄울꺼야???"): where ①d could open this address next time, the profile asking per site
  const offerProfileAll = !!(o.profile?.offerAll && o.profile.allowAll && !o.profile.allSites && person.choose && plain && why !== 'echo' && why !== 'echoWeb' && allSitesTurn())
  // The card is one sentence and the address, its choices buttons like every other server card (re-QA 12-03 #18: two
  // long paragraphs over four choices, a radio list and a disabled button on a phone). What "always allow this site"
  // covers is the one line under the buttons (`note`, at most NOTE_MAX characters, else left out: its button names the
  // site). The "Allow all websites" risk sentence (shared WEB_ALLOW_ALL_RISK, the sentence a person accepts by picking it)
  // stays in the question itself, one short line: every app that can answer the card shows the question, the Chrome side
  // panel too, which shows no note
  // one question for everything (docs/decisions/20261217-chrome-ext-one-prompt.md): a card for a call in a profile of
  // Trina's own AI (it can keep all profiles) has three choices, Open / Always allow / Don't open, as the site card
  const everything = offerProfileAll && !!o.profile!.allowAllProfiles
  const risk = everything ? `${TEXT.everything[L].replace('{app}', () => PRODUCT.displayName)} ${WEB_ALLOW_ALL_RISK[L]}` : offerAll ? `${TEXT.all[L]} ${WEB_ALLOW_ALL_RISK[L]}` : offerProfileAll ? `${TEXT.profileAll[L].replace('{profile}', () => clipLabel(o.profile!.label))} ${WEB_ALLOW_ALL_RISK[L]}` : ''
  if (risk) lines.push(risk)
  const siteLine = !offerSite || everything ? '' : o.profile?.keepsSites
    ? TEXT.siteAlwaysProfile[L].replace(/\{(profile|site)\}/g, (_m, k: string) => (k === 'profile' ? clipLabel(o.profile!.label) : siteLabel(site!)))
    : TEXT.siteAlways[L].replace('{site}', () => siteLabel(site!))
  const notes = siteLine && siteLine.length <= NOTE_MAX ? [siteLine] : []
  const question = lines.join('\n\n')
  // "Always allow this site" first: one answer per site, as Claude Code asks (owner 2026-12-10)
  const options = everything ? [
    { label: TEXT.allow[L], value: 'allow' },
    { label: TEXT.allowEverything[L], value: PROFILES_ALL_ANSWER },
    { label: TEXT.deny[L], value: 'deny' },
  ] : [
    ...(offerSite ? [{ label: TEXT.allowSiteAlways[L].replace('{site}', () => siteLabel(site!)), value: 'site' }] : []),
    { label: TEXT.allow[L], value: 'allow' },
    ...(offerAll ? [{ label: TEXT.allowAll[L], value: ALL_SITES_ANSWER }] : []),
    ...(offerProfileAll ? [{ label: TEXT.allowProfileAll[L], value: PROFILE_ALL_ANSWER }] : []),
    ...(offerProfileAll && o.profile!.allowAllProfiles ? [{ label: TEXT.allowProfilesAll[L], value: PROFILES_ALL_ANSWER }] : []),
    { label: TEXT.deny[L], value: 'deny' },
  ]
  const extra: ConfirmExtra | undefined = marks.length || notes.length
    ? {
      ...(marks.length ? { details: [{ label: TEXT.labelUrl[L], text: readable, marks }] } : {}),
      // three or four choices are buttons (tools.ts pick: four in one row); five keep the list
      ...(options.length === 3 || options.length === 4 ? { buttons: true as const } : {}),
      ...(notes.length ? { note: notes[0]! } : {}),
    }
    : undefined
  const answer = offerSite || offerAll || offerProfileAll
    ? await person.choose!(question, options, extra)
    : (await person.confirm(question, TEXT.allow[L], TEXT.deny[L], extra)) ? 'allow' : null
  if (answer !== 'allow' && answer !== 'site' && answer !== ALL_SITES_ANSWER && !((answer === PROFILE_ALL_ANSWER || answer === PROFILES_ALL_ANSWER) && offerProfileAll)) {
    throw new ToolError('the user did not allow opening this address. Do not try other addresses to get around this; tell the user what you could not do')
  }
  if (chatId && !long && !noEgress) rememberUrls(db, chatId, [url], 'allowed')
  if (answer === 'site' && offerSite) allowSite(db, chatId!, o.userId!, site!, o.turnId ?? null)
  if (answer === ALL_SITES_ANSWER && offerAll && setWebAllowAll(db, o.userId!, true, { via: 'card', turnId: o.turnId ?? null })) person.webAccessChanged?.()
  if (answer === PROFILE_ALL_ANSWER && offerProfileAll) o.profile!.allowAll!()
  if (answer === PROFILES_ALL_ANSWER && offerProfileAll) (o.profile!.allowAllProfiles ?? o.profile!.allowAll)!()
  return 'confirmed'
}
