/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The first install's one tab (chrome-extension/src/welcome.ts, welcome-tab.ts): someone who adds the extension from
// the store on its own (the desktop app did not link it) gets one tab with the two ways to use it, weighed by what is
// on this computer (the app: two equal buttons; else one big button); once, on install only; a link the app makes
// later shows "Connected" in that same tab.
// The real click path in a browser: tests/e2e/chrome-welcome-tab.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { CHROME_EXTENSION_IDS, CHROME_NATIVE_HOST } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_HOST } from '@mycel/shared/chrome-local'
import { LOCALES, MESSAGES } from '../../chrome-extension/src/messages'
import { parsePick, shouldWelcome, WELCOME_KEY, WELCOME_TAB_KEY, welcomePath, welcomePick } from '../../chrome-extension/src/welcome'

const ORIGIN = `chrome-extension://${CHROME_EXTENSION_IDS.dev}/`

describe('which screen: the app here, only the connector, or neither', () => {
  test('the desktop app on this computer: team (both ways as equal buttons), whatever else is there', () => {
    expect(welcomePick('present', 'missing')).toBe('team')
    expect(welcomePick('present', 'present')).toBe('team')
    // there, but too old for this copy (Chrome refuses our id): the app is on this computer all the same
    expect(welcomePick('blocked', null)).toBe('team')
  })
  test('only the Claude Code / Codex connector: that', () => {
    expect(welcomePick('missing', 'present')).toBe('local')
    expect(welcomePick(null, 'present')).toBe('local')
  })
  test('neither (or the connector refused by a managed browser): ask whether they have a team', () => {
    expect(welcomePick('missing', 'missing')).toBe('ask')
    expect(welcomePick(null, null)).toBe('ask')
    expect(welcomePick('missing', 'blocked')).toBe('ask')
  })
})

describe('the tab', () => {
  test('is the popup page in a tab, with the pick in its address', () => {
    for (const p of ['team', 'local', 'ask'] as const) expect(parsePick(`?${welcomePath(p).split('?')[1]}`)).toBe(p)
    expect(welcomePath('ask')).toBe('popup.html?in=tab&pick=ask')
  })
  test('the plain popup and the side panel are not it; a made-up pick neither', () => {
    expect(parsePick('')).toBeNull()
    expect(parsePick('?in=panel')).toBeNull()
    expect(parsePick('?in=tab&pick=other')).toBeNull()
    expect(parsePick('?pick=team')).toBeNull()
  })
  test('opens after an install only, once, and only while nothing is linked', () => {
    expect(shouldWelcome({ reason: 'install', shown: false, linked: false })).toBe(true)
    expect(shouldWelcome({ reason: 'update', shown: false, linked: false })).toBe(false)
    expect(shouldWelcome({ reason: 'chrome_update', shown: false, linked: false })).toBe(false)
    expect(shouldWelcome({ reason: 'install', shown: true, linked: false })).toBe(false)
    expect(shouldWelcome({ reason: 'install', shown: false, linked: true })).toBe(false)
  })
})

describe('the words', () => {
  const keys = ['welcomeTitle', 'welcomeTeamBody', 'welcomeLocalBody', 'welcomeAskTitle', 'welcomeAskBody', 'welcomeHaveTeam', 'welcomeNotNow', 'welcomeLater'] as const
  test('every language has them', () => {
    for (const l of LOCALES) for (const k of keys) expect(MESSAGES[l][k].trim().length).toBeGreaterThan(0)
  })
  test('with the app here the words name both ways, Claude Code / Codex and the team (two equal buttons)', () => {
    for (const l of LOCALES) expect(MESSAGES[l].welcomeTeamBody).toMatch(/Claude Code.*Codex/)
  })
  test('plain words: no jargon on the screen people see first', () => {
    for (const k of keys) expect(MESSAGES.en[k]).not.toMatch(/native|helper|extension|messaging|MCP|pair|token|install/i)
  })
})

// ------------------------------------------------------------------ the worker's side, with a fake Chrome

const g = globalThis as unknown as { chrome: any }
const store = new Map<string, unknown>()
const session = new Map<string, unknown>()
const created: string[] = []
const updated: { id: number; url?: string }[] = []
/** which native helpers Chrome finds: present (it starts and waits), missing (not found), blocked (forbidden) */
const helpers: Record<string, 'present' | 'missing' | 'blocked' | 'quiet'> = {}
let nextTab = 10
let closedTabs = new Set<number>()
let beforeChrome: unknown
let tab: typeof import('../../chrome-extension/src/welcome-tab')

const area = (m: Map<string, unknown>) => ({
  get: async (k?: string | string[] | null) => { const ks = k == null ? [...m.keys()] : Array.isArray(k) ? k : [k]; return Object.fromEntries(ks.filter((x) => m.has(x)).map((x) => [x, structuredClone(m.get(x))])) },
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) m.set(k, structuredClone(v)) },
  remove: async (k: string | string[]) => { for (const x of Array.isArray(k) ? k : [k]) m.delete(x) },
})

describe("the worker's side (welcome-tab.ts)", () => {
  beforeAll(async () => {
    beforeChrome = g.chrome
    g.chrome = {
      ...(g.chrome ?? {}),
      storage: { local: area(store), session: area(session) },
      windows: { onRemoved: { addListener: () => {} } },
      tabs: {
        create: async (p: { url: string }) => { created.push(p.url); return { id: nextTab++ } },
        update: async (id: number, p: { url?: string }) => { if (closedTabs.has(id)) throw new Error('No tab with id'); updated.push({ id, url: p.url }); return { id } },
      },
      runtime: {
        ...(g.chrome?.runtime ?? {}), id: CHROME_EXTENSION_IDS.dev, getManifest: () => ({ version: '0.12.12', name: 'x' }), getURL: (p: string) => `${ORIGIN}${p}`,
        lastError: undefined as { message?: string } | undefined,
        connectNative(host: string) {
          const listeners: (() => void)[] = []
          const seen = helpers[host] ?? 'missing'
          // Chrome says "not found" or "forbidden" at once; a helper that is there runs until the port closes
          if (seen === 'missing' || seen === 'blocked') setTimeout(() => { g.chrome.runtime.lastError = { message: seen === 'missing' ? 'Specified native messaging host not found.' : 'Access to the specified native messaging host is forbidden.' }; for (const f of listeners) f(); g.chrome.runtime.lastError = undefined }, 5)
          // 'quiet': it runs and waits for a message until the port closes (the look counts it as there after PROBE_MS)
          else if (seen === 'present') setTimeout(() => { g.chrome.runtime.lastError = { message: 'Native host has exited.' }; for (const f of listeners) f(); g.chrome.runtime.lastError = undefined }, 5)
          return { onDisconnect: { addListener: (f: () => void) => listeners.push(f) }, onMessage: { addListener: () => {} }, disconnect: () => {}, postMessage: () => {} }
        },
      },
    }
    tab = await import('../../chrome-extension/src/welcome-tab')
  })
  afterAll(() => { g.chrome = beforeChrome })
  afterEach(() => { store.clear(); session.clear(); created.length = 0; updated.length = 0; closedTabs = new Set(); for (const k of Object.keys(helpers)) delete helpers[k] })

  const pickOf = (url: string | undefined) => parsePick(new URL(url ?? 'x:/').search)

  test('nothing on this computer: one tab that asks whether they have a team, and it remembers the tab', async () => {
    await tab.openWelcome('install')
    expect(created).toEqual([`${ORIGIN}popup.html?in=tab&pick=ask`])
    expect(store.has(WELCOME_KEY)).toBe(true)
    expect(typeof session.get(WELCOME_TAB_KEY)).toBe('number')
  })

  test('the desktop app\'s helper answers: the team is the big button', async () => {
    helpers[CHROME_NATIVE_HOST] = 'present'
    helpers[CHROME_LOCAL_HOST] = 'present'
    await tab.openWelcome('install')
    expect(created.map(pickOf)).toEqual(['team'])
  })

  test('a helper that starts and waits quietly (the real ones read a message first) counts as there', async () => {
    helpers[CHROME_NATIVE_HOST] = 'quiet'
    await tab.openWelcome('install')
    expect(created.map(pickOf)).toEqual(['team'])
  })

  test('the app links while the tab is being opened: "Connected" waits for it and takes it (one tab)', async () => {
    const opening = tab.openWelcome('install')
    const linked = tab.showLinkedTab()
    await Promise.all([opening, linked])
    expect(created.length).toBe(1)
    expect(updated.map((u) => u.url)).toEqual([`${ORIGIN}pair.html#linked`])
  })

  test('only the Claude Code / Codex connector: Claude Code is the big button', async () => {
    helpers[CHROME_LOCAL_HOST] = 'present'
    await tab.openWelcome('install')
    expect(created.map(pickOf)).toEqual(['local'])
  })

  test('once ever: a second install event, an update, or a worker that starts again opens nothing more', async () => {
    await tab.openWelcome('install')
    await tab.openWelcome('install')
    await tab.openWelcome('update')
    expect(created.length).toBe(1)
    // two at once (the install and a restarted worker): one tab
    store.clear()
    created.length = 0
    await Promise.all([tab.openWelcome('install'), tab.openWelcome('install')])
    expect(created.length).toBe(1)
  })

  test('an update never opens it, even if it never opened before', async () => {
    await tab.openWelcome('update')
    expect(created).toEqual([])
    expect(store.has(WELCOME_KEY)).toBe(false)
  })

  test('linked already (the app answered first): no welcome tab', async () => {
    store.set('link', { origin: 'https://acme.trina.test', token: 'x'.repeat(43), linkId: 'l1', user: { name: 'M', username: 'm' }, team: { name: 'Acme' }, teamHosts: [] })
    await tab.openWelcome('install')
    expect(created).toEqual([])
  })

  test('the app links later: "Connected" takes the welcome tab, never a second tab', async () => {
    await tab.openWelcome('install')
    expect(created.length).toBe(1)
    const welcomeTab = session.get(WELCOME_TAB_KEY) as number
    await tab.showLinkedTab()
    expect(created.length).toBe(1)
    expect(updated).toEqual([{ id: welcomeTab, url: `${ORIGIN}pair.html#linked` }])
    expect(session.has(WELCOME_TAB_KEY)).toBe(false)
  })

  test('the welcome tab was closed (Not now): "Connected" opens in a new tab', async () => {
    await tab.openWelcome('install')
    closedTabs.add(session.get(WELCOME_TAB_KEY) as number)
    await tab.showLinkedTab()
    expect(created.at(-1)).toBe(`${ORIGIN}pair.html#linked`)
    expect(created.length).toBe(2)
  })

  test('linked by the app with no welcome tab (an app-led install): only the "Connected" tab', async () => {
    await tab.showLinkedTab()
    expect(created).toEqual([`${ORIGIN}pair.html#linked`])
    expect(updated).toEqual([])
  })
})
