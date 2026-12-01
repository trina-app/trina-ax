// Linking this Chrome to a team, PKCE style (docs/decisions/20261128-trina-in-chrome.md "Rule, the link"): the
// extension keeps a secret verifier and opens the team's /connect-chrome page with its sha256 (the challenge). The
// signed-in team page asks the person and moves its tab to /connect-chrome/done#code=…; the extension reads that tab's
// address (it has access to the team origin only), closes the tab and spends the code with the verifier. A copied
// address or code is useless anywhere else. A pending pairing ends after 5 minutes, when its tab closes or when the
// person chooses Cancel on that page (/connect-chrome/done#cancelled). Before the tab opens, the address is asked whether
// it is a team at all (/api/health): a wrong or unknown address says so at once instead of waiting 5 minutes.
import { CHROME_CONNECT_DONE_PATH, CHROME_CONNECT_PATH, ChromeLinkEmail, ChromeRedeemed } from '../../shared/src/api/chrome'
import { browserLabel, codeFromDoneUrl, pkcePair } from './ids'
import { cutLabel } from '../../shared/src/chrome-native'
import { loadLink, saveLink } from './state'

const PAIR_TTL_MS = 5 * 60_000

interface Pending {
  origin: string
  /** the name the person gave this browser profile (else its Google account, else "Chrome on Mac") */
  label: string
  /** the Google account the profile is signed in to, when Chrome lets the extension read it */
  email?: string
  verifier: string
  tabId: number
  startedAt: number
}
/** why a Connect never opened its tab: the address did not answer (no such name, offline, timed out), or it answered
 * as something other than a team */
export type PairProbeFailure = 'unreachable' | 'notTeam'
/** `reason` is absent for the failures older popups knew (a used or expired code, no answer at redeem) */
/** `cancelled`: the person pressed Cancel (here or on the team's Connect page): nothing was connected (QA run 3, A-04) */
export type PairState = { state: 'none' } | { state: 'cancelled' } | { state: 'waiting'; origin: string } | { state: 'failed'; full?: true; reason?: PairProbeFailure }
/** what `pairFailed` in session storage holds: false (none), true (failed), 'full', a probe reason, or 'cancelled' */
type PairFailed = boolean | 'full' | PairProbeFailure | 'cancelled'

async function pending(): Promise<Pending | null> {
  const p = (await chrome.storage.session.get('pair')).pair as Pending | undefined
  if (!p) return null
  if (Date.now() - p.startedAt > PAIR_TTL_MS) {
    await drop(p, false)
    return null
  }
  return p
}

async function drop(p: Pending | null, failed: boolean) {
  await chrome.storage.session.remove('pair')
  await chrome.storage.session.set({ pairFailed: failed })
  if (p) await chrome.tabs.remove(p.tabId).catch(() => {})
}

export async function pairState(): Promise<PairState> {
  const p = await pending()
  if (p) return { state: 'waiting', origin: p.origin }
  const f = (await chrome.storage.session.get('pairFailed')).pairFailed as PairFailed | undefined
  if (f === 'full') return { state: 'failed', full: true }
  if (f === 'unreachable' || f === 'notTeam') return { state: 'failed', reason: f }
  if (f === 'cancelled') return { state: 'cancelled' }
  return f ? { state: 'failed' } : { state: 'none' }
}

/** The name of this browser profile as the team lists it: 1 to 60 characters, the browser and system when left empty. */
export function cleanLabel(raw: string): string {
  const v = raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()
  return cutLabel(v) || browserLabel(navigator.userAgent, navigator.userAgentData, Boolean(navigator.brave))
}

/** The optional permission that lets the extension read the profile's Google account (asked at Connect, never at install). */
export const EMAIL_PERMISSION = 'identity.email'

/**
 * The Google account this browser profile is signed in to, or null: without the optional identity.email permission, with
 * no account, or in a browser without chrome.identity (Edge, Brave may answer nothing). `ANY`: a profile signed in
 * without sync counts too.
 */
export async function profileEmail(): Promise<string | null> {
  try {
    if (!chrome.identity?.getProfileUserInfo) return null
    if (!(await chrome.permissions.contains({ permissions: [EMAIL_PERMISSION] }))) return null
    const u = await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' })
    const e = ChromeLinkEmail.safeParse(u?.email ?? '')
    return e.success && e.data ? e.data : null
  } catch {
    return null
  }
}

/** Connect should ask Chrome for the email permission: not held yet and never asked before (a "Deny" is final: the next
 * Connect asks only for the team address). */
export async function shouldAskEmail(): Promise<boolean> {
  try {
    if (!chrome.identity?.getProfileUserInfo) return false
    if (await chrome.permissions.contains({ permissions: [EMAIL_PERMISSION] })) return false
    return !(await chrome.storage.local.get('emailAsked')).emailAsked
  } catch {
    return false
  }
}

/** A host name as a team address can have: letters, digits, hyphens and dots (an international name arrives as xn--…),
 * or an IPv6 address in brackets. Chrome's URL parser keeps "not an address" as `not%20an%20address`: not a name. */
export const plainHost = (host: string): boolean => /^([a-z0-9-]+\.)*[a-z0-9-]+$/i.test(host) || /^\[[0-9a-f:.]+\]$/i.test(host)

/** A team origin the extension may connect to: https, or a developer's http://localhost. */
export function teamOrigin(raw: string): string | null {
  let u: URL
  try {
    u = new URL(/^[a-z]+:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`)
  } catch {
    return null
  }
  if (u.username || u.password || !plainHost(u.hostname)) return null
  if (u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) return u.origin
  return null
}

/** How long the address may take to answer whether it is a team before Connect says it did not answer. */
export const PROBE_TIMEOUT_MS = 8000

/**
 * Is there a team at this address? Its public /api/health answers JSON with `ok` and `time` (shared/src/api/system.ts
 * Health), cross-origin to this extension too (so the popup can ask before Chrome allows the address). No cookies,
 * nothing cached, no redirects followed. Only that answer is a team: a redirect, 401 or 403 is not (most websites
 * redirect an unknown path: naver.com, mail.google.com; counting it as "a team behind a sign-in gate" opened
 * `<site>/connect-chrome` on a 404, the owner's 0.9.3 report). 'unreachable': no answer (a name that does not exist,
 * offline, too slow, a gateway saying the server behind it is down); 'notTeam': any other answer.
 */
export async function probeTeam(origin: string, ms = PROBE_TIMEOUT_MS): Promise<'ok' | PairProbeFailure> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    const res = await fetch(`${origin}/api/health`, { credentials: 'omit', cache: 'no-store', redirect: 'manual', signal: ctl.signal })
    if (res.status === 502 || res.status === 503 || res.status === 504) return 'unreachable'
    if (res.type === 'opaqueredirect' || res.status !== 200) return 'notTeam'
    const body = (await res.json().catch(() => null)) as { ok?: unknown; time?: unknown } | null
    return body && typeof body === 'object' && typeof body.ok === 'boolean' && typeof body.time === 'string' ? 'ok' : 'notTeam'
  } catch {
    return 'unreachable'
  } finally {
    clearTimeout(timer)
  }
}

/** `https://team.example.com/*`: the host permission Connect asks for (every port of that name) */
const hostPattern = (origin: string) => { const u = new URL(origin); return `${u.protocol}//${u.hostname}/*` }

/** A Connect whose address answered as something other than a team: Chrome's permission for it goes again, when that
 * Connect is what asked for it (not allowed before it, review) and it is not the linked team's name. A team that did
 * not answer keeps it (down for a moment: the next try asks nothing). */
async function giveBack(origin: string) {
  try {
    const pattern = hostPattern(origin)
    const linked = await loadLink()
    if (linked && hostPattern(linked.origin) === pattern) return
    const before = (await chrome.storage.session.get('heldBefore')).heldBefore as { pattern: string; held: boolean } | undefined
    if (!before || before.pattern !== pattern || before.held) return
    await chrome.permissions.remove({ origins: [pattern] })
  } catch {
    // not held, or Chrome refused (a permission the manifest requires): nothing else to do
  }
}

/** Starting and cancelling run one at a time: the grant (permissions.onAdded) and the popup's own message both start the
 * same Connect, and each awaits several things before it writes `pair`; run side by side, both opened a tab (QA run 2). */
let queue: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.catch(() => {})
  return run
}
/** the last start: the second start of the same Connect (within 10 s) does nothing, also when the first one failed */
let lastStart: { origin: string; at: number } | null = null

/** Start pairing with a team (the popup already got the host permission for it). An empty `label`: the profile's Google
 * account, else "Chrome on Mac" (the team numbers a name the person already uses). */
export function startPairing(origin: string, label: string): Promise<void> {
  return oneAtATime(async () => {
    const old = await pending()
    // the same start twice (the grant and the popup's own message): one tab. A start after a failed check runs again
    // (the person fixed the address or the network and pressed Connect again: review)
    if (lastStart && lastStart.origin === origin && Date.now() - lastStart.at < 10_000 && old?.origin === origin) return
    lastStart = { origin, at: Date.now() }
    if (old) await drop(old, false)
    const probe = await probeTeam(origin)
    if (probe !== 'ok') {
      await chrome.storage.session.set({ pairFailed: probe satisfies PairFailed })
      if (probe === 'notTeam') await giveBack(origin)
      return
    }
    const { verifier, challenge } = await pkcePair()
    const email = await profileEmail()
    const tab = await chrome.tabs.create({ url: `${origin}${CHROME_CONNECT_PATH}?challenge=${encodeURIComponent(challenge)}`, active: true })
    await chrome.storage.session.set({ pair: { origin, label: cleanLabel(label.trim() ? label : email ?? ''), ...(email ? { email } : {}), verifier, tabId: tab.id!, startedAt: Date.now() } satisfies Pending, pairFailed: false })
  })
}

export function cancelPairing(): Promise<void> {
  return oneAtATime(async () => {
    lastStart = null
    const p = await pending()
    await chrome.storage.session.remove('pair')
    await chrome.storage.session.set({ pairFailed: p ? 'cancelled' satisfies PairFailed : false })
    if (p) await chrome.tabs.remove(p.tabId).catch(() => {})
  })
}

/** The team's Connect page sends its Cancel here (web ConnectChrome.tsx): the done page with this instead of a code. */
export const CANCEL_HASH = '#cancelled'

/** The pairing tab's address changed: on the done page, spend the code. */
async function onTabUrl(tabId: number, url: string, onLinked: () => Promise<void>) {
  const p = await pending()
  if (!p || p.tabId !== tabId) return
  if (!url.startsWith(`${p.origin}${CHROME_CONNECT_DONE_PATH}`)) return
  // Cancel on the team's page: nothing failed; the tab goes, no result page, the popup is back on Connect with one line
  // that nothing was connected
  if (url === `${p.origin}${CHROME_CONNECT_DONE_PATH}${CANCEL_HASH}`) {
    lastStart = null
    await chrome.storage.session.remove('pair')
    await chrome.storage.session.set({ pairFailed: 'cancelled' satisfies PairFailed })
    await chrome.tabs.remove(tabId).catch(() => {})
    return
  }
  const code = codeFromDoneUrl(url, p.origin, CHROME_CONNECT_DONE_PATH)
  await chrome.storage.session.remove('pair')
  // the tab with the code in its address goes; the extension's own page takes its place and says how it went (the tab
  // used to close with no word: QA 11-29)
  const at = await chrome.tabs.get(tabId).catch(() => undefined)
  await chrome.tabs.remove(tabId).catch(() => {})
  const r = code ? await redeem(p.origin, code, p.verifier, p.label, p.email ? { email: p.email } : {}) : true
  await chrome.storage.session.set({ pairFailed: r === 'linked' ? false : r })
  await chrome.tabs.create({ url: chrome.runtime.getURL(`pair.html#${pairResultHash(r)}`), active: true, ...(at ? { index: at.index, windowId: at.windowId } : {}) }).catch(() => {})
  if (r === 'linked') await onLinked()
}

/** the extension's pair page shows the in-profile Connect's result: `#linked`, `#full`, `#failed` (pair.ts) */
export const pairResultHash = (r: 'linked' | 'full' | true): 'linked' | 'full' | 'failed' => (r === true ? 'failed' : r)

/**
 * Spend a code with the verifier at the team and keep the link (the in-profile Connect and the desktop app's pair page,
 * pair.ts). 'full': the person has CHROME_LINKS_MAX browsers linked; true: anything else that failed (a used, expired
 * or wrong code: 410; no answer).
 */
export async function redeem(origin: string, code: string, verifier: string, label: string, extra: { email?: string } = {}): Promise<'linked' | 'full' | true> {
  // the link this install already holds (same team): replaced, not a second row for one profile
  const held = await loadLink()
  const previous = held && held.origin === origin ? held.token : undefined
  // a one-time mark in this install's own storage: the person's desktop app finds which profile holds it, so a profile
  // whose extension was removed and added again renews its one link (docs/decisions/20261130-browser-relink-and-phone.md)
  const mark = await writeMark()
  const send = (withMark: boolean) => fetch(`${origin}/api/chrome/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // no cookies: a profile linked through the desktop app has no access to the team's address (the server answers this
    // one path to extensions: CORS); the code and the verifier are the whole proof
    credentials: 'omit',
    cache: 'no-store',
    body: JSON.stringify({
      code,
      verifier,
      label,
      version: chrome.runtime.getManifest().version,
      ...(previous ? { previous } : {}),
      ...(extra.email ? { email: extra.email } : {}),
      browser: browserLabel(navigator.userAgent, navigator.userAgentData, Boolean(navigator.brave)),
      ...(withMark && mark ? { mark } : {}),
    }),
  })
  try {
    let res = await send(true)
    // an older team refuses the field it does not know (400, the code not spent): once more without it
    if (res.status === 400 && mark) res = await send(false)
    if (res.status === 409) return 'full'
    if (!res.ok) return true
    const r = ChromeRedeemed.parse(await res.json())
    // the team may have numbered the name ("Chrome on Mac 2"): keep the one it lists
    await saveLink({ origin, token: r.token, linkId: r.linkId, user: r.user, team: r.team, label: r.label || label, teamHosts: r.teamHosts })
    return 'linked'
  } catch {
    return true
  } finally {
    await chrome.storage.local.remove('profileMark').catch(() => {})
  }
}

/** A fresh random mark written to this install's own storage (null when it cannot be written) */
async function writeMark(): Promise<string | null> {
  try {
    const b = crypto.getRandomValues(new Uint8Array(32))
    const mark = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    await chrome.storage.local.set({ profileMark: mark })
    return mark
  } catch {
    return null
  }
}

/** The popup is about to ask Chrome for access to this team address (and, `askEmail`, for the profile's email: asked once). */
export async function wantPairing(origin: string, label: string, askEmail = false): Promise<void> {
  // whether the address was allowed before this Connect (sent before Chrome's prompt opens): only a permission this
  // Connect asked for is given back when the address is not a team
  const pattern = hostPattern(origin)
  const held = await chrome.permissions.contains({ origins: [pattern] }).catch(() => true)
  await chrome.storage.session.set({ want: { origin, label, at: Date.now() }, heldBefore: { pattern, held } })
  if (askEmail) await chrome.storage.local.set({ emailAsked: true })
}

/** Chrome's prompt was answered No while the popup was closed (Chrome closes it when the prompt opens): the Connect a
 * moment ago left its wish unused and the address is still not allowed. Said once; the wish is dropped. */
export async function deniedConnect(now = Date.now()): Promise<boolean> {
  const want = (await chrome.storage.session.get('want')).want as { origin: string; at: number } | undefined
  if (!want || now - want.at < 4000) return false
  if ((await pending())) return false
  const host = new URL(want.origin)
  if (await chrome.permissions.contains({ origins: [`${host.protocol}//${host.hostname}/*`] })) return false
  await chrome.storage.session.remove('want')
  return true
}

export function installPairingListeners(onLinked: () => Promise<void>) {
  // Chrome granted the team address (the popup may have closed while it asked): pairing starts here
  chrome.permissions.onAdded.addListener((p) => {
    void (async () => {
      const want = (await chrome.storage.session.get('want')).want as { origin: string; label: string; at: number } | undefined
      if (!want || Date.now() - want.at > 120_000) return
      const host = new URL(want.origin)
      const pattern = `${host.protocol}//${host.hostname}/*`
      // the address itself, or (the address was granted before) the email permission asked with it
      const ok = (p.origins ?? []).includes(pattern)
        || ((p.permissions ?? []).includes(EMAIL_PERMISSION) && await chrome.permissions.contains({ origins: [pattern] }))
      if (!ok) return
      await chrome.storage.session.remove('want')
      await startPairing(want.origin, want.label)
    })()
  })
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.url) void onTabUrl(tabId, change.url, onLinked)
  })
  // the person closed the pairing tab: the popup is back on Connect (no error: closing it is a choice)
  chrome.tabs.onRemoved.addListener((tabId) => {
    void pending().then(async (p) => {
      if (p?.tabId !== tabId) return
      lastStart = null
      await chrome.storage.session.remove('pair')
    })
  })
}
