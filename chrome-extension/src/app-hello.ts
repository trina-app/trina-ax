// The extension speaks to the desktop app first (docs/decisions/20261205-chrome-install-connects-itself.md), through
// the same native helper as the app's pair page (com.mycel.chrome_host; Chrome starts it for our ids only):
// - added to a profile ("Add to Chrome" from the app's Settings, or anywhere), it asks the app to link it at once, with
//   no click and no window of the app in front: a one-time mark written into its own storage (the app finds the
//   profile by it: the browser never says which profile it is) and a PKCE challenge; the app answers a pair code of the
//   team on its screen, spent here with the verifier as every Connect. Asked again by the 1-minute alarm for
//   AUTO_PAIR_MS after the install while not linked (the app was closed or signed out); once linked by any path, never
//   again (a Disconnect stays disconnected).
// - linked by any path (the app, the icon), at the browser's start and after an update, it tells the app which link it
//   holds, so the app never offers Connect for a profile that is connected.
// No link token crosses the helper; the code is spent with a verifier that never leaves the extension.
import { CHROME_NATIVE_HOST, ChromeNativeReply } from '../../shared/src/chrome-native'
import { pkcePair } from './ids'
import { profileEmail, redeem, teamOrigin } from './pairing'
import { AUTO_PAIR_KEY, loadLink } from './state'

/** how long after an install the extension keeps asking the app to link it */
export const AUTO_PAIR_MS = 30 * 60_000
const AUTO_KEY = AUTO_PAIR_KEY
/** each ask writes its own mark (an install's ask and a linked profile's word never remove each other's) */
const PAIR_MARK_KEY = 'appPairMark'
const MARK_KEY = 'appHelloMark'
const TOLD_KEY = 'appTold'
/** a worker that starts again tells the app again at most this often (the browser's start and a new link always do) */
export const TELL_EVERY_MS = 6 * 60 * 60_000

/** an install: ask the app to link this profile, now and for AUTO_PAIR_MS */
export async function armAutoPair(now = Date.now()): Promise<void> {
  await chrome.storage.local.set({ [AUTO_KEY]: { until: now + AUTO_PAIR_MS } })
}

async function disarm(): Promise<void> {
  await chrome.storage.local.remove(AUTO_KEY).catch(() => {})
}

/** a fresh random mark in this install's own storage under `key` (null when it cannot be written) */
async function writeMark(key: string): Promise<string | null> {
  try {
    const b = crypto.getRandomValues(new Uint8Array(32))
    const mark = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    await chrome.storage.local.set({ [key]: mark })
    return mark
  } catch {
    return null
  }
}

/** one message to the app; null when there is no app, no helper, or no answer we know */
async function ask(msg: unknown): Promise<ChromeNativeReply | null> {
  try {
    const r = ChromeNativeReply.safeParse(await chrome.runtime.sendNativeMessage(CHROME_NATIVE_HOST, msg))
    return r.success ? r.data : null
  } catch {
    return null
  }
}

let pairing = false

/**
 * A fresh install that is not linked yet asks the app to link it. 'linked': linked now (the caller connects and shows
 * "Connected"); null: nothing done (not asked for, already linked, no app, no team on its screen: the alarm asks again).
 */
export async function autoPair(now = Date.now()): Promise<'linked' | null> {
  // taken before the first await: the alarm and onInstalled may both arrive at once
  if (pairing) return null
  pairing = true
  try {
    const a = (await chrome.storage.local.get(AUTO_KEY))[AUTO_KEY] as { until?: unknown } | undefined
    if (!a || typeof a.until !== 'number') return null
    if (now > a.until || (await loadLink())) { await disarm(); return null }
    const mark = await writeMark(PAIR_MARK_KEY)
    if (!mark) return null
    const { verifier, challenge } = await pkcePair()
    const r = await ask({ type: 'hello', mark, challenge })
    if (r?.type !== 'code') return null
    const origin = teamOrigin(r.origin)
    if (!origin) return null
    // the account the app read from the browser's Local State, else the one Chrome lets the extension read
    const email = r.email || (await profileEmail())
    const got = await redeem(origin, r.code, verifier, r.label, email ? { email } : {})
    // too many browsers linked: asking again would not change it (the popup's Connect says so)
    if (got === 'full') await disarm()
    if (got !== 'linked') return null
    const link = await loadLink()
    // the app's notice with Undo
    if (r.nonce && link?.linkId) await ask({ type: 'linked', nonce: r.nonce, linkId: link.linkId })
    return 'linked'
  } finally {
    pairing = false
    await chrome.storage.local.remove(PAIR_MARK_KEY).catch(() => {})
  }
}

/** Linked (by any path): the app learns which link this profile holds. Nothing when not linked or there is no app.
 * `sometimes`: only when the app was not told about this link in the last TELL_EVERY_MS (a worker that started again). */
let telling: Promise<void> | null = null
export function tellApp(sometimes = false, now = Date.now()): Promise<void> {
  // one at a time (a new link, the browser's start and the worker's start may come together)
  if (telling) return telling
  telling = tell(sometimes, now).finally(() => { telling = null })
  return telling
}

async function tell(sometimes: boolean, now: number): Promise<void> {
  const link = await loadLink()
  if (!link?.linkId) return
  if (sometimes) {
    const t = (await chrome.storage.local.get(TOLD_KEY))[TOLD_KEY] as { linkId?: unknown; at?: unknown } | undefined
    if (t?.linkId === link.linkId && typeof t.at === 'number' && now - t.at < TELL_EVERY_MS && t.at <= now) return
  }
  const mark = await writeMark(MARK_KEY)
  if (!mark) return
  try {
    const r = await ask({ type: 'hello', mark, linkId: link.linkId, origin: link.origin })
    if (r?.type === 'ok') await chrome.storage.local.set({ [TOLD_KEY]: { linkId: link.linkId, at: now } })
  } finally {
    await chrome.storage.local.remove(MARK_KEY).catch(() => {})
  }
}

/** how long a quiet look waits for Chrome to say "not found" before the helper counts as there */
const PROBE_MS = 1500
/** Is a native helper registered for this browser? Chrome starts it and nothing is said to it (the helper reads no
 * message and ends when the port closes: no app is asked anything). 'blocked': registered, but not for this copy. */
export function probeNative(host: string = CHROME_NATIVE_HOST): Promise<'present' | 'missing' | 'blocked'> {
  return new Promise((resolve) => {
    let p: chrome.runtime.Port
    try { p = chrome.runtime.connectNative(host) } catch { return resolve('missing') }
    let done = false
    const finish = (r: 'present' | 'missing' | 'blocked') => { if (done) return; done = true; clearTimeout(timer); try { p.disconnect() } catch { /* gone */ } resolve(r) }
    const timer = setTimeout(() => finish('present'), PROBE_MS)
    p.onDisconnect.addListener(() => {
      const why = String(chrome.runtime.lastError?.message ?? '')
      finish(/not found/i.test(why) ? 'missing' : /forbidden/i.test(why) ? 'blocked' : 'present')
    })
  })
}
