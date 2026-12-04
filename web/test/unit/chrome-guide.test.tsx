// Gentle guidance to set up <app> in Chrome (docs/decisions/20261130-chrome-extension-guide.md): when the chat's one line
// shows (lib/chromeTip.ts: the person's own chat, a computer, no profile linked, a browser step or a named website, at
// most once in 14 days, kept under its answer), the three-step sheet in a browser and in the desktop app, Settings ›
// Browser's "{n} more on this computer", the one-time notice after the first profile linked through the app, and the
// admin's how-to as a draft in the Everyone room (never over a draft already there).
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { DESKTOP_BRIDGE_GLOBAL, type DesktopBrowserProfile } from '@mycel/shared'
import type { ChromeLink } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { CHROME_TIP_DAYS, chromeTipState, isBrowserStep, namesWebsite, type ChromeTipInput } from '../../src/lib/chromeTip'
import { chromeAskMessage } from '../../src/lib/chromeAsk'
import { nudgeOtherProfiles } from '../../src/lib/chromeAppLink'
import { ChromeSetupSheet } from '../../src/components/chrome/ChromeSetupSheet'
import { ChromeLinkView } from '../../src/components/settings/ChromeLink'
import { prefillRoomDraft, roomDrafts } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom } from './dom-host'

const en = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('en', k, p)
const NOW = Date.parse('2026-11-30T12:00:00.000Z')
const base = (o: Partial<ChromeTipInput> = {}): ChromeTipInput => ({
  answer: { id: 'a1', status: 'done', createdAt: new Date(NOW - 30_000).toISOString(), steps: [] },
  question: 'What is new on example.com?', newest: true, ownChat: true, confidential: false, computer: true, links: 0, tip: undefined, now: NOW, ...o,
})

describe('the chat line: when it shows', () => {
  test('a question that names a website, or an answer that used a browser; nothing else', () => {
    expect(chromeTipState(base())).toBe('new')
    expect(chromeTipState(base({ question: 'Write a thank-you note', answer: { ...base().answer, steps: [{ tool: 'navigate' }] } }))).toBe('new')
    expect(chromeTipState(base({ question: 'Write a thank-you note', answer: { ...base().answer, steps: [{ tool: 'grep' }] } }))).toBe(false)
  })
  test('never: a shared, project or side chat, a confidential chat, a phone, a profile linked, an unknown count', () => {
    expect(chromeTipState(base({ ownChat: false }))).toBe(false)
    expect(chromeTipState(base({ confidential: true }))).toBe(false)
    expect(chromeTipState(base({ computer: false }))).toBe(false)
    expect(chromeTipState(base({ links: 1 }))).toBe(false)
    expect(chromeTipState(base({ links: null }))).toBe(false)
  })
  test('only the newest answer, finished, that just came (an old chat opened again stamps nothing)', () => {
    expect(chromeTipState(base({ newest: false }))).toBe(false)
    expect(chromeTipState(base({ answer: { ...base().answer, status: 'streaming' } }))).toBe(false)
    expect(chromeTipState(base({ answer: { ...base().answer, status: 'error' } }))).toBe(false)
    expect(chromeTipState(base({ answer: { ...base().answer, createdAt: new Date(NOW - 3_600_000).toISOString() } }))).toBe(false)
  })
  test('at most once in 14 days; under its answer it stays (not newest any more, after a reload) until closed', () => {
    const at = new Date(NOW - 86_400_000).toISOString()
    expect(chromeTipState(base({ tip: { at, msg: 'old' } }))).toBe(false)
    expect(chromeTipState(base({ tip: { at: new Date(NOW - (CHROME_TIP_DAYS + 1) * 86_400_000).toISOString(), msg: '' } }))).toBe('new')
    expect(chromeTipState(base({ tip: { at, msg: 'a1' }, newest: false, question: undefined }))).toBe('shown')
    // closed ('' kept): gone from that answer, and no new one before the days are over
    expect(chromeTipState(base({ tip: { at, msg: '' } }))).toBe(false)
    // linked since: gone under its answer too
    expect(chromeTipState(base({ tip: { at, msg: 'a1' }, links: 1 }))).toBe(false)
  })
  test('a website, not a file name or an e-mail address; browser steps with or without an app prefix', () => {
    for (const q of ['check naver.com news', 'https://x.example/a', 'go to www.daum.net', 'mail.google.com inbox', 'Coupang.co.kr 가격']) expect(namesWebsite(q)).toBe(true)
    for (const q of ['summarize report.pdf', 'open plan.docx and index.html', 'mail ann@acme.com', 'version 1.2.3', 'fix config.yaml and main.go', 'no site here', undefined]) expect(namesWebsite(q)).toBe(false)
    expect(isBrowserStep('navigate')).toBe(true)
    expect(isBrowserStep('my_notion__find')).toBe(false)
    expect(isBrowserStep('WebFetch')).toBe(false)
    expect(isBrowserStep(undefined)).toBe(false)
  })
})

describe('the three steps', () => {
  const realLocation = (globalThis as { location?: unknown }).location
  const before = useLocaleStore.getState().locale
  beforeAll(() => {
    installDom()
    ;(globalThis as { location?: unknown }).location = { host: 'acme.trina.app', origin: 'https://acme.trina.app', pathname: '/', search: '', hash: '' }
    useLocaleStore.setState({ locale: 'en' })
  })
  afterEach(() => { delete (globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] })
  afterAll(() => {
    ;(globalThis as { location?: unknown }).location = realLocation
    removeDom()
    useLocaleStore.setState({ locale: before })
  })
  /** the sheet as it is drawn (a dialog in <body>) */
  const sheet = async () => {
    const m = await mount(<MemoryRouter><ChromeSetupSheet open onClose={() => {}} /></MemoryRouter>)
    const el = (document.body as unknown as { querySelector(s: string): { outerHTML?: string; textContent: string } | null }).querySelector('[data-testid="chrome-guide"]')
    const dialog = (document.body as unknown as { querySelector(s: string): { textContent: string; querySelectorAll(s: string): { getAttribute(n: string): string | null }[] } | null }).querySelector('[role="dialog"]')!
    const out = { text: dialog.textContent, steps: dialog.querySelectorAll('[data-testid="chrome-guide-step"]').length, store: dialog.querySelectorAll('[data-testid="chrome-guide-store"]').map((a) => a.getAttribute('href')), settings: dialog.querySelectorAll('[data-testid="chrome-guide-settings"]').length, found: !!el }
    await m.unmount()
    return out
  }
  test('a browser: the store page, the team address, the icon; one line for several profiles', async () => {
    const s = await sheet()
    expect(s.found).toBe(true)
    expect(s.steps).toBe(3)
    expect(s.store).toEqual(['https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc'])
    expect(s.text).toContain('Open acme.trina.app in that Chrome')
    expect(s.text).toContain(en('chromeGuide.profiles'))
    expect(s.settings).toBe(0)
  })
  test('the desktop app that links profiles itself: back to the app, then Settings › AI browser', async () => {
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, chromeProfiles: { list: async () => [], connect: async () => 'pair', onPairRequest: () => () => {}, onLinked: () => () => {} } }
    const s = await sheet()
    expect(s.text).toContain(en('chromeGuide.step2App', { product: 'Trina AX' }))
    expect(s.settings).toBe(1)
    expect(s.text).toContain(en('chromeGuide.profilesApp'))
  })
})

describe('Settings › AI browser: the profiles still to connect', () => {
  const prof = (o: Partial<DesktopBrowserProfile> = {}): DesktopBrowserProfile => ({ browser: 'chrome', dir: 'Default', name: 'Work', email: 'mina@work.example', installed: true, ...o })
  const link = (o: Partial<ChromeLink> = {}): ChromeLink => ({ id: 'l1', label: 'Work', email: 'mina@work.example', browser: 'Chrome on Mac', createdAt: '2026-11-28T00:00:00.000Z', lastSeenAt: null, online: true, version: '0.1.0', sites: [], onlyListed: false, ...o })
  const view = (links: ChromeLink[], profiles: DesktopBrowserProfile[]) =>
    renderToStaticMarkup(<ChromeLinkView data={{ links }} inApp host="acme.trina.app" onDisconnect={() => {}} onPatch={async () => true} profiles={profiles} onConnectProfile={() => {}} onConnectAll={() => {}} />)
  test('none linked: "Not connected yet"; one linked: how many more there are here', () => {
    const two = [prof({ dir: 'Profile 1', name: 'Home', email: 'mina@home.example' }), prof({ dir: 'Profile 2', name: 'Side', email: 'mina@side.example' })]
    expect(view([], two)).toContain(`>${en('settings.chrome.thisComputer')}<`)
    expect(view([link()], [prof(), ...two])).toContain(`>${en('settings.chrome.moreHere', { n: 2 })}<`)
  })
})

describe('after the first profile linked through the app: once, the others here', () => {
  const realFetch = globalThis.fetch
  let patched: unknown[] = []
  const me = (prefs: Record<string, unknown>) => ({
    user: { id: 'mina', username: 'mina', name: 'Mina', email: null, role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, prefs },
    groups: [], team: { name: 'Acme', defaultLocale: 'en' }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'desktop', expiresAt: '2026-12-04T00:00:00.000Z' }, server: { version: '0', dev: false },
  })
  beforeAll(() => {
    installDom()
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/me') && init?.method === 'PATCH') {
        const b = JSON.parse(String(init.body)) as { prefs: Record<string, unknown> }
        patched.push(b.prefs)
        return new Response(JSON.stringify(me(b.prefs)), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('{}', { status: 404 })
    }) as unknown as typeof fetch
  })
  afterEach(() => { patched = []; useUi.setState({ toasts: [] }) })
  afterAll(() => { globalThis.fetch = realFetch; removeDom() })
  const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => en(k, p)
  const links = [{ id: 'l1', label: 'Work', email: 'mina@work.example', browser: 'Chrome on Mac', createdAt: '', lastSeenAt: null, online: true, version: '0.1.0', sites: [], onlyListed: false }] as ChromeLink[]
  const cp = (profiles: DesktopBrowserProfile[], connected: string[] = []) => ({
    list: async () => profiles, connect: async (p: { dir: string }) => { connected.push(p.dir); return 'pair' as const }, onPairRequest: () => () => {}, onLinked: () => () => {},
  })
  const work: DesktopBrowserProfile = { browser: 'chrome', dir: 'Default', name: 'Work', email: 'mina@work.example', installed: true }
  test('two more with the extension: "Connect all" links each; the notice is kept as seen', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me({}) } } as never)
    const connected: string[] = []
    await nudgeOtherProfiles(cp([work, { ...work, dir: 'Profile 1', name: 'Home', email: 'mina@home.example' }, { ...work, dir: 'Profile 2', name: 'Side', email: 'mina@side.example' }], connected), links, t as never, () => {})
    const toast = useUi.getState().toasts.at(-1)!
    expect(toast.text).toBe(en('settings.chrome.moreNudge', { n: 2, product: 'Trina AX' }))
    expect(toast.action?.label).toBe(en('settings.chrome.connectAll'))
    expect(patched).toContainEqual({ chromeProfilesNudge: 'seen' })
    toast.action!.run()
    for (let i = 0; i < 50 && connected.length < 2; i++) await new Promise((r) => setTimeout(r, 100))
    expect(connected).toEqual(['Profile 1', 'Profile 2'])
  })
  test('one without the extension: "Show" opens Settings › AI browser', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me({}) } } as never)
    const went: string[] = []
    await nudgeOtherProfiles(cp([work, { ...work, dir: 'Profile 1', name: 'Home', email: 'mina@home.example', installed: false }]), links, t as never, (to) => went.push(to))
    const toast = useUi.getState().toasts.at(-1)!
    expect(toast.action?.label).toBe(en('settings.chrome.moreShow'))
    toast.action!.run()
    expect(went).toEqual(['/settings/browser'])
  })
  test('never twice, and nothing when every profile here is linked', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me({ chromeProfilesNudge: 'seen' }) } } as never)
    await nudgeOtherProfiles(cp([work, { ...work, dir: 'Profile 1', name: 'Home', email: 'mina@home.example' }]), links, t as never, () => {})
    useSession.setState({ status: { kind: 'signed-in', me: me({}) } } as never)
    await nudgeOtherProfiles(cp([work]), links, t as never, () => {})
    expect(useUi.getState().toasts).toEqual([])
    expect(patched).toEqual([])
  })
})

describe("the admin's ask: a draft in the Everyone room", () => {
  test('the message has the store page, the team address and the profiles line, in plain words', () => {
    const text = chromeAskMessage(((k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => en(k, p)) as never, 'acme.trina.app')
    expect(text).toContain('https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc')
    expect(text).toContain('Open acme.trina.app in that Chrome.')
    expect(text).toContain('Do steps 2 and 3 in each one')
  })
  test('put in an empty box; a draft already there stays', () => {
    useSession.setState({ status: { kind: 'signed-out' } } as never)
    roomDrafts.clear()
    expect(prefillRoomDraft('r1', 'Please set up')).toBe(true)
    expect(roomDrafts.get('r1')).toBe('Please set up')
    roomDrafts.set('r2', 'half-written note')
    expect(prefillRoomDraft('r2', 'Please set up')).toBe(false)
    expect(roomDrafts.get('r2')).toBe('half-written note')
    roomDrafts.clear()
  })
})
