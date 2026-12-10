// Device facts, Phase 0 (docs/decisions/20261201-device-facts-phase0.md): the device of each window from its
// User-Agent and the desktop app's hello, the AI's "Device" section with the device-changed note, browser profiles
// preferring this computer, and an app on the computer's state per computer (one computer's failure never overwrites
// another's "Connected"). The owner's case of 2026-12-01: a Mac chat continued on Windows 0.20.1.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ServerFrame } from '@mycel/shared/api'
import {
  cleanClaim, computerNameOf, deviceKey, deviceOfUserAgent, describeDevice, lacks, macModelName, profileOnComputer, sameDevice, versionBelow, windowsVersionName, withHello, type DeviceFacts,
} from '@mycel/shared/device'
import { changedFrom, deviceSection, otherDevices } from '../../server/src/chat/device-line'
import { Database } from 'bun:sqlite'
import { deviceStates, writeDeviceState, connectedElsewhere } from '../../server/src/integrations/connections/device-state'
import { pickProfile, profileWhere, APP_PROFILE_ID, type ChromeProfile } from '../../server/src/chrome/profiles'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'

setDefaultTimeout(60_000)

const MAC_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) TrinaAX/0.31.0 Chrome/138.0.7204.100 Electron/37.2.0 Safari/537.36'
const WIN_APP_OLD = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TrinaAX/0.20.1 Chrome/138.0.7204.100 Electron/37.2.0 Safari/537.36'
const WIN_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
const MAC_EDGE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0'
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const ANDROID_APP = 'Mozilla/5.0 (Linux; Android 14; SM-N970N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36 TrinaAX-Mobile/1.0.15'
const MAC_ID = 'a'.repeat(32)
const MAC2_ID = 'b'.repeat(32)
const WIN_ID = 'c'.repeat(32)

describe('device facts from the User-Agent and the hello', () => {
  test('desktop, phone app and web browsers: kind, system, version, browser', () => {
    expect(deviceOfUserAgent(MAC_APP)).toEqual({ kind: 'desktop', os: 'mac', appVersion: '0.31.0' })
    expect(deviceOfUserAgent(WIN_APP_OLD)).toEqual({ kind: 'desktop', os: 'windows', appVersion: '0.20.1' })
    expect(deviceOfUserAgent(ANDROID_APP)).toEqual({ kind: 'phone', os: 'android', appVersion: '1.0.15' })
    expect(deviceOfUserAgent(WIN_CHROME)).toEqual({ kind: 'web', os: 'windows', browser: 'Chrome' })
    expect(deviceOfUserAgent(MAC_EDGE)).toEqual({ kind: 'web', os: 'mac', browser: 'Edge' })
    expect(deviceOfUserAgent(IPHONE_SAFARI)).toEqual({ kind: 'web', os: 'ios', browser: 'Safari' })
    expect(deviceOfUserAgent(null)).toEqual({ kind: 'web', os: null })
  })

  test('a desktop app whose name has brackets (a Windows test copy, "Trina AX (copy)") is the desktop app, not Chrome', () => {
    // Electron drops the spaces of the app's name: "TrinaAX(copy)/0.40.0" (Windows QA 2026-12-06 N8: read as Chrome on
    // Windows, the AI said the terminal was out of reach and named the person's Mac instead)
    const copy = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TrinaAX(copy)/0.40.0 Chrome/146.0.7680.65 Electron/44.7.2 Safari/537.36'
    expect(deviceOfUserAgent(copy)).toEqual({ kind: 'desktop', os: 'windows', appVersion: '0.40.0' })
    // the in-app browser drops the app token and Electron/ (desktop pane.ts): still a browser
    expect(deviceOfUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.7680.65 Safari/537.36 MycelBrowser/1').kind).toBe('web')
  })

  test('the hello: only a desktop app\'s, cleaned, a computer id only as 32 hex; never decides access', () => {
    const mac = deviceOfUserAgent(MAC_APP)
    expect(withHello(mac, { name: 'MacBook Pro', osVersion: 'macOS 15.1', computer: MAC_ID })).toEqual({ ...mac, name: 'MacBook Pro', osVersion: 'macOS 15.1', computer: MAC_ID })
    // control and bidi characters out, capped; a bad id dropped
    const odd = withHello(mac, { name: 'Mac\u202e\u0000Book "<x>"' + 'y'.repeat(80), osVersion: '\n', computer: 'not-hex' })
    expect(odd.name).not.toMatch(/[\u202e\u0000"<>]/)
    expect([...odd.name!].length).toBeLessThanOrEqual(40)
    expect(odd.osVersion).toBeUndefined()
    expect(odd.computer).toBeUndefined()
    // a web page has no bridge: whatever it sends is ignored
    expect(withHello(deviceOfUserAgent(WIN_CHROME), { name: 'MacBook Pro', computer: MAC_ID })).toEqual({ kind: 'web', os: 'windows', browser: 'Chrome' })
    expect(cleanClaim('  a   b  ')).toBe('a b')
  })

  test('names, keys and sentences; never a hostname', () => {
    expect(macModelName('MacBookPro18,3')).toBe('MacBook Pro')
    expect(macModelName('Macmini9,1')).toBe('Mac mini')
    expect(macModelName('Mac15,7')).toBe('Mac')
    expect(windowsVersionName('10.0.22631')).toBe('Windows 11')
    expect(windowsVersionName('10.0.19045')).toBe('Windows 10')
    const win = deviceOfUserAgent(WIN_APP_OLD)
    expect(describeDevice(win, 'Trina AX')).toBe('the Trina AX desktop app 0.20.1 on Windows (Windows PC)')
    expect(describeDevice({ ...win, osVersion: 'Windows 11' }, 'Trina AX')).toBe('the Trina AX desktop app 0.20.1 on Windows 11 (Windows PC)')
    expect(describeDevice(deviceOfUserAgent(ANDROID_APP), 'Trina AX')).toBe('the Trina AX phone app 1.0.15 on Android')
    expect(describeDevice(deviceOfUserAgent(WIN_CHROME), 'Trina AX')).toBe('Trina AX in Chrome on Windows')
    expect(deviceKey({ kind: 'desktop', os: 'mac', computer: MAC_ID })).toBe(`c:${MAC_ID}`)
    expect(deviceKey(win)).toBe('os:windows')
    // the web page and the desktop app on one Mac are one device; two Macs with their ids are two
    expect(sameDevice(deviceOfUserAgent(MAC_EDGE), { kind: 'desktop', os: 'mac', computer: MAC_ID })).toBe(true)
    expect(sameDevice({ kind: 'desktop', os: 'mac', computer: MAC_ID }, { kind: 'desktop', os: 'mac', computer: MAC2_ID })).toBe(false)
    expect(sameDevice(win, { kind: 'desktop', os: 'mac', computer: MAC_ID })).toBe(false)
  })

  test('what an app version can\'t do, by its version (passwords before 0.30.0, app-led Chrome linking before 0.22.0)', () => {
    expect(versionBelow('0.20.1', '0.30.0')).toBe(true)
    expect(versionBelow('0.30.0', '0.30.0')).toBe(false)
    expect(versionBelow('0.31.0-beta.1', '0.30.0')).toBe(false)
    expect(lacks(deviceOfUserAgent(WIN_APP_OLD), 'passwords')).toBe(true)
    expect(lacks(deviceOfUserAgent(WIN_APP_OLD), 'chromeLink')).toBe(true)
    expect(lacks(deviceOfUserAgent(MAC_APP), 'passwords')).toBe(false)
    expect(lacks(deviceOfUserAgent(WIN_CHROME), 'passwords')).toBe(false)
  })

  test('which computer a browser profile is on: its app key, else its browser\'s system', () => {
    const macHere = { computer: MAC_ID, os: 'mac' as const }
    expect(profileOnComputer({ appProfile: `${MAC_ID}:chrome/Default`, browser: 'Chrome on Mac' }, macHere)).toBe(true)
    // another Mac's id: elsewhere only while that Mac is online; else (an id made again after a reinstall) can't be told
    expect(profileOnComputer({ appProfile: `${MAC2_ID}:chrome/Default`, browser: 'Chrome on Mac' }, macHere, [{ kind: 'desktop', os: 'mac', computer: MAC2_ID }])).toBe(false)
    expect(profileOnComputer({ appProfile: `${MAC2_ID}:chrome/Default`, browser: 'Chrome on Mac' }, macHere)).toBe(null)
    expect(profileOnComputer({ appProfile: `${WIN_ID}:edge/Default`, browser: 'Edge on Windows' }, macHere)).toBe(false)
    expect(profileOnComputer({ appProfile: null, browser: 'Chrome on Mac' }, { os: 'windows' })).toBe(false)
    // the same system, no id to compare: can't be told (treated as here, as before)
    expect(profileOnComputer({ appProfile: null, browser: 'Chrome on Mac' }, macHere)).toBe(null)
    expect(profileOnComputer({ appProfile: null, browser: null }, { os: 'windows' })).toBe(null)
    expect(profileOnComputer({ appProfile: null, browser: 'Chrome on Mac' }, null)).toBe(null)
    // its name: the open desktop app's, else the system's
    expect(computerNameOf({ appProfile: `${MAC_ID}:chrome/Default`, browser: 'Chrome on Mac' }, [{ kind: 'desktop', os: 'mac', computer: MAC_ID, name: 'MacBook Pro' }])).toBe('MacBook Pro')
    expect(computerNameOf({ appProfile: `${MAC_ID}:chrome/Default`, browser: 'Chrome on Mac' }, [])).toBe('Mac')
    expect(computerNameOf({ appProfile: null, browser: 'Edge on Windows' }, [])).toBe('Windows PC')
    expect(computerNameOf({ appProfile: null, browser: null }, [])).toBe(null)
  })
})

describe('the AI\'s Device section', () => {
  const macNow: DeviceFacts = { kind: 'desktop', os: 'mac', appVersion: '0.31.0', osVersion: 'macOS 15.1', name: 'MacBook Pro', computer: MAC_ID }
  const winOld: DeviceFacts = deviceOfUserAgent(WIN_APP_OLD)

  test('T0: one computer, an up-to-date app, no change: the device line and nothing about other devices', () => {
    const s = deviceSection({ current: macNow, others: [], changedFrom: null, appBrowser: false })
    expect(s).toContain('This message came from the Trina AX desktop app 0.31.0 on macOS 15.1 (MacBook Pro).')
    expect(s).not.toContain('other devices online')
    expect(s).not.toContain('device changed')
    expect(s).not.toContain('older than')
    expect(deviceSection(null)).toBe('')
  })

  test('the owner\'s case: Windows 0.20.1 after the Mac in one chat; the Mac online; the app\'s browser', () => {
    const s = deviceSection({ current: winOld, others: otherDevices([macNow, winOld, deviceOfUserAgent(ANDROID_APP)], winOld), changedFrom: changedFrom(macNow, winOld), appBrowser: true })
    expect(s).toContain('This message came from the Trina AX desktop app 0.20.1 on Windows (Windows PC)')
    expect(s).toContain('Their other devices online now: the Trina AX desktop app 0.31.0 on macOS 15.1 (MacBook Pro); the Trina AX phone app 1.0.15 on Android.')
    expect(s).toContain('The device changed: their previous message in this chat came from the Trina AX desktop app 0.31.0 on macOS 15.1 (MacBook Pro)')
    expect(s).toContain('/Users/')
    // loopback: certificate programs never work in the app's browser; never "not installed"
    expect(s).toContain('can never reach programs on this computer itself')
    expect(s).toContain('공동인증서')
    expect(s).toContain('do not tell the user it is not installed')
    // the old Windows app: passwords and Chrome linking said, never guessed
    expect(s).toContain('older than 0.30.0: its own browser refuses to type into password fields')
    expect(s).toContain('Linking a Chrome, Edge or Brave profile from this desktop app needs a newer app (0.22.0 or later)')
  })

  test('no change between the web page and the desktop app on one Mac; a change between two Macs', () => {
    expect(changedFrom(deviceOfUserAgent(MAC_EDGE), macNow)).toBeNull()
    expect(changedFrom({ ...macNow, computer: MAC2_ID }, macNow)).not.toBeNull()
    expect(changedFrom(null, macNow)).toBeNull()
    // the same computer's other windows are not "other devices"
    expect(otherDevices([macNow, deviceOfUserAgent(MAC_EDGE)], macNow)).toEqual([])
  })
})

describe('pickProfile prefers this computer', () => {
  const p = (linkId: string, online: boolean, here?: boolean | null, device?: string): ChromeProfile => ({ linkId, label: linkId, email: null, online, sites: [], onlyListed: false, ...(here !== undefined ? { here } : {}), ...(device ? { device } : {}) })
  const app: ChromeProfile = { linkId: APP_PROFILE_ID, label: APP_PROFILE_ID, email: null, online: true, sites: [], onlyListed: false, app: true }
  const ready = (x: ChromeProfile) => x.online
  const pick = (ps: ChromeProfile[], raw: Record<string, unknown> = { url: 'https://example.org/' }) => pickProfile(ps, null, ready, 'navigate', raw)

  test('this computer\'s profile before another computer\'s; then the app\'s own browser; another computer only when named', () => {
    expect(pick([p('mac', true, false, 'MacBook Pro'), p('win', true, true)])).toMatchObject({ profile: { linkId: 'win' } })
    // the owner's case: only the Mac's Chrome is open, the turn is from Windows' desktop app: the app's browser
    expect(pick([p('mac', true, false, 'MacBook Pro'), app])).toMatchObject({ profile: { linkId: APP_PROFILE_ID } })
    // no app's browser (the web): refused, the AI asks once naming the computer
    const r = pick([p('mac', true, false, 'MacBook Pro')])
    expect(r).toMatchObject({ why: 'other computer' })
    expect((r as { refused: string }).refused).toContain('is on MacBook Pro')
    expect((r as { refused: string }).refused).toContain('ask the user once')
    // named: used there
    expect(pick([p('mac', true, false, 'MacBook Pro'), app], { url: 'https://example.org/', profile: 'mac' })).toMatchObject({ profile: { linkId: 'mac' } })
    // a site kept in another computer's profile does not pull the call there by itself
    expect(pick([{ ...p('mac', true, false, 'MacBook Pro'), sites: ['example.org'] }, p('win', true, true)])).toMatchObject({ profile: { linkId: 'win' } })
    // ...nor makes the AI tell the user to open a profile that is open on the other computer (review)
    expect(pick([{ ...p('mac', true, false, 'MacBook Pro'), sites: ['example.org'], onlyListed: true }])).toMatchObject({ why: 'other computer' })
  })

  test('nothing known about computers: as before (one open profile is used)', () => {
    expect(pick([p('work', true)])).toMatchObject({ profile: { linkId: 'work' } })
    expect(pick([p('work', true, null)])).toMatchObject({ profile: { linkId: 'work' } })
    expect(pick([p('a', true, true), p('b', true, null)])).toMatchObject({ why: 'which one' })
  })

  test('a step on another computer names it; on this one the profile\'s name only', () => {
    expect(profileWhere({ label: 'Work', here: false, device: 'MacBook Pro' })).toBe('Work · MacBook Pro')
    expect(profileWhere({ label: 'Work', here: true, device: 'Windows PC' })).toBe('Work')
    expect(profileWhere({ label: 'Work' })).toBe('Work')
  })
})

// ---------------------------------------------------------------- through the server

const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const SPEC = { adapter: 'mcp' as const, command: 'aside', args: ['mcp'], env: [] }
let h: Harness
let mac: TestSocket
let win: TestSocket
let phone: TestSocket
const MAC_W = 'win-dev-mac-0001'
const WIN_W = 'win-dev-win-0001'
const stops: (() => void)[] = []

/** a desktop app that answers local calls: as an MCP server (installed), or "not found" (not installed there) */
function serve(sock: TestSocket, installed: boolean) {
  const done = new Set<string>()
  const timer = setInterval(() => {
    for (const f of sock.frames as ServerFrame[]) {
      if (f.type !== 'local.call' || done.has(f.data.call.callId)) continue
      const call = f.data.call
      done.add(call.callId)
      sock.send({ type: 'local.ack', callId: call.callId })
      if (!installed) { sock.send({ type: 'local.result', result: { callId: call.callId, ok: false, failure: 'start_failed', cause: 'not_found', error: 'aside: not found' } }); continue }
      const m = call.message as { id?: string; method: string }
      const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
        : m.method === 'tools/list' ? { tools: [{ name: 'echo', description: 'Say it back', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }] }
        : null
      sock.send({ type: 'local.result', result: { callId: call.callId, ok: true, message: m.id === undefined ? null : { jsonrpc: '2.0', id: m.id, result } } })
    }
  }, 20)
  stops.push(() => clearInterval(timer))
}

beforeAll(async () => {
  h = await startHarness({ name: 'device-facts', relay: { windowGoneMs: 600, sweepMs: 100 } })
  mac = await h.ws('alice', { windowId: MAC_W, client: 'desktop', userAgent: MAC_APP, query: { dn: 'MacBook Pro', dv: 'macOS 15.1', dc: MAC_ID } })
  await mac.next('hello')
  // the owner's Windows app: 0.20.1, no hello
  win = await h.ws('alice', { windowId: WIN_W, client: 'desktop', userAgent: WIN_APP_OLD })
  await win.next('hello')
  phone = await h.ws('alice', { windowId: 'win-dev-phone-01', client: 'mobile', userAgent: ANDROID_APP })
  await phone.next('hello')
  serve(mac, true)
  serve(win, false)
})
afterAll(async () => { for (const s of stops) s(); mac?.close(); win?.close(); phone?.close(); await h?.close() })

describe('through the server', () => {
  test('the hub keeps each window\'s device; one entry per device', () => {
    const hub = h.rt().hub
    expect(hub.deviceOfWindow('alice', MAC_W)).toEqual({ kind: 'desktop', os: 'mac', appVersion: '0.31.0', name: 'MacBook Pro', osVersion: 'macOS 15.1', computer: MAC_ID })
    expect(hub.deviceOfWindow('alice', WIN_W)).toEqual({ kind: 'desktop', os: 'windows', appVersion: '0.20.1' })
    expect(hub.devicesOf('alice').map((d) => d.key).sort()).toEqual([`c:${MAC_ID}`, 'os:windows', 'phone:android'].sort())
  })

  test('a Mac message, then a Windows message in the same chat: the AI hears the device, the others, and the change', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const first = await ask(h, mac, 'alice', chat.id, fake({ echo: 'system' }), { window: MAC_W, client: 'desktop' })
    expect(first.done.content).toContain('This message came from the Trina AX desktop app 0.31.0 on macOS 15.1 (MacBook Pro).')
    expect(first.done.content).toContain('the Trina AX desktop app 0.20.1 on Windows (Windows PC)')
    expect(first.done.content).not.toContain('The device changed')
    const second = await ask(h, win, 'alice', chat.id, fake({ echo: 'system' }), { window: WIN_W, client: 'desktop' })
    const s = second.done.content
    expect(s).toContain('This message came from the Trina AX desktop app 0.20.1 on Windows (Windows PC).')
    expect(s).toContain('The device changed: their previous message in this chat came from the Trina AX desktop app 0.31.0 on macOS 15.1 (MacBook Pro)')
    expect(s).toContain('older than 0.30.0')
    // the turns keep their device
    const kept = h.ctx.db.query('SELECT device FROM turns WHERE chat_id = ? ORDER BY started_at').all(chat.id) as { device: string }[]
    expect(kept.map((k) => JSON.parse(k.device).os)).toEqual(['mac', 'windows'])
  })

  test('an app on the computer: a failure on Windows never turns the Mac\'s "Connected" into "not installed"', async () => {
    const made = await h.api('alice', { window: MAC_W, client: 'desktop' }).call(API.createLocalIntegration, { body: { name: 'Aside', spec: SPEC } })
    expect(made).toMatchObject({ status: 'connected' })
    expect(made.devices).toEqual([expect.objectContaining({ key: `c:${MAC_ID}`, name: 'MacBook Pro', status: 'connected' })])
    const fromWin = await h.api('alice', { window: WIN_W, client: 'desktop' }).call(API.refreshIntegration, { params: { id: made.id }, body: {} })
    // the connection stays connected (the Mac has it); Windows keeps its own "not installed"
    expect(fromWin.status).toBe('connected')
    const byKey = Object.fromEntries((fromWin.devices ?? []).map((d) => [d.key, d]))
    expect(byKey[`c:${MAC_ID}`]).toMatchObject({ status: 'connected', name: 'MacBook Pro' })
    expect(byKey['os:windows']).toMatchObject({ status: 'error', reason: 'local_missing', name: 'Windows PC' })
    expect(byKey['os:windows']!.error).toContain('Aside')
    // the Mac checks again: still its own "Connected"; Windows' row untouched
    const fromMac = await h.api('alice', { window: MAC_W, client: 'desktop' }).call(API.refreshIntegration, { params: { id: made.id }, body: {} })
    expect(fromMac.status).toBe('connected')
    expect(fromMac.devices?.find((d) => d.key === 'os:windows')).toMatchObject({ status: 'error', reason: 'local_missing' })
    // the AI on Windows hears this computer's last check and the Mac's
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await ask(h, win, 'alice', chat.id, fake({ echo: 'system' }), { window: WIN_W, client: 'desktop' })
    expect(r.done.content).toContain('its last check on this computer (Windows PC): not installed here')
    expect(r.done.content).toContain('MacBook Pro: works there')
  })

  test('one computer only: nothing per device in the AI\'s connection line', async () => {
    const solo = await h.api('alice', { window: MAC_W, client: 'desktop' }).call(API.createLocalIntegration, { body: { name: 'Solo', spec: { ...SPEC, args: ['mcp', '--solo'] } } })
    expect(solo.devices?.length).toBe(1)
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await ask(h, mac, 'alice', chat.id, fake({ echo: 'system' }), { window: MAC_W, client: 'desktop' })
    const line = r.done.content.split('\n').find((l) => l.startsWith('- Solo ')) ?? ''
    expect(line).toContain('an app on the user\'s own computer')
    expect(line).not.toContain('other computers')
    expect(line).not.toContain('last check on this computer')
  })
})

describe('per-computer rows', () => {
  const db = () => {
    const d = new Database(':memory:')
    d.run('CREATE TABLE integrations (id TEXT PRIMARY KEY)')
    d.run("INSERT INTO integrations VALUES ('i1')")
    d.run(`CREATE TABLE integration_device_state (integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE, device_key TEXT NOT NULL, device_name TEXT NOT NULL, os TEXT, status TEXT NOT NULL, reason TEXT, checked_at TEXT NOT NULL, PRIMARY KEY (integration_id, device_key))`)
    return d
  }
  const mac = (computer?: string): DeviceFacts => ({ kind: 'desktop', os: 'mac', appVersion: '0.31.0', name: 'MacBook Pro', ...(computer ? { computer } : {}) })

  test('an older app\'s system row becomes the computer\'s row once it says its id', () => {
    const d = db()
    writeDeviceState(d, 'i1', mac(), 'error', 'local_missing', '2026-12-01T00:00:00Z')
    writeDeviceState(d, 'i1', mac(MAC_ID), 'connected', null, '2026-12-01T01:00:00Z')
    expect(deviceStates(d, 'i1').map((r) => r.device_key)).toEqual([`c:${MAC_ID}`])
  })

  test('a new id after a reinstall replaces the old one (not online); two online Macs keep two rows', () => {
    const d = db()
    writeDeviceState(d, 'i1', mac(MAC_ID), 'connected', null, '2026-12-01T00:00:00Z')
    writeDeviceState(d, 'i1', mac(MAC2_ID), 'error', 'local_missing', '2026-12-01T01:00:00Z')
    // the old id is gone: no "connected elsewhere" keeps a broken only computer looking fine
    expect(deviceStates(d, 'i1').map((r) => r.device_key)).toEqual([`c:${MAC2_ID}`])
    expect(connectedElsewhere(deviceStates(d, 'i1'), mac(MAC2_ID))).toBe(false)
    const e = db()
    writeDeviceState(e, 'i1', mac(MAC_ID), 'connected', null, '2026-12-01T00:00:00Z')
    writeDeviceState(e, 'i1', mac(MAC2_ID), 'error', 'local_missing', '2026-12-01T01:00:00Z', new Set([`c:${MAC_ID}`, `c:${MAC2_ID}`]))
    expect(deviceStates(e, 'i1').length).toBe(2)
    expect(connectedElsewhere(deviceStates(e, 'i1'), mac(MAC2_ID))).toBe(true)
  })
})
