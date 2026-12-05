/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// A browser profile connects by itself when the extension is added, and the app knows every profile's link (docs/
// decisions/20261205-chrome-install-connects-itself.md; the owner's report of 12-05 on the Mac app 0.38.1): the native
// `hello` (the app finds the profile by the extension's one-time mark, links a fresh install with a code of the team on
// screen, remembers which link a linked profile holds), the extension's side (asks on install for a while, once; tells
// the app its link), Settings matching a profile by that link, and the team keeping the profile on the link.
// The whole path with a real browser: tests/e2e/chrome-app-autoconnect.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { API, linkOfProfile } from '@mycel/shared/api'
import { CHROME_EXTENSION_IDS, ChromeNativeRequest } from '@mycel/shared/chrome-native'
import { handlePairMessage, NonceStore, type PairServerDeps } from '../../desktop/src/common/chrome-pair'
import { ChromeProfilesHost, STORE_WAIT_MS, type PageLike } from '../../desktop/src/main/chrome-profiles'
import { startHarness, type Harness } from '../lib/b-harness'

const DEV = CHROME_EXTENSION_IDS.dev
const ORIGIN = `chrome-extension://${DEV}/`
const secret = () => crypto.randomBytes(32).toString('base64url')
const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); cleanup.push(() => fs.rmSync(d, { recursive: true, force: true })); return d }

describe('the native message', () => {
  test('hello: a mark, with a challenge or with a link; nothing else, no wrong sizes', () => {
    expect(ChromeNativeRequest.safeParse({ type: 'hello', mark: secret(), challenge: secret() }).success).toBe(true)
    expect(ChromeNativeRequest.safeParse({ type: 'hello', mark: secret(), linkId: 'l1', origin: 'https://acme.trina.test' }).success).toBe(true)
    expect(ChromeNativeRequest.safeParse({ type: 'hello', mark: 'short' }).success).toBe(false)
    expect(ChromeNativeRequest.safeParse({ type: 'hello', mark: secret(), token: 'x' }).success).toBe(false)
  })
  test('the app routes it to its hello, and refuses it without one or from another origin', async () => {
    const seen: unknown[] = []
    const d: PairServerDeps = { nonces: new NonceStore(), ids: () => [DEV], team: () => null, askCode: async () => null, linked: () => {}, hello: async (h) => { seen.push(h); return { type: 'ok' } } }
    const mark = secret()
    expect(await handlePairMessage(d, { origin: ORIGIN, request: { type: 'hello', mark, linkId: 'l1', origin: 'https://a.test' } })).toEqual({ type: 'ok' })
    expect(seen).toEqual([{ mark, linkId: 'l1', origin: 'https://a.test' }])
    expect(await handlePairMessage(d, { origin: 'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/', request: { type: 'hello', mark } })).toEqual({ type: 'error', reason: 'refused' })
    expect(await handlePairMessage({ ...d, hello: undefined }, { origin: ORIGIN, request: { type: 'hello', mark } })).toEqual({ type: 'error', reason: 'refused' })
    expect(await handlePairMessage({ ...d, hello: async () => { throw new Error('x') } }, { origin: ORIGIN, request: { type: 'hello', mark } })).toEqual({ type: 'error', reason: 'refused' })
  })
})

describe("the app's hello (main/chrome-profiles.ts)", () => {
  function setup(o: { team?: boolean } = {}) {
    const ud = tmp('chic-ud-')
    const userData = tmp('chic-')
    fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work', user_name: 'mina@acme.test' }, 'Profile 2': { name: 'Home' } } } }))
    const sent: { channel: string; payload: any }[] = []
    const page: PageLike = {
      isDestroyed: () => false,
      send: (channel, payload: any) => {
        sent.push({ channel, payload })
        if (channel === 'bridge:chrome-pair-request') queueMicrotask(() => host.answer(page, payload.id, { code: secret() }))
      },
    }
    const host = new ChromeProfilesHost({
      userData, dataDirName: 'Team AX', dev: true, execPath: '/nowhere/Electron', findTries: 2,
      env: { platform: 'darwin', home: os.homedir(), overrides: true, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` } },
      team: () => (o.team === false ? null : { origin: 'https://acme.trina.test', name: 'Acme', page }),
    })
    // the extension's storage as the browser keeps it: the mark in the profile's LevelDB log
    const markIn = (dir: string) => {
      const m = secret()
      const f = path.join(ud, dir, 'Local Extension Settings', DEV)
      fs.mkdirSync(f, { recursive: true })
      fs.writeFileSync(path.join(f, '000003.log'), `\u0001junk appHelloMark"${m}"junk`)
      return m
    }
    return { host, sent, markIn }
  }

  test('a fresh install: a code of the team on screen for that profile (its name, account, key), and a nonce for its notice', async () => {
    const { host, sent, markIn } = setup()
    const mark = markIn('Default')
    // Settings' Add to Chrome opened its store page a moment ago
    host.noteStoreOpened('chrome', 'Default')
    const r = await host.hello({ mark, challenge: secret() })
    if (r.type !== 'code') throw new Error(`expected a code, got ${JSON.stringify(r)}`)
    expect(r).toMatchObject({ origin: 'https://acme.trina.test', team: 'Acme', label: 'Work (mina@acme.test)', email: 'mina@acme.test', browser: 'Chrome on Mac' })
    const ask = sent.find((s) => s.channel === 'bridge:chrome-pair-request')!
    expect(ask.payload.appProfile).toMatch(/^[0-9a-f]{32}:chrome\/Default$/)
    // the nonce is good for its one `linked` (the page's notice with Undo), not for a pair
    expect(host.nonces.take(r.nonce!)).toBeNull()
    expect(host.nonces.linked(r.nonce!)).toMatchObject({ dir: 'Default', label: 'Work (mina@acme.test)' })
  })

  test('a linked profile: the app remembers its link (Settings shows it connected) and tells the team page of that team only', async () => {
    const { host, sent, markIn } = setup()
    expect(await host.hello({ mark: markIn('Profile 2'), linkId: 'link-home', origin: 'https://acme.trina.test' })).toEqual({ type: 'ok' })
    const home = host.list().find((p) => p.dir === 'Profile 2')!
    expect(home.linkId).toBe('link-home')
    expect(host.list().find((p) => p.dir === 'Default')!.linkId).toBeUndefined()
    expect(sent).toEqual([{ channel: 'bridge:chrome-profile-known', payload: { linkId: 'link-home', appProfile: home.key } }])
    // a link of another team: remembered, but this team's page is not told
    sent.length = 0
    expect(await host.hello({ mark: markIn('Default'), linkId: 'link-other', origin: 'https://other.trina.test' })).toEqual({ type: 'ok' })
    expect(sent).toEqual([])
    expect(host.list().find((p) => p.dir === 'Default')!.linkId).toBe('link-other')
  })

  test('a mark no profile holds: refused; no team on screen: no_team (the extension asks again later)', async () => {
    const { host, markIn } = setup({ team: false })
    host.noteStoreOpened('chrome', 'Default')
    expect(await host.hello({ mark: secret(), challenge: secret() })).toEqual({ type: 'error', reason: 'refused' })
    expect(await host.hello({ mark: markIn('Default'), challenge: secret() })).toEqual({ type: 'error', reason: 'no_team' })
  })

  test('an install the app was not asked for (no store page opened, or long ago) is not linked by itself; a linked profile still tells its link', async () => {
    const { host, sent, markIn } = setup()
    expect(await host.hello({ mark: markIn('Default'), challenge: secret() })).toEqual({ type: 'error', reason: 'refused' })
    host.noteStoreOpened('chrome', 'Default', Date.now() - STORE_WAIT_MS - 1)
    expect(await host.hello({ mark: markIn('Default'), challenge: secret() })).toEqual({ type: 'error', reason: 'refused' })
    // another profile's store page does not count
    host.noteStoreOpened('chrome', 'Profile 2')
    expect(await host.hello({ mark: markIn('Default'), challenge: secret() })).toEqual({ type: 'error', reason: 'refused' })
    expect(sent.filter((x) => x.channel === 'bridge:chrome-pair-request')).toEqual([])
    // once linked it asks no more: a second install hello for the same profile needs a new store page
    const r = await host.hello({ mark: markIn('Profile 2'), challenge: secret() })
    expect(r.type).toBe('code')
    expect(await host.hello({ mark: markIn('Profile 2'), challenge: secret() })).toEqual({ type: 'error', reason: 'refused' })
  })
})

describe('Settings matches a profile by the link its extension holds', () => {
  const l = (id: string, o: Record<string, unknown> = {}) => ({ id, label: 'Chrome on Mac', email: null, browser: 'Chrome on Mac', appProfile: null, ...o })
  test('linkId first, over a stale key or a name', () => {
    const key = `${'a'.repeat(32)}:chrome/Default`
    expect(linkOfProfile({ browser: 'chrome', name: 'Work', key, linkId: 'b' }, [l('a', { appProfile: key }), l('b')])?.id).toBe('b')
    // an icon-made link named after the browser, not the profile: matched only through the extension's word
    expect(linkOfProfile({ browser: 'chrome', name: 'Work', key }, [l('b')])).toBeUndefined()
    expect(linkOfProfile({ browser: 'chrome', name: 'Work', key, linkId: 'gone' }, [l('b')])).toBeUndefined()
  })
})

// ------------------------------------------------------------------ the extension's side

const g = globalThis as unknown as { chrome: any; fetch: typeof fetch }
const store = new Map<string, unknown>()
const native: unknown[] = []
let reply: (m: any) => unknown = () => ({ type: 'ok' })
let hello: typeof import('../../chrome-extension/src/app-hello')
let beforeChrome: unknown
const realFetch = globalThis.fetch

describe("the extension's side (chrome-extension/src/app-hello.ts)", () => {
  beforeAll(async () => {
    beforeChrome = g.chrome
    g.chrome = {
      ...(g.chrome ?? {}),
      storage: {
        local: {
          get: async (k?: string | string[] | null) => { const keys = k == null ? [...store.keys()] : Array.isArray(k) ? k : [k]; return Object.fromEntries(keys.filter((x) => store.has(x)).map((x) => [x, structuredClone(store.get(x))])) },
          set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) store.set(k, structuredClone(v)) },
          remove: async (k: string | string[]) => { for (const x of Array.isArray(k) ? k : [k]) store.delete(x) },
        },
        session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      },
      runtime: {
        ...(g.chrome?.runtime ?? {}), id: DEV, getManifest: () => ({ version: '0.12.8', name: 'x' }), getURL: (p: string) => `${ORIGIN}${p}`,
        sendNativeMessage: async (_host: string, m: unknown) => { native.push(structuredClone(m)); return reply(m) },
      },
      identity: { getProfileUserInfo: async () => ({ email: '' }) },
      permissions: { contains: async () => true },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    }
    hello = await import('../../chrome-extension/src/app-hello')
  })
  afterAll(() => { g.chrome = beforeChrome; g.fetch = realFetch })
  afterEach(() => { store.clear(); native.length = 0; g.fetch = realFetch })

  test('not installed just now: asks nothing', async () => {
    expect(await hello.autoPair()).toBeNull()
    expect(native).toEqual([])
  })

  test('installed: asks the app with a mark in its own storage and a challenge, spends the code, says linked, asks never again', async () => {
    let markAtAsk: unknown
    reply = (m) => {
      if (m.type === 'hello') { markAtAsk = store.get('appPairMark'); return { type: 'code', origin: 'https://acme.trina.test', code: secret(), team: 'Acme', label: 'Work', browser: 'Chrome on Mac', nonce: secret() } }
      return { type: 'ok' }
    }
    const redeemed: any[] = []
    g.fetch = (async (url: string, init: RequestInit) => {
      redeemed.push({ url, body: JSON.parse(String(init.body)), credentials: init.credentials })
      return new Response(JSON.stringify({ token: 't'.repeat(43), linkId: 'l-work', label: 'Work', user: { name: 'Mina', username: 'mina' }, team: { name: 'Acme' }, teamHosts: ['acme.trina.test'] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    await hello.armAutoPair()
    expect(await hello.autoPair()).toBe('linked')
    const first = native[0] as { type: string; mark: string; challenge: string }
    expect(first.type).toBe('hello')
    expect(first.mark).toBe(markAtAsk as string)
    expect(first.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(redeemed).toEqual([expect.objectContaining({ url: 'https://acme.trina.test/api/chrome/redeem', credentials: 'omit', body: expect.objectContaining({ label: 'Work' }) })])
    expect(native[1]).toEqual({ type: 'linked', nonce: expect.any(String), linkId: 'l-work' })
    // the mark is gone, and so is the wish: a later Disconnect stays disconnected
    expect(store.has('appPairMark')).toBe(false)
    store.delete('link')
    native.length = 0
    expect(await hello.autoPair()).toBeNull()
    expect(native).toEqual([])
  })

  test('linked by another path meanwhile (the icon, the pair page): the install asks no more, even after a Disconnect', async () => {
    reply = () => ({ type: 'error', reason: 'no_team' })
    await hello.armAutoPair()
    expect(await hello.autoPair()).toBeNull()
    expect(native.length).toBe(1)
    const state = await import('../../chrome-extension/src/state')
    await state.saveLink({ origin: 'https://acme.trina.test', token: 'x'.repeat(43), linkId: 'l-icon', user: { name: 'M', username: 'm' }, team: { name: 'Acme' }, teamHosts: [] })
    await state.forgetLink()
    expect(await hello.autoPair()).toBeNull()
    expect(native.length).toBe(1)
  })

  test('two asks at once (the alarm and the install): one hello', async () => {
    reply = () => ({ type: 'error', reason: 'no_team' })
    await hello.armAutoPair()
    await Promise.all([hello.autoPair(), hello.autoPair()])
    expect(native.length).toBe(1)
  })

  test('no app (or no team on its screen): asked again later, until AUTO_PAIR_MS after the install', async () => {
    reply = () => { throw new Error('Specified native messaging host not found.') }
    const t0 = Date.now()
    await hello.armAutoPair(t0)
    expect(await hello.autoPair(t0 + 60_000)).toBeNull()
    reply = () => ({ type: 'error', reason: 'no_team' })
    expect(await hello.autoPair(t0 + 120_000)).toBeNull()
    expect(native.length).toBe(2)
    expect(await hello.autoPair(t0 + hello.AUTO_PAIR_MS + 1)).toBeNull()
    expect(native.length).toBe(2)
    expect(store.has('appAutoPair')).toBe(false)
  })

  test('linked by any path: tells the app its link and team; a worker that starts again does so now and then', async () => {
    reply = () => ({ type: 'ok' })
    store.set('link', { origin: 'https://acme.trina.test', token: 'x'.repeat(43), linkId: 'l-icon', user: { name: 'M', username: 'm' }, team: { name: 'Acme' }, label: 'Chrome on Mac' })
    const t0 = Date.now()
    await hello.tellApp(false, t0)
    expect(native).toEqual([{ type: 'hello', mark: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), linkId: 'l-icon', origin: 'https://acme.trina.test' }])
    await hello.tellApp(true, t0 + 60_000)
    expect(native.length).toBe(1)
    await hello.tellApp(true, t0 + hello.TELL_EVERY_MS + 1)
    expect(native.length).toBe(2)
    // not linked: nothing
    store.delete('link')
    await hello.tellApp()
    expect(native.length).toBe(2)
  })
})

// ------------------------------------------------------------------ the team keeps the profile on the link

describe('PATCH /api/chrome/links/:id appProfile', () => {
  let h: Harness
  beforeAll(async () => { h = await startHarness({ name: 'chrome-install-connects' }) })
  afterAll(async () => { await h?.close() })
  test('the person\'s own link takes the key, and their other link with it lets go; another person\'s: 404', async () => {
    const now = new Date().toISOString()
    const add = (id: string, user: string, key: string | null) => h.ctx.db.query('INSERT INTO chrome_links (id, user_id, token_hash, label, version, created_at, last_seen_at, email, browser, app_profile) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, user, crypto.randomBytes(16).toString('hex'), id, '1', now, now, null, 'Chrome on Mac', key)
    const key = `${'b'.repeat(32)}:chrome/Default`
    add('old', 'alice', key)
    add('icon', 'alice', null)
    add('bobs', 'bob', null)
    const r = await h.api('alice').call(API.chromeUpdateLink, { params: { id: 'icon' }, body: { appProfile: key } })
    expect(r.appProfile).toBe(key)
    const links = (await h.api('alice').call(API.chromeLinks, {})).links
    expect(links.find((l) => l.id === 'old')!.appProfile).toBeNull()
    await expect(h.api('alice').call(API.chromeUpdateLink, { params: { id: 'bobs' }, body: { appProfile: key } })).rejects.toThrow()
    await expect(h.api('alice').call(API.chromeUpdateLink, { params: { id: 'icon' }, body: { appProfile: 'not a key' } as never })).rejects.toThrow()
  })
})
