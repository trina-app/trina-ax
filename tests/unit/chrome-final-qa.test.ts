/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The extension's side of the final Chrome QA fixes (2026-11-29, docs/AGENTS/plan/20261129-1659-chrome-final-qa.md):
// the history window that nobody answered is not a no (A-62), the side panel speaks the remembered team language after
// Disconnect (A-11), its steps say team paths in words (A-42), the page the person asked about from the panel needs no
// site card (A-42), and an unknown key or modifier is never pressed as something else.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { parseKeyCombo, ToolError } from '../../desktop/src/common/input'
import { stepLine } from '../../chrome-extension/src/panel-md'

const noop = { addListener() {} }
const local = new Map<string, unknown>()
const area = {
  get: async (k: string) => (local.has(k) ? { [k]: local.get(k) } : {}),
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) local.set(k, v) },
  remove: async (k: string) => { local.delete(k) },
}
let permitted = false
let nextWin = 500
const removedWin: ((id: number) => void)[] = []
const attention: number[] = []
;(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: { local: area, session: area },
  permissions: { contains: async () => permitted, remove: async () => true },
  windows: {
    create: async () => ({ id: nextWin++ }),
    update: async (id: number, o: { drawAttention?: boolean }) => { if (o.drawAttention) attention.push(id); return { id } },
    remove: async () => {},
    onRemoved: { addListener: (f: (id: number) => void) => { removedWin.push(f) } },
  },
  tabs: { onCreated: noop, onRemoved: noop, onUpdated: noop },
  history: { search: async () => [{ url: 'https://quote.example.com/', title: 'Quote', lastVisitTime: Date.now() - 1000, visitCount: 1 }], getVisits: async () => [] },
  runtime: { id: 'ext', getURL: (p: string) => `chrome-extension://ext/${p}`, getManifest: () => ({ version: '0.0.0' }) },
  i18n: { getMessage: (k: string) => k, getUILanguage: () => 'en' },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
}

let history: typeof import('../../chrome-extension/src/history')
let calls: typeof import('../../chrome-extension/src/calls')
let state: typeof import('../../chrome-extension/src/state')
let panelWorker: typeof import('../../chrome-extension/src/panel-worker')
let sitesMod: typeof import('../../chrome-extension/src/sites')
beforeAll(async () => {
  history = await import('../../chrome-extension/src/history')
  calls = await import('../../chrome-extension/src/calls')
  state = await import('../../chrome-extension/src/state')
  panelWorker = await import('../../chrome-extension/src/panel-worker')
  sitesMod = await import('../../chrome-extension/src/sites')
})
// the link a test sets stays in the shared module state: a later file's worker would connect to it (#1062)
afterAll(() => { state.live.link = null })

/** one search the server sent, with `ms` until its deadline; its answer */
function search(id: string, ms: number, ask = true): Promise<{ outcome: string }> {
  return new Promise((resolve) => {
    void history.searchHistory({ type: 'history.search', id, text: '', max: 5, closed: false, ask, deadline: Date.now() + ms } as never, [], 0, (f) => {
      if ((f as { type: string }).type === 'history.result') resolve(f as { outcome: string })
    })
  })
}
const settle = () => new Promise((r) => setTimeout(r, 30))

describe('the window that asks for history (A-62)', () => {
  test('nobody answered before the deadline: needed, not a no; the window calls for attention', async () => {
    permitted = false
    const r = await search('h-none', 2600)
    expect(r.outcome).toBe('needed')
    expect(attention.length).toBeGreaterThan(0)
  })

  test('its No: denied', async () => {
    permitted = false
    const p = search('h-no', 20_000)
    await settle()
    history.answerAsk('h-no', false)
    expect((await p).outcome).toBe('denied')
  })

  test('allowed: the search runs', async () => {
    permitted = false
    const p = search('h-yes', 20_000)
    await settle()
    permitted = true
    history.answerAsk('h-yes', true)
    expect((await p).outcome).toBe('ok')
  })
})

describe('the side panel', () => {
  test('not linked (after Disconnect): the status carries the remembered team language (A-11)', async () => {
    local.delete('link')
    state.live.link = null
    await state.rememberLocale('ko')
    expect(await panelWorker.panelStatus()).toEqual({ linked: false, online: false, locale: 'ko' })
  })

  test('a step names a team path in words, never users/<id>/.attachments/… (A-42)', () => {
    const line = stepLine({ tool: 'read', label: '파일 읽기 · users/qa-admin/.attachments/01a22816-5c1d-7b3a-9f00-112233445566/page-example.org.txt' }, 'ko')
    expect(line).not.toContain('users/')
    expect(line).not.toContain('.attachments')
    expect(line).toContain('page-example.org.txt')
    // a line without a team path keeps its place; a web address reads as its site since the plain step names (#972)
    expect(stepLine({ tool: 'navigate', label: '페이지 열기 · https://example.org/' }, 'ko')).toBe('페이지 열기 · example.org')
  })

  test('a local engine\'s call reaches the panel\'s tab and its exact page site only by a key that resolves (#1539)', async () => {
    state.live.link = { origin: 'https://acme.test', token: 't', linkId: 'l', user: { name: 'A', username: 'a' }, team: { name: 'Acme' }, teamHosts: ['acme.test'] }
    const targets = await import('../../chrome-extension/src/panel-targets')
    const c = (globalThis as unknown as { chrome: Record<string, any> }).chrome
    let onConnect: ((p: unknown) => void) | null = null
    c.runtime.onConnect = { addListener: (f: (p: unknown) => void) => { onConnect = f } }
    c.tabs.query = async (q: { windowId?: number }) => (q.windowId === 21 ? [{ id: 8, windowId: 21, url: 'https://www.example.org/settings?x=1' }] : [])
    c.debugger ??= { getTargets: async () => [] }
    targets.resetPanelTargets()
    targets.installPanelPorts()
    const l: { msg?: (m: unknown) => void } = {}
    onConnect!({ name: 'panel', sender: { id: 'ext', url: 'chrome-extension://ext/panel.html' }, onMessage: { addListener: (f: (m: unknown) => void) => { l.msg = f } }, onDisconnect: { addListener: () => {} } })
    l.msg!({ type: 'window', windowId: 21 })
    const key = (await targets.notePanelKey(`local-${'f'.repeat(32)}`, 21, true))!
    const run = (id: string, k: string) => ({ id, title: 'Claude Code · 1234', panelKey: k, pageSite: true as const })
    // the key resolves: the tab (hereRun's target) and that exact host
    expect(calls.callHere(run('mcp:run-a', key))).toEqual({ here: { windowId: 21, tabId: 8, url: 'https://www.example.org/settings?x=1' }, exact: ['example.org'] })
    // another run's key, an unknown key: neither the tab nor the page site
    expect(calls.callHere(run('mcp:run-b', key))).toEqual({ here: null, exact: null })
    expect(calls.callHere(run('mcp:run-a', '0'.repeat(32)))).toEqual({ here: null, exact: null })
    // without pageSite (a profile limited to its own sites): the tab, no page site
    expect(calls.callHere({ id: 'mcp:run-a', title: 't', panelKey: key })).toEqual({ here: { windowId: 21, tabId: 8, url: 'https://www.example.org/settings?x=1' }, exact: null })
    // an ended key: nothing
    targets.endPanelKey(key)
    expect(calls.callHere(run('mcp:run-a', key))).toEqual({ here: null, exact: null })
    targets.resetPanelTargets()
  })

  test('the page the person asked about counts as allowed, that host exactly; never an office, bank or team address (A-42)', async () => {
    state.live.link = { origin: 'https://acme.test', token: 't', linkId: 'l', user: { name: 'A', username: 'a' }, team: { name: 'Acme' }, teamHosts: ['acme.test'] }
    expect(calls.panelPageSite('https://www.example.org/docs?x=1')).toEqual(['example.org'])
    expect(calls.panelPageSite('http://192.168.0.10/admin')).toEqual([])
    // a plain-http public site counts too (its address from the debugger: panel-targets.ts notePanelSend)
    expect(calls.panelPageSite('http://acme.example/settings')).toEqual(['acme.example'])
    expect(calls.panelPageSite('https://www.kbstar.com/')).toEqual([])
    expect(calls.panelPageSite('https://acme.test/chat')).toEqual([])
    expect(calls.panelPageSite('chrome://settings')).toEqual([])
    expect(calls.panelPageSite(undefined)).toEqual([])
    // exact: www.google.com allows google.com and www.google.com, never mail.google.com or accounts.google.com
    const rules = { sites: [], exact: calls.panelPageSite('https://www.google.com/search?q=a') }
    expect(sitesMod.allowed('google.com', rules)).toBe(true)
    expect(sitesMod.allowed('mail.google.com', rules)).toBe(false)
    expect(sitesMod.allowed('accounts.google.com', rules)).toBe(false)
  })
})

describe('keys', () => {
  test('an unknown modifier is refused, never dropped (the key would go alone and do something else)', () => {
    expect(() => parseKeyCombo('super+a')).toThrow(ToolError)
    expect(() => parseKeyCombo('super+a')).toThrow('Unknown modifier "super" in "super+a"')
    expect(() => parseKeyCombo('cmd+Entr')).toThrow('Unknown key "Entr" in "cmd+Entr"')
    expect(() => parseKeyCombo('Entr')).toThrow('one of: Enter')
    expect(parseKeyCombo('Option+Shift+ArrowLeft').modifiers).toBe(9)
  })
})
