// Standalone mode in the worker (docs/decisions/20261201-chrome-standalone-local-mcp.md): this profile's link to the
// person's own AI apps on this computer (Claude Code, Codex, Claude), through the local helper Chrome starts for our ids
// only (CHROME_LOCAL_HOST, chrome-extension/local/). One native port, open while standalone is on: the team mode's call
// frames come over it and go to the same call handler (calls.ts) with this profile's own standalone settings
// (local-rules.ts), whatever the call carries. A site nobody allowed opens a small window here (ask.html) and the call
// waits for the person's answer. Nothing of this leaves the computer.
import { CHROME_LOCAL_ASK_MS, CHROME_LOCAL_HOST, CHROME_LOCAL_MIN_PROTOCOL, CHROME_LOCAL_PROTOCOL, LOCAL_RUN_PREFIX, LocalHostFrame, protocolsMeet, type ConnectRow, type LocalAppResult, type LocalClient, type LocalProfile, type LocalSiteSettings } from '../../shared/src/chrome-local'
import { ChromeServerFrame, type ChromeClientFrame } from '../../shared/src/api/chrome'
import type { BrowserCall, BrowserResult } from '../../shared/src/api/browser'
import { cancelCall, handleCall, setRunStoppedHandler } from './calls'
import { helperCanSetUp } from './setup-guide'
import { allRuns, endRun, finishRun, finishRunsOf } from './runs'
import { forgetRun } from './outline'
import { searchHistory } from './history'
import { dropLocalFiles, forgetLocalFiles, putLocalFile } from './local-files'
import { live } from './state'
import { chromeProfileLabel } from '../../shared/src/chrome-native'
import { addOnce, applyDecision, askKind, EMPTY, LOCAL_SETTINGS_KEY, mergeOffer, offerOf, offerSites, offersAll, ONCE_MS, parseSettings, removeSite, rulesFor, teamEverything, type AskDecision, type AskKind, type LocalSettings, type OnceGrants } from './local-rules'

/** off: standalone is not on here; connecting; ready; missing: Chrome found no helper (the setup command was not run, or
 * it was removed); blocked: Chrome refused it (a managed browser's policy, or this copy's id is not in its list);
 * mismatch: one side is too old (`older` says which) */
export type LocalState = 'off' | 'connecting' | 'ready' | 'missing' | 'blocked' | 'mismatch'

export interface LocalStatus {
  state: LocalState
  older?: 'helper' | 'extension'
  profile: LocalProfile | null
  helperVersion?: string
  clients: LocalClient[]
  sites: string[]
  allSites: boolean
  progress: { rows: ConnectRow[]; done: boolean } | null
  skip: string[]
  /** Check found nothing twice in a row: the popup says to restart Chrome */
  tries: number
  /** the person's AI apps were set up on this computer (the helper says; an older helper: taken as yes) */
  appsSetUp: boolean
  /** the last answer to "set up the AI apps" (the guide page shows it), and while it runs */
  apps: LocalAppResult[] | null
  appsBusy: boolean
  /** when the person pressed Download the installer in this profile (0: never): the guide page and the popup carry on
   * from there, and the worker keeps looking for the helper for SETUP_WATCH_MS */
  setupAt: number
  /** the answer to "remove from this computer" (null: not asked) */
  removed: boolean | null
  /** the program is on this computer (a quiet look, without turning anything on): null while not looked yet */
  found: 'present' | 'missing' | 'blocked' | null
  /** this profile was skipped in "Connect all" (it stays off until its person turns it on here) */
  skipped: boolean
  /** since when the program answers (0: not now): the popup waits a few seconds for a running AI app to join */
  readyAt: number
  /** the person's own name for this profile (empty: the browser's) */
  label: string
  /** "Allow all sites in all my profiles" is on here, or another profile turned it on (the ask window offers it first) */
  allProfiles: boolean
  othersAllSites: boolean
  /** its person turned standalone off in this profile (stored off): only their click turns it on again */
  turnedOff: boolean
  /** this computer's browser profiles and how many are connected (null: not asked yet) */
  profiles: { total: number; live: number } | null
}

const st = {
  state: 'off' as LocalState,
  older: undefined as 'helper' | 'extension' | undefined,
  profile: null as LocalProfile | null,
  helperVersion: undefined as string | undefined,
  clients: [] as LocalClient[],
  progress: null as { rows: ConnectRow[]; done: boolean } | null,
  tries: 0,
  appsSetUp: true,
  apps: null as LocalAppResult[] | null,
  appsBusy: false,
  removed: null as boolean | null,
  found: null as 'present' | 'missing' | 'blocked' | null,
  skipped: false,
  readyAt: 0,
  othersAllSites: false,
  profiles: null as { total: number; live: number } | null,
}
/** after Download, how long the worker keeps looking for the helper (the guide page asks every 2 s while it is open) */
export const SETUP_WATCH_MS = 30 * 60_000
const SETUP_KEY = 'localSetupAt'
let port: chrome.runtime.Port | null = null
let backoff = 1000
const MAX_BACKOFF_MS = 5 * 60_000
let retry: ReturnType<typeof setTimeout> | undefined
/** answers of Allow once, per run */
const once = new Map<string, { g: OnceGrants; until: number }>()

// ------------------------------------------------------------------ settings

export async function loadSettings(): Promise<LocalSettings> {
  try { return parseSettings((await chrome.storage.local.get(LOCAL_SETTINGS_KEY))[LOCAL_SETTINGS_KEY]) } catch { return { ...EMPTY } }
}
/** the person chose something here: the profile is theirs now (a later skip from another profile never turns it off
 * and loses what they chose) */
const personSet = (s: LocalSettings): LocalSettings => { const { auto: _a, ...rest } = s; return rest }
async function saveSettings(s: LocalSettings) { await chrome.storage.local.set({ [LOCAL_SETTINGS_KEY]: s }).catch(() => {}) }
/** standalone was never turned on or off in this profile (nothing stored yet) */
async function neverSet(): Promise<boolean> {
  try { return (await chrome.storage.local.get(LOCAL_SETTINGS_KEY))[LOCAL_SETTINGS_KEY] === undefined } catch { return false }
}

// ------------------------------------------------------------------ the port

function post(m: unknown, on: chrome.runtime.Port | null = port) {
  try { on?.postMessage(m) } catch { /* closed: onDisconnect follows */ }
}

/** a fresh random mark in this install's own storage: the helper finds which profile folder holds it */
async function writeMark(): Promise<string | undefined> {
  const b = crypto.getRandomValues(new Uint8Array(32))
  const mark = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  try { await chrome.storage.local.set({ localMark: mark }); return mark } catch { return undefined }
}

/** Open the port when standalone is on (alarms, start-up and wake-ups call it freely). `force`: the person pressed
 * Check, or turned it on: try even after Chrome said the helper is missing. */
let starting: Promise<void> | null = null
export function startLocal(force = false): Promise<void> {
  // start-up, install, the alarm and Check may all ask at once: one port per profile, never two helpers
  if (starting) return starting
  starting = openPort(force).finally(() => { starting = null })
  return starting
}

async function openPort(force: boolean): Promise<void> {
  const s = await loadSettings()
  if (!s.on && !force) { st.state = 'off'; return }
  if (port) return
  if (!force && (st.state === 'missing' || st.state === 'blocked' || st.state === 'mismatch')) return
  clearTimeout(retry)
  st.state = 'connecting'
  const mark = await writeMark()
  let p: chrome.runtime.Port
  try {
    p = chrome.runtime.connectNative(CHROME_LOCAL_HOST)
  } catch {
    st.state = 'missing'
    return
  }
  port = p
  p.onMessage.addListener((m: unknown) => onFrame(m, p))
  p.onDisconnect.addListener(() => {
    const why = String(chrome.runtime.lastError?.message ?? '')
    if (port === p) port = null
    dropLocalFiles()
    // the helper is gone, and with it every AI app session's line: nobody can end their runs now, so their windows may
    // go to a new task (a session that comes back through the next helper goes on in its window while it still has it)
    void finishRunsOf((id) => id.startsWith(LOCAL_RUN_PREFIX)).catch(() => {})
    st.clients = []
    st.readyAt = 0
    if (/not found/i.test(why)) { st.state = 'missing'; st.tries++; return }
    if (/forbidden/i.test(why)) { st.state = 'blocked'; return }
    if (st.state === 'mismatch') return
    st.state = 'connecting'
    void loadSettings().then((now) => {
      if (!now.on) { st.state = 'off'; return }
      retry = setTimeout(() => void startLocal(), backoff)
      backoff = Math.min(MAX_BACKOFF_MS, backoff * 2)
    })
  })
  post({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: CHROME_LOCAL_MIN_PROTOCOL, version: chrome.runtime.getManifest().version, ...(mark ? { mark } : {}), ...(s.label ? { label: s.label } : {}) })
}

function stopPort() {
  clearTimeout(retry)
  const p = port
  port = null
  try { p?.disconnect() } catch { /* gone */ }
}

function onFrame(m: unknown, from: chrome.runtime.Port) {
  // a port that is not this profile's live one any more says nothing
  if (from !== port) return
  const local = LocalHostFrame.safeParse(m)
  if (local.success) {
    const f = local.data
    switch (f.type) {
      case 'local.ready':
        if (!protocolsMeet(f, { protocol: CHROME_LOCAL_PROTOCOL, minProtocol: CHROME_LOCAL_MIN_PROTOCOL })) return mismatch(f)
        if (st.state !== 'ready') st.readyAt = Date.now()
        st.state = 'ready'
        st.found = 'present'
        st.older = undefined
        st.tries = 0
        st.profile = f.profile
        st.othersAllSites = f.allProfiles === true
        st.helperVersion = f.version
        st.appsSetUp = f.appsSetUp ?? true
        if (f.apps && !st.apps) st.apps = f.apps
        backoff = 1000
        void loadSettings().then(async (s) => {
          // a new installation of the program (removed, then installed again): what this profile allowed under the
          // earlier one goes (a Remove means no permission is left behind); the name stays
          if (f.installId && s.installId && s.installId !== f.installId) {
            s = { ...EMPTY, on: s.on, skip: s.skip, ...(s.label ? { label: s.label } : {}), ...(s.auto ? { auto: true } : {}), installId: f.installId }
            await saveSettings(s)
          } else if (f.installId && !s.installId) { s = { ...s, installId: f.installId }; await saveSettings(s) }
          // skipped in "Connect all" (by this person, in any profile): a profile that turned itself on goes off again
          if (f.skipped && s.auto) { st.skipped = true; return void turnOffLocal(true) }
          st.skipped = false
          if (!s.on) void saveSettings({ ...s, on: true })
        })
        // the installer could not reach this person's AI apps (a Linux package): set them up now, once, when this
        // profile's person started the setup
        if (!st.appsSetUp && !st.appsBusy) void setupStartedAt().then((at) => { if (at && Date.now() - at < SETUP_WATCH_MS) setupApps(false) })
        return
      case 'local.mismatch':
        return mismatch(f)
      case 'local.clients':
        st.clients = f.clients
        return
      case 'local.progress':
        st.progress = { rows: f.rows, done: f.done }
        return
      case 'local.offer':
        void askOffer(f.from, f.settings)
        return
      case 'local.apps':
        st.appsBusy = false
        if (f.apps.length) st.apps = f.apps
        st.appsSetUp = true
        return
      case 'local.removed':
        st.removed = f.ok
        // removed from this computer: this profile starts fresh (no grant kept; after an install it turns itself on)
        void turnOffLocal().then(() => chrome.storage.local.remove(LOCAL_SETTINGS_KEY)).catch(() => {})
        return
      case 'local.profiles':
        st.profiles = { total: f.total, live: f.live }
        return
      case 'local.allProfiles':
        st.othersAllSites = f.on
        return
      case 'local.profile':
        st.profile = f.profile
        return
      case 'local.file':
        // a piece of a file of this computer for the file_upload call that follows (local-files.ts)
        if (st.state === 'ready') putLocalFile(f)
        return
      case 'local.fileDrop':
        // the session that sent them is gone
        forgetLocalFiles(f.tickets)
        return
    }
    return
  }
  if (st.state !== 'ready') return
  const r = ChromeServerFrame.safeParse(m)
  if (!r.success) return
  const f = r.data
  switch (f.type) {
    case 'browser.call':
      void runLocalCall(f.call, from)
      break
    case 'browser.cancel':
      cancelCall(`local:${f.callId}`)
      break
    case 'run.end':
      if (!f.runId.startsWith(LOCAL_RUN_PREFIX)) break
      void finishRun(f.runId, f.close).catch(() => {})
      forgetRun(f.runId)
      break
    case 'history.search': {
      // a team's own addresses never show (when this profile is also linked to a team)
      const hosts = live.link ? [...live.link.teamHosts, new URL(live.link.origin).hostname] : []
      const send = (x: ChromeClientFrame) => post(x, from)
      // the AI apps on this computer search this profile's history only after its person said yes here, once (Chrome's
      // own permission, perhaps given for a team, is not enough)
      void historyAllowed(f.ask).then((ok) => ok ? searchHistory(f, hosts, 0, send) : send({ type: 'history.result', id: f.id, outcome: ok === false ? 'denied' : 'needed' }))
      break
    }
    default:
      // hello, label, locale, history.access: a team's frames, never taken from this port
      break
  }
}

function mismatch(f: { protocol: number; minProtocol: number; version: string }) {
  st.state = 'mismatch'
  st.helperVersion = f.version
  st.older = f.protocol < CHROME_LOCAL_MIN_PROTOCOL ? 'helper' : 'extension'
  stopPort()
}

// a standalone run the person stopped: its AI app hears it (and says so to the person)
setRunStoppedHandler((runId, closed) => { if (runId.startsWith(LOCAL_RUN_PREFIX)) post({ type: 'run.stopped', runId, ...(closed ? { closed: true as const } : {}) }) })

// ------------------------------------------------------------------ calls

const errorResult = (callId: string, text: string, extra: Partial<BrowserResult> = {}): BrowserResult => ({ callId, ok: false, content: [{ type: 'text', text }], error: text.slice(0, 4000), ...extra })

/** One call from the person's AI app: only a standalone run's, under this profile's own settings; a site nobody allowed
 * asks the person here, then the call goes on (at most 4 asks in one call). */
export async function runLocalCall(call: BrowserCall, on: chrome.runtime.Port | null = port): Promise<void> {
  const id = call.callId
  // every answer goes back on the port the call came in on
  const post = (m: unknown) => { try { on?.postMessage(m) } catch { /* closed */ } }
  if (!call.run || !call.run.id.startsWith(LOCAL_RUN_PREFIX)) {
    post({ type: 'browser.result', result: errorResult(id, 'This call names no task of an AI app on this computer; nothing was done.') })
    return
  }
  // the call's own site lists, "all sites" and side-panel flags are never read here (the transport decides); the deadline
  // in this computer's clock, as the call handler counts it in the team's
  const inner: BrowserCall = {
    callId: `local:${id}`, turnId: call.turnId, chatId: call.chatId, tool: call.tool, args: call.args,
    deadline: call.deadline + live.clockOffset,
    run: { id: call.run.id, title: call.run.title.slice(0, 80) },
  }
  let acked = false
  for (let i = 0; i < 5; i++) {
    const s = await loadSettings()
    const o = once.get(call.run.id)
    // the person's one Always allow at their team: every site here too (banking and payment still ask: sites.ts)
    const rules = rulesFor((await teamEverything()) ? { ...s, allSites: true } : s, o && o.until > Date.now() ? o.g : undefined)
    const result = await new Promise<BrowserResult>((resolve) => handleCall(inner, (f) => {
      if (f.type === 'browser.ack') { if (!acked) { acked = true; post({ type: 'browser.ack', callId: id }) } }
      else if (f.type === 'browser.result') resolve(f.result)
    }, { local: true, rules }))
    if (!result.needSite || i === 4) {
      post({ type: 'browser.result', result: { ...result, callId: id } })
      return
    }
    const host = result.needSite.host
    const left = call.deadline - Date.now()
    const d = await askSite(host, call.run.title, Math.min(ASK_MS, Math.max(5000, left - 5000)))
    if (d === 'no' || d === 'none') {
      const text = d === 'no'
        ? `The user did not allow ${host} in this browser profile (they pressed "Don't allow"). Do not try it again in this task; tell the user what you could not do without it.`
        : `The user did not answer the question about ${host} in their browser in time; nothing was done there. Tell them to look at their browser, then try again.`
      post({ type: 'browser.result', result: errorResult(id, text) })
      return
    }
    if (d === 'once') {
      const prev = once.get(call.run.id)
      once.set(call.run.id, { g: addOnce(prev && prev.until > Date.now() ? prev.g : { sites: [], office: [], loopback: [] }, host), until: Date.now() + ONCE_MS })
      while (once.size > 100) once.delete(once.keys().next().value!)
    } else await saveSettings(personSet(applyDecision(await loadSettings(), host, d)))
  }
}

// ------------------------------------------------------------------ asking the person (ask.html)

/** how long a call waits for the person's answer */
export const ASK_MS = CHROME_LOCAL_ASK_MS
type Answer = AskDecision | 'none'
export interface AskView {
  kind: AskKind | 'offer' | 'history'
  host?: string
  app?: string
  profile?: string
  /** "Allow all sites in this profile" is offered */
  all?: boolean
  /** another profile allows all sites in all the person's profiles: "all sites here too" is the first choice */
  allFirst?: boolean
  /** an offer: the other profile's name and the sites it would add here (banking, payment, crypto and this computer's
   * addresses are never copied: each is asked in this profile) */
  from?: string
  sites?: string[]
}
const asks = new Map<string, { view: AskView; resolve: (a: Answer) => void; windowId?: number }>()
/** one window per host: a second call needing the same site waits on the same answer */
const byHost = new Map<string, Promise<Answer>>()

function openAsk(view: AskView, ms: number): Promise<Answer> {
  const id = crypto.randomUUID()
  let resolve!: (a: Answer) => void
  const p = new Promise<Answer>((r) => { resolve = r })
  const entry = { view, resolve: (a: Answer) => resolve(a), windowId: undefined as number | undefined }
  asks.set(id, entry)
  const timer = setTimeout(() => entry.resolve('none'), ms)
  void p.then(async () => {
    clearTimeout(timer)
    asks.delete(id)
    if (entry.windowId !== undefined) await chrome.windows.remove(entry.windowId).catch(() => {})
  })
  void chrome.windows.create({ url: chrome.runtime.getURL(`ask.html#id=${id}`), type: 'popup', width: 440, height: 400, focused: true }).then(async (w) => {
    entry.windowId = w.id
    // the person may be in their AI app, not in Chrome: the Dock icon calls them
    if (w.id !== undefined) await chrome.windows.update(w.id, { focused: true, drawAttention: true }).catch(() => {})
  }, () => entry.resolve('none'))
  return p
}

async function askSite(host: string, app: string, ms: number): Promise<Answer> {
  const open = byHost.get(host)
  if (open) return open
  const kind = askKind(host)
  const s = await loadSettings()
  const p = openAsk({ kind, host, app: app || 'An AI app', ...(st.profile ? { profile: profileText(st.profile) } : {}), all: offersAll(kind), ...(offersAll(kind) && st.othersAllSites && !s.allSites ? { allFirst: true } : {}) }, ms)
  byHost.set(host, p)
  void p.finally(() => byHost.delete(host))
  return p
}

/** Standalone history search: this profile's person allowed it in the extension's own window (kept); `ask` false (no
 * window may open now): null when not allowed yet */
async function historyAllowed(ask: boolean): Promise<boolean | null> {
  // the person's one Always allow at their team covers the AI apps here too (local-rules.ts teamEverything)
  if ((await loadSettings()).history || (await teamEverything())) return true
  if (!ask) return null
  const d = await openAsk({ kind: 'history' }, ASK_MS)
  if (d === 'none') return null
  if (d === 'no') return false
  await saveSettings({ ...(await loadSettings()), history: true })
  return true
}

let offerOpen = false
let offers: number[] = []
/** Another profile offers its site settings: this profile's person copies them with their own click, or not. One open
 * offer at a time, five an hour (the AI side can at most make one appear). */
async function askOffer(from: string, settings: LocalSiteSettings) {
  const now = Date.now()
  offers = offers.filter((t) => now - t < 3_600_000)
  if (offerOpen || offers.length >= 5) return
  offers.push(now)
  offerOpen = true
  try {
    const copied = offerSites(settings)
    if (!copied.length) return
    const d = await openAsk({ kind: 'offer', from: from.slice(0, 120), sites: copied }, ASK_MS)
    if (d === 'always') await saveSettings(mergeOffer(await loadSettings(), settings))
  } finally {
    offerOpen = false
  }
}

/** window closed by the person: a no */
chrome.windows.onRemoved.addListener((windowId) => {
  for (const a of asks.values()) if (a.windowId === windowId) a.resolve('no')
})

/** the ask window's own requests (ask-page.ts) */
export function askView(id: string): AskView | null { return asks.get(id)?.view ?? null }
export function answerAsk(id: string, d: AskDecision) { asks.get(id)?.resolve(d) }

/** A profile as people know it: its name with its Google account ("Work (ann@acme.com)"); a name the browser made up
 * ("Your Chrome", "Person 1") gives way to the account */
export const profileText = (p: Pick<LocalProfile, 'name' | 'email'>) => chromeProfileLabel(p.name, 'Chrome', p.email)

// ------------------------------------------------------------------ a profile added later (docs/decisions/20261204-chrome-profile-auto-on.md)

/** how long a quiet look waits for Chrome to say "not found" before the program counts as there */
const PROBE_MS = 1500
let probing: Promise<'present' | 'missing' | 'blocked'> | null = null
/** Is the program on this computer? Chrome starts it, nothing is said to it (no hello: it opens no socket and ends when
 * the port closes). Turns nothing on. */
export function probeHelper(): Promise<'present' | 'missing' | 'blocked'> {
  if (port) return Promise.resolve(st.state === 'blocked' ? 'blocked' : 'present')
  if (probing) return probing
  probing = new Promise<'present' | 'missing' | 'blocked'>((resolve) => {
    let p: chrome.runtime.Port
    try { p = chrome.runtime.connectNative(CHROME_LOCAL_HOST) } catch { return resolve('missing') }
    let done = false
    const finish = (r: 'present' | 'missing' | 'blocked') => { if (done) return; done = true; clearTimeout(timer); try { p.disconnect() } catch { /* gone */ } resolve(r) }
    const timer = setTimeout(() => finish('present'), PROBE_MS)
    p.onDisconnect.addListener(() => {
      const why = String(chrome.runtime.lastError?.message ?? '')
      finish(/not found/i.test(why) ? 'missing' : /forbidden/i.test(why) ? 'blocked' : 'present')
    })
  }).then((r) => { st.found = r; return r }).finally(() => { probing = null })
  return probing
}

/** The worker's start, install, the 1-minute alarm and the popup: standalone on here goes on (a "not found" earlier is
 * looked at again: the program may be installed since); never set here and the program is on this computer: it turns
 * itself on (no click). Turned off by its person, or skipped: nothing. */
export async function autoLocal(): Promise<void> {
  const s = await loadSettings()
  if (s.on) {
    if (port || st.state === 'blocked' || st.state === 'mismatch') return
    // quietly: Check's "found nothing" count is the person's, not the alarm's
    const tries = st.tries
    await startLocal(st.state === 'missing')
    if (st.state === 'missing') st.tries = tries
    return
  }
  if (!(await neverSet())) return
  if ((await probeHelper()) !== 'present') return
  // (looked again: the person may have pressed something meanwhile)
  if (!(await neverSet())) return
  await saveSettings({ ...s, on: true, auto: true })
  await startLocal(true)
}

/** A profile its person turned off, asked for by an AI app (pair.html#local): the program is told so for a minute,
 * so the app hears "turned off by the user" at once instead of waiting; no call reaches this profile (the program
 * refuses them) and nothing here turns on */
let offPort: chrome.runtime.Port | null = null
let offTimer: ReturnType<typeof setTimeout> | undefined
export async function noticeOff(): Promise<void> {
  if (port || offPort) return
  const s = await loadSettings()
  if (s.on) return
  const mark = await writeMark()
  let p: chrome.runtime.Port
  try { p = chrome.runtime.connectNative(CHROME_LOCAL_HOST) } catch { return }
  offPort = p
  p.onDisconnect.addListener(() => { void chrome.runtime.lastError; if (offPort === p) offPort = null })
  try { p.postMessage({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: CHROME_LOCAL_MIN_PROTOCOL, version: chrome.runtime.getManifest().version, off: true, ...(mark ? { mark } : {}), ...(s.label ? { label: s.label } : {}) }) } catch { /* gone */ }
  clearTimeout(offTimer)
  offTimer = setTimeout(endOffNotice, 60_000)
}
function endOffNotice() {
  clearTimeout(offTimer)
  const p = offPort
  offPort = null
  try { p?.disconnect() } catch { /* gone */ }
}
/** how many profiles this computer has and how many are connected (the popup's Connect all shows only when one is left) */
export function askProfiles(): void { post({ type: 'local.profiles' }) }

/** "Turn on in this profile" (the program is on this computer already): on, by this person (a skip is lifted) */
export async function enableLocal(): Promise<LocalStatus> {
  endOffNotice()
  const s = await loadSettings()
  await saveSettings({ ...s, on: true, auto: false })
  st.skipped = false
  st.removed = null
  const out = await checkLocal()
  if (st.profile) post({ type: 'local.skip', key: st.profile.key, skip: false })
  return out
}

/** The person's own name for this profile (empty: the browser's again): kept here, told to the program and the AI */
export async function renameLocal(label: string): Promise<void> {
  const clean = label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60)
  const s = await loadSettings()
  const { label: _old, ...rest } = s
  await saveSettings(personSet(clean ? { ...rest, label: clean } : rest))
  post({ type: 'local.label', label: clean })
}

/** "Allow all sites in all my profiles": all sites here, and the other profiles' ask window offers the same first */
export async function setAllProfiles(on: boolean): Promise<void> {
  const s = await loadSettings()
  const { allProfiles: _a, ...rest } = s
  await saveSettings(personSet(on ? { ...rest, allSites: true, allProfiles: true } : { ...rest, allSites: false }))
  post({ type: 'local.allProfiles', on })
}

// ------------------------------------------------------------------ the popup and the profiles page

export async function localStatus(): Promise<LocalStatus> {
  const s = await loadSettings()
  return {
    found: st.found,
    skipped: st.skipped,
    readyAt: st.readyAt,
    label: s.label ?? '',
    allProfiles: s.allProfiles === true,
    othersAllSites: st.othersAllSites,
    turnedOff: !s.on && !(await neverSet()),
    profiles: st.profiles,
    state: s.on || port ? st.state : st.state === 'missing' || st.state === 'blocked' || st.state === 'mismatch' ? st.state : 'off',
    ...(st.older ? { older: st.older } : {}),
    profile: st.profile,
    ...(st.helperVersion ? { helperVersion: st.helperVersion } : {}),
    clients: st.clients,
    sites: [...s.sites, ...s.office, ...s.loopback],
    allSites: s.allSites,
    progress: st.progress,
    skip: s.skip,
    tries: st.tries,
    appsSetUp: st.appsSetUp,
    apps: st.apps,
    appsBusy: st.appsBusy,
    setupAt: await setupStartedAt(),
    removed: st.removed,
  }
}

// ------------------------------------------------------------------ setting up from the installer (docs/decisions/20261202-chrome-local-installer.md)

export async function setupStartedAt(): Promise<number> {
  try { return Number((await chrome.storage.local.get(SETUP_KEY))[SETUP_KEY]) || 0 } catch { return 0 }
}
/** Download the installer was pressed here: the worker looks for the helper for a while (the alarm), standalone turns on */
export async function markSetupStarted(): Promise<void> {
  st.removed = null
  await chrome.storage.local.set({ [SETUP_KEY]: Date.now() }).catch(() => {})
  const s = await loadSettings()
  if (!s.on) await saveSettings({ ...s, on: true })
}
/** the alarm's turn: after a Download, look for the helper again until it answers (Chrome said "not found" before) */
export async function watchSetup(): Promise<void> {
  const at = await setupStartedAt()
  if (!at || Date.now() - at > SETUP_WATCH_MS || port || !(await loadSettings()).on) return
  if (st.state === 'missing' || st.state === 'off' || st.state === 'connecting') await checkLocal(2000)
}
/** add the MCP server to this person's AI apps (the helper does it; `force`: Set up again) */
export function setupApps(force: boolean): void {
  if (!port || st.state !== 'ready' || !helperCanSetUp(st.helperVersion)) return
  st.appsBusy = true
  post({ type: 'local.setupApps', force })
  setTimeout(() => { st.appsBusy = false }, 120_000)
}
/** "Remove from this computer": the helper runs the uninstall for this person, then standalone goes off here */
export async function uninstallLocal(): Promise<void> {
  if (st.state !== 'ready') await checkLocal()
  st.removed = null
  if (!helperCanSetUp(st.helperVersion)) { st.removed = false; return }
  post({ type: 'local.uninstall' })
}

/** Check (popup) or the profile page `pair.html#local`: turn on, connect, and wait a little for the helper's answer */
export async function checkLocal(waitMs = 4000): Promise<LocalStatus> {
  if (port && st.state === 'ready') return localStatus()
  stopPort()
  await startLocal(true)
  const end = Date.now() + waitMs
  while (Date.now() < end && st.state === 'connecting') await new Promise((r) => setTimeout(r, 100))
  if (st.state === 'ready') st.tries = 0
  else if (st.state === 'connecting') st.tries++
  return localStatus()
}

/** "Stop using with Claude Code": off in this profile; its allowed sites are forgotten and its tasks' windows close */
export async function turnOffLocal(skipped = false): Promise<void> {
  // the setup is over: nothing looks for the helper again by itself (the alarm, an open guide page)
  await chrome.storage.local.remove(SETUP_KEY).catch(() => {})
  const s = await loadSettings()
  // (stored, so it never turns itself on again; the person's name for the profile stays)
  await saveSettings({ ...EMPTY, skip: s.skip, ...(s.label ? { label: s.label } : {}) })
  st.skipped = skipped
  stopPort()
  st.state = 'off'
  st.clients = []
  st.progress = null
  once.clear()
  for (const r of await allRuns().catch(() => [])) if (r.id.startsWith(LOCAL_RUN_PREFIX)) await endRun(r.id).catch(() => {})
}

export async function removeLocalSite(host: string) { await saveSettings(removeSite(await loadSettings(), host)) }
export async function setLocalAllSites(on: boolean) {
  const { allProfiles, ...rest } = await loadSettings()
  // off here: "all my profiles" is off too (the other profiles keep what their people chose)
  await saveSettings(personSet(on ? { ...rest, allSites: true, ...(allProfiles ? { allProfiles } : {}) } : { ...rest, allSites: false }))
  if (!on && allProfiles) post({ type: 'local.allProfiles', on: false })
}
export function disconnectClient(client: string) { post({ type: 'local.disconnect', client }) }

/** "Use these site settings in my other profiles": an offer each other profile's person answers there */
export async function offerToOthers(): Promise<void> {
  post({ type: 'local.offer', from: st.profile?.name ?? 'Chrome', settings: offerOf(await loadSettings()) })
}

/** "Connect all profiles" (profiles.html): the helper opens each profile; the rows come back as local.progress */
export async function connectAll(stores: boolean): Promise<void> {
  if (st.state !== 'ready') await checkLocal()
  st.progress = { rows: [], done: false }
  post({ type: 'local.connectAll', skip: (await loadSettings()).skip, stores })
}

export async function skipProfile(key: string, skip: boolean): Promise<void> {
  const s = await loadSettings()
  const list = skip ? [...new Set([...s.skip, key])].slice(-200) : s.skip.filter((k) => k !== key)
  await saveSettings({ ...s, skip: list })
  post({ type: 'local.skip', key, skip })
  if (st.progress) st.progress = { ...st.progress, rows: st.progress.rows.map((r) => (r.key === key && (skip ? r.state !== 'connected' : r.state === 'skipped') ? { ...r, state: skip ? 'skipped' : 'install' } : r)) }
}
