// Settings > AI browser (the clinic pilot: the "allow all websites" setting was only in the browser panel's ⚙): shown only
// inside a desktop app that offers it (the value lives there), the same value as the panel, "all" disabled with the
// reason when the team turned it off; and the admin switch "members can turn on 'Allow all websites'" (default on).
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { TeamSettings, UpdateSettingsBody } from '@mycel/shared/api'
import { DESKTOP_BRIDGE_GLOBAL, WEB_ALLOW_ALL_RISK, WEB_ALLOW_ALL_WARNING_VERSION, type DesktopAccessOutcome, type DesktopBridge, type DesktopBrowserSettings } from '@mycel/shared'
import { translate, useLocaleStore } from '../../src/i18n'
import { browserSettingsBridge, type BrowserSettingsBridge } from '../../src/lib/desktop'
import { allowAllPermitted, BrowserSettings, BrowserSettingsView } from '../../src/pages/BrowserSettings'
import { browserTabShown, sectionMatches, SETTINGS_GROUPS, settingsTabs } from '../../src/pages/settingsTabs'
import { BrowserPolicySwitch, WebAllowAllSwitch } from '../../src/pages/admin/TeamSettings'
import { DialogHost } from '../../src/components/ui'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom, type Mounted } from './dom-host'

const noop = () => {}
const settings = (o: Partial<DesktopBrowserSettings> = {}): DesktopBrowserSettings => ({ siteAccess: 'ask', always: [], privateAlways: [], teamAllowsAll: true, ...o })
const view = (s: DesktopBrowserSettings | null | undefined, o: { serverPolicyOff?: boolean; confirming?: boolean; web?: { on: boolean } } = {}) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <BrowserSettingsView settings={s} {...o} onAccess={noop} onRemove={noop} onClear={noop} onAllowHere={noop} />
    </MemoryRouter>,
  )
/** the HTML text of a string as renderToStaticMarkup writes it */
const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
/** the <input> of one radio choice, as rendered */
const radio = (html: string, value: 'ask' | 'all') => new RegExp(`<input[^>]*data-testid="browser-access-${value}"[^>]*>`).exec(html)?.[0] ?? ''

const fakeBridge = (withSettings: boolean) =>
  ({
    bridgeVersion: 1,
    appVersion: '0.2.3',
    platform: 'darwin',
    browser: { run: async () => ({}) as never, cancel: noop },
    pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
    connection: { get: async () => ({}) as never, onChange: () => noop },
    notify: noop,
    openTeams: noop,
    ...(withSettings
      ? { browserSettings: { get: async () => settings(), onChange: () => noop, setAccess: async () => 'changed' as const, removeSite: async () => settings(), clearSites: async () => settings() } }
      : {}),
  }) as DesktopBridge

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL]
})

// Settings since Phase 1b (docs/decisions/20261209-simple-member-ui.md): the main list, then a folded 고급. One
// 앱 받기·정보 section since docs/decisions/20261210-remove-more-menu.md
const MAIN = ['profile', 'appearance', 'security', 'notifications', 'connectors', 'memory', 'usage', 'about']
const ADVANCED = ['export', 'allowances', 'ai-apps']
describe('where Settings > AI browser shows', () => {
  test('a normal browser or the PWA: no Browser tab (the value lives in the desktop app)', () => {
    expect(browserSettingsBridge()).toBeNull()
    expect(settingsTabs(Boolean(browserSettingsBridge())).map((x) => x.id)).toEqual([...MAIN, ...ADVANCED])
  })
  test('inside the desktop app: the Browser tab, in the main list after Connectors (docs/decisions/20261210-settings-ai-browser-general.md)', () => {
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = fakeBridge(true)
    expect(browserSettingsBridge()).not.toBeNull()
    expect(settingsTabs(Boolean(browserSettingsBridge())).map((x) => x.id)).toEqual(['profile', 'appearance', 'security', 'notifications', 'connectors', 'browser', 'memory', 'usage', 'about', ...ADVANCED])
  })
  test('a desktop app from before this addition (no browserSettings): no tab', () => {
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = fakeBridge(false)
    expect(browserSettingsBridge()).toBeNull()
    expect(settingsTabs(false).some((x) => x.id === 'browser')).toBe(false)
  })
  test('Dev environment sites: only when the dev environment on srt is on for the person, last in 고급 (kept: the person\'s own sites)', () => {
    expect(settingsTabs(false, false).some((x) => x.id === 'dev-env-sites')).toBe(false)
    const tabs = settingsTabs(false, false, true)
    expect(tabs.at(-1)).toMatchObject({ id: 'dev-env-sites', group: 'advanced' })
  })
  test('AI providers: in the main list after Connectors, only while the member may have their own (or still has one)', () => {
    expect(settingsTabs(false, true).filter((x) => x.group === 'main').map((x) => x.id)).toEqual(['profile', 'appearance', 'security', 'notifications', 'connectors', 'providers', 'memory', 'usage', 'about'])
    expect(settingsTabs(false, false).some((x) => x.id === 'providers')).toBe(false)
  })
  test('two groups: the main list (10 sections: 화면 after the profile, the browser after Connectors) and 고급 (export, allowances, AI apps, dev environment sites)', () => {
    expect(SETTINGS_GROUPS).toEqual(['main', 'advanced'])
    const by = (g: string) => settingsTabs(true, true, true).filter((x) => x.group === g).map((x) => x.id)
    expect(by('main')).toEqual(['profile', 'appearance', 'security', 'notifications', 'connectors', 'browser', 'providers', 'memory', 'usage', 'about'])
    expect(by('advanced')).toEqual(['export', 'allowances', 'ai-apps', 'dev-env-sites'])
    for (const l of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) expect(translate(l, 'settings.group.advanced')).not.toBe('settings.group.advanced')
    // 스킬 is no section: the 트리나 list's row (docs/decisions/20261210-remove-more-menu.md)
    expect(settingsTabs(false).some((x) => x.id === 'skills')).toBe(false)
    expect(translate('ko', 'settings.group.advanced')).toBe('고급')
  })
  test('a guest: their account, notices, usage and AI sign-in, the app; no browser, nothing of 고급 (no export, allowances or AI apps)', () => {
    expect(settingsTabs(true, true, true, true).map((x) => x.id)).toEqual(['profile', 'appearance', 'security', 'notifications', 'providers', 'usage', 'about'])
    expect(settingsTabs(true, true, true, true, true).map((x) => x.id)).toEqual(['profile', 'appearance', 'security', 'notifications', 'about'])
  })
})

test('the settings search finds a section by what is inside it, in every language (비밀번호 → 보안·기기)', () => {
  const tabs = settingsTabs(true, true)
  const find = (l: 'ko' | 'en' | 'id' | 'ja' | 'es', q: string) => tabs.filter((x) => sectionMatches(x, q.trim().toLowerCase(), (k) => translate(l, k))).map((x) => x.id)
  expect(find('ko', '비밀번호')).toEqual(['security'])
  expect(find('en', 'Password')).toEqual(['security'])
  expect(find('id', 'kata sandi')).toEqual(['security'])
  expect(find('ja', 'パスワード')).toEqual(['security'])
  expect(find('es', 'contraseña')).toEqual(['security'])
  // the name still finds it, and an empty search shows every section
  expect(find('ko', '보안')).toEqual(['security'])
  // the theme, the text size and the chat width are 화면's (docs/decisions/20261211-settings-groups-appearance.md)
  expect(find('ko', '다크 모드')).toEqual(['appearance'])
  expect(find('ko', '글자 크기')).toEqual(['appearance'])
  expect(find('en', 'chat width')).toEqual(['appearance'])
  expect(find('ja', 'テーマ')).toEqual(['appearance'])
  expect(find('id', 'tema')).toEqual(['appearance'])
  expect(find('es', 'tema')).toEqual(['appearance'])
  // Connectors by a service in it, in every language
  expect(find('ko', 'gmail')).toEqual(['connectors'])
  expect(find('ko', '슬랙')).toEqual(['connectors'])
  expect(find('en', 'google drive')).toEqual(['connectors'])
  expect(find('ja', 'スプレッドシート')).toEqual(['connectors'])
  expect(find('es', 'desconectar')).toEqual(['connectors'])
  expect(find('ko', '')).toEqual(tabs.map((x) => x.id))
})

describe('the Browser section', () => {
  test('ask for each new site: both choices, "all" can be chosen', () => {
    const html = view(settings())
    expect(html).toContain('Sites the AI can open')
    expect(radio(html, 'ask')).toContain('checked')
    expect(radio(html, 'all')).not.toContain('disabled')
    expect(html).not.toContain('data-testid="browser-all-on"')
    expect(html).not.toContain('data-testid="browser-policy-off"')
    expect(html).toContain('data-testid="browser-sites-none"')
  })
  test('"all" on: checked and "Allowing all sites" shown', () => {
    const html = view(settings({ siteAccess: 'all' }))
    expect(radio(html, 'all')).toContain('checked')
    expect(html).toContain('data-testid="browser-all-on"')
    expect(html).toContain('Allowing all sites')
  })
  test('the team turned it off (the app says so, or the team server already does): disabled with the reason', () => {
    for (const html of [view(settings({ teamAllowsAll: false })), view(settings(), { serverPolicyOff: true })]) {
      expect(radio(html, 'all')).toContain('disabled')
      expect(radio(html, 'ask')).not.toContain('disabled')
      expect(html).toContain('data-testid="browser-policy-off"')
      expect(html).toContain('Your team admin has turned off')
    }
    expect(allowAllPermitted(settings())).toBe(true)
    expect(allowAllPermitted(settings({ teamAllowsAll: false }))).toBe(false)
    expect(allowAllPermitted(settings(), true)).toBe(false)
  })
  test('while the app\'s own confirmation is open: both choices wait, and the page says where to confirm', () => {
    const html = view(settings(), { confirming: true })
    expect(radio(html, 'ask')).toContain('disabled')
    expect(radio(html, 'all')).toContain('disabled')
    expect(html).toContain('data-testid="browser-confirming"')
  })
  test('always allowed sites: each with remove, office addresses tagged, "clear all" from two', () => {
    const one = view(settings({ always: ['naver.com'] }))
    expect(one.match(/data-testid="browser-site"/g)?.length).toBe(1)
    expect(one).not.toContain('data-testid="browser-sites-clear"')
    const html = view(settings({ always: ['naver.com', 'place.map.kakao.com'], privateAlways: ['192.168.0.20'] }))
    expect(html.match(/data-testid="browser-site"/g)?.length).toBe(3)
    expect(html.match(/data-testid="browser-site-remove"/g)?.length).toBe(3)
    expect(html).toContain('192.168.0.20')
    expect(html).toContain('Office network')
    expect(html).toContain('data-testid="browser-sites-clear"')
  })
  test('Korean and English copy (the server render uses the default language, so the dictionaries are checked directly)', () => {
    expect(translate('ko', 'settings.browser')).toBe('AI 브라우저')
    expect(translate('ko', 'settings.browser.access')).toBe('AI가 열 수 있는 사이트')
    expect(translate('ko', 'settings.browser.ask')).toBe('새 사이트마다 묻기')
    expect(translate('ko', 'settings.browser.all')).toBe('모든 웹사이트 허용')
    expect(translate('ko', 'settings.browser.allOn')).toBe('모든 사이트 허용 중')
    expect(translate('ko', 'settings.browser.sites')).toBe('항상 허용한 사이트')
    expect(translate('en', 'settings.browser.access')).toBe('Sites the AI can open')
    expect(translate('en', 'settings.browser.allOn')).toBe('Allowing all sites')
  })
  test('loading: no choices before the desktop app answered', () => {
    expect(view(null)).not.toContain('browser-access-all')
  })
})

describe('admin: members can turn on "Allow all websites"', () => {
  test('a team setting, on by default (schema), changed by PATCH like the others', () => {
    expect(TeamSettings.shape.browserAllowAll.safeParse(true).success).toBe(true)
    expect(TeamSettings.shape.browserAllowAll.safeParse('yes').success).toBe(false)
    expect(UpdateSettingsBody.safeParse({ browserAllowAll: false }).success).toBe(true)
  })
  test('the switch shows the value, its label and what turning it off does', () => {
    const on = renderToStaticMarkup(<BrowserPolicySwitch value onChange={noop} />)
    expect(on).toContain('data-on="true"')
    expect(on).toMatch(/<input[^>]*type="checkbox"[^>]*checked/)
    expect(on).toContain('Members can turn on')
    expect(on).toContain('goes back to')
    const off = renderToStaticMarkup(<BrowserPolicySwitch value={false} onChange={noop} />)
    expect(off).toContain('data-on="false"')
    expect(off).not.toMatch(/<input[^>]*checked/)
    expect(translate('ko', 'teamSettings.browserAllowAll')).toBe('팀원이 "모든 웹사이트 허용"을 켤 수 있음')
    expect(translate('en', 'teamSettings.browserAllowAll')).toBe('Members can turn on "Allow all websites"')
  })
})

describe('"Allow all websites" for the AI\'s web reads (the team allows it: Me.team.webAllowAll)', () => {
  test('outside the desktop app the Browser tab is there only while the person\'s own value is on (to turn it off); inside it, either way', () => {
    expect(browserTabShown(false, undefined)).toBe(false)
    expect(browserTabShown(false, false)).toBe(false)
    // the web has no browser for the AI (server/src/chat/turn.ts): the team allowing it is not enough
    expect(browserTabShown(false, true)).toBe(false)
    expect(browserTabShown(false, true, false)).toBe(false)
    expect(browserTabShown(false, true, true)).toBe(true)
    // the person's value counts only while the team allows it
    expect(browserTabShown(false, undefined, true)).toBe(false)
    expect(browserTabShown(true, undefined)).toBe(true)
    expect(settingsTabs(browserTabShown(false, true)).some((x) => x.id === 'browser')).toBe(false)
    expect(settingsTabs(browserTabShown(false, true, true)).some((x) => x.id === 'browser')).toBe(true)
  })
  test('team key off: today\'s desktop page, its own texts, no server lines', () => {
    const html = view(settings({ siteAccess: 'all' }))
    expect(html).toContain(esc(translate('en', 'settings.browser.desc')))
    expect(html).toContain(esc(translate('en', 'settings.browser.allHint')))
    expect(html).not.toContain(esc(WEB_ALLOW_ALL_RISK.en))
    expect(html).not.toContain('browser-here-asks')
    expect(html).not.toContain('browser-here-only')
  })
  test('outside the desktop app: the server value and the risk sentence; no sites list', () => {
    const off = view(undefined, { web: { on: false } })
    expect(radio(off, 'ask')).toContain('checked')
    expect(radio(off, 'all')).not.toContain('disabled')
    expect(off).toContain(esc(translate('en', 'settings.browser.descWeb')))
    expect(off).toContain(esc(WEB_ALLOW_ALL_RISK.en))
    expect(off).toContain(esc(translate('en', 'settings.browser.allHintWeb', { risk: WEB_ALLOW_ALL_RISK.en })))
    expect(off).not.toContain('per answer')
    expect(off).not.toContain('data-testid="browser-sites')
    expect(off).not.toContain('data-testid="browser-all-on"')
    const on = view(undefined, { web: { on: true } })
    expect(radio(on, 'all')).toContain('checked')
    expect(on).toContain('data-testid="browser-all-on"')
    // nothing to show before the team allows it and outside the desktop app
    expect(view(undefined)).not.toContain('browser-access-all')
  })
  test('inside the desktop app: on elsewhere, this computer still asks (with "Allow here too"); "all" here alone says web reads still ask', () => {
    const asks = view(settings({ siteAccess: 'ask' }), { web: { on: true } })
    expect(radio(asks, 'all')).toContain('checked')
    expect(asks).toContain('data-testid="browser-here-asks"')
    expect(asks).toContain('data-testid="browser-allow-here"')
    expect(asks).toContain(esc(translate('en', 'settings.browser.hereAsks')))
    // the desktop app's policy is off (it heard it last): no button that could not work
    expect(view(settings({ siteAccess: 'ask', teamAllowsAll: false }), { web: { on: true } })).not.toContain('browser-allow-here')
    const here = view(settings({ siteAccess: 'all' }), { web: { on: false } })
    expect(radio(here, 'ask')).toContain('checked')
    expect(here).toContain('data-testid="browser-here-only"')
    // both on: neither line, and the sites list as before
    const both = view(settings({ siteAccess: 'all', always: ['naver.com'] }), { web: { on: true } })
    expect(both).not.toContain('browser-here-asks')
    expect(both).not.toContain('browser-here-only')
    expect(both).toContain('data-testid="browser-site"')
  })
  test('the risk sentence and the new texts in five languages', () => {
    for (const l of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
      expect(WEB_ALLOW_ALL_RISK[l].length).toBeGreaterThan(20)
      expect(translate(l, 'settings.browser.allHintWeb', { risk: WEB_ALLOW_ALL_RISK[l] })).toContain(WEB_ALLOW_ALL_RISK[l])
      expect(translate(l, 'teamSettings.webAllowAllHint', { risk: WEB_ALLOW_ALL_RISK[l] })).toContain(WEB_ALLOW_ALL_RISK[l])
    }
    expect(translate('en', 'audit.act.web.allow_all_on')).toBe('Allow all websites turned on (web reads)')
    // the note after an address card's "Allow all websites" names the place on this screen (a phone has no Browser row,
    // the switch is a part of 트리나에게 허용한 것 there); the card itself says only "Settings" (it cannot tell a phone)
    expect(translate('ko', 'settings.browser.allOnFromCard', { place: translate('ko', 'settings.browser') })).toContain('설정 › AI 브라우저')
    expect(translate('ko', 'settings.browser.allOnFromCard', { place: translate('ko', 'settings.allowances') })).toContain('설정 › 트리나에게 허용한 것')
    for (const l of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
      const place = translate(l, 'settings.allowances')
      expect(translate(l, 'settings.browser.allOnFromCard', { place })).toContain(place)
    }
  })
  test('admin: one indented line under the browser switch, a boolean team setting admins can turn off, disabled while that switch is off', () => {
    expect(TeamSettings.shape.webAllowAll.safeParse(true).success).toBe(true)
    expect(TeamSettings.shape.webAllowAll.safeParse('yes').success).toBe(false)
    expect(UpdateSettingsBody.safeParse({ webAllowAll: false }).success).toBe(true)
    const on = renderToStaticMarkup(<WebAllowAllSwitch value parentOn onChange={noop} />)
    expect(on).toContain('data-testid="team-web-allow-all-line"')
    expect(on).toContain('data-on="true"')
    expect(on).toContain(esc(translate('en', 'teamSettings.webAllowAll')))
    expect(on).toContain(esc(WEB_ALLOW_ALL_RISK.en))
    expect(on).not.toMatch(/<input[^>]*disabled/)
    const parentOff = renderToStaticMarkup(<WebAllowAllSwitch value parentOn={false} onChange={noop} />)
    expect(parentOff).toContain('data-on="false"')
    expect(parentOff).toMatch(/<input[^>]*disabled/)
    expect(parentOff).not.toMatch(/<input[^>]*checked/)
  })
})

describe('turning it on: the risk sentence first, then the server value with its version', () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const sent: { key: string; body: unknown }[] = []
  let routes: Record<string, () => Response> = {}
  const realFetch = globalThis.fetch
  const localeBefore = useLocaleStore.getState().locale
  const sessionBefore = useSession.getState().status
  beforeAll(() => {
    installDom()
    useLocaleStore.setState({ locale: 'en' })
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
      sent.push({ key, body: init?.body ? JSON.parse(String(init.body)) : null })
      return routes[key]?.() ?? json(500, { error: { code: 'internal', message: `no route ${key}` } })
    }) as unknown as typeof fetch
  })
  afterEach(() => { sent.length = 0; useSession.setState({ status: sessionBefore }) })
  afterAll(() => {
    globalThis.fetch = realFetch
    removeDom()
    useLocaleStore.setState({ locale: localeBefore })
  })
  const signedIn = (webOn = false) =>
    useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'mia', name: 'Mia', role: 'member', ...(webOn ? { webAllowAll: true } : {}) }, groups: [], team: { name: 'Acme', defaultLocale: 'en', browserAllowAll: true, webAllowAll: true }, server: { version: '0', dev: false } } } } as never)
  const puts = () => sent.filter((x) => x.key === 'PUT /api/me/web-access').map((x) => x.body)
  /** a browser checks a radio before the click's listeners run, past React's value tracker (this small DOM does not) */
  const pick = async (m: Mounted, id: string) => {
    const input = m.get(id)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'checked')!.set!.call(input, true)
    await m.click(input)
  }
  /** `riskVersion`: what the app's window says it shows (absent: an app built before the risk sentence) */
  const fakeSettingsBridge = (outcome: DesktopAccessOutcome, calls: string[], riskVersion: number | 'none' = WEB_ALLOW_ALL_WARNING_VERSION): BrowserSettingsBridge => ({
    get: async () => ({ ...settings(), ...(riskVersion === 'none' ? {} : { riskVersion }) }),
    onChange: () => noop,
    setAccess: async (v) => { calls.push(v); return v === 'all' ? outcome : 'changed' },
    removeSite: async () => settings(),
    clearSites: async () => settings(),
  })

  test('a narrow desktop window (the section folded into 트리나에게 허용한 것): the row for Claude Code, Codex and Claude is there, and Try again turns it on again', async () => {
    signedIn()
    const sets: boolean[] = []
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { ...fakeBridge(true), chromeLocal: { get: async () => ({ on: true, busy: false, apps: null, checkFailed: true }), set: async (on: boolean) => { sets.push(on); return { on, busy: false, apps: [{ app: 'claude', state: 'added' }] } } } }
    const m = await mount(<MemoryRouter><BrowserSettings bridge={browserSettingsBridge()} part /></MemoryRouter>)
    await m.until(() => m.find('chrome-local-retry'), 'the row with Try again')
    expect(m.get('chrome-local-apps').textContent).toBe(translate('en', 'settings.chrome.localCheckFailed'))
    await m.click('chrome-local-retry')
    await m.until(() => sets.length > 0, 'the set')
    expect(sets).toEqual([true])
    await m.until(() => m.get('chrome-local-apps').textContent === translate('en', 'settings.chrome.localAdded', { apps: 'Claude Code' }), 'added')
    await m.unmount()
  })
  test('a narrow desktop window with no Chrome, Edge or Brave: the row says it works once one is installed, as the wide page does', async () => {
    signedIn()
    const bridge = (ps: unknown[]) => ({ ...fakeBridge(true), chromeProfiles: { list: async () => ps }, chromeLocal: { get: async () => ({ on: true, busy: false, apps: [{ app: 'claude', state: 'added' }] }), set: async () => null } })
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = bridge([])
    const none = await mount(<MemoryRouter><BrowserSettings bridge={browserSettingsBridge()} part /></MemoryRouter>)
    await none.until(() => none.find('chrome-local-apps')?.textContent === translate('en', 'settings.chrome.localAddedNoBrowser', { apps: 'Claude Code' }), 'the no-browser line')
    await none.unmount()
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = bridge([{ browser: 'chrome', dir: 'Default', name: 'Work', installed: true }])
    const one = await mount(<MemoryRouter><BrowserSettings bridge={browserSettingsBridge()} part /></MemoryRouter>)
    await one.until(() => one.find('chrome-local-apps')?.textContent === translate('en', 'settings.chrome.localAdded', { apps: 'Claude Code' }), 'the plain line')
    await one.unmount()
  })
  test('outside the desktop app: the page\'s confirm shows the risk sentence; cancel sends nothing, confirm sends the version', async () => {
    signedIn()
    routes = { 'PUT /api/me/web-access': () => json(200, { allowAll: true }) }
    const m = await mount(<MemoryRouter><BrowserSettings bridge={null} /><DialogHost /></MemoryRouter>)
    await pick(m, 'browser-access-all')
    const warning = await m.until(() => m.find('browser-all-warning'), 'the confirm')
    expect(warning.textContent).toContain(WEB_ALLOW_ALL_RISK.en)
    await m.click(m.get('dialog-confirm').parentElement!.querySelector('button')!) // the first button: cancel
    await m.until(() => !m.find('browser-all-warning'), 'the confirm closed')
    await m.settle(50)
    expect(puts()).toEqual([])
    await pick(m, 'browser-access-all')
    await m.until(() => m.find('browser-all-warning'), 'the confirm again')
    await m.click('dialog-confirm')
    await m.until(() => puts().length > 0, 'the PUT')
    expect(puts()).toEqual([{ on: true, acceptWarning: WEB_ALLOW_ALL_WARNING_VERSION }])
    await m.unmount()
  })

  test('inside the desktop app: the app\'s own window is the confirm; a refused PUT puts this computer\'s browser back to asking', async () => {
    signedIn()
    const calls: string[] = []
    routes = { 'PUT /api/me/web-access': () => json(409, { error: { code: 'conflict', message: 'no', params: { reason: 'web_allow_all_off' } } }) }
    const m = await mount(<MemoryRouter><BrowserSettings bridge={fakeSettingsBridge('changed', calls)} /><DialogHost /></MemoryRouter>)
    await m.until(() => m.find('browser-access-all'), 'the page')
    await pick(m, 'browser-access-all')
    await m.until(() => calls.includes('ask'), 'the browser back to asking')
    expect(m.find('browser-all-warning')).toBeNull() // no second confirm in the page
    expect(calls).toEqual(['all', 'ask'])
    expect(puts()).toEqual([{ on: true, acceptWarning: WEB_ALLOW_ALL_WARNING_VERSION }])
    await m.unmount()
  })

  test('an older desktop app (its window reports no risk version): the page\'s confirm with the sentence comes first, then the app\'s window', async () => {
    for (const old of ['none', WEB_ALLOW_ALL_WARNING_VERSION - 1] as const) {
      signedIn()
      sent.length = 0
      const calls: string[] = []
      routes = { 'PUT /api/me/web-access': () => json(200, { allowAll: true }) }
      const m = await mount(<MemoryRouter><BrowserSettings bridge={fakeSettingsBridge('changed', calls, old)} /><DialogHost /></MemoryRouter>)
      await m.until(() => m.find('browser-access-all'), 'the page')
      await m.settle(30)
      await pick(m, 'browser-access-all')
      const warning = await m.until(() => m.find('browser-all-warning'), 'the page\'s confirm')
      expect(warning.textContent).toContain(WEB_ALLOW_ALL_RISK.en)
      expect(calls).toEqual([]) // the app's window only after the sentence
      await m.click('dialog-confirm')
      await m.until(() => puts().length > 0, 'the PUT')
      expect(calls).toEqual(['all'])
      expect(puts()).toEqual([{ on: true, acceptWarning: WEB_ALLOW_ALL_WARNING_VERSION }])
      await m.unmount()
    }
  })

  test('inside the desktop app with its browser already "all" (no window opened): the page\'s confirm first; turning off sends off and asks here too', async () => {
    signedIn()
    const calls: string[] = []
    routes = { 'PUT /api/me/web-access': () => json(200, { allowAll: true }) }
    const m = await mount(<MemoryRouter><BrowserSettings bridge={fakeSettingsBridge('unchanged', calls)} /><DialogHost /></MemoryRouter>)
    await m.until(() => m.find('browser-access-all'), 'the page')
    await pick(m, 'browser-access-all')
    await m.until(() => m.find('browser-all-warning'), 'the page\'s confirm')
    await m.click('dialog-confirm')
    await m.until(() => puts().length > 0, 'the PUT')
    expect(puts()).toEqual([{ on: true, acceptWarning: WEB_ALLOW_ALL_WARNING_VERSION }])
    await m.unmount()
    sent.length = 0
    calls.length = 0
    signedIn(true)
    const m2 = await mount(<MemoryRouter><BrowserSettings bridge={fakeSettingsBridge('unchanged', calls)} /><DialogHost /></MemoryRouter>)
    await m2.until(() => m2.find('browser-access-ask'), 'the page')
    await pick(m2, 'browser-access-ask')
    await m2.until(() => calls.includes('ask'), 'this computer back to asking')
    expect(puts()).toEqual([{ on: false }])
    await m2.unmount()
  })
})
