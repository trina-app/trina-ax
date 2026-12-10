// Phase 1b of docs/decisions/20261209-simple-member-ui.md (plan docs/AGENTS/plan/20261209-1742-simple-member-ui-1b.md):
// the "자동" tag in a box without the AI picker (components/chat/AutoModePill.tsx `tag`), ⌘K without the MCP type
// (SearchDialog.tsx searchTypes), Connectors' first cards (pages/Connectors.tsx firstDiscover) and who gets "Invite a
// guest" outside Admin (lib/guests.ts mayInviteGuests). Settings' groups: browser-settings.test.tsx.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { AutoModePill } from '../../src/components/chat/AutoModePill'
import { searchTypes, SEARCH_TYPES } from '../../src/components/SearchDialog'
import { firstDiscover } from '../../src/pages/Connectors'
import { mayInviteGuests } from '../../src/lib/guests'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom } from './dom-host'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import MyUsage from '../../src/components/settings/MyUsage'
import { RefusalLinks } from '../../src/components/rooms/storageRefusal'
import { splitProjects } from '../../src/components/panels/FilesPanel'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const meOf = (o: { role?: string; teamAuto?: boolean; auto?: boolean } = {}) => ({
  user: { id: 'mia', username: 'mia', name: '미아', role: o.role ?? 'member', locale: 'ko', prefs: {}, autoMode: o.auto ?? false, autoModeSet: true },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', ...(o.teamAuto === false ? {} : { autoMode: 'allowed' }) }, server: {}, session: { id: 's1' },
}) as unknown as Me
let me = meOf()
let puts: unknown[] = []
const realFetch = globalThis.fetch
const localeBefore = useLocaleStore.getState().locale
const sessionBefore = useSession.getState().status
const refreshBefore = useSession.getState().refreshMe
beforeAll(() => {
  // the account read again after a change: this file's me (the test sets it), not a full /api/me
  useSession.setState({ refreshMe: async () => {} })
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).split('?')[0]
    const key = `${init?.method ?? 'GET'} ${path}`
    if (key === 'PUT /api/ai-allowances/auto-mode') {
      const body = JSON.parse(String(init?.body)) as { on: boolean }
      puts.push(body)
      me = meOf({ auto: body.on })
      return json(200, { available: true, on: body.on, team: 'allowed', recent: [] })
    }
    if (key === 'GET /api/me') return json(200, me)
    return json(404, { error: { code: 'not_found', message: key } })
  }) as unknown as typeof fetch
})
afterEach(() => {
  puts = []
  useUi.setState({ toasts: [] })
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: sessionBefore, refreshMe: refreshBefore })
})
const signIn = (m: Me) => { me = m; useSession.setState({ status: { kind: 'signed-in', me: m } } as never) }

describe('the 자동 tag (a box without the AI picker)', () => {
  test('Auto off: no tag at all (no Ask/Auto pill in the row)', async () => {
    signIn(meOf({ auto: false }))
    const m = await mount(<AutoModePill tag />)
    try {
      expect(m.find('auto-mode-tag')).toBeNull()
      expect(m.find('auto-mode-pill')).toBeNull()
    } finally { await m.unmount() }
  })

  test('Auto on: a small 자동 tag; a tap turns Auto off (the same switch), the tag stays as 묻기 and turns it on again', async () => {
    signIn(meOf({ auto: true }))
    try { localStorage.setItem('autoMode.introSeen', '1') } catch { /* no storage here */ }
    const m = await mount(<AutoModePill tag />)
    try {
      const tag = m.get('auto-mode-tag')
      expect(tag.textContent).toBe(translate('ko', 'autoMode.pill.auto'))
      expect(tag.getAttribute('aria-pressed')).toBe('true')
      await m.click('auto-mode-tag')
      await m.until(() => puts.length === 1, 'the switch saved')
      expect(puts).toEqual([{ on: false, via: 'pill' }])
      // the account read again says Auto is off: the tag stays, as 묻기
      signIn(meOf({ auto: false }))
      await m.until(() => m.find('auto-mode-tag')?.getAttribute('aria-pressed') === 'false', 'the tag as 묻기')
      expect(m.get('auto-mode-tag').textContent).toBe(translate('ko', 'autoMode.pill.ask'))
      const toast = useUi.getState().toasts.at(-1)
      expect(toast?.text).toBe(translate('ko', 'autoMode.tag.offToast'))
      // no pointer to a Settings page any more: the same tag turns it on
      expect(toast?.text).not.toContain('고급')
      await m.click('auto-mode-tag')
      await m.until(() => puts.length === 2, 'the switch saved again')
      expect(puts[1]).toEqual({ on: true, via: 'pill' })
      // on again: the kept 묻기 is cleared, so the tag goes with Auto next time it is turned off elsewhere
      signIn(meOf({ auto: true }))
      await m.until(() => m.find('auto-mode-tag')?.getAttribute('aria-pressed') === 'true', 'the tag as 자동')
      expect(localStorage.getItem('autoMode.tagKept')).toBeNull()
      signIn(meOf({ auto: false }))
      await m.until(() => !m.find('auto-mode-tag'), 'the tag gone with Auto')
    } finally {
      await m.unmount()
      try { localStorage.removeItem('autoMode.tagKept'); localStorage.removeItem('autoMode.introSeen') } catch { /* no storage */ }
    }
  })

  test('a chat only I wrote in that others see: the count is a visible line beside the tag, not only its tooltip', async () => {
    signIn(meOf({ auto: true }))
    const m = await mount(<AutoModePill tag visibleTo={4} />)
    try { expect(m.get('auto-mode-visible').textContent).toBe(translate('ko', 'autoMode.pill.visible', { n: 4 })) } finally { await m.unmount() }
  })

  test('the team does not let this person use Auto: nothing, even with an old value on', async () => {
    signIn(meOf({ teamAuto: false, auto: true }))
    const m = await mount(<AutoModePill tag />)
    try { expect(m.find('auto-mode-tag')).toBeNull() } finally { await m.unmount() }
  })

  test('the picker\'s footer keeps the full pill (묻기 / 자동)', async () => {
    signIn(meOf({ auto: false }))
    const m = await mount(<AutoModePill />)
    try { expect(m.get('auto-mode-pill').textContent).toBe(translate('ko', 'autoMode.pill.ask')) } finally { await m.unmount() }
  })

  test('the toast\'s words in every language', () => {
    for (const l of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) {
      const text = translate(l, 'autoMode.tag.offToast')
      // it names the tag's own word, the one to tap
      expect(text).toContain(translate(l, 'autoMode.pill.ask'))
    }
  })
})

describe('⌘K types', () => {
  test('no MCP and no 예약 작업 type for anyone; 전체 still first', () => {
    const member = searchTypes({ guest: false, guestHasProject: false, guestAiOff: false })
    expect(member).not.toContain('mcp')
    expect(member).not.toContain('scheduled')
    expect(member[0]).toBe('all')
    expect(member).toEqual(SEARCH_TYPES.filter((x) => x !== 'mcp' && x !== 'scheduled'))
    expect(searchTypes({ guest: true, guestHasProject: true, guestAiOff: false })).toEqual(['all', 'rooms', 'chats', 'projects', 'files'])
  })
})

describe('Connectors: Google first, the rest behind More services', () => {
  test('without a search: Google\'s cards and what the team recommends; every other service waits behind the button', () => {
    const cards = ['google-drive', 'gmail', 'notion', 'linear', 'calendar', 'figma'].map((id) => ({ id }))
    expect(firstDiscover(cards, undefined).map((c) => c.id)).toEqual(['google-drive', 'gmail', 'calendar'])
    expect(firstDiscover(cards, ['notion']).map((c) => c.id)).toEqual(['google-drive', 'gmail', 'notion', 'calendar'])
    for (const l of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) expect(translate(l, 'connectors.moreServices', { count: 3 })).toContain('3')
  })
})

describe('guest invites outside Admin', () => {
  test('the owner and admins only (members ask an admin: Admin › Guests); never a guest, never a free-roam demo', () => {
    expect(mayInviteGuests(meOf({ role: 'owner' }))).toBe(true)
    expect(mayInviteGuests(meOf({ role: 'admin' }))).toBe(true)
    expect(mayInviteGuests(meOf({ role: 'member' }))).toBe(false)
    expect(mayInviteGuests(meOf({ role: 'guest' }))).toBe(false)
    expect(mayInviteGuests(meOf({ role: 'owner' }), true)).toBe(false)
    expect(mayInviteGuests(null)).toBe(false)
  })
})

describe('Files you sent: off the nav and menus, still a page with three ways in', () => {
  const src = (f: string) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')
  test('/sent-files is its own page (no redirect); ⌘K has no Sent files action', () => {
    expect(src('App.tsx')).toContain('<Route path="sent-files" element={<SentFiles />} />')
    expect(src('App.tsx')).not.toMatch(/path="sent-files" element={<Navigate/)
    expect(src('components/SearchDialog.tsx')).not.toContain("href: '/sent-files'")
  })

  test('Settings › Usage › Storage: one row, 보낸 파일 정리, opens /sent-files (even while usage fails to load)', async () => {
    signIn(meOf())
    const m = await mount(<MemoryRouter><MyUsage /></MemoryRouter>)
    try {
      const row = await m.until(() => m.find('my-usage-sent-files'), 'the storage row')
      expect(row.getAttribute('href')).toBe('/sent-files')
      expect(m.html()).toContain('보낸 파일 정리')
      expect(m.html()).toContain('저장 공간')
    } finally { await m.unmount() }
    for (const l of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) for (const k of ['myUsage.storage', 'myUsage.sentFiles', 'myUsage.sentFilesDesc'] as const) expect(translate(l, k)).not.toBe(k)
  })

  test('storage full, a member or guest: the words and "See the files you sent" to /sent-files', () => {
    const html = renderToStaticMarkup(<MemoryRouter><RefusalLinks full={false} mine /></MemoryRouter>)
    expect(html).toContain('href="/sent-files"')
    expect(html).toContain('data-testid="room-storage-full-mine"')
  })
})

describe('Drive panel: which projects go inside 팀 폴더', () => {
  const personal = (p: string) => p === 'users' || p.startsWith('users/')
  const rows = [{ path: 'projects/launch' }, { path: 'users/mia/projects/notes' }, { path: 'projects/q4' }]
  test('with team folders: team projects inside, a personal project (users/…) apart as before', () => {
    const r = splitProjects(rows, true, personal)
    expect(r.inTeam.map((x) => x.path)).toEqual(['projects/launch', 'projects/q4'])
    expect(r.apart.map((x) => x.path)).toEqual(['users/mia/projects/notes'])
  })
  test('no team folders (a guest): every project apart, under a plain 프로젝트 heading', () => {
    const r = splitProjects(rows, false, personal)
    expect(r.inTeam).toEqual([])
    expect(r.apart).toHaveLength(3)
    expect(translate('ko', 'sidebar.projects')).toBe('프로젝트')
  })
})
