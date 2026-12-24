// The AI's browser in the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md), the web half:
// Settings › AI browser › "Your Chrome" (components/settings/ChromeLink.tsx: how to connect, the linked Chrome with its state
// and Disconnect, the desktop app's "Use my Chrome" switch), where the section shows (computers only), the extension's
// Connect page (pages/ConnectChrome.tsx: the team and account, Connect makes the code and moves to the done page with the
// code only after #), and the site card for Chrome (components/chat/AskCard.tsx).
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { CHROME_CONNECT_DONE_PATH, type ChromeLink, type Me, type TurnRequest } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { ChromeLinkSettings, ChromeLinkView, ChromeLocalRow, linkName, linkOfProfile, shownName, siteModeOf, siteModePatch, siteOf, type ChromeLinkData } from '../../src/components/settings/ChromeLink'
import type { DesktopBrowserProfile } from '@mycel/shared'
import { ConnectChrome, ConnectChromeDone, browserProfileTag, chromeCancelHref, chromeDoneHref, PROFILE_TAG_KEY, readChallenge } from '../../src/pages/ConnectChrome'
import { answerComputerAsk, linkedNotice } from '../../src/lib/chromeAppLink'
import { DESKTOP_BRIDGE_GLOBAL } from '@mycel/shared'
import { browserTabShown, chromeLinkHere, settingsTabs } from '../../src/pages/settingsTabs'
import AskCard from '../../src/components/chat/AskCard'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom, type FakeElement } from './dom-host'

const noop = () => {}
/** a text as React writes it in markup ("team's" → "team&#x27;s") */
const inMarkup = (v: string) => v.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;')
const link = (o: Partial<ChromeLink> = {}): ChromeLink => ({ id: 'l1', label: 'Chrome on Mac', email: null, browser: null, createdAt: '2026-11-28T00:00:00.000Z', lastSeenAt: null, online: true, version: '0.1.0', sites: [], onlyListed: false, ...o })
const view = (data: ChromeLinkData | null, inApp = false, now = Date.parse('2026-11-28T12:00:00.000Z'), openIds: string[] = []) =>
  renderToStaticMarkup(<ChromeLinkView data={data} inApp={inApp} host="acme.trina.app" now={now} onDisconnect={noop} onPatch={async () => true} openIds={openIds} />)
const CHALLENGE = 'A'.repeat(43)
const json = (body: unknown, code = 200) => new Response(code === 204 ? null : JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
const me = (): Me => ({
  user: { id: 'mina', username: 'mina', name: 'Mina Kim', email: null, role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
} as unknown as Me)

describe('where "Your Chrome" shows', () => {
  test('on a computer, not on a phone, the phone app or a free-roam demo', () => {
    expect(chromeLinkHere({ phone: false, phoneApp: false, freeRoam: false })).toBe(true)
    expect(chromeLinkHere({ phone: true, phoneApp: false, freeRoam: false })).toBe(false)
    expect(chromeLinkHere({ phone: false, phoneApp: true, freeRoam: false })).toBe(false)
    expect(chromeLinkHere({ phone: false, phoneApp: false, freeRoam: true })).toBe(false)
  })
  test('the Browser tab is there on a computer browser for it, and still not for a guest', () => {
    expect(settingsTabs(browserTabShown(false, undefined, false, true)).some((x) => x.id === 'browser')).toBe(true)
    expect(settingsTabs(browserTabShown(false, undefined, false, false)).some((x) => x.id === 'browser')).toBe(false)
    expect(settingsTabs(browserTabShown(false, undefined, false, true), false, false, true).some((x) => x.id === 'browser')).toBe(false)
  })
})

describe('Settings › AI browser › Also use in Claude Code, Codex and Claude (docs/decisions/20261208-app-sets-up-chrome-local.md)', () => {
  const row = (state: Parameters<typeof ChromeLocalRow>[0]['state'], saving = false, noBrowser = false) => renderToStaticMarkup(<ChromeLocalRow state={state} saving={saving} onToggle={noop} noBrowser={noBrowser} />)
  const line = (html: string) => /data-testid="chrome-local-apps">([^<]*)</.exec(html)?.[1]
  const retry = 'data-testid="chrome-local-retry"'
  test('one switch, on by default, and the apps it was added to under it, joined with "and"', () => {
    const html = row({ on: true, busy: false, apps: [{ app: 'claude', state: 'added' }, { app: 'codex', state: 'added' }, { app: 'claude-desktop', state: 'absent' }] })
    expect(html).toContain(inMarkup(translate('en', 'settings.chrome.localTitle')))
    expect(html).toMatch(/data-testid="chrome-local-switch"[^>]* checked=""/)
    expect(line(html)).toBe(translate('en', 'settings.chrome.localAdded', { apps: 'Claude Code and Codex' }))
    // lean: the one switch, no button while nothing failed
    expect(html.match(/type="checkbox"/g)?.length).toBe(1)
    expect(html).not.toContain('<button')
  })
  test('English names the apps the same way (no article on one of them)', () => {
    expect(translate('en', 'settings.chrome.localTitle')).toBe('Also use in Claude Code, Codex and Claude')
    expect(line(row({ on: true, busy: false, apps: [{ app: 'claude', state: 'added' }, { app: 'codex', state: 'added' }, { app: 'claude-desktop', state: 'added' }] }))).toMatch(/^Added to Claude Code, Codex,? and Claude$/)
  })
  test('the Claude app by its name; none found says only that; while it runs, "Setting up…"', () => {
    expect(line(row({ on: true, busy: false, apps: [{ app: 'claude-desktop', state: 'added' }] }))).toBe(translate('en', 'settings.chrome.localAdded', { apps: translate('en', 'settings.chrome.localClaudeApp') }))
    const none = row({ on: true, busy: false, apps: [{ app: 'claude', state: 'absent' }, { app: 'codex', state: 'absent' }, { app: 'claude-desktop', state: 'absent' }] })
    expect(line(none)).toBe(translate('en', 'settings.chrome.localNone'))
    expect(line(row({ on: true, busy: true, apps: null }))).toBe(translate('en', 'settings.chrome.localWorking'))
    expect(line(row(null))).toBe(translate('en', 'settings.chrome.localWorking'))
  })
  test('every failed line ends with one "Try again" (the switch on again); never while it runs', () => {
    const failed = row({ on: true, busy: false, apps: [{ app: 'codex', state: 'failed' }] })
    expect(failed).toContain(inMarkup(translate('en', 'settings.chrome.localFailed', { apps: 'Codex' })))
    for (const html of [failed, row({ on: true, busy: false, apps: null, offline: true }), row({ on: true, busy: false, apps: null, checkFailed: true })]) {
      expect(html.match(new RegExp(retry, 'g'))?.length).toBe(1)
      expect(html).toContain(`>${translate('en', 'settings.chrome.localRetry')}</button>`)
    }
    expect(row({ on: true, busy: true, apps: null, offline: true })).not.toContain(retry)
  })
  test('offline says it sets itself up once online; a file that did not match says that instead', () => {
    expect(line(row({ on: true, busy: false, apps: null, offline: true }))).toBe(inMarkup(translate('en', 'settings.chrome.localOffline')))
    const check = row({ on: true, busy: false, apps: null, checkFailed: true })
    expect(line(check)).toBe(inMarkup(translate('en', 'settings.chrome.localCheckFailed')))
    expect(check).not.toContain(inMarkup(translate('en', 'settings.chrome.localOffline')))
    expect(translate('ko', 'settings.chrome.localOffline')).toBe('인터넷 연결 후 자동으로 설정돼요')
    expect(translate('ko', 'settings.chrome.localCheckFailed')).toBe('받은 파일이 맞지 않아 설정하지 못했어요')
  })
  test('off: the switch off and a quiet "Off" (the row keeps its height); "Turning off…" while the off step runs', () => {
    const html = row({ on: false, busy: false, apps: null })
    expect(html).not.toMatch(/data-testid="chrome-local-switch"[^>]* checked=""/)
    expect(line(html)).toBe(translate('en', 'settings.chrome.localOff'))
    expect(line(row({ on: false, busy: true, apps: null }))).toBe(translate('en', 'settings.chrome.localTurningOff'))
    expect(line(row({ on: false, busy: false, apps: null }, true))).toBe(translate('en', 'settings.chrome.localTurningOff'))
    expect(html).not.toContain(retry)
  })
  test('no Chrome, Edge or Brave here: the added line says it works once one is installed (agrees with the note above)', () => {
    const apps = [{ app: 'claude', state: 'added' }, { app: 'codex', state: 'added' }] as const
    expect(line(row({ on: true, busy: false, apps: [...apps] }, false, true))).toBe(translate('en', 'settings.chrome.localAddedNoBrowser', { apps: 'Claude Code and Codex' }))
    const html = renderToStaticMarkup(<ChromeLinkView data={{ links: [] }} inApp host="acme.trina.app" onDisconnect={noop} onPatch={async () => true} profiles={[]} local={{ state: { on: true, busy: false, apps: [...apps] }, saving: false, onToggle: noop }} />)
    expect(html).toContain('data-testid="chrome-profiles-none"')
    expect(html).toContain(inMarkup(translate('en', 'settings.chrome.localAddedNoBrowser', { apps: 'Claude Code and Codex' })))
  })
  test('Korean: 해요체 throughout, the owner\'s words', () => {
    expect(translate('ko', 'settings.chrome.localTitle')).toBe('Claude Code · Codex · Claude 앱에서도 쓰기')
    expect(translate('ko', 'settings.chrome.localNone')).toBe('AI 앱을 찾지 못했어요')
    expect(translate('ko', 'settings.chrome.localAdded', { apps: 'Claude Code, Codex' })).toBe('Claude Code, Codex에 추가했어요')
    expect(translate('ko', 'settings.chrome.localAddedNoBrowser', { apps: 'Claude Code, Codex' })).toBe('Claude Code, Codex에 추가했어요. Chrome, Edge, Brave를 설치하면 바로 쓸 수 있어요')
    expect(translate('ko', 'settings.chrome.localOff')).toBe('꺼져 있어요')
    expect(translate('ko', 'settings.chrome.localTurningOff')).toBe('끄는 중…')
    expect(translate('ko', 'settings.chrome.localRetry')).toBe('다시 시도')
  })
  test('in the section only when the desktop app offers it, after the browsers, apart from them', () => {
    const data = { links: [] }
    expect(view(data, true)).not.toContain('data-testid="chrome-local"')
    const html = renderToStaticMarkup(<ChromeLinkView data={data} inApp host="acme.trina.app" onDisconnect={noop} onPatch={async () => true} profiles={[{ browser: 'chrome', dir: 'Default', name: 'Work', installed: true }]} local={{ state: { on: true, busy: false, apps: [] }, saving: false, onToggle: noop }} />)
    expect(html).toContain('data-testid="chrome-local"')
    expect(html.indexOf('data-testid="chrome-profiles"')).toBeGreaterThan(-1)
    expect(html.indexOf('data-testid="chrome-local-place"')).toBeGreaterThan(html.indexOf('data-testid="chrome-profiles"'))
    expect(html).toMatch(/class="[^"]*border-t border-line[^"]*" data-testid="chrome-local-place"/)
  })
})

describe('Settings › AI browser › On this computer (desktop app links profiles itself)', () => {
  const prof = (o: Partial<DesktopBrowserProfile> = {}): DesktopBrowserProfile => ({ browser: 'chrome', dir: 'Default', name: 'Work', email: 'mina@work.example', installed: true, ...o })
  const withProfiles = (data: ChromeLinkData, profiles: DesktopBrowserProfile[] | null) =>
    renderToStaticMarkup(<ChromeLinkView data={data} inApp host="acme.trina.app" onDisconnect={noop} onPatch={async () => true} profiles={profiles} onConnectProfile={noop} onConnectAll={noop} />)
  test('each profile with Connect (installed) or Add to Chrome (not yet) and why, Connect all for two or more; no "how" text', () => {
    const html = withProfiles({ links: [] }, [prof(), prof({ dir: 'Profile 1', name: 'Person 1', email: undefined, installed: false }), prof({ browser: 'edge', dir: 'Default', name: 'Home', email: undefined })])
    expect(html.match(/data-testid="chrome-profile-row"/g)?.length).toBe(3)
    // (walk of 2026-12-04: "Install" said nothing about why)
    expect(html).toContain(translate('en', 'settings.chrome.install', { browser: 'Chrome' }))
    expect(html).toContain('>Add to Chrome<')
    expect(html).toContain(translate('en', 'settings.chrome.noExtension'))
    expect(html).toContain('data-testid="chrome-profiles-all"')
    expect(html).toContain('mina@work.example')
    expect(html).toContain('Edge')
    expect(html).toContain(translate('en', 'settings.chrome.appHint'))
    expect(html).not.toContain('data-testid="chrome-link-how"')
  })
  test('Connect all also for profiles without the extension; one whose store page is open says it connects by itself', () => {
    const missing = [prof({ installed: false }), prof({ dir: 'Profile 1', name: 'Home', email: undefined, installed: false })]
    expect(withProfiles({ links: [] }, missing)).toContain('data-testid="chrome-profiles-all"')
    const html = renderToStaticMarkup(<ChromeLinkView data={{ links: [] }} inApp host="acme.trina.app" onDisconnect={noop} onPatch={async () => true} profiles={missing} waiting={new Set(['chrome/Default'])} onConnectProfile={noop} onConnectAll={noop} />)
    expect(html).toContain(translate('en', 'settings.chrome.waitingExtension', { browser: 'Chrome' }))
    expect(html).toContain(translate('en', 'settings.chrome.noExtension'))
    // a profile opened to link just now says so (it does not look as if nothing happened)
    const opening = renderToStaticMarkup(<ChromeLinkView data={{ links: [] }} inApp host="acme.trina.app" onDisconnect={noop} onPatch={async () => true} profiles={[prof(), prof({ dir: 'Profile 1', name: 'Home', email: undefined })]} linking={new Set(['chrome/Default'])} onConnectProfile={noop} onConnectAll={noop} />)
    expect(opening).toContain(translate('en', 'settings.chrome.linkingHere', { browser: 'Chrome' }))
  })
  test('a profile already linked (same account, else the same name) is only in the connected list; one left: no Connect all', () => {
    const html = withProfiles({ links: [link({ label: 'Work', email: 'mina@work.example', browser: 'Chrome on Mac' })] }, [prof(), prof({ dir: 'Profile 2', name: 'Home', email: 'mina@home.example' })])
    expect(html.match(/data-testid="chrome-profile-row"/g)?.length).toBe(1)
    expect(html).toContain('data-testid="chrome-links-title"')
    expect(html).not.toContain('data-testid="chrome-profiles-all"')
    // all linked: the section is gone
    expect(withProfiles({ links: [link({ label: 'Work', email: 'mina@work.example' })] }, [prof()])).not.toContain('data-testid="chrome-profiles"')
    expect(linkOfProfile(prof({ email: undefined, name: 'Person 1' }), [link({ label: 'Person 1' })])).toBeTruthy()
    // an Edge profile is not matched by a Chrome link of the same account
    expect(linkOfProfile(prof({ browser: 'edge' }), [link({ email: 'mina@work.example', browser: 'Chrome on Mac' })])).toBeUndefined()
  })
  test('a link made from the extension\'s icon that matches no profile here: the list says plainly that its profile may be among these (QA 0.22.0)', () => {
    // QA: two profiles linked from the icon ("Chrome on Mac", "Chrome on Mac 2"); the browser names them "Your Chrome" and "Person 1"
    const icon = { links: [link({ label: 'Chrome on Mac', browser: 'Chrome on Mac' }), link({ id: 'l2', label: 'Chrome on Mac 2', browser: 'Chrome on Mac' })] }
    const html = withProfiles(icon, [prof({ name: 'Your Chrome', email: undefined }), prof({ dir: 'Profile 1', name: 'Person 1', email: undefined })])
    expect(html.match(/data-testid="chrome-profile-row"/g)?.length).toBe(2)
    expect(html).toContain('data-testid="chrome-profiles-unmatched"')
    // every link tied to a profile here: no such line
    expect(withProfiles({ links: [link({ label: 'Work', email: 'mina@work.example' })] }, [prof(), prof({ dir: 'Profile 2', name: 'Home', email: 'mina@home.example' })])).not.toContain('data-testid="chrome-profiles-unmatched"')
    // no links at all: no such line
    expect(withProfiles({ links: [] }, [prof()])).not.toContain('data-testid="chrome-profiles-unmatched"')
    // a link of another account, or of another browser than the profiles left: not one of these (review)
    expect(withProfiles({ links: [link({ label: 'Laptop', browser: 'Chrome on Mac', email: 'other@else.example' })] }, [prof({ name: 'Your Chrome', email: undefined })])).not.toContain('data-testid="chrome-profiles-unmatched"')
    expect(withProfiles({ links: [link({ label: 'Edge on Windows', browser: 'Edge on Windows', email: undefined })] }, [prof({ name: 'Your Chrome', email: undefined })])).not.toContain('data-testid="chrome-profiles-unmatched"')
  })
  test('a link the desktop app made hides its own profile\'s row only, whatever the names (QA run 2: the Chrome row vanished, the linked Edge row stayed)', () => {
    const pc = 'b'.repeat(32)
    const chrome = prof({ name: 'Your Chrome', email: undefined, key: `${pc}:chrome/Default` })
    const edge = prof({ browser: 'edge', name: 'Your Chrome', email: undefined, key: `${pc}:edge/Default` })
    // the Edge profile was linked by the app (its extension said "Chrome on Mac")
    const html = withProfiles({ links: [link({ label: 'Your Chrome', browser: 'Chrome on Mac', appProfile: `${pc}:edge/Default` })] }, [chrome, edge])
    expect(html.match(/data-testid="chrome-profile-row"/g)?.length).toBe(1)
    expect(html).toContain(`${translate('en', 'settings.chrome.connect')} Your Chrome (Chrome)`)
    expect(html).not.toContain('(Edge)')
    // it never makes the "may be among these" line: it knows its profile
    expect(html).not.toContain('data-testid="chrome-profiles-unmatched"')
  })
  test('the linked row names the account and the browser', () => {
    const html = withProfiles({ links: [link({ label: 'Work', email: 'mina@work.example', browser: 'Chrome on Mac' })] }, [])
    expect(html).toContain('data-testid="chrome-link-account"')
    expect(html).toContain('Chrome on Mac')
    expect(html).toContain('data-testid="chrome-profiles-none"')
  })
  test('a link named after its account or a folder shows the name Chrome shows for this computer\'s profile; a Rename stays', () => {
    expect(shownName({ label: 'dion@x.com', email: 'dion@x.com' }, { name: 'dion' })).toBe('dion')
    expect(shownName({ label: 'Profile 8', email: null }, { name: 'Work' })).toBe('Work')
    expect(shownName({ label: 'Person 2', email: null }, { name: 'Home' })).toBe('Home')
    // the person's own name for the link wins; no better name here: the label as it is
    expect(shownName({ label: 'Lab', email: 'dion@x.com' }, { name: 'dion' })).toBe('Lab')
    expect(shownName({ label: 'Work (dion@x.com)', email: 'dion@x.com' }, { name: 'dion' })).toBe('Work')
    expect(shownName({ label: 'dion@x.com', email: 'dion@x.com' }, { name: '' })).toBe('dion@x.com')
    expect(shownName({ label: 'dion@x.com', email: 'dion@x.com' }, { name: 'Your Chrome' })).toBe('dion@x.com')
    expect(shownName({ label: 'dion@x.com', email: 'dion@x.com' })).toBe('dion@x.com')
    // the row: the name, the account muted under it
    const pc = 'c'.repeat(32)
    const html = withProfiles({ links: [link({ label: 'dion@x.com', email: 'dion@x.com', browser: 'Chrome on Mac', appProfile: `${pc}:chrome/Profile 8` })] }, [prof({ dir: 'Profile 8', name: 'dion', email: 'dion@x.com', key: `${pc}:chrome/Profile 8` })])
    expect(html).toMatch(/data-testid="chrome-link-label">dion</)
    expect(html).toContain('data-testid="chrome-link-account">dion@x.com · Chrome on Mac<')
  })
})

describe('Settings › AI browser › Your Chrome', () => {
  test('no link: how to connect, with the team address; no row, no switch', () => {
    const html = view({ links: [] })
    expect(html).toContain(translate('en', 'settings.chrome.title'))
    expect(html).toContain('data-testid="chrome-link-how"')
    expect(html).toContain('acme.trina.app')
    expect(html).not.toContain('data-testid="chrome-link-row"')
    expect(html).not.toContain('data-testid="chrome-target"')
  })
  test('linked and online: its name, "Connected"; Disconnect is on the profile\'s page (quiet words at the bottom), not in the list', () => {
    const html = view({ links: [link()] })
    expect(html).toContain('Chrome on Mac')
    expect(html).toContain(translate('en', 'settings.chrome.online'))
    expect(html).toMatch(/<button type="button" id="chrome-row-l1"[^>]*data-testid="chrome-link-open"/)
    expect(html).not.toContain('data-testid="chrome-link-disconnect"')
    expect(html).not.toContain('data-testid="chrome-link-how"')
    // its page, in place of the list: back, the name with Rename, Disconnect as quiet destructive words
    const page = view({ links: [link()] }, false, undefined, ['l1'])
    expect(page).toContain('data-testid="chrome-link-detail"')
    expect(page).not.toContain('data-testid="chrome-link-row"')
    expect(page).toMatch(/data-testid="chrome-link-back"[^>]*>.*Connected browsers</)
    expect(page).toMatch(/<h3 tabindex="-1"[^>]*data-testid="chrome-link-label">Chrome on Mac</)
    expect(page).toContain('data-testid="chrome-link-rename"')
    expect(page).toMatch(/aria-label="Disconnect Chrome on Mac"[^>]*data-testid="chrome-link-disconnect"/)
    expect(/<button[^>]*data-testid="chrome-link-disconnect"[^>]*>/.exec(page)?.[0]).toContain('text-danger')
    expect(page.indexOf('data-testid="chrome-link-history-place"') < 0 || page.indexOf('data-testid="chrome-link-history-place"') < page.indexOf('data-testid="chrome-link-disconnect"')).toBe(true)
  })
  test('several profiles: one row each, the line on connecting another (each profile once, the store link)', () => {
    const html = view({ links: [link(), link({ id: 'l2', label: '업무 메일', online: false })] })
    expect(html.match(/data-testid="chrome-link-row"/g)?.length).toBe(2)
    expect(html).toContain('업무 메일')
    expect(html).toContain('data-testid="chrome-link-another"')
    expect(html).toContain(translate('en', 'settings.chrome.oneEach'))
    expect(html).toContain('data-testid="chrome-link-store"')
    // closed rows: each profile's setting in words, no control; the choice and the sites are under the opened row
    expect(html.match(/data-testid="chrome-link-summary"/g)?.length).toBe(2)
    expect(html).not.toContain('data-testid="chrome-link-mode"')
    expect(html).not.toContain('<select')
    expect(html).not.toContain('data-testid="chrome-link-site-input"')
    expect(html).not.toContain('data-testid="chrome-link-site-open"')
    expect(view({ links: [link(), link({ id: 'l2', label: '업무 메일', online: false })] }, false, undefined, ['l2'])).toContain('data-testid="chrome-link-site-input"')
  })
  test('the explanations once above the rows, not per profile (owner 12-09: ten profiles on one screen)', () => {
    const links = [link({ history: true }), link({ id: 'l2', label: 'Home', history: false }), link({ id: 'l3', label: 'Lab', history: true })]
    const html = view({ links })
    expect(html).toContain('data-testid="chrome-links-title"')
    expect(html.split(inMarkup(translate('en', 'settings.chrome.connectedDesc'))).length - 1).toBe(1)
    // the list: no history switch (owner: not important enough for every row); it is a labeled row on the profile's page,
    // with its line, above Disconnect
    expect(html).not.toContain('data-testid="chrome-link-history"')
    const open = view({ links }, false, undefined, ['l2'])
    expect(open.match(/data-testid="chrome-link-history"/g)?.length).toBe(1)
    expect(open).toContain(`<label for="chrome-history-l2" class="text-sm font-medium text-ink">${translate('en', 'settings.chrome.history')}</label>`)
    expect(open).toMatch(new RegExp(`<p id="chrome-history-l2-desc"[^>]*>${inMarkup(translate('en', 'settings.chrome.historyDesc')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</p>`))
    expect(open.indexOf('data-testid="chrome-link-history"')).toBeLessThan(open.indexOf('data-testid="chrome-link-disconnect"'))
    // an older server (no `history`): no row
    expect(view({ links: [link()] }, false, undefined, ['l1'])).not.toContain('data-testid="chrome-link-history"')
    // the choice and its line only on the profile's page, in order: Rename, the choice, the sites, history, Disconnect
    expect(html).not.toContain('data-testid="chrome-link-detail"')
    expect(html).not.toContain(inMarkup(translate('en', 'settings.chrome.askEachOn')))
    expect(open).toMatch(/<p id="chrome-mode-l2-desc" class="[^"]*text-muted[^"]*">/)
    const at = (id: string) => open.indexOf(`data-testid="${id}"`)
    expect(at('chrome-link-rename')).toBeLessThan(at('chrome-link-mode'))
    expect(at('chrome-link-mode')).toBeLessThan(at('chrome-link-sites'))
    expect(at('chrome-link-sites')).toBeLessThan(at('chrome-link-history'))
    expect(at('chrome-link-history')).toBeLessThan(at('chrome-link-disconnect'))
  })
  test('the name: the profile part of "Work (ann@x.com)", the account apart and muted once; any other label as it is', () => {
    expect(linkName({ label: 'Work (ann@x.com)', email: 'ann@x.com' })).toBe('Work')
    expect(linkName({ label: 'lab.example.edu (mina@lab.example.edu)', email: 'mina@lab.example.edu' })).toBe('lab.example.edu')
    expect(linkName({ label: 'Work', email: 'ann@x.com' })).toBe('Work')
    expect(linkName({ label: 'ann@x.com', email: 'ann@x.com' })).toBe('ann@x.com')
    expect(linkName({ label: 'Lab (old)', email: null })).toBe('Lab (old)')
    const html = view({ links: [link({ label: 'Personal (mina@example.com)', email: 'mina@example.com', browser: 'Chrome on Mac' })] })
    expect(html).toMatch(/data-testid="chrome-link-label">Personal</)
    expect(html).toContain('data-testid="chrome-link-account">mina@example.com · Chrome on Mac<')
    // the account is the name: it shows once
    expect(view({ links: [link({ label: 'ann@x.com', email: 'ann@x.com', browser: 'Chrome on Mac' })] })).toContain('data-testid="chrome-link-account">Chrome on Mac<')
  })
  test('the row says its setting in words (owner 12-09: no control in the list): every mode, counts, blocked, not connected', () => {
    const summary = (o: Partial<ChromeLink>, every = false) => /data-testid="chrome-link-summary">([^<]*)</.exec(view({ links: [link(o)], ...(every ? { allProfiles: { on: true, offered: true } } : {}) }))?.[1]
    expect(summary({})).toBe('Ask for each site')
    expect(summary({ sites: ['a.com', 'b.com'] })).toBe('Ask for each site · 2 allowed')
    expect(summary({ allSites: true, allSitesOffered: true })).toBe('Allow all sites')
    expect(summary({ allSitesOffered: true }, true)).toBe('Allow all sites (all profiles)')
    expect(summary({ onlyListed: true, sites: ['a.com'] })).toBe('Only listed sites · 1 site')
    expect(summary({ onlyListed: true, sites: ['a.com', 'b.com'] })).toBe('Only listed sites · 2 sites')
    expect(summary({ onlyListed: true })).toBe('No listed sites · all blocked')
    expect(view({ links: [link({ onlyListed: true })] })).toMatch(/class="[^"]*text-warn[^"]*" data-testid="chrome-link-summary"/)
    expect(view({ links: [link({ onlyListed: true, sites: ['a.com'] })] })).not.toMatch(/text-warn[^"]*" data-testid="chrome-link-summary"/)
    expect(summary({ online: false, available: false, sites: ['a.com'] })).toBe('Not connected')
    // Korean, the owner's words
    expect(translate('ko', 'settings.chrome.onlyNone')).toBe('정한 사이트 없음 · 모두 막혀요')
    expect(`${translate('ko', 'settings.chrome.modeListed')} · ${translate('ko', 'settings.chrome.onlyCount', { n: 1 })}`).toBe('정한 사이트만 · 1개')
    expect(`${translate('ko', 'settings.chrome.askEach')} · ${translate('ko', 'settings.chrome.allowedCount', { n: 2 })}`).toBe('사이트마다 묻기 · 2개 허용')
    expect(translate('es', 'settings.chrome.onlyCount', { n: 1 })).toBe('1 sitio')
    expect(translate('es', 'settings.chrome.onlyCount', { n: 3 })).toBe('3 sitios')
    // the whole row is the one button: a real button, one "›", nothing else to press in it
    const html = view({ links: [link({ label: 'Work (ann@x.com)', email: 'ann@x.com', browser: 'Chrome on Mac' })] })
    expect(html).toMatch(/<li class="text-sm" data-testid="chrome-link-row"><button type="button" id="chrome-row-l1"/)
    expect(html.match(/lucide-chevron-right/g)?.length).toBe(1)
    expect(html.match(/<button/g)?.length).toBe(1)
    expect(html).toContain('data-testid="chrome-link-account">ann@x.com · Chrome on Mac<')
  })
  test('list → detail: a row opens its profile\'s page in place of the list, the focus on its name; back returns to the list and that row', async () => {
    installDom()
    const m = await mount(<ChromeLinkView data={{ links: [link({ onlyListed: true }), link({ id: 'l2', label: 'Home' })] }} inApp={false} host="acme.trina.app" onDisconnect={noop} onPatch={async () => true} />)
    try {
      const root = m.container as unknown as FakeElement
      const count = (id: string) => root.querySelectorAll(`[data-testid="${id}"]`).length
      expect(count('chrome-link-detail')).toBe(0)
      await m.click(root.querySelectorAll('[data-testid="chrome-link-open"]')[1]!)
      expect(count('chrome-link-detail')).toBe(1)
      expect(count('chrome-link-row')).toBe(0)
      expect(m.get('chrome-link-label').textContent).toBe('Home')
      expect((root.ownerDocument as unknown as { activeElement: FakeElement }).activeElement).toBe(m.get('chrome-link-label'))
      await m.click('chrome-link-back')
      expect(count('chrome-link-detail')).toBe(0)
      expect(count('chrome-link-row')).toBe(2)
      expect((root.ownerDocument as unknown as { activeElement: FakeElement }).activeElement?.id).toBe('chrome-row-l2')
    } finally {
      await m.unmount()
      removeDom()
    }
  })
  test('"Only listed sites": removable chips, the field to add one, the hint, the line when none', () => {
    const html = view({ links: [link({ sites: ['mail.google.com', 'naver.com'], onlyListed: true })] }, false, undefined, ['l1'])
    expect(html.match(/data-testid="chrome-link-site"/g)?.length).toBe(2)
    expect(html.match(/data-testid="chrome-link-site-remove"/g)?.length).toBe(2)
    expect(html).toContain('data-testid="chrome-link-site-input"')
    expect(/<option value="listed" selected=""/.test(html)).toBe(true)
    expect(html).toContain(translate('en', 'settings.chrome.onlyListedHint'))
    const none = view({ links: [link({ onlyListed: true })] }, false, undefined, ['l1'])
    expect(none).toContain(translate('en', 'settings.chrome.sitesNoneOnly'))
  })
  test('one choice per profile: ask (default), all sites (no list), only listed; the team off hides "all" with one line', () => {
    const ask = view({ links: [link({ sites: ['naver.com'] })] }, false, undefined, ['l1'])
    expect(/<option value="ask" selected=""/.test(ask)).toBe(true)
    expect(ask).toContain(translate('en', 'settings.chrome.askEachOn'))
    expect(ask).toContain('data-testid="chrome-link-site"')
    // the old three controls are gone
    expect(ask).not.toContain('data-testid="chrome-link-ask"')
    expect(ask).not.toContain('data-testid="chrome-link-only"')
    expect(ask).not.toContain('data-testid="chrome-link-sites-toggle"')
    const all = view({ links: [link({ allSites: true, allSitesOffered: true, sites: ['naver.com'] })] }, false, undefined, ['l1'])
    expect(/<option value="all" selected=""/.test(all)).toBe(true)
    expect(all).toContain(inMarkup(translate('en', 'settings.chrome.askEachOff')))
    expect(all).not.toContain('data-testid="chrome-link-sites"')
    const off = view({ links: [link({ allSitesOffered: false })] }, false, undefined, ['l1'])
    expect(off).not.toContain('<option value="all"')
    expect(view({ links: [link({ allSitesOffered: false })] })).toContain('data-testid="chrome-link-all-off"')
    expect(view({ links: [link()] })).not.toContain('data-testid="chrome-link-all-off"')
  })
  test('"Don\'t ask for sites in any profile": one switch above the profiles; on, each profile is all sites or only listed (no "ask"), and "all" only lifts the limit', () => {
    const off = view({ links: [link()], allProfiles: { on: false, offered: true } })
    expect(off).toContain('data-testid="chrome-all-profiles-switch"')
    expect(off).toContain(inMarkup(translate('en', 'settings.chrome.allProfilesOff')))
    expect(/<option value="ask" selected=""/.test(view({ links: [link()], allProfiles: { on: false, offered: true } }, false, undefined, ['l1']))).toBe(true)
    // review of #1531: sites alone (a profile's history off took the rest): the switch reads off, the profiles still
    // follow every site, and one short line says what pressing it adds
    const sitesOnly = view({ links: [link({ allSitesOffered: true })], allProfiles: { on: false, sites: true, offered: true } })
    expect(sitesOnly).toContain(inMarkup(translate('en', 'settings.chrome.sitesOnlyNote')))
    expect(sitesOnly).not.toContain(inMarkup(translate('en', 'settings.chrome.everyOnNote')))
    expect(sitesOnly).toMatch(/<input id="chrome-all-profiles"[^>]*>/)
    expect(/<input id="chrome-all-profiles"[^>]*checked=""/.test(sitesOnly)).toBe(false)
    // ...and a "Turn off" in that line withdraws all sites without granting the rest first
    expect(sitesOnly).toMatch(new RegExp(`data-testid="chrome-all-profiles-sites-off"[^>]*>${inMarkup(translate('en', 'settings.chrome.sitesOnlyOff'))}<`))
    expect(view({ links: [link({ allSitesOffered: true })], allProfiles: { on: true, sites: true, offered: true } })).not.toContain('chrome-all-profiles-sites-off')
    const both = { links: [link({ allSitesOffered: true }), link({ id: 'l2', onlyListed: true, allSitesOffered: true, sites: ['a.com'] })], allProfiles: { on: true, offered: true } }
    const list = view(both)
    const on = view(both, false, undefined, ['l1'])
    const on2 = view(both, false, undefined, ['l2'])
    expect(list).toContain(inMarkup(translate('en', 'settings.chrome.allProfilesOn').split('"')[0]!))
    expect(on).not.toContain('<option value="ask"')
    expect(on.match(/<option value="all" selected=""/g)?.length).toBe(1)
    expect(on2.match(/<option value="listed" selected=""/g)?.length).toBe(1)
    expect(on).toContain(inMarkup(translate('en', 'settings.chrome.allByEvery')))
    // "all" says it is the setting for every profile (a profile still narrows to its list), with its note above: the row's
    // words in the list and the option on its page
    expect(list).toContain('data-testid="chrome-link-summary">Allow all sites (all profiles)<')
    expect(on).toMatch(/<option value="all" selected="">Allow all sites \(all profiles\)</)
    expect(list).toContain('data-testid="chrome-link-summary">Only listed sites · 1 site<')
    expect(list).toContain('data-testid="chrome-all-profiles-note"')
    expect(off).not.toContain('data-testid="chrome-all-profiles-note"')
    expect(siteModeOf({ onlyListed: false, allSites: false, allSitesOffered: true }, true)).toBe('all')
    expect(siteModeOf({ onlyListed: true, allSites: false, allSitesOffered: true }, true)).toBe('listed')
    expect(siteModePatch('all', true)).toEqual({ onlyListed: false })
    // the team does not allow it: no switch while off; while on, it stays so it can be turned off
    expect(view({ links: [link()], allProfiles: { on: false, offered: false } })).not.toContain('chrome-all-profiles-switch')
    const teamOff = view({ links: [link()], allProfiles: { on: true, offered: false } })
    expect(teamOff).toContain('chrome-all-profiles-switch')
    expect(teamOff).toContain('data-testid="chrome-all-profiles-off"')
    // no link yet, or an older server: no switch
    expect(view({ links: [], allProfiles: { on: false, offered: true } })).not.toContain('chrome-all-profiles-switch')
    expect(view({ links: [link()] })).not.toContain('chrome-all-profiles-switch')
  })
  test('the mode maps to one PATCH the server keeps apart', () => {
    expect(siteModePatch('ask')).toEqual({ allSites: false, onlyListed: false })
    expect(siteModePatch('all')).toEqual({ allSites: true })
    expect(siteModePatch('listed')).toEqual({ onlyListed: true })
    expect(siteModeOf({ onlyListed: false, allSites: true, allSitesOffered: false })).toBe('ask')
  })
  test('the account shows once: not again next to a name that holds it', () => {
    const html = view({ links: [link({ label: 'Work (ann@x.com)', email: 'ann@x.com' })] })
    expect(html).not.toContain('data-testid="chrome-link-account">· ann@x.com')
  })
  test('a typed site as the server keeps it', () => {
    expect(siteOf('https://www.Naver.com/news?x=1')).toBe('www.naver.com')
    expect(siteOf(' mail.google.com/mail ')).toBe('mail.google.com')
    expect(siteOf('example.com:8080')).toBe('example.com')
    expect(siteOf('localhost')).toBeNull()
    expect(siteOf('not a site')).toBeNull()
    expect(siteOf('')).toBeNull()
  })
  // two states for people (docs/decisions/20261207-browser-two-states.md): Connected or Not connected; whether the
  // profile's window is open is never shown
  test('online: "Connected", no hint line', () => {
    const html = view({ links: [link({ available: true })] })
    expect(html).toContain('>Connected<')
    expect(html).not.toContain('chrome-link-unreachable')
  })
  test('closed, but its computer\'s desktop app opens it by itself (the server\'s `available`): "Connected", no hint, no "Closed"', () => {
    const html = view({ links: [link({ online: false, available: true, lastSeenAt: '2026-11-28T09:00:00.000Z' })] })
    expect(html).toContain('>Connected<')
    expect(html).not.toContain('chrome-link-unreachable')
    expect(html).not.toContain('last used')
    expect(html).not.toMatch(/Closed|closed/)
    // the same in Korean: 연결됨
    expect(translate('ko', 'settings.chrome.online')).toBe('연결됨')
  })
  test('not connected: "Not connected · last used", and the one thing to do by why (app not open, app too old, computer unknown); no button outside the app', () => {
    // the list says "Not connected"; the profile's page says when it was last used and what to do
    const at = (why: ChromeLink['notConnected']) => view({ links: [link({ online: false, available: false, notConnected: why, lastSeenAt: '2026-11-28T09:00:00.000Z' })] }, false, undefined, ['l1'])
    expect(view({ links: [link({ online: false, available: false, notConnected: 'no_app', lastSeenAt: '2026-11-28T09:00:00.000Z' })] })).toContain('data-testid="chrome-link-summary">Not connected<')
    const noApp = at('no_app')
    expect(noApp).toContain('Not connected · last used 3 hours ago')
    expect(noApp).toContain(inMarkup(translate('en', 'settings.chrome.appClosedHint', { product: 'Trina AX' })))
    expect(noApp).not.toContain('data-testid="chrome-link-reopen"')
    const old = at('old_app')
    expect(old).toContain('Not connected · last used 3 hours ago')
    expect(old).toContain(inMarkup(translate('en', 'settings.chrome.appOldHint', { product: 'Trina AX' })))
    const unknown = at('unknown')
    expect(unknown).toContain(inMarkup(translate('en', 'settings.chrome.notReachableHint', { product: 'Trina AX' })))
    // never used: no time
    expect(view({ links: [link({ online: false, available: false, notConnected: 'no_app' })] })).toContain('>Not connected<')
    // Korean
    expect(translate('ko', 'settings.chrome.notConnectedSince', { when: '3시간 전' })).toBe('연결 안 됨 · 마지막 사용 3시간 전')
    // an older server (no `available`): online is what counts
    expect(view({ links: [link({ online: false })] })).toContain('>Not connected<')
  })
  test('inside the app, this computer\'s profile: its extension gone is Not connected with Add again (whatever the server says); with the extension in it follows the server (Connected, or Not connected with Open)', () => {
    const key = 'c'.repeat(32) + ':chrome/Default'
    const l = link({ online: false, lastSeenAt: '2026-11-28T09:00:00.000Z', label: 'Your Chrome', appProfile: key })
    const p = (installed: boolean): DesktopBrowserProfile => ({ browser: 'chrome', dir: 'Default', name: 'Your Chrome', installed, key })
    const now = Date.parse('2026-11-28T12:00:00.000Z')
    const at = (installed: boolean, o: Partial<ChromeLink>) => renderToStaticMarkup(<ChromeLinkView data={{ links: [{ ...l, ...o }] }} inApp host="acme.trina.app" now={now} onDisconnect={noop} onPatch={async () => true} profiles={[p(installed)]} onConnectProfile={noop} onConnectAll={noop} openIds={['l1']} />)
    const gone = at(false, { available: true })
    expect(gone).toContain('data-testid="chrome-link-reopen"')
    expect(gone).toContain(translate('en', 'settings.chrome.addAgain'))
    expect(gone).toContain('is no longer in this browser profile')
    expect(gone).toContain('Not connected · last used 3 hours ago')
    expect(gone).not.toContain('data-testid="chrome-profile-row"')
    // extension in, window closed, this app opens it: Connected, no hint, no Open
    const opens = at(true, { available: true })
    expect(opens).toContain('>Connected<')
    expect(opens).not.toContain('chrome-link-unreachable')
    expect(opens).not.toContain('data-testid="chrome-link-reopen"')
    // this app is too old to open it: Not connected, update the app, and the Open button as before
    const old = at(true, { available: false, notConnected: 'old_app' })
    expect(old).toContain('Not connected · last used 3 hours ago')
    expect(old).toContain(inMarkup(translate('en', 'settings.chrome.appOldHint', { product: 'Trina AX' })))
    expect(old).toContain(translate('en', 'settings.chrome.openProfile'))
    // the app opened it for the AI and its extension did not connect (docs/decisions/20261224-browser-opened-not-connected.md):
    // Not connected, never Connected, with how to connect it again and Open, which pairs it again
    const stuck = at(true, { available: false, notConnected: 'no_connect' })
    expect(stuck).not.toContain('>Connected<')
    expect(stuck).toContain('Not connected · last used 3 hours ago')
    expect(stuck).toContain(inMarkup(translate('en', 'settings.chrome.didNotConnectHint', { product: 'Trina AX' })))
    expect(stuck).toContain('data-testid="chrome-link-reopen"')
    // a link made from the icon, matched only by its name (maybe another computer's): the general line, no button
    const byName = renderToStaticMarkup(<ChromeLinkView data={{ links: [{ ...l, appProfile: null, available: false, notConnected: 'unknown' }] }} inApp host="acme.trina.app" onDisconnect={noop} onPatch={async () => true} profiles={[p(false)]} onConnectProfile={noop} onConnectAll={noop} openIds={['l1']} />)
    expect(byName).not.toContain('data-testid="chrome-link-reopen"')
    expect(byName).toContain('or add Trina AX in Chrome again')
  })
  test('the open/closed words are gone in every language', () => {
    for (const lang of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) {
      expect(translate(lang, 'settings.chrome.notConnected')).not.toBe('settings.chrome.notConnected')
      expect(translate(lang, 'settings.chrome.appClosedHint', { product: 'Trina AX' })).toContain('Trina AX')
      expect(translate(lang, 'settings.chrome.appOldHint', { product: 'Trina AX' })).toContain('Trina AX')
      expect(translate(lang, 'settings.chrome.didNotConnectHint', { product: 'Trina AX' })).toContain('Trina AX')
    }
    expect(translate('ko', 'settings.chrome.notConnected')).toBe('연결 안 됨')
  })
  test('the desktop app with a linked Chrome: no switch, one line that the AI uses both; not in a browser, not without a link', () => {
    const app = view({ links: [link()] }, true)
    expect(app).not.toContain('chrome-target')
    expect(app).toContain('data-testid="chrome-uses-both"')
    expect(app).toContain(translate('en', 'settings.chrome.usesBoth').split(' To choose')[0]!)
    expect(view({ links: [link()] }, false)).not.toContain('chrome-uses-both')
    expect(view({ links: [] }, true)).not.toContain('chrome-uses-both')
  })

  describe('with the server', () => {
    const realFetch = globalThis.fetch
    const realLocation = (globalThis as { location?: unknown }).location
    const before = useLocaleStore.getState().locale
    let links: ChromeLink[] = []
    const calls: string[] = []
    const patches: unknown[] = []
    beforeAll(() => {
      installDom()
      ;(globalThis as { location?: unknown }).location = { host: 'acme.trina.app', origin: 'https://acme.trina.app', pathname: '/settings/browser', search: '', hash: '' }
      useLocaleStore.setState({ locale: 'en' })
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
        calls.push(key)
        if (key === 'GET /api/chrome/links') return json({ links })
        if (key === 'DELETE /api/chrome/links/l1') { links = []; return json(null, 204) }
        if (key === 'PATCH /api/chrome/links/l1') {
          const b = JSON.parse(String(init?.body)) as { label?: string; addSite?: string }
          patches.push(b)
          links = links.map((l) => ({ ...l, ...(b.label ? { label: b.label } : {}), ...(b.addSite ? { sites: [...l.sites, b.addSite] } : {}) }))
          return json(links[0])
        }
        return json({ error: { code: 'internal', message: `no route ${key}` } }, 500)
      }) as unknown as typeof fetch
    })
    afterAll(() => {
      globalThis.fetch = realFetch
      ;(globalThis as { location?: unknown }).location = realLocation
      removeDom()
      useLocaleStore.setState({ locale: before })
    })
    test('Connect all (desktop app): a profile without the extension gets its store page; once added it links itself (its extension asks the app) and the row reads connected with no second Connect (owner report 12-05)', async () => {
      links = []
      const profiles: DesktopBrowserProfile[] = [
        { browser: 'chrome', dir: 'Default', name: 'Work', email: 'mina@work.example', installed: true },
        { browser: 'chrome', dir: 'Profile 1', name: 'Home', installed: false },
      ]
      const opened: string[] = []
      ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, chromeProfiles: {
        list: async () => profiles.map((p) => ({ ...p })),
        connect: async (p: { dir: string }) => { opened.push(p.dir); return profiles.find((x) => x.dir === p.dir)!.installed ? 'pair' : 'store' },
        onPairRequest: () => noop, onLinked: () => noop,
      } }
      const m = await mount(<ChromeLinkSettings />)
      try {
        await m.until(() => m.find('chrome-profiles-all'), 'Connect all')
        await m.click('chrome-profiles-all')
        await m.until(() => opened.length === 2 && m.container.textContent?.includes(translate('en', 'settings.chrome.waitingExtension', { browser: 'Chrome' })), 'the store page opened and the row waiting', 8000)
        expect(opened).toEqual(['Default', 'Profile 1'])
        // the person presses Add to Chrome there: the extension asks the app, which links it in the background; the
        // app's list then names the profile's link, and the page reads it with no Connect of its own
        profiles[1]!.installed = true
        profiles[1]!.linkId = 'home-link'
        links = [link({ id: 'home-link', label: 'Home', appProfile: null })]
        await m.until(() => !m.container.textContent?.includes(translate('en', 'settings.chrome.waitingExtension', { browser: 'Chrome' })) && m.container.textContent?.includes('Home') && m.find('chrome-link-row'), 'the row connected', 8000)
        await new Promise((r) => setTimeout(r, 3500))
        expect(opened).toEqual(['Default', 'Profile 1'])
      } finally {
        await m.unmount()
        delete (globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL]
      }
    }, 30_000)
    test('Disconnect: DELETE, then the list again shows how to connect (no question first)', async () => {
      links = [link()]
      const m = await mount(<ChromeLinkSettings />)
      try {
        await m.until(() => m.find('chrome-link-row'), 'the linked row')
        await m.click('chrome-link-open')
        await m.until(() => m.find('chrome-link-disconnect'), 'Disconnect under More')
        await m.click('chrome-link-disconnect')
        await m.until(() => m.find('chrome-link-how'), 'how to connect')
        expect(calls).toContain('DELETE /api/chrome/links/l1')
      } finally {
        await m.unmount()
      }
    })
    test('add a site: typed as an address, kept as its name (one PATCH), the chip shows the answer', async () => {
      links = [link()]
      const m = await mount(<ChromeLinkSettings />)
      try {
        await m.until(() => m.find('chrome-link-row'), 'the linked row')
        await m.click('chrome-link-open')
        await m.until(() => m.find('chrome-link-site-open'), 'Add site under More')
        await m.click('chrome-link-site-open')
        await m.type('chrome-link-site-input', 'https://Mail.Google.com/mail')
        await m.click('chrome-link-site-add')
        await m.until(() => m.find('chrome-link-site'), 'the added site')
        expect(m.get('chrome-link-site').textContent).toContain('mail.google.com')
        expect(patches).toContainEqual({ addSite: 'mail.google.com' })
      } finally {
        await m.unmount()
      }
    })
  })
})

describe('/connect-chrome', () => {
  test('the challenge must be the extension\'s (43 base64url characters)', () => {
    expect(readChallenge(`?challenge=${CHALLENGE}`)).toBe(CHALLENGE)
    expect(readChallenge('')).toBeNull()
    expect(readChallenge('?challenge=short')).toBeNull()
    expect(readChallenge(`?challenge=${'A'.repeat(42)}=`)).toBeNull()
    expect(chromeDoneHref('c'.repeat(43))).toBe(`${CHROME_CONNECT_DONE_PATH}#code=${'c'.repeat(43)}`)
  })

  const realFetch = globalThis.fetch
  const realLocation = (globalThis as { location?: unknown }).location
  const status = useSession.getState().status
  const before = useLocaleStore.getState().locale
  const replaced: string[] = []
  const posted: unknown[] = []
  beforeAll(() => {
    installDom()
    ;(globalThis as { location?: unknown }).location = { host: 'acme.trina.app', origin: 'https://acme.trina.app', pathname: '/connect-chrome', search: '', hash: '', replace: (u: string) => void replaced.push(u) }
    useLocaleStore.setState({ locale: 'en' })
    useSession.setState({ status: { kind: 'signed-in', me: me() } } as never)
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
      if (key === 'POST /api/chrome/pair') { posted.push(JSON.parse(String(init?.body))); return json({ code: 'c'.repeat(43), expiresAt: '2026-11-28T12:05:00.000Z' }) }
      return json({ error: { code: 'internal', message: `no route ${key}` } }, 500)
    }) as unknown as typeof fetch
  })
  afterEach(() => { replaced.length = 0; posted.length = 0 })
  afterAll(() => {
    globalThis.fetch = realFetch
    ;(globalThis as { location?: unknown }).location = realLocation
    removeDom()
    useSession.setState({ status })
    useLocaleStore.setState({ locale: before })
  })

  test('the team and the account in large type; Connect makes the code for the challenge and moves to the done page with it after #', async () => {
    const m = await mount(<MemoryRouter initialEntries={[`/connect-chrome?challenge=${CHALLENGE}`]}><ConnectChrome /></MemoryRouter>)
    try {
      expect(m.get('connect-chrome-host').textContent).toBe('acme.trina.app')
      expect(m.get('connect-chrome-account').textContent).toContain('Mina Kim')
      expect(m.get('connect-chrome-account').textContent).toContain('@mina')
      await m.click('connect-chrome-connect')
      await m.until(() => replaced.length > 0, 'the move to the done page')
      // with this browser profile's own tag (kept in its storage for the team: a relink from the icon renews its link)
      const tag = (posted[0] as { profileTag?: string }).profileTag
      expect(posted).toEqual([{ challenge: CHALLENGE, ...(tag ? { profileTag: tag } : {}) }])
      if (tag) expect(tag).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(replaced).toEqual([`${CHROME_CONNECT_DONE_PATH}#code=${'c'.repeat(43)}`])
    } finally {
      await m.unmount()
    }
  })
  test('Cancel moves the tab to the done page with #cancelled and no code (the extension ends its wait; QA run 2), nothing sent', async () => {
    expect(chromeCancelHref()).toBe(`${CHROME_CONNECT_DONE_PATH}#cancelled`)
    const m = await mount(<MemoryRouter initialEntries={[`/connect-chrome?challenge=${CHALLENGE}`]}><ConnectChrome /></MemoryRouter>)
    try {
      await m.click('connect-chrome-cancel')
      await m.until(() => replaced.length > 0, 'the move to the done page')
      expect(replaced).toEqual([`${CHROME_CONNECT_DONE_PATH}#cancelled`])
      expect(posted).toEqual([])
    } finally {
      await m.unmount()
    }
  })
  test('the done page after Cancel says nothing was connected; with a code it says Connected', async () => {
    const loc = globalThis.location as unknown as { hash: string }
    loc.hash = '#cancelled'
    const a = await mount(<MemoryRouter initialEntries={['/connect-chrome/done']}><ConnectChromeDone /></MemoryRouter>)
    try {
      expect(a.find('connect-chrome-cancelled')).not.toBeNull()
      expect(a.find('connect-chrome-done')).toBeNull()
      expect(document.body.textContent).toContain('Not connected')
    } finally {
      await a.unmount()
      loc.hash = ''
    }
    const b = await mount(<MemoryRouter initialEntries={['/connect-chrome/done']}><ConnectChromeDone /></MemoryRouter>)
    try {
      expect(b.find('connect-chrome-done')).not.toBeNull()
      expect(document.body.textContent).toContain('Connected')
    } finally {
      await b.unmount()
    }
  })
  test('no challenge (opened by hand, or the link an MCP app gave): the two steps, the store link, no buttons, nothing sent', async () => {
    const m = await mount(<MemoryRouter initialEntries={['/connect-chrome']}><ConnectChrome /></MemoryRouter>)
    try {
      expect(m.find('connect-chrome-missing')).not.toBeNull()
      expect(m.find('connect-chrome-missing')!.textContent).toContain('Connect to ')
      expect(m.find('connect-chrome-store')!.getAttribute('href')).toContain('chromewebstore.google.com')
      expect(m.find('connect-chrome-connect')).toBeNull()
      expect(m.find('connect-chrome-cancel')).toBeNull()
      expect(posted).toEqual([])
    } finally {
      await m.unmount()
    }
  })
})

describe('the site card for Chrome', () => {
  type Site = Extract<TurnRequest, { kind: 'browser_site' }>
  const site = (o: Partial<Site> = {}): Site => ({ kind: 'browser_site', requestId: 'r1', url: 'https://www.naver.com/news', host: 'www.naver.com', chrome: true, site: 'naver.com', ...o })
  const card = (r: Site) => renderToStaticMarkup(<AskCard req={{ request: r }} onAnswer={async () => {}} />)
  const tr = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate(useLocaleStore.getState().locale, k, p)
  test('its own title, "Always allow this site (naver.com)" naming the site it keeps', () => {
    const html = card(site())
    expect(html).toContain(tr('ask.chromeSiteTitle', { host: 'www.naver.com', profile: 'Chrome' }).replace(/'/g, '&#x27;').replace(/"/g, '&quot;'))
    expect(html).toContain('data-testid="site-card-always"')
    expect(html).toContain(tr('ask.chromeAlways', { site: 'naver.com' }))
  })
  test('no site to keep, or the team turned Always off: no Always', () => {
    expect(card(site({ site: undefined }))).not.toContain('data-testid="site-card-always"')
    expect(card(site({ noAlways: true }))).not.toContain('data-testid="site-card-always"')
  })
  test('without chrome: the in-app browser\'s office card as before', () => {
    const html = card(site({ chrome: undefined }))
    expect(html).toContain(tr('ask.siteTitle'))
    expect(html).not.toContain('data-chrome')
  })
  test('"Allow all sites in this profile" only where the server offers it, before the no; its answer is `all`', async () => {
    expect(card(site())).not.toContain('data-testid="site-card-all"')
    const html = card(site({ allSites: true, allProfiles: true, profile: 'Work' }))
    expect(html).toContain(tr('ask.chromeAllSites'))
    // the no stays last
    const buttons = html.match(/<button[^>]*>/g) ?? []
    // four buttons, then "모든 프로필에 적용" as a link under them (docs/decisions/20261130-browser-all-profiles.md)
    expect(buttons.length).toBe(5)
    expect(buttons[2]).toContain('site-card-all')
    expect(buttons[4]).toContain('site-card-all-profiles')
    expect(html).toContain(tr('ask.chromeAllProfiles'))
    installDom()
    const answers: unknown[] = []
    const m = await mount(<AskCard req={{ request: site({ allSites: true, allProfiles: true }) }} onAnswer={async (_id, body) => void answers.push(body)} />)
    try {
      await m.click('site-card-all')
      expect(answers).toEqual([{ kind: 'browser_site', decision: 'all' }])
    } finally {
      await m.unmount()
      removeDom()
    }
    expect(card(site())).not.toContain('site-card-all-profiles')
    // an older server (allSites, no allProfiles): no link, so the answer it would refuse is never sent
    expect(card(site({ allSites: true }))).not.toContain('site-card-all-profiles')
    installDom()
    const every: unknown[] = []
    const m2 = await mount(<AskCard req={{ request: site({ allSites: true, allProfiles: true }) }} onAnswer={async (_id, body) => void every.push(body)} />)
    try {
      await m2.click('site-card-all-profiles')
      expect(every).toEqual([{ kind: 'browser_site', decision: 'all_profiles' }])
    } finally {
      await m2.unmount()
      removeDom()
    }
  })
  test('one question for everything (12-17): three buttons, Always allow answers `everything`, a note says what it covers', async () => {
    const html = card(site({ allSites: true, allProfiles: true, everything: true, profile: 'Work' }))
    const buttons = html.match(/<button[^>]*>/g) ?? []
    expect(buttons.length).toBe(3)
    expect(buttons[1]).toContain('site-card-everything')
    for (const gone of ['site-card-always', 'site-card-all"', 'site-card-all-profiles']) expect(html).not.toContain(gone)
    expect(html).toContain('data-testid="site-card-everything-note"')
    installDom()
    const answers: unknown[] = []
    const m = await mount(<AskCard req={{ request: site({ allSites: true, allProfiles: true, everything: true }) }} onAnswer={async (_id, body) => void answers.push(body)} />)
    try {
      await m.click('site-card-everything')
      expect(answers).toEqual([{ kind: 'browser_site', decision: 'everything' }])
    } finally {
      await m.unmount()
      removeDom()
    }
  })
  test('the answers are the same as the office card\'s', async () => {
    installDom()
    const answers: unknown[] = []
    const m = await mount(<AskCard req={{ request: site() }} onAnswer={async (_id, body) => void answers.push(body)} />)
    try {
      await m.click('site-card-always')
      expect(answers).toEqual([{ kind: 'browser_site', decision: 'always' }])
    } finally {
      await m.unmount()
      removeDom()
    }
  })
})

describe('the server asks this desktop window about the computer\'s profiles (connect_browser_profile)', () => {
  const at = () => Date.now()
  afterEach(() => { delete (globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] })
  test('list and connect go to the app\'s chromeProfiles; once per ask; a stale ask is not run; no bridge: unsupported', async () => {
    const opened: unknown[] = []
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, chromeProfiles: {
      list: async () => [{ browser: 'chrome', dir: 'Default', name: 'Work', email: 'ann@x.example', installed: true }],
      connect: async (p: unknown) => { opened.push(p); return 'pair' },
      onPairRequest: () => noop, onLinked: () => noop,
    } }
    const sent: unknown[] = []
    await answerComputerAsk({ id: 'a1', op: 'list' }, at(), (f) => sent.push(f))
    await answerComputerAsk({ id: 'a2', op: 'connect', browser: 'chrome', dir: 'Default' }, at(), (f) => sent.push(f))
    await answerComputerAsk({ id: 'a2', op: 'connect', browser: 'chrome', dir: 'Default' }, at(), (f) => sent.push(f))
    await answerComputerAsk({ id: 'a3', op: 'connect', browser: 'chrome', dir: 'Default' }, at() - 20 * 60_000, (f) => sent.push(f))
    expect(sent).toEqual([
      { type: 'chrome.computer.answer', answer: { id: 'a1', profiles: [{ browser: 'chrome', dir: 'Default', name: 'Work', email: 'ann@x.example', installed: true }] } },
      { type: 'chrome.computer.answer', answer: { id: 'a2', outcome: 'pair' } },
    ])
    expect(opened).toEqual([{ browser: 'chrome', dir: 'Default' }])
    delete (globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL]
    await answerComputerAsk({ id: 'a4', op: 'connect', browser: 'chrome', dir: 'Default' }, at(), (f) => sent.push(f))
    expect(sent.at(-1)).toEqual({ type: 'chrome.computer.answer', answer: { id: 'a4', outcome: 'unsupported' } })
    // no bridge: a list says nothing (the server then gives the by-hand way), and a replayed connect never runs
    await answerComputerAsk({ id: 'a5', op: 'list' }, at(), (f) => sent.push(f))
    expect(sent.at(-1)).toEqual({ type: 'chrome.computer.answer', answer: { id: 'a5' } })
    const n = sent.length
    await answerComputerAsk({ id: 'a6', op: 'connect', browser: 'chrome', dir: 'Default' }, at(), (f) => sent.push(f), true)
    expect(sent.length).toBe(n)
  })
})

describe('QA run 3: a profile\'s own tag, the app finds the mark, the Connected notice names the browser', () => {
  test('the tag is made once per browser profile and kept; never inside the desktop app; blocked storage: none', () => {
    const m = new Map<string, string>()
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
    const a = browserProfileTag(store, false)
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(browserProfileTag(store, false)).toBe(a)
    expect(m.get(PROFILE_TAG_KEY)).toBe(a!)
    expect(browserProfileTag(store, true)).toBeNull()
    expect(browserProfileTag(null, false)).toBeNull()
    expect(browserProfileTag({ getItem: () => { throw new Error('blocked') }, setItem: () => {} }, false)).toBeNull()
  })
  test('find goes to the app\'s chromeProfiles.find; an older app (no find) says nothing', async () => {
    const key = 'd'.repeat(32) + ':edge/Default'
    ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, chromeProfiles: { list: async () => [], connect: async () => 'pair', find: async (m: string) => (m === 'M'.repeat(43) ? key : null), onPairRequest: () => noop, onLinked: () => noop } }
    const sent: unknown[] = []
    try {
      await answerComputerAsk({ id: 'f1', op: 'find', mark: 'M'.repeat(43) }, Date.now(), (f) => sent.push(f))
      await answerComputerAsk({ id: 'f2', op: 'find', mark: 'N'.repeat(43) }, Date.now(), (f) => sent.push(f))
      ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, chromeProfiles: { list: async () => [], connect: async () => 'pair', onPairRequest: () => noop, onLinked: () => noop } }
      await answerComputerAsk({ id: 'f3', op: 'find', mark: 'M'.repeat(43) }, Date.now(), (f) => sent.push(f))
    } finally { delete (globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] }
    expect(sent).toEqual([
      { type: 'chrome.computer.answer', answer: { id: 'f1', found: key } },
      { type: 'chrome.computer.answer', answer: { id: 'f2', found: null } },
      { type: 'chrome.computer.answer', answer: { id: 'f3' } },
    ])
  })
  test('open (a closed profile the AI needs) goes to the app\'s chromeProfiles.open; an older app says unsupported; a replay never opens', async () => {
    const opened: unknown[] = []
    const sent: unknown[] = []
    try {
      ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, chromeProfiles: { list: async () => [], connect: async () => 'pair', open: async (p: unknown) => { opened.push(p); return 'opened' }, onPairRequest: () => noop, onLinked: () => noop } }
      await answerComputerAsk({ id: 'o1', op: 'open', browser: 'chrome', dir: 'Profile 1', page: true }, Date.now(), (f) => sent.push(f))
      await answerComputerAsk({ id: 'o2', op: 'open', browser: 'chrome', dir: 'Profile 1', page: true }, Date.now(), (f) => sent.push(f), true)
      ;(globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] = { bridgeVersion: 1, chromeProfiles: { list: async () => [], connect: async () => 'pair', onPairRequest: () => noop, onLinked: () => noop } }
      await answerComputerAsk({ id: 'o3', op: 'open', browser: 'edge', dir: 'Default', page: false }, Date.now(), (f) => sent.push(f))
    } finally { delete (globalThis as Record<string, unknown>)[DESKTOP_BRIDGE_GLOBAL] }
    expect(opened).toEqual([{ browser: 'chrome', dir: 'Profile 1', page: true }])
    expect(sent).toEqual([
      { type: 'chrome.computer.answer', answer: { id: 'o1', outcome: 'opened' } },
      { type: 'chrome.computer.answer', answer: { id: 'o3', outcome: 'unsupported' } },
    ])
  })
  test('the Connected notice names the browser unless the name already is it', () => {
    expect(linkedNotice('Your Chrome', 'Edge on Mac')).toEqual({ browser: 'Edge on Mac' })
    expect(linkedNotice('Your Chrome', 'Chrome on Mac')).toEqual({ browser: 'Chrome on Mac' })
    expect(linkedNotice('Chrome on Mac', 'Chrome on Mac')).toEqual({ browser: null })
    expect(linkedNotice('Work', null)).toEqual({ browser: null })
    expect(translate('en', 'settings.chrome.linkedByAppIn', { label: 'Your Chrome', browser: 'Edge on Mac' })).toBe('Connected the profile "Your Chrome" (Edge on Mac).')
  })
})
