// The browser profiles of the person's own computer, through their open desktop app
// (docs/decisions/20261129-mcp-connect-browser-profile.md). The person's MCP app (connect_browser_profile,
// list_browser_profiles: connectors/remote-mcp/browser.ts) or their own chat's AI asks one of their desktop windows to
// list the profiles of Chrome, Edge and Brave on that computer (Local State) or to link one with the app's own app-led
// linking (docs/decisions/20261128-chrome-app-led-linking.md): the store page when the extension is missing (one "Add to
// Chrome"), else the pair page, which links with no click. The server sends `chrome.computer` to that window only and
// takes the answer only from that window's own WebSocket (`chrome.computer.answer`), once. Nothing here mints a pair
// code or sees a link token: the page asks for its code with its own cookie session as before.
import crypto from 'node:crypto'
import { CHROME_BROWSER_NAMES, ChromeComputerAnswer, type ChromeNotConnected,ChromeProfileDir, linkOfProfile, type ChromeComputerAsk, type ChromeComputerOutcome, type ChromeComputerProfile, type ClientFrame, type ServerEventInput } from '@mycel/shared/api'
import { chromeProfileLabel, chromeStoreUrl } from '@mycel/shared/chrome-native'
import { PRODUCT } from '@mycel/shared'
import { DESKTOP_ABILITIES } from '@mycel/shared/device'
import type { Database } from 'bun:sqlite'
import { audit } from '../admin/audit'
import { linkOf, linksOf, type LinkRow } from './store'
import { LIVE_CODES_MAX } from './store'

const APP = PRODUCT.displayName

/** what this needs of the realtime hub */
export interface ComputerHub {
  connectedWindows(userId: string): string[]
  isWindowOpen(userId: string, windowId: string): boolean
  paneOfWindow(userId: string, windowId: string): number | undefined
  publishTo(userId: string, windowId: string, ev: ServerEventInput): unknown
  onClientFrame(h: (s: { userId: string; windowId: string }, f: ClientFrame) => void): void
  /** the device a window said it is on (its computer id: the desktop app's); absent in an older hub */
  deviceOfWindow?(userId: string, windowId: string): { computer?: string; appVersion?: string } | undefined
}

/** the desktop app version from which the app opens a closed profile (bridge chromeProfiles.open): an older app is never
 * listed as opening it (asked anyway when a call names the profile, it answers unsupported and the AI hears so); Settings ›
 * AI browser reads the same number to say a closed profile opens by itself */
export const DESKTOP_OPEN_VERSION: string = DESKTOP_ABILITIES.openProfile

/** the extension version from which pair.html#wake steps aside by itself (an older one gets a plain window) */
export const WAKE_PAGE_VERSION = '0.13.0'
/** "0.12.7" >= "0.13.0"? (plain numbers; anything else: no) */
export function versionAtLeast(v: string | null | undefined, min: string): boolean {
  const a = /^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? ''), b = /^(\d+)\.(\d+)\.(\d+)$/.exec(min)
  if (!a || !b) return false
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i])
  return true
}
/** a link's profile as the desktop app keeps it: `<computer>:<browser>/<dir>` */
export function parseAppProfile(key: string | null | undefined): { computer: string; browser: 'chrome' | 'edge' | 'brave'; dir: string } | null {
  const m = /^([0-9a-f]{32}):(chrome|edge|brave)\/(.+)$/.exec(key ?? '')
  if (!m || !ChromeProfileDir.safeParse(m[3]).success) return null
  return { computer: m[1]!, browser: m[2] as 'chrome' | 'edge' | 'brave', dir: m[3]! }
}
/** why a closed profile was not opened: no desktop app of its computer open (or the link does not know its computer), the
 * app could not (too old, the browser did not start), opened too often lately, or it opened and did not connect in time
 * (`timeout`: within the full COMPUTER_LIMITS.wakeMs; `short`: the call had less time left than that, so nothing is
 * known about the profile and its state does not change: docs/decisions/20261224-browser-opened-not-connected.md) */
export type WakeOutcome = 'online' | 'no_app' | 'old_app' | 'failed' | 'limited' | 'timeout' | 'short' | 'stopped'

/** a profile of the person's computer, and the desktop window that listed it */
export interface ComputerProfile extends ChromeComputerProfile { windowId: string }
/** `browser/dir`: the id a profile that is not linked has in list_browser_profiles */
export const profileId = (p: Pick<ChromeComputerProfile, 'browser' | 'dir'>) => `${p.browser}/${p.dir}`
/** the name it would get when linked (what Settings › AI browser and the extension show) */
export const profileName = (p: Pick<ChromeComputerProfile, 'browser' | 'name' | 'email'>) => chromeProfileLabel(p.name, CHROME_BROWSER_NAMES[p.browser], p.email)

export const COMPUTER_LIMITS = {
  /** connect_browser_profile calls per person per 15 minutes (each opens browser windows on their computer) */
  connectsPer15Min: 6,
  /** lists per person per minute (list_browser_profiles asks the app each time) */
  listsPerMinute: 30,
  /** a list waits this long for the person's desktop windows */
  listMs: 2500,
  /** a find (the extension's mark) waits this long: the extension's Connect waits for it */
  findMs: 2500,
  /** a connect waits this long for the app to open the profile */
  connectMs: 20_000,
  /** a closed profile the AI needs: the app has this long to open it (a browser that must start first takes longest) */
  openMs: 15_000,
  /** ...then its extension has this long to connect (both within Codex's 60 s tool timeout, with the call itself) */
  wakeMs: 20_000,
  /** a profile is opened for the AI at most this many times per 10 minutes (a profile that never connects is not
   * opened again and again) */
  wakesPer10Min: 3,
  /** one connect_browser_profile call waits at most this long in all (Codex's default tool timeout is 60 s) */
  callMs: 50_000,
  /** the store page opened for a profile counts as still open this long (a second call waits for it, not reopening) */
  storeOpenMs: 5 * 60_000,
  pollMs: 400,
  /** how often the profile list is read again while waiting for Add to Chrome */
  installPollMs: 3000,
}

export type Via = { kind: 'mcp'; grantId: string; client: string } | { kind: 'chat'; chatId: string }

interface Pending { userId: string; windowId: string; resolve(a: ChromeComputerAnswer | null): void }

/** the person's links as linkOfProfile reads them: with the profile of the computer the app linked (`appProfile`), so a
 * link the app made is matched to that profile only (QA run 2: the MCP list hid a same-named profile) */
const matchable = (links: LinkRow[]) => links.map((l) => ({ ...l, appProfile: l.app_profile }))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const quote = (s: string) => `"${s.replace(/["\u0000-\u001f\u007f\u2028\u2029]/g, ' ')}"`

export class ChromeComputers {
  private pending = new Map<string, Pending>()
  private hits = new Map<string, number[]>()
  /** `${userId}\0${profileId}` -> when the store page was opened there */
  private storeOpened = new Map<string, number>()

  constructor(private db: Database, private hub: ComputerHub, private now: () => number = Date.now) {
    hub.onClientFrame((s, f) => { if (f.type === 'chrome.computer.answer') this.answer(s.userId, s.windowId, f.answer) })
  }

  /** the person's open desktop app windows (their page runs in the desktop app: it said its in-app browser version) */
  desktopWindows(userId: string): string[] {
    return this.hub.connectedWindows(userId).filter((w) => this.hub.isWindowOpen(userId, w) && (this.hub.paneOfWindow(userId, w) ?? 0) > 0)
  }

  /** count one more use of `area` for this person; false past `limit` within `windowMs` */
  private allow(area: string, userId: string, limit: number, windowMs: number): boolean {
    const key = `${area}\0${userId}`, t = this.now()
    const list = (this.hits.get(key) ?? []).filter((x) => x > t - windowMs)
    if (list.length >= limit) { this.hits.set(key, list); return false }
    list.push(t)
    this.hits.set(key, list)
    if (this.hits.size > 10_000) this.hits.delete(this.hits.keys().next().value!)
    return true
  }

  /** a window's answer: only from the window it was asked of, once */
  answer(userId: string, windowId: string, raw: unknown) {
    const a = ChromeComputerAnswer.safeParse(raw)
    if (!a.success) return
    const p = this.pending.get(a.data.id)
    if (!p || p.userId !== userId || p.windowId !== windowId) return
    this.pending.delete(a.data.id)
    p.resolve(a.data)
  }

  /** ask one window; null: no answer in time */
  private ask(userId: string, windowId: string, ask: Omit<Extract<ChromeComputerAsk, { op: 'list' }>, 'id'> | Omit<Extract<ChromeComputerAsk, { op: 'connect' }>, 'id'> | Omit<Extract<ChromeComputerAsk, { op: 'find' }>, 'id'> | Omit<Extract<ChromeComputerAsk, { op: 'open' }>, 'id'>, ms: number): Promise<ChromeComputerAnswer | null> {
    const id = 'cc_' + crypto.randomBytes(16).toString('hex')
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve(null) }, ms)
      ;(timer as { unref?: () => void }).unref?.()
      this.pending.set(id, { userId, windowId, resolve: (a) => { clearTimeout(timer); resolve(a) } })
      this.hub.publishTo(userId, windowId, { type: 'chrome.computer', data: { windowId, ask: { ...ask, id } as ChromeComputerAsk } })
    })
  }

  /**
   * The profiles of the person's computer(s), read now by their open desktop app. `running`: a desktop window is open;
   * `answered`: one of them listed (an older app does not). `limited`: too many lists this minute (nothing asked).
   */
  async list(userId: string, o: { only?: string; internal?: boolean } = {}): Promise<{ running: boolean; answered: boolean; limited?: boolean; profiles: ComputerProfile[] }> {
    const all = this.desktopWindows(userId)
    // `only`: that window when it is one of the person's desktop windows (a chat's own window, a profile's computer)
    const wins = o.only && all.includes(o.only) ? [o.only] : all
    if (!wins.length) return { running: false, answered: false, profiles: [] }
    // `internal`: connect's own polls while it waits for Add to Chrome (they are bounded by the call; not the person's)
    if (!o.internal && !this.allow('list', userId, COMPUTER_LIMITS.listsPerMinute, 60_000)) return { running: true, answered: false, limited: true, profiles: [] }
    const got = await Promise.all(wins.slice(0, 4).map(async (w) => ({ w, a: await this.ask(userId, w, { op: 'list' }, COMPUTER_LIMITS.listMs) })))
    const seen = new Set<string>()
    const profiles: ComputerProfile[] = []
    let answered = false
    for (const { w, a } of got) {
      if (!a?.profiles) continue
      answered = true
      for (const p of a.profiles) {
        const k = `${profileId(p)}\0${p.name}\0${p.email ?? ''}`
        if (seen.has(k)) continue
        seen.add(k)
        profiles.push({ ...p, windowId: w })
      }
    }
    return { running: true, answered, profiles }
  }

  /**
   * Which profile of the person's computer holds the extension's one-time mark (docs/decisions/
   * 20261130-browser-relink-and-phone.md): asked of their open desktop windows (at most 4, COMPUTER_LIMITS.findMs), the
   * first that names one. null: no desktop app open, none found, or an older app. Only for a code of this person that
   * names no profile (routes/chrome.ts redeem); counted like a list, so a stream of redeems cannot keep the app busy.
   */
  async find(userId: string, mark: string): Promise<string | null> {
    const wins = this.desktopWindows(userId).slice(0, 4)
    if (!wins.length || !this.allow('find', userId, COMPUTER_LIMITS.listsPerMinute, 60_000)) return null
    return new Promise((resolve) => {
      let left = wins.length
      for (const w of wins) {
        void this.ask(userId, w, { op: 'find', mark }, COMPUTER_LIMITS.findMs).then((a) => {
          if (a?.found) { left = -1; resolve(a.found) }
          else if (--left === 0) resolve(null)
        })
      }
    })
  }

  /** a link being opened now (a second call for it waits for the same attempt) */
  private waking = new Map<string, Promise<WakeOutcome>>()

  /**
   * A linked profile the AI needs is closed: the person's desktop app on the computer that holds it opens it, and this
   * waits for its extension to connect (docs/decisions/20261207-browser-profile-opens-itself.md). No question to the
   * person: it is their own link, for their own call. Only a link that knows its profile (`app_profile`: the computer
   * and the folder), only through a desktop window of that same computer. `online`: the link's live connection now.
   * Two calls for one link share one attempt; each stops waiting on its own `signal` only ('stopped' at once, also
   * while the app is still opening it), never on the other's.
   */
  wake(userId: string, linkId: string, online: () => boolean, o: { signal?: AbortSignal; waitMs?: number; via?: Via } = {}): Promise<WakeOutcome> {
    if (online()) return Promise.resolve('online')
    if (o.signal?.aborted) return Promise.resolve('stopped')
    const key = `${userId}\0${linkId}`
    let shared = this.waking.get(key)
    if (!shared) {
      shared = this.wakeOnce(userId, linkId, online, { ...(o.waitMs !== undefined ? { waitMs: o.waitMs } : {}), ...(o.via ? { via: o.via } : {}) }).finally(() => this.waking.delete(key))
      this.waking.set(key, shared)
    }
    const signal = o.signal
    if (!signal) return shared
    return new Promise<WakeOutcome>((resolve) => {
      const stop = () => resolve(online() ? 'online' : 'stopped')
      signal.addEventListener('abort', stop, { once: true })
      void shared!.then((r) => { signal.removeEventListener('abort', stop); resolve(r) })
    })
  }

  /** What a closed link can do now (docs/decisions/20261207-browser-two-states.md): `opens` when it knows its profile and
   * a desktop app of that computer that can open it (DESKTOP_OPEN_VERSION or later, by the version its window said) is
   * open; else why not: no app of that computer open, only an older one, or the link does not know its computer. The one
   * rule for wake(), Settings › AI browser (`available`) and the AI's profile list. */
  /** `linkId`: the link itself, whose last opening may have shown that opening it does not bring it back (`no_connect`,
   * openFailed: docs/decisions/20261224-browser-opened-not-connected.md); every caller with a link passes it, so Settings,
   * the AI's lists and wake() never disagree about one profile. */
  reach(userId: string, appProfile: string | null | undefined, linkId?: string): 'opens' | ChromeNotConnected {
    const where = parseAppProfile(appProfile)
    if (!where) return 'unknown'
    const wins = this.windowsOfComputer(userId, where.computer)
    if (!wins.length) return 'no_app'
    if (!wins.some((w) => versionAtLeast(this.hub.deviceOfWindow?.(userId, w)?.appVersion, DESKTOP_OPEN_VERSION))) return 'old_app'
    return linkId && this.openFailed(userId, linkId) ? 'no_connect' : 'opens'
  }

  /**
   * The app opened this link's profile for the AI and its extension did not connect in time (the newest `timeout` of
   * wakeOnce, kept in the audit log), and the link has not connected since (a connect writes its last_seen_at, also a
   * late one a moment after the wait, and a relink). One record of what happened, read where the state is shown: it
   * outlives a server restart, and nothing else has to be cleared (the 12-24 report: Settings said Connected for days
   * while every opening ended "not connected").
   */
  openFailed(userId: string, linkId: string): boolean {
    try {
      const l = this.db.query('SELECT COALESCE(last_seen_at, created_at) AS seen FROM chrome_links WHERE id = ? AND user_id = ?').get(linkId, userId) as { seen: string } | null
      if (!l) return false
      // the newest opening only: one step down the index audit_log_target_action (rows of one (target, action) are in
      // rowid order), whatever the link's history. Once `timeout` holds, the profile is not opened again (reach is
      // `no_connect`, not `opens`), so no later row of this link hides it until it connects
      const r = this.db.query("SELECT at, json_extract(detail, '$.outcome') AS outcome, actor_id FROM audit_log WHERE target = ? AND action = 'chrome.profile_open' ORDER BY rowid DESC LIMIT 1").get(linkId) as { at: string; outcome: string | null; actor_id: string | null } | null
      return !!r && r.actor_id === userId && r.outcome === 'timeout' && Date.parse(r.at) > Date.parse(l.seen)
    } catch { return false }
  }

  /** A closed link's state for the AI's profile list (chrome/profiles.ts ChromeProfile): opens by itself, or why not */
  closedState(userId: string, appProfile: string | null | undefined, linkId?: string): { opens: true } | { notConnected: ChromeNotConnected } {
    const r = this.reach(userId, appProfile, linkId)
    return r === 'opens' ? { opens: true } : { notConnected: r }
  }

  /** A closed link that wake() can open now (reach() says `opens`). */
  opens(userId: string, appProfile: string | null | undefined, linkId?: string): boolean {
    return this.reach(userId, appProfile, linkId) === 'opens'
  }

  /** the desktop windows of the computer `computer` (its app said that id) */
  windowsOfComputer(userId: string, computer: string): string[] {
    return this.desktopWindows(userId).filter((w) => this.hub.deviceOfWindow?.(userId, w)?.computer === computer)
  }

  private async wakeOnce(userId: string, linkId: string, online: () => boolean, o: { waitMs?: number; via?: Via }): Promise<WakeOutcome> {
    const link = linkOf(this.db, userId, linkId)
    const where = parseAppProfile(link?.app_profile)
    if (!link || !where) return 'no_app'
    const wins = this.windowsOfComputer(userId, where.computer)
    if (!wins.length) return 'no_app'
    // the window reach() counted: one whose app can open it (an older window listed first would answer "too old")
    const win = wins.find((w) => versionAtLeast(this.hub.deviceOfWindow?.(userId, w)?.appVersion, DESKTOP_OPEN_VERSION)) ?? wins[0]!
    const note = (outcome: WakeOutcome | ChromeComputerOutcome | 'no_answer') =>
      audit(this.db, { actor: userId, action: 'chrome.profile_open', target: linkId, detail: { ...(o.via ? { via: o.via.kind, ...(o.via.kind === 'mcp' ? { grant: o.via.grantId } : { chat: o.via.chatId }) } : {}), browser: where.browser, outcome } })
    if (!this.allow(`wake\0${linkId}`, userId, COMPUTER_LIMITS.wakesPer10Min, 10 * 60_000)) { note('limited'); return 'limited' }
    const a = await this.ask(userId, win, { op: 'open', browser: where.browser, dir: where.dir, page: versionAtLeast(link.version, WAKE_PAGE_VERSION) }, COMPUTER_LIMITS.openMs)
    if (a?.outcome !== 'opened') { note(a?.outcome ?? 'no_answer'); return online() ? 'online' : a?.outcome === 'unsupported' ? 'old_app' : 'failed' }
    const waitMs = o.waitMs ?? COMPUTER_LIMITS.wakeMs
    const end = this.now() + waitMs
    while (!online() && this.now() < end) await sleep(COMPUTER_LIMITS.pollMs / 2)
    // only a full wait says the extension does not connect when opened (openFailed reads `timeout`); a wait the caller cut
    // short (an MCP call with little time left, a slow cold start) is `short` and leaves the profile Connected
    const out: WakeOutcome = online() ? 'online' : waitMs >= COMPUTER_LIMITS.wakeMs ? 'timeout' : 'short'
    note(out)
    return out
  }

  /** the computer's profiles that no link of the person matches yet */
  static unlinked(profiles: ComputerProfile[], links: LinkRow[]): ComputerProfile[] {
    const ls = matchable(links)
    return profiles.filter((p) => !linkOfProfile(p, ls))
  }

  /** What to tell the person when their desktop app cannot do it: the page to open in the profile they want. */
  static byHand(origin: string | null, why: string, appTail = true): string {
    const store = chromeStoreUrl('chrome')
    const how = origin
      ? `open ${origin}/connect-chrome in the Chrome, Edge or Brave profile they want to use. That page shows two steps: add the ${APP} extension (${store}), then click its icon in the toolbar and choose Connect.`
      : `in the Chrome, Edge or Brave profile they want to use, add the ${APP} extension (${store}), open ${APP} in a tab there, then click the extension's icon in the toolbar and choose Connect.`
    return `${why} Tell the user: ${how} Each profile is connected once.${appTail ? ` Or open the ${APP} desktop app on this computer and call connect_browser_profile again: it then connects profiles by itself.` : ''}`
  }

  /**
   * Link the person's profiles through their desktop app: `target` (a name, account or `browser/dir` id from
   * list_browser_profiles), or every profile not linked yet. Waits for each link (or for the extension to be added
   * first) up to COMPUTER_LIMITS.callMs. Returns the text for the AI. Every profile asked is audited.
   */
  async connect(o: { userId: string; target?: string; via: Via; origin: string | null; windowId?: string; signal?: AbortSignal }): Promise<{ text: string; isError?: boolean; connected: string[] }> {
    const { userId } = o
    const none = { connected: [] as string[] }
    const all = this.desktopWindows(userId)
    const wins = o.windowId && all.includes(o.windowId) ? [o.windowId] : all
    if (!wins.length) return { ...none, text: ChromeComputers.byHand(o.origin, `The user's ${APP} desktop app is not open, so no profile can be connected from here.`) }
    if (!this.allow('connect', userId, COMPUTER_LIMITS.connectsPer15Min, 15 * 60_000)) return { ...none, isError: true, text: `Too many connect requests: at most ${COMPUTER_LIMITS.connectsPer15Min} in 15 minutes. Wait, or ask the user to connect the profile in ${APP} › Settings › AI browser.` }
    const listed = await this.list(userId, wins.length === 1 ? { only: wins[0]! } : {})
    if (!listed.answered) return { ...none, text: ChromeComputers.byHand(o.origin, listed.limited ? 'The desktop app was asked too often just now.' : `The user's ${APP} desktop app did not list this computer's browser profiles (an older version of the app, or not signed in to this team there).`) }
    if (!listed.profiles.length) return { ...none, text: `No Chrome, Edge or Brave profile was found on the user's computer. Tell the user to install Chrome (or Edge or Brave) and open it once, then call connect_browser_profile again.` }
    const links = linksOf(this.db, userId)
    const open = ChromeComputers.unlinked(listed.profiles, links)
    // a linked profile whose extension did not connect when the app opened it (reach `no_connect`): connected again like
    // a new one (the pair page renews that same link), never "already connected"
    // (docs/decisions/20261224-browser-opened-not-connected.md)
    const linkOfListed = (p: ComputerProfile) => linkOfProfile(p, matchable(links)) as LinkRow | undefined
    const stuckLink = (p: ComputerProfile) => { const l = linkOfListed(p); return l && this.openFailed(userId, l.id) ? l : undefined }
    const stuck = listed.profiles.filter((p) => !open.includes(p) && stuckLink(p))
    let todo: ComputerProfile[]
    if (o.target && o.target.trim()) {
      const t = o.target.trim().toLowerCase()
      const hit = (p: ComputerProfile) => profileId(p).toLowerCase() === t || p.name.toLowerCase() === t || profileName(p).toLowerCase() === t || (p.email ?? '').toLowerCase() === t
      let matched = listed.profiles.filter(hit)
      if (!matched.length) {
        // a linked profile's own name or id (from list_browser_profiles)
        const linked = links.find((l) => l.id === o.target!.trim() || l.label.toLowerCase() === t || (l.email ?? '').toLowerCase() === t)
        const again = linked ? stuck.filter((p) => linkOfListed(p)?.id === linked.id) : []
        if (linked && !again.length) return { ...none, connected: [linked.label], text: `The profile ${quote(linked.label)} is already connected. Pass profile ${quote(linked.label)} to the browser tools.` }
        if (!linked) return { ...none, isError: true, text: `No browser profile ${quote(o.target.slice(0, 80))} on the user's computer. Profiles there: ${listed.profiles.map((p) => `${quote(profileName(p))} (id ${profileId(p)})`).join('; ')}. Call again with one of those, or without a profile to connect every one not connected yet.` }
        matched = again
      }
      const fresh = matched.filter((p) => open.includes(p) || stuck.includes(p))
      if (!fresh.length) { const l = linkOfListed(matched[0]!)!; return { ...none, connected: [l.label], text: `The profile ${quote(l.label)} is already connected. Pass profile ${quote(l.label)} to the browser tools.` } }
      if (fresh.length > 1) return { ...none, isError: true, text: `${fresh.length} profiles match ${quote(o.target.slice(0, 80))}: ${fresh.map((p) => `${quote(profileName(p))} (id ${profileId(p)})`).join('; ')}. Call again with the id of the one the user means.` }
      todo = fresh
    } else {
      if (!open.length && !stuck.length) return { ...none, connected: links.map((l) => l.label), text: `Every browser profile on the user's computer is already connected (${links.map((l) => quote(l.label)).join(', ')}). Pass one as \`profile\` to the browser tools.` }
      todo = [...open, ...stuck]
    }
    const more = todo.length > LIVE_CODES_MAX ? todo.length - LIVE_CODES_MAX : 0
    todo = todo.slice(0, LIVE_CODES_MAX)
    const end = this.now() + COMPUTER_LIMITS.callMs
    const lines: string[] = []
    const connected: string[] = []
    let waitingInstall = false
    // the ones with the extension first: they link with no click while the person adds it to the others
    for (const p of [...todo].sort((a, b) => Number(b.installed) - Number(a.installed))) {
      if (o.signal?.aborted) break
      const r = await this.one(userId, p, end, o.via, o.origin, o.signal, stuck.includes(p) ? stuckLink(p) : undefined)
      lines.push(r.line)
      if (r.label) connected.push(r.label)
      if (r.install) waitingInstall = true
    }
    if (more) lines.push(`${more} more profiles were not asked in this call (at most ${LIVE_CODES_MAX} at once): call connect_browser_profile again for them.`)
    if (connected.length) lines.push(`Use them now: pass \`profile\` (${connected.map(quote).join(', ')}) to the browser tools. A new profile allows no site yet: the first visit to each site asks the user once in ${APP}.`)
    if (waitingInstall) lines.push(`Tell the user exactly this: "In the browser window that just opened, click Add to Chrome (Add extension). It connects by itself after that." Then call connect_browser_profile again with the same profile.`)
    return { text: lines.join('\n'), connected, ...(connected.length || waitingInstall ? {} : { isError: true }) }
  }

  /** one profile: open it (store or pair page), then wait for its link. `renew`: its link, which did not connect when
   * opened: waited for until that link is renewed (its pair page spent a code: redeemCode writes its last_seen_at) */
  private async one(userId: string, p: ComputerProfile, end: number, via: Via, origin: string | null, signal?: AbortSignal, renew?: LinkRow): Promise<{ line: string; label?: string; install?: boolean }> {
    const name = profileName(p)
    const key = `${userId}\0${profileId(p)}`
    const linked = (): LinkRow | undefined => {
      if (!renew) return linkOfProfile(p, matchable(linksOf(this.db, userId))) as LinkRow | undefined
      const l = linkOf(this.db, userId, renew.id)
      return l && !this.openFailed(userId, l.id) ? l : undefined
    }
    const note = (outcome: ChromeComputerOutcome | 'no_answer' | 'linked' | 'waiting' | 'waiting_install') =>
      audit(this.db, { actor: userId, action: 'chrome.connect_request', target: userId, detail: { via: via.kind, ...(via.kind === 'mcp' ? { grant: via.grantId, client: via.client.slice(0, 60) } : { chat: via.chatId }), browser: p.browser, outcome } })
    const waitLink = async (ms: number): Promise<LinkRow | undefined> => {
      for (const stop = Math.min(end, this.now() + ms); this.now() < stop && !signal?.aborted; await sleep(COMPUTER_LIMITS.pollMs)) { const l = linked(); if (l) return l }
      return linked()
    }
    let paired = false
    if (!p.installed) {
      const opened = this.storeOpened.get(key)
      if (!opened || opened < this.now() - COMPUTER_LIMITS.storeOpenMs) {
        const a = await this.ask(userId, p.windowId, { op: 'connect', browser: p.browser, dir: p.dir }, COMPUTER_LIMITS.connectMs)
        const outcome = a?.outcome ?? 'no_answer'
        if (outcome === 'pair') paired = true
        else if (outcome !== 'store') { note(outcome); return { line: this.failLine(name, outcome, origin) } }
        else {
          this.storeOpened.set(key, this.now())
          if (this.storeOpened.size > 1000) this.storeOpened.delete(this.storeOpened.keys().next().value!)
        }
      }
      // wait for the person's Add to Chrome: the profile's own Preferences then list the extension
      let installed = paired
      while (!installed && this.now() < end - 3000 && !signal?.aborted) {
        await sleep(Math.max(COMPUTER_LIMITS.pollMs, COMPUTER_LIMITS.installPollMs))
        const again = await this.list(userId, { only: p.windowId, internal: true })
        const same = again.profiles.find((x) => profileId(x) === profileId(p) && x.windowId === p.windowId)
        if (same?.installed) { installed = true; p = same }
      }
      if (!installed) { note('waiting_install'); return { install: true, line: `${quote(name)} (${CHROME_BROWSER_NAMES[p.browser]}): the extension's store page is open in that profile, waiting for the user to click Add to Chrome.` } }
      this.storeOpened.delete(key)
    }
    if (!paired) {
      const a = await this.ask(userId, p.windowId, { op: 'connect', browser: p.browser, dir: p.dir }, COMPUTER_LIMITS.connectMs)
      const outcome = a?.outcome ?? 'no_answer'
      if (outcome !== 'pair') { note(outcome); return { line: this.failLine(name, outcome, origin) } }
    }
    const l = await waitLink(30_000)
    if (l) { note('linked'); return { label: l.label, line: `${quote(l.label)} (${CHROME_BROWSER_NAMES[p.browser]}${p.email && !l.label.includes(p.email) ? `, ${p.email}` : ''}): connected.` } }
    note('waiting')
    return { line: `${quote(name)}: the profile opened but has not connected yet. If a ${APP} page in that browser window asks something, the user answers it there; then call connect_browser_profile again.` }
  }

  private failLine(name: string, outcome: ChromeComputerOutcome | 'no_answer', origin: string | null): string {
    if (outcome === 'unavailable') return `${quote(name)}: ${ChromeComputers.byHand(origin, 'the desktop app cannot connect profiles by itself on this computer yet.', false)}`
    if (outcome === 'unsupported') return `${quote(name)}: this ${APP} desktop app is too old to connect profiles. Ask the user to update the app, or to connect the profile in Settings › AI browser.`
    if (outcome === 'no_answer') return `${quote(name)}: the desktop app did not answer. Ask the user to check that the ${APP} desktop app is open and signed in to this team, then call connect_browser_profile again.`
    return `${quote(name)}: the app could not open that profile (is the browser installed in the usual place?). Ask the user to open that profile once, then call connect_browser_profile again.`
  }
}
