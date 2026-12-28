// The AI's browser in the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md). An extension the person
// links to this team (chrome-extension/) gets the browser tools' calls over its own WebSocket (CHROME_WS_PATH) instead
// of a desktop window, with the same BrowserCall / BrowserResult contract (shared/src/api/browser.ts). Owner: B
// (server/src/chrome/, routes/chrome.ts).
import { z } from 'zod'
import { BrowserResult, BrowserCall } from './browser'
import { Locale } from './common'
import { binary, endpoint, empty, stream } from './endpoint'
import { FRAME_POST_LIMIT } from './frame-post'

/** the extension's live connection: subprotocols CHROME_WS_PROTOCOL and CHROME_TOKEN_PREFIX + token */
export const CHROME_WS_PATH = '/api/chrome/ws'
export const CHROME_WS_PROTOCOL = 'mycel.chrome.v1'
/** the first frame must come this soon (it carries the token) */
export const CHROME_AUTH_WAIT_MS = 5000
/** one extension frame over HTTPS (body: a ChromeClientFrame; Authorization: Bearer <link token>) while its socket is open:
 * a frame of more than FRAME_POST_BYTES (frame-post.ts) goes this way when hello said `postFrames` (a relayed team's socket takes
 * at most 4 MB, docs/decisions/20261223-large-frames-over-http.md) */
export const CHROME_FRAMES_PATH = '/api/chrome/frames'
/** the team page that links a Chrome signed in to the team (`?challenge=`) and the page it moves to with the code in its fragment */
export const CHROME_CONNECT_PATH = '/connect-chrome'
export const CHROME_CONNECT_DONE_PATH = '/connect-chrome/done'
/** a link token, a code, the extension's verifier and its challenge (base64url sha256 of the verifier): 32 bytes, base64url */
export const ChromeSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
/** an unused link ends after this long */
export const CHROME_LINK_IDLE_DAYS = 30
/** a code lives this long */
export const CHROME_CODE_TTL_MS = 5 * 60_000

export const ChromeLinkLabel = z.string().trim().min(1).max(60).regex(/^[^\u0000-\u001f\u007f\u2028\u2029]+$/)
/** the Google account a browser profile is signed in to (chrome.identity), as the extension read it */
export const ChromeLinkEmail = z.string().trim().max(254).regex(/^[^\s@<>"]+@[^\s@<>"]+$/)
/** what the extension runs in: "Chrome on Mac", "Edge on Windows" */
export const ChromeBrowserName = z.string().trim().min(1).max(60).regex(/^[^\u0000-\u001f\u007f<>"]+$/)
/**
 * Which profile of which computer a link made through the desktop app is (docs/decisions/20261130-browser-qa-run2.md):
 * `<computer>:<browser>/<dir>`, the computer a random id the app keeps (32 hex), the browser and the profile's folder.
 * The app knows the profile it opened; the page asks for the pair code with it and the link keeps it. Matching a link
 * to a profile by it never guesses by name (QA run 2: two profiles named "Your Chrome", the wrong row hidden).
 */
export const ChromeAppProfile = z.string().max(160).regex(/^[0-9a-f]{32}:(chrome|edge|brave)\/[^\u0000-\u001f\u007f/\\]{1,120}$/)
/**
 * A browser profile's own tag for this team (docs/decisions/20261130-browser-relink-and-phone.md): random, made and kept
 * by the team's Connect page (/connect-chrome) in that profile's storage for the team's address, which stays when the
 * extension is removed. The page asks for the pair code with it; a link of the same tag is renewed, not a second row.
 */
export const ChromeProfileTag = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
/** A one-time mark the extension writes into its own storage just before it spends a code (from its own icon): the
 * person's desktop app finds which profile holds it (docs/decisions/20261130-browser-relink-and-phone.md) */
export const ChromeMark = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
/** Why a linked profile is not connected (docs/decisions/20261207-browser-two-states.md): the desktop app of its computer
 * is not open (`no_app`), only an older one that cannot open it is (`old_app`), or the link does not know its computer
 * (`unknown`: linked from the extension's own icon), or the app opened it for the AI and its extension did not connect, and
 * has not connected since (`no_connect`: docs/decisions/20261224-browser-opened-not-connected.md) */
export const ChromeNotConnected = z.enum(['no_app', 'old_app', 'unknown', 'no_connect'])
export type ChromeNotConnected = z.infer<typeof ChromeNotConnected>
export const ChromeLink = z.object({
  id: z.string(),
  /** the profile's name (the person's, else its account's email, else "Chrome on Mac") */
  label: z.string(),
  /** the Google account the profile is signed in to, when the extension could read it */
  email: z.string().nullable(),
  /** "Chrome on Mac" */
  browser: z.string().nullable(),
  /** the profile of the computer the desktop app linked (ChromeAppProfile), null when it was linked from the extension's
   * own icon; an older server leaves it out */
  appProfile: z.string().nullable().optional(),
  createdAt: z.string(),
  lastSeenAt: z.string().nullable(),
  /** connected now */
  online: z.boolean(),
  version: z.string().nullable(),
  /** the sites the AI may use in this profile without asking (its Always answers and the ones the person added) */
  sites: z.array(z.string()),
  /** the person limited this profile to `sites`: anything else is refused there, never asked */
  onlyListed: z.boolean(),
  /** "Allow all sites in this profile": the AI uses any site there without asking (banking, payment and crypto sites
   * still ask; the extension's hard blocks stay). Never together with onlyListed. An older server leaves it out. */
  allSites: z.boolean().optional(),
  /** the team lets people turn allSites on (Admin › Team AI settings: Always allow and Allow all websites) */
  allSitesOffered: z.boolean().optional(),
  /** the AI may search this profile's browsing history (search_browser_history; Chrome still asks the person once).
   * The person turns it off in Settings › AI browser. An older server leaves it out. */
  history: z.boolean().optional(),
  /** Connected for the person (docs/decisions/20261207-browser-two-states.md): online, or closed while the desktop app
   * of the computer that holds it (0.43.0 or later) is open, which opens it by itself when the AI needs it. An older
   * server leaves it out (read `online`). */
  available: z.boolean().optional(),
  /** not available: why */
  notConnected: ChromeNotConnected.optional(),
})
export type ChromeLink = z.infer<typeof ChromeLink>
/** "Allow all sites and history in every profile" (docs/decisions/20261130-browser-all-profiles.md, 20261218-settings-switch-equals-always-allow.md): the person's choice for every
 * profile of theirs, linked now or later; a profile limited to its list stays limited. `offered`: the team lets people
 * turn it on. `on`: all it says holds (every site, the history yes and the AI apps' record); `sites`: every site holds
 * (the profiles follow it), also when a profile's history off took the rest away (an older server leaves it out:
 * read `on`). */
export const ChromeAllProfiles = z.object({ on: z.boolean(), sites: z.boolean().optional(), offered: z.boolean() })
export type ChromeAllProfiles = z.infer<typeof ChromeAllProfiles>
/** a person links at most this many browser profiles */
export const CHROME_LINKS_MAX = 20
export const ChromeSite = z.string().trim().toLowerCase().min(1).max(253).regex(/^[a-z0-9.-]+$/)

export const ChromeRedeemBody = z.strictObject({
  code: ChromeSecret,
  /** the secret whose sha256 (base64url) was the challenge the team page made the code for (PKCE) */
  verifier: ChromeSecret,
  label: ChromeLinkLabel,
  version: z.string().max(40).regex(/^[0-9A-Za-z.+-]+$/),
  /** the link token this install already holds, if any: that one link is replaced (not a second row for one profile) */
  previous: ChromeSecret.optional(),
  email: ChromeLinkEmail.optional(),
  browser: ChromeBrowserName.optional(),
  /** the mark the extension just wrote into its own storage (ChromeMark); an older server refuses the field, so the
   * extension sends it again without it */
  mark: ChromeMark.optional(),
})
export const ChromeRedeemed = z.object({
  token: ChromeSecret,
  linkId: z.string(),
  /** the name the team keeps (the one sent, or with a number when another of the person's profiles has it) */
  label: z.string().optional(),
  /** whose AI drives this Chrome from now on, and in which team (the popup shows it) */
  user: z.object({ name: z.string(), username: z.string() }),
  team: z.object({ name: z.string() }),
  /** every host name of this team (its address, office and relay names): the extension never opens or sends to them */
  teamHosts: z.array(z.string().max(260)).max(50),
})
export type ChromeRedeemed = z.infer<typeof ChromeRedeemed>

// ---------------- browsing history (docs/decisions/20261129-browser-history-search.md) ----------------
/** at most this many pages (and as many closed tabs) in one search */
export const CHROME_HISTORY_MAX = 100
/** a search's words and a page's title, address as the extension sends them back at most */
export const CHROME_HISTORY_TEXT_MAX = 200
export const CHROME_HISTORY_TITLE_MAX = 300
export const CHROME_HISTORY_URL_MAX = 2048
/** one page of the history: its newest visit in the range asked (epoch ms) and how often it was visited in all */
export const ChromeHistoryItem = z.object({
  title: z.string().max(CHROME_HISTORY_TITLE_MAX),
  url: z.string().max(CHROME_HISTORY_URL_MAX),
  lastVisitTime: z.number(),
  visitCount: z.number().int().min(0),
})
/** a tab or window closed recently (chrome.sessions): when it was closed (epoch ms) */
export const ChromeClosedTab = z.object({ title: z.string().max(CHROME_HISTORY_TITLE_MAX), url: z.string().max(CHROME_HISTORY_URL_MAX), closedAt: z.number() })
/** how a search ended: ok; `needed` Chrome's permission is missing and the extension may not ask now (a scheduled run);
 * `denied` the person said no in Chrome now (or closed its window); `off` turned off for this profile;
 * `failed` Chrome's history did not answer */
export const ChromeHistoryOutcome = z.enum(['ok', 'needed', 'denied', 'off', 'failed'])
export const ChromeHistorySearch = z.object({
  type: z.literal('history.search'),
  /** unique per search; the answer names it */
  id: z.string().min(1).max(100),
  /** words to match in the title and the address ('' = every page in the range) */
  text: z.string().max(CHROME_HISTORY_TEXT_MAX),
  /** epoch ms (the server's clock, as a call's deadline) */
  startTime: z.number().optional(),
  endTime: z.number().optional(),
  max: z.number().int().min(1).max(CHROME_HISTORY_MAX),
  /** also the tabs closed recently */
  closed: z.boolean(),
  /** the extension may open its window that asks Chrome's permission (the person is in a chat now); else `needed` */
  ask: z.boolean(),
  /** Trina's own AI (docs/decisions/20261215-history-one-ask-all-profiles.md): `ask` the person has not said yes yet, so
   * the window, if it opens, asks once for every browser profile of theirs, always; `yes` they did, so no window asks
   * for it again (only Chrome's own prompt, in a profile that has not given its permission). Absent: this profile's own
   * yes (the person's MCP apps). An older extension ignores it. */
  all: z.enum(['ask', 'yes']).optional(),
  /** with `all: 'ask'`: the same Always allow also lets the AI use every site in all the person's profiles (one question
   * for sites and history, docs/decisions/20261217-chrome-ext-one-prompt.md); the window says so. Absent: history only
   * (the team does not let people allow all sites, or the person did already). An older extension ignores it. */
  sites: z.literal(true).optional(),
  /** the server stops waiting then (its clock) */
  deadline: z.number().int(),
})
export type ChromeHistorySearch = z.infer<typeof ChromeHistorySearch>
export const ChromeHistoryResult = z.object({
  type: z.literal('history.result'),
  id: z.string().min(1).max(100),
  outcome: ChromeHistoryOutcome,
  items: z.array(ChromeHistoryItem).max(CHROME_HISTORY_MAX).optional(),
  closed: z.array(ChromeClosedTab).max(CHROME_HISTORY_MAX).optional(),
  /** pages left out by the extension's own rules (team, account, banking and payment pages, non-web addresses) */
  hidden: z.number().int().min(0).optional(),
  /** the person pressed Allow on the window that asked for every profile (`all: 'ask'`): the server keeps that yes */
  allowedAll: z.literal(true).optional(),
  /** on `needed`: Chrome's own `history` permission is there in this profile (only the person's yes is missing) */
  permission: z.boolean().optional(),
  /** on `needed` after `ask`: the time ran out while another window that asks was still open in this profile, so this
   * search's own window never opened (not a window the person left unanswered) */
  waited: z.literal(true).optional(),
})
export type ChromeHistoryResult = z.infer<typeof ChromeHistoryResult>
/** what one extension version can do beyond the browser tools (the auth frame says it; an older one says nothing) */
export const ChromeFeature = z.enum(['history'])

// ---------------- the extension's WebSocket ----------------
/** server -> extension */
export const ChromeServerFrame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), linkId: z.string(), /** the profile's name as the team lists it (renamed in Settings) */ label: z.string().optional(), user: z.object({ name: z.string(), username: z.string() }), team: z.object({ name: z.string() }), teamHosts: z.array(z.string().max(260)).max(50), pingIntervalMs: z.number().int().positive(), /** the server's clock (epoch ms): a call's deadline is in it */ serverTime: z.number(),
    /** the person's language (their own, else the team's): the popup and pages speak it, not only the browser's */
    locale: Locale.optional(),
    /** this server handles run.stopped for every run (a chat's too: its answer stops and the AI asks what next); without
     * it the extension reports only `mcp:` runs (an older server closes the socket on a frame it does not know) */
    runStops: z.boolean().optional(),
    /** this server takes a side panel's key with an AI app's call (`run.panelKey`, docs/decisions/20261218-panel-local-tab.md):
     * without it the extension makes no key (an older server would drop it and the AI would look for a tab it never gets) */
    panelKeys: z.boolean().optional(),
    /** this server takes a frame over HTTPS too (POST CHROME_FRAMES_PATH with the link token): the extension sends a frame
     * larger than FRAME_POST_BYTES that way, which a team reached through the relay would refuse on the socket
     * (docs/decisions/20261223-large-frames-over-http.md). Without it the extension sends every frame on the socket */
    postFrames: z.boolean().optional(),
    /** the person turned history search off for this profile (Settings › AI browser): the extension drops Chrome's
     * history permission. An older server leaves it out. */
    historyOff: z.boolean().optional(),
    /** the person's one Always allow (every site and the history in all their profiles) holds now: the AI apps on this
     * computer (the helper program) use it too, as Trina's AI does (docs/decisions/20261217-chrome-ext-one-prompt.md).
     * Only to an extension that said `features: ['consent']`; an older server leaves it out. */
    everything: z.boolean().optional() }),
  /** the same, when it changes while the profile is connected (only to an extension with `consent`) */
  z.object({ type: z.literal('consent'), everything: z.boolean() }),
  z.object({ type: z.literal('browser.call'), call: BrowserCall }),
  z.object({ type: z.literal('browser.cancel'), callId: z.string() }),
  z.object({ type: z.literal('pong'), t: z.number() }),
  /** the person renamed this profile in Settings › AI browser */
  z.object({ type: z.literal('label'), label: z.string() }),
  /** a run's work ended: `close` its MCP session ended (no call for a minute, or the app said so), so its window closes;
   * else a chat answer finished, so it no longer holds one of the profile's runs. An older extension ignores it. */
  z.object({ type: z.literal('run.end'), runId: z.string().min(1).max(100), close: z.boolean() }),
  /** search this profile's browsing history (only to an extension whose auth said `features: ['history']`) */
  ChromeHistorySearch,
  /** the person turned history search on or off for this profile in Settings › AI browser (off: drop Chrome's permission) */
  z.object({ type: z.literal('history.access'), on: z.boolean() }),
  /** the person's language changed while linked (their own choice, or the team default they follow): the popup and the
   * side panel speak it from now on (QA TC-9608). An older extension ignores it. */
  z.object({ type: z.literal('locale'), locale: Locale }),
  /** one of the person's own AI apps (over <app> MCP) needs their OK for a site in this profile: open the team's ask page
   * for it as a tab here (`<the link's own origin>/browser-ask/<id>`; the extension builds the address, never takes one).
   * Only to an extension that said `features: ['ask-tab']`. */
  z.object({ type: z.literal('ask.open'), id: z.string().regex(/^[0-9a-f]{32}$/) }),
])
export type ChromeServerFrame = z.infer<typeof ChromeServerFrame>
/** extension -> server */
export const ChromeClientFrame = z.discriminatedUnion('type', [
  /** the first frame, within CHROME_AUTH_WAIT_MS */
  z.object({ type: z.literal('auth'), token: ChromeSecret, version: z.string().max(40).optional(),
    /** what this version can do beyond the browser tools (history search). An older one leaves it out. */
    features: z.array(z.string().max(40)).max(20).optional() }),
  z.object({ type: z.literal('ping'), t: z.number() }),
  z.object({ type: z.literal('browser.ack'), callId: z.string().min(1).max(100) }),
  z.object({ type: z.literal('browser.result'), result: BrowserResult }),
  /** the person renamed this profile in the popup */
  z.object({ type: z.literal('label'), label: ChromeLinkLabel }),
  /** the person pressed Disconnect in the extension: the link ends */
  z.object({ type: z.literal('unlink') }),
  /** the person stopped a run (the popup's Stop, closing its window or the debugging bar): an MCP app's connection pauses
   * its browser calls (docs/decisions/20261128-mcp-browser-tools.md); a chat's running answer stops and asks what next.
   * Sent for `mcp:` runs (only a server that knows this frame makes them) and, when hello said `runStops`, for every run.
   * `closed`: its window closed (the person closed it, or quit the browser), not a Stop: an MCP app does not pause */
  z.object({ type: z.literal('run.stopped'), runId: z.string().min(1).max(100), closed: z.literal(true).optional() }),
  /** a history search's answer (only to a search the server sent) */
  ChromeHistoryResult,
  /** the extension's window that asks Chrome's history permission opened for this search: the chat says to look there */
  z.object({ type: z.literal('history.asking'), id: z.string().min(1).max(100) }),
])
export type ChromeClientFrame = z.infer<typeof ChromeClientFrame>
/** close codes: the token is unknown or revoked (the extension forgets it), replaced by a newer connection of the same link */
export const ChromeWsClose = { revoked: 4401, replaced: 4409, badRequest: 4400 } as const

/** A question a person's own MCP app (Claude Code, Codex, Claude) needs them to answer for their browser profiles
 * (docs/decisions/20261128-mcp-browser-tools.md): the page /browser-ask/:id shows it; the app never decides. */
export const BROWSER_ASK_PATH = '/browser-ask'
export const BrowserAskView = z.object({
  id: z.string(),
  /** the app as Settings › <app> MCP shows it */
  client: z.object({ name: z.string(), connectedAt: z.string(), connectionId: z.string() }),
  profile: z.string(),
  host: z.string(),
  /** the full address */
  url: z.string(),
  /** site: a site nobody allowed in that profile; address: an address that is not plain (a long query, random-looking
   * parts, a user name); office: an office-network address */
  kind: z.enum(['site', 'address', 'office']),
  /** Always allow is offered (it keeps this site for that profile) */
  always: z.boolean(),
  /** "Allow all sites in this profile" is offered (a site ask, while the team allows it) */
  allSites: z.boolean().optional(),
  /** ...and "모든 프로필에 적용" with it (decision all_profiles); an older server leaves it out */
  allProfiles: z.boolean().optional(),
  site: z.string().nullable(),
  expiresAt: z.string(),
})
export type BrowserAskView = z.infer<typeof BrowserAskView>
/** all: "Allow all sites in this profile"; all_profiles: the same in every profile of the person, now and later (only on a
 * site ask that offers it: BrowserAskView.allSites) */
export const BrowserAskDecision = z.enum(['once', 'always', 'all', 'all_profiles', 'no'])

/** Trina in Chrome's side panel (docs/decisions/20261129-chrome-side-panel.md): the panel of a linked profile signs in
 * with its link, no sign-in in the profile. A panel session reaches only the panel's endpoints
 * (server/src/auth/panel-endpoints.ts) and the realtime socket, and ends with its link. */
export const CHROME_PANEL_SESSION_HOURS = 12
/** live panel sessions per link (panels in several windows of one profile): past it the oldest ends */
export const CHROME_PANEL_SESSIONS_MAX = 3
export const ChromePanelSession = z.object({
  /** the session's bearer token (REST `Authorization: Bearer`, the realtime socket's bearer subprotocol) */
  token: z.string().regex(/^[A-Za-z0-9_-]{20,200}$/),
  expiresAt: z.string(),
})
export type ChromePanelSession = z.infer<typeof ChromePanelSession>

export const CHROME = {
  chromeLinks: endpoint({ method: 'GET', path: '/api/chrome/links', auth: 'user', owner: 'B', response: z.object({ links: z.array(ChromeLink), allProfiles: ChromeAllProfiles.optional() }), summary: 'The browser profiles (Chrome, Edge, Brave) this person linked to the team, each with its name, state and site rules. Every turn of theirs may use them (in the desktop app next to its own browser): the AI picks one per step.' }),
  chromeSetAllProfiles: endpoint({ method: 'PUT', path: '/api/chrome/all-profiles', auth: 'user', owner: 'B', body: z.strictObject({ on: z.boolean() }), response: ChromeAllProfiles, summary: 'Allow all sites and history in every profile, the same as the chat\'s Always allow: every browser profile of this person, linked now or later, lets the AI (Trina\'s and the AI apps connected to the team) use any site without asking unless that profile is limited to its own list, and search the history where that profile\'s history switch is on (banking, payment and crypto sites still ask; the extension\'s hard blocks stay). Off clears all of it. On: 403 while the team does not allow it (Admin › Team AI settings: Always allow and Allow all websites). Audited.' }),
  chromeUnlink: endpoint({ method: 'DELETE', path: '/api/chrome/links/:id', auth: 'user', owner: 'B', response: empty, status: 204, summary: 'Disconnect one of this person\'s Chromes: its token stops working and its connection closes at once. 404: not theirs.' }),
  chromeUpdateLink: endpoint({ method: 'PATCH', path: '/api/chrome/links/:id', auth: 'user', owner: 'B', body: z.strictObject({ label: ChromeLinkLabel.optional(), onlyListed: z.boolean().optional(), allSites: z.boolean().optional(), addSite: ChromeSite.optional(), removeSite: ChromeSite.optional(), history: z.boolean().optional(), appProfile: ChromeAppProfile.optional() }), response: ChromeLink, summary: 'Rename one of this person\'s browser profiles, name the profile of their computer it is (appProfile: the desktop app learned it from that profile\'s extension; the key leaves their other links), limit it to its site list, let the AI use all sites there without asking (allSites; 403 while the team does not allow it), add or remove a site the AI may use there without asking, or let the AI search that profile\'s browsing history or not (history; off also drops the extension\'s Chrome permission). 404: not theirs.' }),
  chromePair: endpoint({ method: 'POST', path: '/api/chrome/pair', auth: 'user', owner: 'B', body: z.strictObject({ challenge: ChromeSecret, appProfile: ChromeAppProfile.optional(), profileTag: ChromeProfileTag.optional() }), response: z.object({ code: ChromeSecret, expiresAt: z.string() }), summary: 'The signed-in team page in Chrome (/connect-chrome) makes a one-time code for the extension that opened it (bound to its challenge, 5 minutes); the page puts it only in the fragment of /connect-chrome/done. The desktop app\'s page names the profile it opened (appProfile: its computer, browser and folder); the Connect page in a profile names that profile\'s own tag (profileTag). The link keeps them, and a link of that same profile is renewed instead of a second row. Cookie sessions only; a guest: 403.' }),
  chromeRedeem: endpoint({ method: 'POST', path: '/api/chrome/redeem', auth: 'public', owner: 'B', body: ChromeRedeemBody, response: ChromeRedeemed, summary: 'The extension spends a code with its verifier for a link token (only its sha256 is kept): one more browser profile of the person, or the link of the same profile renewed (`previous`: the one this install held; the code\'s app profile or profile tag; `mark`: the profile the person\'s open desktop app finds holding it). Past CHROME_LINKS_MAX: 409 links_full, nothing removed. Wrong, used or expired: 410; failures are counted per address.' }),
  browserAsk: endpoint({ method: 'GET', path: '/api/chrome/asks/:id', auth: 'user', owner: 'B', response: BrowserAskView, summary: 'A question one of this person\'s own MCP apps needs answered in their browser profile (a site, an address, an office address). Only the person it is for; another person\'s, an answered or an expired one: 404.' }),
  browserAskDecide: endpoint({ method: 'POST', path: '/api/chrome/asks/:id', auth: 'user', owner: 'B', body: z.strictObject({ decision: BrowserAskDecision }), response: empty, status: 204, summary: 'Answer it: once (this app, 10 minutes), always (kept for that profile, as the site card\'s Always) or no. 404 as for GET.' }),
  chromePanelSession: endpoint({ method: 'POST', path: '/api/chrome/panel-session', auth: 'public', owner: 'B', response: ChromePanelSession, summary: 'The side panel of a linked browser profile signs in with its link (Authorization: Bearer <link token>; no sign-in in the profile): a session of the person for CHROME_PANEL_SESSION_HOURS that reaches only the panel\'s endpoints (chats, messages, cards, attachments) and the realtime socket, is not listed among their devices and ends with the link. A guest, an unknown or ended link: 401. At most CHROME_PANEL_SESSIONS_MAX per link (the oldest ends). Audited.' }),
  chromeFrame: endpoint({ method: 'POST', path: CHROME_FRAMES_PATH, auth: 'public', owner: 'B', body: binary(FRAME_POST_LIMIT), response: empty, status: 204, summary: 'One frame (a ChromeClientFrame, JSON) of a linked browser profile\'s extension sent over HTTPS instead of its WebSocket (Authorization: Bearer <link token>), because it is larger than a team reached through the relay takes on the socket: handled as if it came on that link\'s open socket. The token is checked before the body is read. An unknown or ended link: 401 (counted per address); not a frame of the contract: 400; a link with no open socket: 404 (the call is sent again when it reconnects).' }),
  chromeUpload: endpoint({ method: 'GET', path: '/api/chrome/uploads/:ticket', auth: 'public', owner: 'B', response: stream(false), summary: 'One file of a file_upload call for the person\'s linked Chrome (Authorization: Bearer <link token>; single use, the person\'s own ticket; every failure is 404).' }),
} as const

