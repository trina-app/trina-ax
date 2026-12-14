/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The popup's status from the worker (released-app QA of 0.22.0): "The browser did not allow access to that address"
// showed while Chrome's prompt was still coming up, and in English for a Korean team. The popup that waits on the prompt
// says so (`asking`) and hears no "not allowed" until it was answered; the Connect screen of a profile speaks the language
// the last team told it, after Disconnect too. A small stand-in for the chrome.* APIs the worker touches at start.
import { beforeAll, describe, expect, test } from 'bun:test'

const store = { local: new Map<string, unknown>(), session: new Map<string, unknown>() }
const area = (m: Map<string, unknown>) => ({
  get: async (k?: string | string[] | null) => {
    const keys = k == null ? [...m.keys()] : Array.isArray(k) ? k : [k]
    return Object.fromEntries(keys.filter((x) => m.has(x)).map((x) => [x, m.get(x)]))
  },
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) m.set(k, v) },
  remove: async (k: string | string[]) => { for (const x of Array.isArray(k) ? k : [k]) m.delete(x) },
})
const noop = { addListener() {} }
type Listener = (msg: unknown, sender: { id?: string; url?: string }, reply: (r: unknown) => void) => boolean | void
let onMessage: Listener | null = null
;(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: { local: area(store.local), session: area(store.session) },
  runtime: {
    id: 'ext', getURL: (p: string) => `chrome-extension://ext/${p}`, getManifest: () => ({ version: '0.0.0', name: 'x' }),
    onMessage: { addListener: (f: Listener) => { onMessage = f } }, onStartup: noop, onInstalled: noop, onConnect: noop,
  },
  alarms: { onAlarm: noop, create: async () => {} },
  commands: { onCommand: noop },
  permissions: { contains: async () => false, onAdded: noop },
  windows: { onRemoved: noop, getAll: async () => [] },
  tabGroups: { onRemoved: noop },
  tabs: { onCreated: noop, onRemoved: noop, onUpdated: noop, get: async () => { throw new Error('no tab') } },
  debugger: { onEvent: noop, onDetach: noop, getTargets: async () => [], detach: async () => {} },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
}

beforeAll(async () => {
  // another test file in this process may have left a link in the worker's memory: this profile is not linked. Cleared
  // before the import: the worker's start-up connect() would open a real socket to that link's address, whose late
  // close lands in a later file (#1062)
  ;(await import('../../chrome-extension/src/state')).live.link = null
  await import('../../chrome-extension/src/worker')
})

function status(extra: Record<string, unknown> = {}): Promise<{ denied?: true; locale?: string; linked: boolean }> {
  return new Promise((resolve) => {
    onMessage!({ type: 'status', ...extra }, { id: 'ext', url: 'chrome-extension://ext/popup.html' }, (r) => resolve(r as never))
  })
}

describe('the Connect screen\'s status', () => {
  test('no "not allowed" while the popup waits on Chrome\'s prompt; said once after it was answered No', async () => {
    store.session.set('want', { origin: 'https://team.example.com', label: '', at: Date.now() - 10_000 })
    const waiting = await status({ asking: true })
    expect(waiting.linked).toBe(false)
    expect(waiting.denied).toBeUndefined()
    // the wish is still there: the answer decides
    expect(store.session.has('want')).toBe(true)
    expect((await status()).denied).toBe(true)
    expect((await status()).denied).toBeUndefined()
  })

  test('the language the last team told this profile, after Disconnect too (else none: the popup reads the team page, then Chrome)', async () => {
    expect((await status()).locale).toBeUndefined()
    store.local.set('uiLocale', 'ko')
    expect((await status()).locale).toBe('ko')
  })
})
