// The phone's navigation (below 768 px; docs/DECISIONS.md "Phone tabs: 트리나 · 대화 · 파일 · 나"), rendered and pressed:
// - lib/tabs.ts: which tab an address belongs to, the tab the app opens on (START_TAB, one constant), the page names the
//   top bar shows, the AI's one name;
// - the tab bar: 트리나 · 대화 · 파일 · 나 in that order, the tab on screen marked, one count per kind of thing (unread room
//   messages on 대화, unread notices on 활동), none at 0;
// - the top bar: ⊕ (a new conversation) only on 대화, no bar on 트리나's list, on 파일 or in a chat or a room, ‹ and the
//   page's name below a tab;
// - ‹ goes back in the history when the entry before is the app's own and otherwise replaces this entry with the tab's
//   list, never pushes (the phone's own back would loop between the two);
// - the 나 list starts with the team (for admins 팀원 초대 and 관리자), then 활동 (Activity, with the count); 알림 (the
//   settings) stays in its group.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigationType, type InitialEntry } from 'react-router-dom'
import { PRODUCT } from '@mycel/shared'
import { PRODUCT_NAMED_AFTER_AI, type Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { AiTabIcon, BottomTabs } from '../../src/components/BottomTabs'
import { TRINA_STAR } from '../../src/components/TrinaStar'
import { PhoneTopBar } from '../../src/components/PhoneTopBar'
import SettingsDialog from '../../src/components/settings/SettingsDialog'
import { useBackLink } from '../../src/lib/back'
import { badgeText } from '../../src/lib/rooms'
import { aiName, hidesTabs, landingPath, pageTitleKey, START_TAB, TAB_ROOT, tabOf } from '../../src/lib/tabs'
import { useAiAccess } from '../../src/store/aiAccess'
import { useChats } from '../../src/store/chats'
import { useInbox } from '../../src/store/inbox'
import { useRooms } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { useWelcome } from '../../src/store/welcome'
import { FakeEvent, installDom, mount, removeDom, type FakeElement } from './dom-host'
import { room } from './rooms-fixtures'

const ko = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('ko', k, p)
const me = (role: 'owner' | 'admin' | 'member'): Me =>
  ({
    user: { id: 'mina', username: 'mina', name: '김민아님', title: null, email: null, role, locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
    groups: [], team: { name: 'Acme', defaultLocale: 'ko', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
    server: { version: '0', dev: false, deployment: 'hosted' },
  }) as unknown as Me
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })

const realFetch = globalThis.fetch
const localeBefore = useLocaleStore.getState().locale
const sessionBefore = useSession.getState().status
const roomsBefore = useRooms.getState()
const chatsBefore = { chats: useChats.getState().chats, requests: useChats.getState().requests }
const inboxBefore = useInbox.getState().unread
// the setup row (onboarding/SetupRow.tsx, on top of every list panel) reads these: put them back as they were
const welcomeBefore = (({ loaded, progress }) => ({ loaded, progress }))(useWelcome.getState())
const aiAccessBefore = (({ loaded, usable, action, requested, sending, failed }) => ({ loaded, usable, action, requested, sending, failed }))(useAiAccess.getState())
const historyBefore = Object.getOwnPropertyDescriptor(globalThis, 'history')
let inboxCount = 0
/** the unread rows of 나를 부른 것 (callsUnreadCount): 알림's number */
let callsCount = 0
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  useSession.setState({ status: { kind: 'signed-in', me: me('member') } } as never)
  ;(globalThis as Record<string, unknown>).matchMedia = (q: string) => ({ matches: q === '(max-width: 767.98px)', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    if (key === 'GET /api/notifications') return json({ items: [], nextCursor: null, unreadCount: inboxCount, callsUnreadCount: callsCount })
    if (key === 'GET /api/me/credentials') return json({ allowed: false, items: [] })
    return json({ error: { code: 'not_found', message: key } }, 404)
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  delete (globalThis as Record<string, unknown>).matchMedia
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: sessionBefore })
})
afterEach(() => {
  // reset first: it drops a read still on its way
  useWelcome.getState().reset()
  useWelcome.setState(welcomeBefore)
  useAiAccess.getState().reset()
  useAiAccess.setState(aiAccessBefore)
  useRooms.setState(roomsBefore, true)
  useChats.setState(chatsBefore)
  useInbox.setState({ unread: inboxBefore })
  inboxCount = 0
  callsCount = 0
  if (historyBefore) Object.defineProperty(globalThis, 'history', historyBefore)
  else delete (globalThis as Record<string, unknown>).history
})

/** The markup of a client render (the stores' and the language's current state; a server render reads their first) */
async function rendered(ui: ReactNode): Promise<string> {
  const m = await mount(ui)
  await m.settle(10)
  const html = m.container.innerHTML
  await m.unmount()
  return html
}

/** history.state as React Router's browser history writes it: idx 0 is the document's first entry */
const historyAt = (idx: number) => Object.defineProperty(globalThis, 'history', { configurable: true, writable: true, value: { state: { usr: null, key: 'k', idx } } })

describe('which tab an address belongs to', () => {
  test('the five tabs and their lists', async () => {
    expect(TAB_ROOT).toEqual({ ai: '/', chats: '/rooms', projects: '/projects', files: '/files', activity: '/activity' })
    for (const p of ['/', '/new', '/c/abc', '/scheduled', '/scheduled/s1', '/skills', '/trash', '/connectors/authorize']) expect(tabOf(p)).toBe('ai')
    for (const p of ['/projects', '/projects/p1', '/projects/p1/files']) expect(tabOf(p)).toBe('projects')
    for (const p of ['/rooms', '/rooms/r1']) expect(tabOf(p)).toBe('chats')
    for (const p of ['/files', '/files/view']) expect(tabOf(p)).toBe('files')
    expect(tabOf('/activity')).toBe('activity')
    // 나 is no tab (it opens from the photo); Connectors is a section of Settings (its old /connectors addresses lead there)
    for (const p of ['/settings', '/settings/notifications', '/settings/connectors/gmail', '/connectors', '/connectors/gmail', '/admin', '/admin/members']) expect(tabOf(p)).toBeNull()
    for (const p of ['/welcome', '/skillsx', '/roomsy', '/nothing']) expect(tabOf(p)).toBeNull()
  })

  test('the bar stays away only inside a room or an AI chat', async () => {
    expect(hidesTabs('/rooms/r1')).toBe(true)
    expect(hidesTabs('/c/abc')).toBe(true)
    for (const p of ['/', '/rooms', '/projects', '/files', '/settings', '/skills']) expect(hidesTabs(p)).toBe(false)
  })

  test('the app opens on the 트리나 tab (one constant); a computer lands on Home', async () => {
    expect(START_TAB).toBe('ai')
    expect(landingPath(true)).toBe(TAB_ROOT[START_TAB])
    expect(landingPath(true)).toBe('/')
    expect(landingPath(false)).toBe('/')
  })

  test('pages below a tab are named after their list', async () => {
    expect(pageTitleKey('/skills')).toBe('skills.title')
    expect(pageTitleKey('/projects/p1')).toBe('projects.title')
    expect(pageTitleKey('/scheduled')).toBe('settings.schedules')
    expect(pageTitleKey('/trash')).toBe('trash.title')
    expect(pageTitleKey('/admin/members')).toBe('admin.title')
    expect(pageTitleKey('/')).toBeNull()
    expect(pageTitleKey('/rooms')).toBeNull()
  })

  test('the AI has one name: 트리나 in the Trina edition, the product\'s name in the core', async () => {
    expect(aiName(ko)).toBe(PRODUCT_NAMED_AFTER_AI ? '트리나' : PRODUCT.shortName)
  })
})

describe('the tab bar', () => {
  const bar = (path: string) => rendered(<MemoryRouter initialEntries={[path]}><BottomTabs /></MemoryRouter>)
  const tabs = (html: string) => [...html.matchAll(/data-testid="(tab-[a-z]+)"/g)].map((m) => m[1])
  const current = (html: string) => /<a [^>]*aria-current="page"[^>]*data-testid="(tab-[a-z]+)"/.exec(html)?.[1] ?? null

  test('five tabs in order, each to its list', async () => {
    const html = await bar('/')
    expect(tabs(html)).toEqual(['tab-ai', 'tab-chats', 'tab-projects', 'tab-files', 'tab-activity'])
    for (const [id, to] of [['tab-ai', '/'], ['tab-chats', '/rooms'], ['tab-projects', '/projects'], ['tab-files', '/files'], ['tab-activity', '/activity']]) {
      expect(new RegExp(`<a [^>]*data-testid="${id}"[^>]*>`).exec(html)?.[0]).toContain(`href="${to}"`)
    }
    expect(html).toContain(`>${aiName(ko)}</span></a>`)
    // each label within the tab's width (QA TC-255), on up to two lines, never an ellipsis (ja "アクティビティ" was cut:
    // QA 2026-11-22 F15)
    const labels = [...html.matchAll(/<span class="([^"]*)" data-testid="bottom-tab-label">([^<]*)</g)]
    expect(labels.map((m) => m[2])).toEqual([aiName(ko), ko('tabs.chats'), ko('projects.title'), ko('sidebar.files'), ko('inbox.title')])
    for (const m of labels) expect(m[1]).toContain('line-clamp-2')
    for (const m of labels) expect(m[1]).not.toContain('truncate')
  })

  test('트리나\'s icon: Trina\'s own orange star (the room header\'s ✦) where the product is named after its AI, dimmed off its tab; the sparkle elsewhere', async () => {
    const named = renderToStaticMarkup(<AiTabIcon named active />)
    // the star's path in its own orange gradient (the owner: 'AI 아이콘은 색넣는게 좋지 않을까?'), whole on its tab
    expect(named).toContain(`d="${TRINA_STAR}"`)
    expect(named).toContain('linearGradient')
    expect(named).toContain('data-trina-star="true"')
    expect(named).not.toContain('opacity-55')
    // another tab on show: the same orange star, dimmed, so the bar still marks where you are
    const off = renderToStaticMarkup(<AiTabIcon named />)
    expect(off).toContain('linearGradient')
    expect(off).toContain('opacity-55')
    // drawn 26 px (the star is thin) in the 22 px slot of the other icons
    expect(named).toContain('width="26" height="26"')
    expect(named).toContain('-m-0.5')
    const plain = renderToStaticMarkup(<AiTabIcon named={false} />)
    expect(plain).toContain('lucide-sparkles')
    expect(plain).toContain('width="22"')
    expect(renderToStaticMarkup(<AiTabIcon active />).replace(/trina-star[^"]*/g, 'g')).toBe((PRODUCT_NAMED_AFTER_AI ? named : plain).replace(/trina-star[^"]*/g, 'g'))
    // in the bar: the tab's colour class is on its link, the icon follows it
    const html = await bar('/rooms')
    expect(new RegExp(`data-testid="tab-ai"[^]*?${PRODUCT_NAMED_AFTER_AI ? 'opacity-55[^]*?data-trina-star="true"' : 'lucide-sparkles'}`).test(html)).toBe(true)
  })

  test('the tab on screen is marked', async () => {
    expect(current(await bar('/'))).toBe('tab-ai')
    expect(current(await bar('/skills'))).toBe('tab-ai')
    expect(current(await bar('/rooms'))).toBe('tab-chats')
    expect(current(await bar('/projects'))).toBe('tab-projects')
    expect(current(await bar('/projects/p1'))).toBe('tab-projects')
    expect(current(await bar('/files'))).toBe('tab-files')
    expect(current(await bar('/trash'))).toBe('tab-ai')
    expect(current(await bar('/activity'))).toBe('tab-activity')
    expect(current(await bar('/activity?n=n1'))).toBe('tab-activity')
    // 나 (Settings, Admin) is no tab: opened from outside, none is marked
    expect(current(await bar('/admin'))).toBeNull()
    expect(current(await bar('/settings'))).toBeNull()
    expect(current(await bar('/welcome'))).toBeNull()
  })

  test('not inside a room or an AI chat', async () => {
    expect(await bar('/rooms/r1')).toBe('')
    expect(await bar('/c/abc')).toBe('')
  })

  // the stores' current state needs a client render (a server render reads their first state)
  test('one count per kind: the app icon\'s rooms part on 대화 (muted rooms left out, as the rail), what calls me on 알림', async () => {
    useRooms.setState({ rooms: [room({ kind: 'group', unreadCount: 3 }), room({ unreadCount: 4 }), room({ unreadCount: 2, muted: true }), room({ unreadCount: 120, kind: 'dm' })] })
    inboxCount = 6
    callsCount = 4
    const m = await mount(<MemoryRouter initialEntries={['/']}><BottomTabs /></MemoryRouter>)
    try {
      await m.until(() => m.find('tab-activity-unread'), 'the Inbox count')
      // the group chat's 3 and the DM's 120 messages, as the app icon counts them (the channel's plain messages and the
      // muted room left out): the rail's number (rail/railBadges.ts chatsMark), shown as 99+
      expect(m.get('tab-chats-unread').textContent).toBe(`${badgeText(123)}${ko('rail.unreadRooms', { n: 123 })}`)
      expect(m.get('tab-activity-unread').textContent).toBe(`4${ko('feed.callsUnread', { count: 4 })}`)
      // no count on 트리나 (no AI chat wants me) or 파일
      expect(m.get('tab-ai').textContent).toBe(aiName(ko))
      expect(m.get('tab-files').textContent).toBe(ko('sidebar.files'))
    } finally {
      await m.unmount()
    }
  })

  test('no count at 0', async () => {
    const m = await mount(<MemoryRouter initialEntries={['/']}><BottomTabs /></MemoryRouter>)
    try {
      await m.settle(30)
      expect(m.find('tab-chats-unread')).toBeNull()
      expect(m.find('tab-activity-unread')).toBeNull()
    } finally {
      await m.unmount()
    }
  })
})

/** where the router is now, and how it got there */
let seen: { path: string; type: string; key: string } | null = null
function Where() {
  const l = useLocation()
  seen = { path: l.pathname + l.search, type: useNavigationType(), key: l.key }
  return null
}
const withBar = (entries: InitialEntry[], index = entries.length - 1) => (
  <MemoryRouter initialEntries={entries} initialIndex={index}>
    <PhoneTopBar />
    <Where />
  </MemoryRouter>
)

describe('the top bar', () => {
  const html = (path: string) => rendered(withBar([path]))

  test('a room or an AI chat whose page could not load (offline): the bar with ‹ and the tab bar come back, so it is no dead end (gap QA 2026-12-02)', async () => {
    const room = '/rooms/01a2368a-6d73-73cc-aff5-7e1957f39187'
    for (const p of [room, '/c/01a2368a-6d73-73cc-aff5-7e1957f39187']) {
      // as before while the page draws its own header
      expect(await html(p)).not.toContain('data-testid="topbar-back"')
      expect(await rendered(<MemoryRouter initialEntries={[p]}><BottomTabs /></MemoryRouter>)).not.toContain('data-testid="tab-chats"')
      const failed = await rendered(<MemoryRouter initialEntries={[p]}><PhoneTopBar pageFailed /></MemoryRouter>)
      expect(failed).toContain('data-testid="topbar-back"')
      expect(await rendered(<MemoryRouter initialEntries={[p]}><BottomTabs pageFailed /></MemoryRouter>)).toContain('data-testid="tab-chats"')
    }
  })

  test('트리나 (/), Home: ☰ (the history drawer) and the AI\'s name, no ‹', async () => {
    const h = await html('/')
    expect(h).toContain('data-testid="menu-open"')
    expect(h).not.toContain('data-testid="topbar-back"')
    expect(h).toMatch(new RegExp(`data-testid="topbar-title">${aiName(ko)}<`))
    if (PRODUCT_NAMED_AFTER_AI) expect(h).not.toContain(PRODUCT.displayName)
  })

  test('my photo (나) at the right end of every tab\'s own top bar, never on a page under it', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me('member') } } as never)
    for (const p of ['/', '/rooms', '/projects', '/activity']) {
      const h = await html(p)
      expect(h).toContain('data-testid="me-open"')
      // the last thing in the bar
      expect(h.slice(h.indexOf('data-testid="me-open"')).includes('<button')).toBe(false)
    }
    for (const p of ['/projects/p1', '/skills', '/sent-files']) expect(await html(p)).not.toContain('data-testid="me-open"')
  })

  test('대화: its name and ⊕ a new conversation', async () => {
    const h = await html('/rooms')
    expect(h).toContain('data-testid="topbar-new-dm"')
    expect(h).toMatch(new RegExp(`data-testid="topbar-title">${ko('tabs.chats')}<`))
  })

  test('the team folder, a room and an AI chat: no bar (their own header is the bar)', async () => {
    for (const p of ['/files', '/files/view', '/rooms/r1', '/c/abc']) expect(await html(p)).toBe('')
  })

  test('프로젝트 (/projects), its tab\'s list: no ‹, its name', async () => {
    const h = await html('/projects')
    expect(h).not.toContain('data-testid="topbar-back"')
    expect(h).toMatch(new RegExp(`aria-hidden="true"[^>]*data-testid="topbar-title">${ko('projects.title')}<`))
  })

  test('a page below a tab: ‹ named after where it goes (its parent, lib/screens.ts), and its name, for the eye only (the page has its heading)', async () => {
    for (const [p, key, up] of [['/skills', 'skills.title', aiName(ko)], ['/projects/p1', 'projects.title', ko('projects.title')], ['/scheduled/s1', 'settings.schedules', ko('settings.schedules')], ['/trash', 'trash.title', aiName(ko)]] as const) {
      const h = await html(p)
      expect(h).toContain('data-testid="topbar-back"')
      expect(h).toContain(`aria-label="${ko('tabs.backTo', { page: up })}"`)
      expect(h).toContain(`data-testid="topbar-back-label">${up}<`)
      expect(h).toMatch(new RegExp(`aria-hidden="true"[^>]*data-testid="topbar-title">${ko(key)}<`))
    }
  })

  test('관리자: no bar here (Admin draws the same bar itself, with "‹ Admin" over its pages)', async () => {
    for (const p of ['/admin', '/admin/members']) expect(await html(p)).toBe('')
  })

  test('a project\'s new chat (/?project=) has ‹ back to the project, not ☰', async () => {
    const h = await html('/?project=p1')
    expect(h).toContain('topbar-back')
    expect(h).not.toContain('menu-open')
  })

  test('the buttons are 44 px', async () => {
    for (const p of ['/', '/?project=p1', '/rooms', '/skills']) {
      // ‹ with its label: 44 px tall and at least as wide
      for (const m of (await html(p)).matchAll(/<button [^>]*class="([^"]*)"/g)) expect(m[1]).toMatch(/size-11|h-11 [^"]*min-w-11/)
    }
  })
})

describe('‹ never pushes', () => {
  test('with the app\'s own entry before it: back in the history (the tab bar and the phone\'s back agree)', async () => {
    historyAt(1)
    const m = await mount(withBar(['/', '/skills']))
    try {
      expect(seen!.path).toBe('/skills')
      await m.click('topbar-back')
      expect(seen).toMatchObject({ path: '/', type: 'POP' })
    } finally {
      await m.unmount()
    }
  })

  test('opened from outside (the first entry): the tab\'s list in place of this entry', async () => {
    historyAt(0)
    const m = await mount(withBar(['/scheduled']))
    try {
      await m.click('topbar-back')
      expect(seen).toMatchObject({ path: '/', type: 'REPLACE' })
    } finally {
      await m.unmount()
    }
  })

  test('no history state at all (an older WebView): the list, replaced', async () => {
    const m = await mount(withBar(['/skills']))
    try {
      await m.click('topbar-back')
      expect(seen).toMatchObject({ path: '/', type: 'REPLACE' })
    } finally {
      await m.unmount()
    }
  })

  // the ‹ of a room and of an AI chat: a link to the list (replace) that goes back instead when it can
  function Back({ to }: { to: string }) {
    const backLink = useBackLink()
    return <Link to={to} replace onClick={backLink} data-testid="back-link">‹</Link>
  }
  const press = async (el: FakeElement, init: { button?: number; metaKey?: boolean } = {}) => {
    const ev = new FakeEvent('click', { bubbles: true, cancelable: true })
    Object.assign(ev, { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }, init)
    await act(async () => void el.dispatchEvent(ev))
    return ev
  }
  const roomPage = (entries: InitialEntry[]) => (
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="*" element={<><Back to="/rooms" /><Where /></>} />
      </Routes>
    </MemoryRouter>
  )

  test('a room\'s ‹ after the list: back (the list again, no new entry)', async () => {
    historyAt(1)
    const m = await mount(roomPage(['/rooms', '/rooms/r1']))
    try {
      const ev = await press(m.get('back-link'))
      expect(ev.defaultPrevented).toBe(true)
      expect(seen).toMatchObject({ path: '/rooms', type: 'POP' })
    } finally {
      await m.unmount()
    }
  })

  test('a room opened from a notice: the list replaces the room', async () => {
    historyAt(0)
    const m = await mount(roomPage(['/rooms/r1']))
    try {
      await press(m.get('back-link'))
      expect(seen).toMatchObject({ path: '/rooms', type: 'REPLACE' })
    } finally {
      await m.unmount()
    }
  })

  test('a modified click (a new tab) is left to the browser', async () => {
    historyAt(1)
    const m = await mount(roomPage(['/rooms', '/rooms/r1']))
    try {
      await press(m.get('back-link'), { metaKey: true })
      expect(seen!.path).toBe('/rooms/r1')
    } finally {
      await m.unmount()
    }
  })
})

describe('나\'s list on a phone', () => {
  const dialog = () => mount(<MemoryRouter initialEntries={['/settings']}><Routes><Route path="/settings/:tab?" element={<SettingsDialog onClose={() => {}} />} /></Routes></MemoryRouter>)

  test('no 활동 row (활동 is a tab of its own) and no count; ‹ back to where 나 was opened from; the 알림 settings row stays in its group', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me('member') } } as never)
    inboxCount = 7
    const m = await dialog()
    try {
      await m.settle(30)
      expect(m.find('settings-inbox')).toBeNull()
      expect(m.find('settings-inbox-unread')).toBeNull()
      expect(m.get('settings-menu').querySelector('a[href="/activity"]')).toBeNull()
      // 나 is no tab: its list has ‹ (opened from outside: back to 트리나), headed 나
      expect(m.get('settings-leave').getAttribute('aria-label')).toBe(ko('tabs.backTo', { page: aiName(ko) }))
      expect(m.get('settings-title').textContent).toBe(ko('tabs.me'))
      // a member: no 관리자 row
      expect(m.find('settings-admin')).toBeNull()
      // the phone's list (phone/PhoneList.tsx): 알림, the notification settings, is a row of its own in its group
      const own = [...m.get('settings-menu').querySelectorAll('a[href="/settings/notifications"]')]
      expect(own.length).toBe(1)
      expect(own[0]!.getAttribute('class')).not.toContain('max-md:hidden')
      expect(own[0]!.getAttribute('data-testid')).toBe('settings-row-notifications')
    } finally {
      await m.unmount()
    }
  })

  test('the team on top: 팀원 초대 and 관리자 for owners and admins', async () => {
    for (const role of ['owner', 'admin'] as const) {
      useSession.setState({ status: { kind: 'signed-in', me: me(role) } } as never)
      const m = await dialog()
      try {
        expect(m.get('settings-team').textContent).toContain('Acme')
        expect(m.find('settings-invite')).not.toBeNull()
        expect(m.get('settings-admin').getAttribute('href')).toBe('/admin')
        expect(m.get('settings-team-group').querySelector('[data-testid="settings-admin"]')).not.toBeNull()
        expect(m.get('settings-team-group').querySelector('[data-testid="settings-switch-team"]')).not.toBeNull()
        expect(m.find('settings-inbox-unread')).toBeNull()
      } finally {
        await m.unmount()
      }
    }
  })

  // the owner 2026-11-18: everyone can get to another team; a plain browser's row opens the address dialog
  test('the team on top for a member in a browser: 다른 팀으로 전환, no 팀원 초대 or 관리자; none in a phone app without its team screen', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me('member') } } as never)
    const m = await dialog()
    try {
      const group = m.get('settings-team-group')
      expect(group.querySelector('[data-testid="settings-switch-team"]')?.textContent).toContain(ko('teamMenu.switch'))
      expect(m.find('settings-invite')).toBeNull()
      expect(m.find('settings-admin')).toBeNull()
    } finally {
      await m.unmount()
    }
    const g = globalThis as Record<string, unknown>
    g.ReactNativeWebView = { postMessage() {} }
    const app = await dialog()
    try {
      expect(app.find('settings-switch-team')).toBeNull()
      // the app's config with its team screen arrives after the page loaded: the row comes, and it asks the app (no dialog)
      const sent: string[] = []
      g.ReactNativeWebView = { postMessage: (m: string) => sent.push(m) }
      g.mycelMobile = { protocol: 1, appVersion: '1.0.9', platform: 'android', nonce: 'c'.repeat(64), generation: 1, capabilities: ['file-share-v1', 'external-oauth-v1', 'change-team-v1'] }
      await act(async () => { window.dispatchEvent(new FakeEvent('mycel:mobile-ready') as never) })
      await app.click(await app.until(() => app.find('settings-switch-team'), 'the row once the app said it has its team screen'))
      await app.until(() => sent.some((m) => m.includes('change-team')), 'the app asked to change team')
      expect(app.find('dialog-input')).toBeNull()
    } finally {
      await app.unmount()
      delete g.ReactNativeWebView
      delete g.mycelMobile
    }
  })
})
