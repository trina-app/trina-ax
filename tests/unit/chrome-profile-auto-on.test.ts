/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// A Chrome profile added later (docs/decisions/20261204-chrome-profile-auto-on.md; the walk on dev e23a44c77e): a
// profile never set turns standalone on by itself once the program is on this computer; one its person turned off
// stays off and gets one button; a skipped one goes off again; the person's own name and "all sites in all my
// profiles" reach the program. The program's side: the skip list and the hint in its own folder, the name over the
// browser's, the AI matching a person's words. A small stand-in for chrome.runtime.connectNative and storage.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_PROTOCOL } from '../../shared/src/chrome-local'
import { allProfilesOn, readSkip, runHost, withLabel, writeSkip } from '../../chrome-extension/local/src/host'
import { matchProfile } from '../../chrome-extension/local/src/mcp'
import { pathsFor } from '../../chrome-extension/local/src/paths'
import { frame, FrameReader } from '../../chrome-extension/local/src/native-io'

// ------------------------------------------------------------------ the extension's side

type Listener = (...a: any[]) => void
class Port {
  sent: any[] = []
  closed = false
  private msg: Listener[] = []
  private disc: Listener[] = []
  onMessage = { addListener: (f: Listener) => { this.msg.push(f) } }
  onDisconnect = { addListener: (f: Listener) => { this.disc.push(f) } }
  postMessage(m: unknown) { this.sent.push(m) }
  disconnect() { this.closed = true }
  emit(m: unknown) { for (const f of this.msg) f(m) }
  drop(why: string) { g.chrome.runtime.lastError = { message: why }; for (const f of this.disc) f(); g.chrome.runtime.lastError = undefined }
}
const g = globalThis as unknown as { chrome: any }
const store = new Map<string, unknown>()
/** the program is on this computer: a port that stays; not: Chrome says "not found" at once */
let helper: 'present' | 'missing' = 'missing'
const ports: Port[] = []
let before: unknown
let local: typeof import('../../chrome-extension/src/local')
const noop = { addListener() {} }

beforeAll(async () => {
  before = g.chrome
  g.chrome = {
    ...(g.chrome ?? {}),
    storage: { local: {
      get: async (k?: string | string[] | null) => { const keys = k == null ? [...store.keys()] : Array.isArray(k) ? k : [k]; return Object.fromEntries(keys.filter((x) => store.has(x)).map((x) => [x, structuredClone(store.get(x))])) },
      set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) store.set(k, structuredClone(v)) },
      remove: async (k: string | string[]) => { for (const x of Array.isArray(k) ? k : [k]) store.delete(x) },
    }, session: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    runtime: {
      ...(g.chrome?.runtime ?? {}), id: 'ext', getManifest: () => ({ version: '0.13.0', name: 'x' }), getURL: (p: string) => `chrome-extension://ext/${p}`,
      lastError: undefined,
      connectNative: () => {
        const p = new Port()
        ports.push(p)
        if (helper === 'missing') queueMicrotask(() => p.drop('Specified native messaging host not found.'))
        return p
      },
      onMessage: noop, onStartup: noop, onInstalled: noop, onConnect: noop,
    },
    windows: { ...(g.chrome?.windows ?? {}), onRemoved: noop, create: async () => ({ id: 1 }), update: async () => ({}), remove: async () => {} },
    tabs: { ...(g.chrome?.tabs ?? {}), onCreated: noop, onRemoved: noop, onUpdated: noop },
    tabGroups: { ...(g.chrome?.tabGroups ?? {}), onRemoved: noop },
    debugger: { ...(g.chrome?.debugger ?? {}), onEvent: noop, onDetach: noop },
    i18n: g.chrome?.i18n ?? { getUILanguage: () => 'en-US', getMessage: () => '' },
    action: g.chrome?.action ?? { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  }
  local = await import('../../chrome-extension/src/local')
})
afterAll(() => { g.chrome = before })

const settings = () => store.get('standalone') as Record<string, any> | undefined
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const ready = (p: Port, extra: Record<string, unknown> = {}) => p.emit({ type: 'local.ready', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.13.0', profile: { key: 'chrome/Profile 2', browser: 'chrome', dir: 'Profile 2', name: 'Person 2', email: 'ann@acme.example' }, appsSetUp: true, ...extra })

describe('a profile added later, the extension\'s side', () => {
  test('no program on this computer: nothing turns on, the popup keeps the installer (found: missing)', async () => {
    helper = 'missing'
    await local.autoLocal()
    expect(settings()).toBeUndefined()
    expect((await local.localStatus()).found).toBe('missing')
    expect((await local.localStatus()).state).toBe('off')
  })

  test('the program is there and this profile was never set: on with no click; the AI sees it', async () => {
    helper = 'present'
    await local.autoLocal()
    expect(settings()).toMatchObject({ on: true, auto: true })
    const p = ports.at(-1)!
    expect(p.sent[0]).toMatchObject({ type: 'local.hello' })
    ready(p)
    await tick()
    const s = await local.localStatus()
    expect(s.state).toBe('ready')
    expect(s.found).toBe('present')
    expect(s.readyAt).toBeGreaterThan(0)
    // named with its account: a name the browser made up gives way to it
    expect(local.profileText(s.profile!)).toBe('ann@acme.example')
  })

  test('skipped in Connect all (the program says so): a profile that turned itself on goes off and stays off', async () => {
    ready(ports.at(-1)!, { skipped: true })
    await tick(20)
    const s = await local.localStatus()
    expect(s.state).toBe('off')
    expect(s.skipped).toBe(true)
    expect(settings()).toMatchObject({ on: false })
    // stored now: the alarm never turns it on again by itself
    await local.autoLocal()
    expect(settings()!.on).toBe(false)
  })

  test('Turn on in this profile: on by its person (a skip lifted at the program)', async () => {
    const n = ports.length
    const out = local.enableLocal()
    // the program answers the new port
    for (let i = 0; i < 50 && ports.length === n; i++) await tick()
    ready(ports.at(-1)!)
    await out
    await tick()
    expect(settings()).toMatchObject({ on: true, auto: false })
    expect((await local.localStatus()).skipped).toBe(false)
    expect(ports.at(-1)!.sent).toContainEqual({ type: 'local.skip', key: 'chrome/Profile 2', skip: false })
    // skipped again later: a profile its person turned on stays on
    ready(ports.at(-1)!, { skipped: true })
    await tick(20)
    expect(settings()!.on).toBe(true)
  })

  test('a profile that turned itself on becomes the person\'s with their first choice there: a later skip leaves it on', async () => {
    store.set('standalone', { ...settings()!, auto: true })
    await local.setLocalAllSites(true)
    expect(settings()!.auto).toBeUndefined()
    ready(ports.at(-1)!, { skipped: true })
    await tick(20)
    expect(settings()!.on).toBe(true)
    await local.setLocalAllSites(false)
  })

  test('Rename: kept here, told to the program; the program\'s new name comes back', async () => {
    const p = ports.at(-1)!
    await local.renameLocal('  Work\n')
    expect(settings()!.label).toBe('Work')
    expect(p.sent).toContainEqual({ type: 'local.label', label: 'Work' })
    p.emit({ type: 'local.profile', profile: { key: 'chrome/Profile 2', browser: 'chrome', dir: 'Profile 2', name: 'Work', chromeName: 'Person 2', email: 'ann@acme.example' } })
    expect(local.profileText((await local.localStatus()).profile!)).toBe('Work (ann@acme.example)')
    expect((await local.localStatus()).label).toBe('Work')
    await local.renameLocal('')
    expect(settings()!.label).toBeUndefined()
  })

  test('all sites in all my profiles: all sites here, the program told; off here turns it off', async () => {
    const p = ports.at(-1)!
    await local.setAllProfiles(true)
    expect(settings()).toMatchObject({ allSites: true, allProfiles: true })
    expect(p.sent).toContainEqual({ type: 'local.allProfiles', on: true })
    await local.setLocalAllSites(false)
    expect(settings()).toMatchObject({ allSites: false })
    expect(settings()!.allProfiles).toBeUndefined()
    expect(p.sent.filter((m) => m.type === 'local.allProfiles').at(-1)).toEqual({ type: 'local.allProfiles', on: false })
    // another profile turned it on: a hint for this one's ask window only, nothing allowed here
    p.emit({ type: 'local.allProfiles', on: true })
    const s = await local.localStatus()
    expect(s.othersAllSites).toBe(true)
    expect(s.allSites).toBe(false)
  })

  test('a new installation of the program (Remove, then install again): grants of the earlier one go, the name stays', async () => {
    const p = ports.at(-1)!
    ready(p, { installId: 'a'.repeat(32) })
    await tick(20)
    await local.setAllProfiles(true)
    expect(settings()).toMatchObject({ allSites: true, allProfiles: true, installId: 'a'.repeat(32) })
    // the same installation (an update over it): kept
    ready(p, { installId: 'a'.repeat(32) })
    await tick(20)
    expect(settings()!.allSites).toBe(true)
    ready(p, { installId: 'b'.repeat(32) })
    await tick(20)
    expect(settings()).toMatchObject({ on: true, allSites: false, sites: [], installId: 'b'.repeat(32) })
    expect(settings()!.allProfiles).toBeUndefined()
  })

  test('Remove from this computer: this profile starts fresh (nothing kept, turns itself on after an install)', async () => {
    ports.at(-1)!.emit({ type: 'local.removed', ok: true })
    await tick(30)
    expect(settings()).toBeUndefined()
    // back on for the tests after it
    helper = 'present'
    await local.autoLocal()
    ready(ports.at(-1)!)
    await tick(20)
  })

  test('a turned-off profile asked for by an AI app: the program hears "off" for a while; nothing turns on', async () => {
    await local.turnOffLocal()
    const n = ports.length
    await local.noticeOff()
    expect(ports.length).toBe(n + 1)
    expect(ports.at(-1)!.sent[0]).toMatchObject({ type: 'local.hello', off: true })
    expect(settings()!.on).toBe(false)
    // Turn on ends it
    const out = local.enableLocal()
    for (let i = 0; i < 50 && ports.length === n + 1; i++) await tick()
    expect(ports[n]!.closed).toBe(true)
    ready(ports.at(-1)!)
    await out
  })

  test('Stop using: off and stored; the name stays; the alarm never turns it on again', async () => {
    await local.renameLocal('Work')
    await local.turnOffLocal()
    expect(settings()).toMatchObject({ on: false, label: 'Work' })
    expect((await local.localStatus()).turnedOff).toBe(true)
    helper = 'present'
    await local.autoLocal()
    expect(settings()!.on).toBe(false)
    // the popup still learns the program is here (one button, never the installer)
    expect(await local.probeHelper()).toBe('present')
    expect((await local.localStatus()).found).toBe('present')
  })
})

// ------------------------------------------------------------------ the program's side

describe('the program: skip list, hint, names', () => {
  let home: string
  let ud: string
  const DEV = CHROME_EXTENSION_IDS.dev
  beforeAll(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tpa-')))
    ud = fs.mkdtempSync(path.join(os.tmpdir(), 'tpa-ud-'))
    fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Your Chrome', user_name: 'kim@acme.example' }, 'Profile 1': { name: 'Personal' } } } }))
    const p = pathsFor(home)
    fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(p.devFlag, 'x')
    const st = path.join(ud, 'Default', 'Local Extension Settings', DEV)
    fs.mkdirSync(st, { recursive: true })
    fs.writeFileSync(path.join(st, '000003.log'), `...localMark${'K'.repeat(43)}...`)
    process.env.MYCEL_CHROME_DATA_DIRS = `chrome=${ud}`
  })
  afterAll(() => {
    delete process.env.MYCEL_CHROME_DATA_DIRS
    for (const d of [home, ud]) fs.rmSync(d, { recursive: true, force: true })
  })

  test('the skip list in the program\'s own folder (0600), at most once per key', () => {
    const p = pathsFor(home)
    writeSkip(p, ['chrome/Default', 'chrome/Default', 'edge/Default'])
    expect(readSkip(p)).toEqual(['chrome/Default', 'edge/Default'])
    expect(fs.statSync(path.join(p.base, 'skip.json')).mode & 0o777).toBe(0o600)
    writeSkip(p, [])
  })

  test('the person\'s name over the browser\'s, kept as chromeName; empty: the browser\'s again', () => {
    const base = { key: 'chrome/Default', browser: 'chrome' as const, dir: 'Default', name: 'Person 1' }
    expect(withLabel(base, 'Work')).toEqual({ ...base, name: 'Work', chromeName: 'Person 1' })
    expect(withLabel(withLabel(base, 'Work'), '')).toEqual(base)
  })

  test('hello with a name and a skipped key: ready says skipped; label and all-profiles frames', async () => {
    const p = pathsFor(home)
    writeSkip(p, ['chrome/Default'])
    const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
    const got: Record<string, any>[] = []
    const reader = new FrameReader((m) => got.push(m as Record<string, any>), () => {})
    ext.stdout.on('data', (c: Buffer) => reader.push(c))
    runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: () => {} })
    ext.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.13.0', mark: 'K'.repeat(43), label: 'Work' }))
    for (let i = 0; i < 100 && !got.some((m) => m.type === 'local.ready' && m.profile); i++) await Bun.sleep(20)
    const r = got.find((m) => m.type === 'local.ready' && m.profile)!
    expect(r.profile).toMatchObject({ key: 'chrome/Default', name: 'Work', chromeName: 'Your Chrome', email: 'kim@acme.example' })
    expect(r.skipped).toBe(true)
    // the person turned it on here: the skip is lifted for good
    ext.stdin.write(frame({ type: 'local.skip', key: 'chrome/Default', skip: false }))
    ext.stdin.write(frame({ type: 'local.label', label: 'Mail' }))
    ext.stdin.write(frame({ type: 'local.allProfiles', on: true }))
    for (let i = 0; i < 100 && !got.some((m) => m.type === 'local.profile'); i++) await Bun.sleep(20)
    expect(readSkip(p)).toEqual([])
    expect(got.find((m) => m.type === 'local.profile')!.profile).toMatchObject({ name: 'Mail', chromeName: 'Your Chrome' })
    expect(allProfilesOn(p)).toBe(true)
    ext.stdin.write(frame({ type: 'local.allProfiles', on: false }))
    await Bun.sleep(50)
    expect(allProfilesOn(p)).toBe(false)
    ext.stdin.end()
  })

  test('the AI hears a turned-off profile is off (no call goes there) and why, never "connected"', async () => {
    const { LocalMcp } = await import('../../chrome-extension/local/src/mcp')
    const { OFF_TEXT } = await import('../../chrome-extension/local/src/host')
    const p = pathsFor(home)
    writeSkip(p, [])
    const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
    const got: Record<string, any>[] = []
    const reader = new FrameReader((m) => got.push(m as Record<string, any>), () => {})
    ext.stdout.on('data', (c: Buffer) => reader.push(c))
    runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: () => {} })
    ext.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.12.4', mark: 'K'.repeat(43), off: true }))
    for (let i = 0; i < 100 && !got.some((m) => m.type === 'local.ready' && m.profile); i++) await Bun.sleep(20)
    expect(got.find((m) => m.type === 'local.ready' && m.profile)!.profile.off).toBe(true)
    const mcp = new LocalMcp({ paths: p, env: { platform: 'darwin', home, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` }, overrides: true }, ids: [DEV], callMs: 5000 })
    await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } })
    const list = ((await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_browser_profiles', arguments: {} } })) as any).result.content[0].text
    expect(list).toContain('turned off by the user')
    expect(list).not.toContain('· connected')
    const nav = ((await mcp.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'navigate', arguments: { url: 'https://example.com', profile: 'kim@acme.example' } } })) as any).result
    expect(nav.isError).toBe(true)
    expect(nav.content[0].text).toContain(OFF_TEXT)
    expect(got.some((m) => m.type === 'browser.call')).toBe(false)
    mcp.close()
    ext.stdin.end()
  }, 30_000)

  test('a profile turned off by its person: Connect all says so at once, never waits', async () => {
    const { ConnectAll, TURNED_OFF } = await import('../../chrome-extension/local/src/connect-all')
    const env = { platform: 'darwin' as const, home, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` }, overrides: true }
    const job = new ConnectAll({ env, ids: [DEV], live: async () => new Map([['chrome/Default', { key: 'chrome/Default', browser: 'chrome' as const, dir: 'Default', name: 'Work', off: true }]]), open: async () => true, sleep: async () => {} }, { stores: false, skip: ['chrome/Profile 1'] })
    const rows = await job.run()
    expect(rows.find((r) => r.key === 'chrome/Default')).toMatchObject({ state: 'failed', reason: TURNED_OFF })
  })

  test('the AI matches a person\'s words against the name, the browser\'s name and the account', () => {
    const list = [
      { key: 'chrome/Default', name: '업무', email: 'kim@acme.example', chromeName: 'Person 1' },
      { key: 'chrome/Profile 1', name: 'Personal', email: 'kim@gmail.com' },
      { key: 'edge/Default', name: 'Your Chrome' },
    ]
    expect(matchProfile(list, '업무 프로필')?.key).toBe('chrome/Default')
    expect(matchProfile(list, 'my personal profile')?.key).toBe('chrome/Profile 1')
    expect(matchProfile(list, 'acme')?.key).toBe('chrome/Default')
    expect(matchProfile(list, 'Person 1')?.key).toBe('chrome/Default')
    expect(matchProfile(list, 'kim@gmail.com')?.key).toBe('chrome/Profile 1')
    // two could be meant: none (the AI asks)
    expect(matchProfile(list, 'kim')).toBeNull()
    expect(matchProfile(list, 'bank')).toBeNull()
  })
})
