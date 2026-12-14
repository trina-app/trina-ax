// The team chat switch on the web (docs/decisions/20261213-team-chat-switch.md):
// - the setup steps' question (components/onboarding/TeamChatQuestion.tsx): ON by default, a press saves `teamChat` at
//   once (PATCH /api/admin/settings) and a failure puts the switch back;
// - while OFF: the rooms list (/rooms) and a general room's page say "이 팀은 대화를 쓰지 않아요" (TeamChatOff), never the
//   list, its 새 메시지 or "not found"; a room the server refuses with 403 team_chat_off says the same even before Me
//   knows (an older window);
// - errorText turns the refusal into the same plain words.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ApiError, uuidv7, type Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { errorText } from '../../src/lib/api'
import { isTeamChatOff, TEAM_CHAT_OFF_REASON } from '../../src/lib/teamChat'
import { TeamChatQuestion } from '../../src/components/onboarding/TeamChatQuestion'
import Rooms from '../../src/pages/Rooms'
import RoomPage from '../../src/pages/Room'
import { useRooms } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom, type FakeElement, type Mounted } from './dom-host'
import { ME, room } from './rooms-fixtures'

setDefaultTimeout(30_000)
const ko = (key: Parameters<typeof translate>[1]) => translate('ko', key)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const OFF_BODY = { error: { code: 'forbidden', message: '이 팀은 대화를 쓰지 않아요. 관리자가 팀 설정에서 다시 켤 수 있어요.', params: { reason: TEAM_CHAT_OFF_REASON } } }
const SETTINGS = { teamName: 'Acme', defaultLocale: 'ko', defaultEngine: 'claude-code', defaultModel: null, concurrency: 2, updateChannel: 'stable', updateWindow: null, auditRetentionDays: 365, fileHistoryRetentionDays: 90, trashRetentionDays: 30, chatTrashRetentionDays: 7, timeZone: 'Asia/Seoul', browserAllowAll: true, webAllowAll: true, personalIntegrations: true, aiVision: true, aiSubagents: true, roomAlwaysAllow: true, projectCreators: 'members', guestFileMax: '100mb', memberFileShares: true, oftenAsked: true, answerStepLimit: 150, speechProvider: 'local', speechModel: 'openai/whisper-large-v3-turbo', aiMediaTranscripts: null, introDeckTier: 'standard' }
const RID = '01900000-0000-7000-8000-0000000007c1'
const meAs = (teamChat?: 'hidden' | 'off', role: 'owner' | 'member' = 'owner') => ({
  user: { id: ME.id, username: ME.id, name: ME.name, email: null, role, locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', ...(teamChat ? { teamChat } : {}) }, session: { id: uuidv7(), client: 'web', expiresAt: '2026-12-31T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted', allChatsConfidential: false },
} as unknown as Me)

let routes: Record<string, (body: unknown) => Response> = {}
let asked: { key: string; body: unknown }[] = []
const realFetch = globalThis.fetch
const before = { locale: useLocaleStore.getState().locale, status: useSession.getState().status }
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    asked.push({ key, body })
    for (const [k, f] of Object.entries(routes)) if (k === key || (k.endsWith('*') && key.startsWith(k.slice(0, -1)))) return f(body)
    return json({ error: { code: 'not_found', message: `no route ${key}` } }, 404)
  }) as unknown as typeof fetch
})
afterEach(() => {
  routes = {}
  asked = []
  useUi.setState({ toasts: [] })
  useRooms.getState().reset()
  useSession.setState({ status: before.status })
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: before.locale })
})
/** a browser checks a box before the click's listeners run, past React's value tracker (this small DOM does not) */
const tick = async (m: Mounted, id: string) => {
  const el = m.get(id)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'checked')!.set!.call(el, !(el as unknown as { checked: boolean }).checked)
  await m.click(el as FakeElement)
}
const signIn = (teamChat?: 'hidden' | 'off', role: 'owner' | 'member' = 'owner') => useSession.setState({ status: { kind: 'signed-in', me: meAs(teamChat, role) } } as never)

describe('the setup steps\' question', () => {
  test('ON by default; a press turns it off at once (PATCH teamChat), the words are the owner\'s', async () => {
    signIn()
    routes = {
      'PATCH /api/admin/settings': () => json({ ...SETTINGS, teamChat: 'off' }),
      'GET /api/me': () => json(meAs('off')),
    }
    const m = await mount(<TeamChatQuestion />)
    try {
      expect(m.get('welcome-team-chat').getAttribute('data-on')).toBe('true')
      expect(m.get('welcome-team-chat').textContent).toContain('팀원끼리 대화도 Trina에서 할까요?')
      expect(m.get('welcome-team-chat').textContent).toContain('슬랙이나 카톡을 이미 쓰면 꺼도 돼요. 나중에 관리 › 팀 설정에서 바꿀 수 있어요.')
      await tick(m, 'welcome-team-chat-switch')
      await m.until(() => asked.some((a) => a.key === 'PATCH /api/admin/settings'), 'the save')
      expect(asked.find((a) => a.key === 'PATCH /api/admin/settings')!.body).toEqual({ teamChat: 'off' })
      await m.until(() => m.get('welcome-team-chat').getAttribute('data-on') === 'false', 'the switch off')
    } finally { await m.unmount() }
  })

  test('a team the 12-09 default set to `hidden` has not chosen: the switch reads ON', async () => {
    signIn('hidden')
    const m = await mount(<TeamChatQuestion />)
    try { expect(m.get('welcome-team-chat').getAttribute('data-on')).toBe('true') } finally { await m.unmount() }
  })

  test('a team that turned it off shows it off; a failed save puts the switch back', async () => {
    signIn('off')
    routes = { 'PATCH /api/admin/settings': () => json({ error: { code: 'forbidden', message: 'no' } }, 403) }
    const m = await mount(<TeamChatQuestion />)
    try {
      expect(m.get('welcome-team-chat').getAttribute('data-on')).toBe('false')
      await tick(m, 'welcome-team-chat-switch')
      await m.until(() => useUi.getState().toasts.length > 0, 'the error')
      expect(m.get('welcome-team-chat').getAttribute('data-on')).toBe('false')
    } finally { await m.unmount() }
  })
})

describe('while OFF', () => {
  test('the rooms list (an old /rooms link) says the team does not use chat: no list, no 새 메시지', async () => {
    signIn('off', 'member')
    useRooms.setState({ rooms: [room({ name: 'marketing' })], loaded: true, failed: null })
    const m = await mount(<MemoryRouter initialEntries={['/rooms']}><Routes><Route path="/rooms" element={<Rooms />} /></Routes></MemoryRouter>)
    try {
      expect(m.get('team-chat-off').textContent).toContain(ko('rooms.teamChatOff'))
      expect(m.find('rooms-page')).toBeNull()
      expect(m.find('rooms-new-message')).toBeNull()
    } finally { await m.unmount() }
  })

  test('a general room\'s page: the server\'s 403 team_chat_off reads "이 팀은 대화를 쓰지 않아요", not "not found"', async () => {
    // (a window whose Me does not know yet: the refusal alone says it)
    signIn(undefined, 'member')
    routes = { 'GET /api/rooms*': () => json(OFF_BODY, 403) }
    useRooms.setState({ rooms: [], loaded: true, failed: null })
    const m = await mount(<MemoryRouter initialEntries={[`/rooms/${RID}`]}><Routes><Route path="/rooms/:roomId" element={<RoomPage />} /></Routes></MemoryRouter>)
    try {
      await m.until(() => m.find('team-chat-off'), 'the off page')
      expect(m.get('team-chat-off').textContent).toContain(ko('rooms.teamChatOffHint'))
      expect(m.find('room-not-found')).toBeNull()
    } finally { await m.unmount() }
  })

  test('`hidden` (not off): an old /rooms link still shows the rooms, as before', async () => {
    signIn('hidden', 'member')
    useRooms.setState({ rooms: [room({ name: 'marketing' })], loaded: true, failed: null })
    const m = await mount(<MemoryRouter initialEntries={['/rooms']}><Routes><Route path="/rooms" element={<Rooms />} /></Routes></MemoryRouter>)
    try {
      expect(m.find('team-chat-off')).toBeNull()
      expect(m.find('rooms-page')).not.toBeNull()
    } finally { await m.unmount() }
  })

  test('a guest whose group chat is refused reads a plain line of their own', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: { ...meAs(undefined, 'member'), user: { ...meAs().user, role: 'guest' }, guest: { places: [{ kind: 'room', id: RID, name: 'Vendors' }], ai: { mode: 'none' } } } } } as never)
    routes = { 'GET /api/rooms*': () => json(OFF_BODY, 403) }
    useRooms.setState({ rooms: [], loaded: true, failed: null })
    const m = await mount(<MemoryRouter initialEntries={[`/rooms/${RID}`]}><Routes><Route path="/rooms/:roomId" element={<RoomPage />} /></Routes></MemoryRouter>)
    try {
      await m.until(() => m.find('team-chat-off'), 'the off page')
      expect(m.get('team-chat-off').textContent).toContain(ko('rooms.teamChatOffGuest'))
      expect(m.get('team-chat-off').textContent).not.toContain(ko('rooms.teamChatOffHint'))
    } finally { await m.unmount() }
  })

  test('errorText and isTeamChatOff read the refusal', () => {
    const e = new ApiError(403, OFF_BODY.error as never)
    expect(isTeamChatOff(e)).toBe(true)
    expect(isTeamChatOff(new ApiError(403, { code: 'forbidden', message: 'x' } as never))).toBe(false)
    expect(errorText(e, 'ko', 'net')).toBe(ko('rooms.teamChatOff'))
    expect(errorText(e, 'en', 'net')).toBe(translate('en', 'rooms.teamChatOff'))
  })
})
