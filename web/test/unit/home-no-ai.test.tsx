// Home while no AI answers the person (pages/Home.tsx, components/onboarding/ConnectAi.tsx NoAiCard; docs/DECISIONS.md
// "W2 — AI connection first", "Y — Home shows one thing at a time", "W5 — Onboarding v5"): ONE card instead of the top
// row, the suggestions and the line above the box. The owner who put the AI step off ("나중에 하기") gets the card, not
// the setup row (which only led back to the AI step); once AI answers, the row comes back (on a phone Home's quiet
// "설정 이어서 하기 · n/4" under the box, counting the steps a phone shows (no 도구 연결, QA TC-271); on a computer the
// list panel's setup row stands for it), the AI step recorded done, so it counts 1/5 on a phone and leads on to 회사 소개.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { MemoryRouter, Route, Routes, useLocation, type InitialEntry } from 'react-router-dom'
import type { MemberWelcome, WelcomeProgress, WelcomeUpdate } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import Home from '../../src/pages/Home'
import { useAiAccess } from '../../src/store/aiAccess'
import { useChats } from '../../src/store/chats'
import { useSession } from '../../src/store/session'
import { useWelcome } from '../../src/store/welcome'
import { useHandover } from '../../src/store/handover'
import { useMemberWelcome } from '../../src/store/memberWelcome'
import { aiName } from '../../src/lib/tabs'
import { forgetStepsSeen, LANDING_STATE, markStepsSeen, stepsSeen } from '../../src/lib/welcome'
import { FakeElement, installDom, mount, removeDom } from './dom-host'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ko = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('ko', k, p)
const meOf = (role: 'owner' | 'admin' | 'member') => ({
  user: { id: 'olga', username: 'olga', name: '올가', email: null, role, locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko' },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' }, server: { version: '0', dev: true },
})
/** after "나중에 하기" on the AI step: shown and put off, nothing else done */
const putOff = (): WelcomeProgress => ({
  startedAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z', teamType: null,
  steps: { ai: 'skipped', profile: null, result: null, invite: null }, resultChatId: null, inviteShownAt: null, site: null, dismissedAt: null, finishedAt: null,
})

let access = { usable: false, action: 'connect_team', requested: false }
let progress: WelcomeProgress | null = null
let calls: { key: string; body: any }[] = []
/** what the team often asks (docs/DECISIONS.md "Home: what my group often asks") and whether the person ran a team
 * skill */
let asked: unknown = { scope: 'none', items: [] }
let ranTeamSkill = false
/** GET /api/admin/handover (docs/DECISIONS.md "W6"): null answers 404 (no handover to show) */
let handover: unknown = null
/** GET /api/me/welcome: the My setup card (null: none) */
let mySetup: MemberWelcome | null = null
const routes: Record<string, (body: any) => Response> = {
  'GET /api/me/welcome': () => json(200, { welcome: mySetup }),
  'GET /api/me/ai-access': () => json(200, access),
  'GET /api/admin/credentials': () => json(200, { items: [], memberOwn: false, sharedSubscriptions: true, allowedKinds: ['anthropic-oauth', 'anthropic-api-key', 'chatgpt', 'openai-api-key'], pricesAsOf: '2026-11-01', anthropicGateway: null }),
  'GET /api/onboarding/welcome': () => json(200, { progress }),
  'PATCH /api/onboarding/welcome': (u: WelcomeUpdate) => {
    if (progress && u.step) progress = { ...progress, steps: { ...progress.steps, [u.step.id]: u.step.state } }
    return json(200, { progress })
  },
  'GET /api/onboarding/goal': () => json(200, { goal: null }),
  'GET /api/skills': () => json(200, { items: [] }),
  'GET /api/questions/often-asked': () => json(200, asked),
  // "팀에 준비된 것" (docs/DECISIONS.md "W6.3"): one kept skill and the team's files
  'GET /api/skills/examples': () => json(200, { skills: [{ path: 'skills/general/card-news/SKILL.md', name: 'card-news', title: '카드뉴스', summary: '회사 소개로 정사각형 카드 5장을 만들어요', source: { kind: 'team' } }], teamFolder: { path: 'groups/Acme', files: 4, more: false, without: ['브랜드', 'skills'] }, landing: null, ranTeamSkill, hasProfile: false }),
  'GET /api/files/tree': () => json(200, { path: '', access: 'read', entries: [], nextCursor: null }),
  'GET /api/admin/handover': () => handover ? json(200, handover) : json(404, { error: { code: 'not_found', message: 'none' } }),
  'POST /api/admin/handover/dismiss': () => json(200, { ok: true }),
}
const called = (key: string) => calls.filter((c) => c.key === key)
const g = globalThis as Record<string, unknown>
const computerMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
/** a phone's width: Home's own quiet setup row under the box (on a computer the list panel's row stands for it) */
const phoneWidth = () => { g.matchMedia = (q: string) => ({ ...computerMedia(), matches: q === '(max-width: 767.98px)' }) }
/** Home's quiet row: "설정 이어서 하기 · n/total" */
const rowText = (n: number, total: number) => `${ko('setupRow.resume')} · ${n}/${total}`

const realFetch = globalThis.fetch
const before = { locale: useLocaleStore.getState().locale, status: useSession.getState().status }
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ key, body })
    return routes[key]?.(body) ?? json(404, { error: { code: 'not_found', message: `no route ${key}` } })
  }) as unknown as typeof fetch
})
afterEach(() => {
  access = { usable: false, action: 'connect_team', requested: false }
  progress = null
  calls = []
  asked = { scope: 'none', items: [] }
  ranTeamSkill = false
  handover = null
  mySetup = null
  useMemberWelcome.getState().reset()
  useHandover.getState().reset()
  localStorage.clear()
  useChats.getState().reset()
  useAiAccess.getState().reset()
  useWelcome.getState().reset()
  forgetStepsSeen()
  g.matchMedia = computerMedia
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: before.locale })
  useSession.setState({ status: before.status })
})

const signIn = (role: 'owner' | 'admin' | 'member') => useSession.setState({ status: { kind: 'signed-in', me: meOf(role) } } as never)
/** the new-chat box is `/` on every screen (a phone's 트리나 tab is Home: docs/DECISIONS.md "Phones: the 트리나 tab as
 * before the redesign"); kept as one place should that change again */
const boxAt = (e: InitialEntry): InitialEntry => e
const home = () => mount(<MemoryRouter initialEntries={[boxAt('/')]}><Routes><Route path="/" element={<Home />} /><Route path="/new" element={<Home />} /></Routes></MemoryRouter>)

describe('Home without AI', () => {
  test('a new owner\'s My setup card: it shows without AI, its AI row first, and is the one thing (no no-AI line, no setup row)', async () => {
    signIn('owner')
    progress = putOff()
    markStepsSeen('olga')
    mySetup = { kind: 'owner', team: 'Acme', inviter: null, people: 1, rooms: [], owner: { id: 'olga', name: '올가' }, steps: { rooms: true, hi: false, photo: false, asked: false, tools: false }, setupOpen: true, allSet: false }
    const m = await home()
    try {
      await m.until(() => m.find('member-welcome'), 'the card')
      await m.until(() => m.find('no-ai-connect'), 'its AI row')
      expect([...m.get('member-welcome-rows').children][0]!.getAttribute('data-testid')).toBe('member-welcome-ask')
      expect(m.get('member-welcome-ask').textContent).toContain(ko('memberWelcome.noAiTeam', { ai: aiName(ko as Parameters<typeof aiName>[0]) }))
      expect(m.find('no-ai-card')).toBeNull()
      expect(m.find('welcome-resume')).toBeNull()
      expect(m.find('member-welcome-setup')).toBeNull()
    } finally { await m.unmount() }
  })

  test('the owner after "나중에 하기": the connect card alone, no setup row, no suggestions, no line above the box; AI answers: the row is back at 2/5, the step it opens (a phone: its own five with the AI step)', async () => {
    signIn('owner')
    phoneWidth()
    progress = putOff()
    useChats.setState({ chats: [], chatsLoaded: true })
    // the steps were on screen in this tab (put off there): Home stays Home
    markStepsSeen('olga')
    const m = await home()
    try {
      await m.until(() => m.find('no-ai-connect'), 'the card')
      expect(m.get('no-ai-card').getAttribute('data-action')).toBe('connect_team')
      expect(m.get('no-ai-line').textContent).toBe(ko('home.noAi.connect'))
      expect(m.find('welcome-resume')).toBeNull()
      expect(m.find('team-goal')).toBeNull()
      expect(m.find('ai-access-banner')).toBeNull()
      expect(m.find('composer-input')).not.toBeNull()
      expect(called('GET /api/questions/often-asked')).toEqual([])
      expect(called('GET /api/skills/examples')).toEqual([])
      // connected (the card's dialog, a chat, Admin, another tab): the row comes back, the AI step recorded done
      access = { usable: true, action: 'connect_team', requested: false }
      await act(async () => { await useAiAccess.getState().load(true) })
      await m.until(() => m.find('welcome-resume'), 'the row')
      expect(m.find('no-ai-card')).toBeNull()
      await m.until(() => progress!.steps.ai === 'done', 'the AI step done')
      await m.until(() => m.get('welcome-resume-link').textContent === rowText(2, 5), 'the row at 2/5 (the step it opens, 회사 소개 after the AI step)')
      expect(called('PATCH /api/onboarding/welcome').map((c) => c.body)).toEqual([{ step: { id: 'ai', state: 'done' } }])
      await m.until(() => called('GET /api/skills/examples').length > 0, 'the suggestions')
    } finally { await m.unmount() }
  })

  test('the owner with AI: on a phone the quiet row (회사 소개 saved: it opens 내 스킬, 2/4 of the phone\'s four), nothing recorded; on a computer the same row at the top (2/5)', async () => {
    signIn('owner')
    access = { usable: true, action: 'connect_team', requested: false }
    progress = { ...putOff(), steps: { profile: 'done', result: null, invite: null } }
    markStepsSeen('olga')
    phoneWidth()
    let m = await home()
    try {
      await m.until(() => m.find('welcome-resume'), 'the row')
      expect(m.get('welcome-resume-link').textContent).toBe(rowText(2, 4))
      expect(m.get('welcome-resume-link').getAttribute('href')).toBe('/welcome')
      expect(m.find('no-ai-card')).toBeNull()
      expect(called('PATCH /api/onboarding/welcome')).toEqual([])
    } finally { await m.unmount() }
    g.matchMedia = computerMedia
    useWelcome.getState().reset()
    m = await home()
    try {
      // the team setup's row at the top on a computer too (docs/decisions/20261120-my-setup-card.md): the goal waits
      await m.until(() => m.find('welcome-resume'), 'the row')
      expect(m.get('welcome-resume-link').textContent).toBe(rowText(2, 5))
      expect(m.find('team-goal')).toBeNull()
      // one thing: no "Ready in your team" under it on a computer
      await m.settle(60)
      expect(m.find('team-prepared')).toBeNull()
    } finally { await m.unmount() }
  })

  test('a member: "아직 쓸 수 있는 AI가 없어요" alone; their own connection only where allowed (an admin connects for the team, like the owner)', async () => {
    for (const [role, action] of [['member', 'ask_owner'], ['member', 'connect_own']] as const) {
      signIn(role)
      access = { usable: false, action, requested: false }
      const m = await home()
      try {
        await m.until(() => m.find('no-ai-card'), 'the card')
        expect(m.get('no-ai-line').textContent).toBe(ko('home.noAi.member'))
        expect(m.get('ai-access-button').textContent).toBe(ko('home.noAi.ask'))
        expect(!!m.find('no-ai-own')).toBe(action === 'connect_own')
        expect(m.find('ai-access-banner')).toBeNull()
        expect(m.find('team-goal')).toBeNull()
        expect(called('GET /api/questions/often-asked')).toEqual([])
      } finally { await m.unmount() }
      calls = []
      useAiAccess.getState().reset()
    }
  })

  test('the line sits under the greeting, right over the box, not on top of the page (QA TC-5447)', async () => {
    for (const [role, action] of [['owner', 'connect_team'], ['member', 'ask_owner']] as const) {
      signIn(role)
      access = { usable: false, action, requested: false }
      markStepsSeen('olga')
      const m = await home()
      try {
        await m.until(() => m.find('no-ai-card'), 'the line')
        expect(m.get('home-top').querySelector('[data-testid="no-ai-card"]')).toBeNull()
        expect(m.get('home-head').querySelector('[data-testid="no-ai-card"]')).not.toBeNull()
        const head = m.get('home-head')
        const kids = head.children
        expect(kids.findIndex((k) => k.localName === 'h1')).toBeLessThan(kids.findIndex((k) => k.getAttribute('data-testid') === 'no-ai-card'))
      } finally { await m.unmount() }
      calls = []
      useAiAccess.getState().reset()
    }
  })

  test('typed anyway without AI: nothing is sent, the line under the box says why and the text stays (owner and member words)', async () => {
    for (const [role, action, key] of [['owner', 'connect_team', 'home.noAi.typed'], ['member', 'ask_owner', 'home.noAi.typedMember']] as const) {
      signIn(role)
      access = { usable: false, action, requested: false }
      markStepsSeen('olga')
      const m = await home()
      try {
        await m.until(() => m.find('no-ai-card') && m.find('composer-input'), 'the line and the box')
        expect(m.find('composer-blocked')).toBeNull()
        // the line is scrolled into view as it appears (launch QA w18: under the fold at 1440×900)
        const scrolled: string[] = []
        const was = FakeElement.prototype.scrollIntoView
        FakeElement.prototype.scrollIntoView = function (this: FakeElement) { scrolled.push(this.getAttribute('data-testid') ?? '') }
        try {
          await m.type('composer-input', '이번 주 회의록 정리해 줘')
          await m.until(() => m.find('composer-blocked'), 'the line under the box')
          await m.until(() => scrolled.includes('composer-blocked'), 'the line scrolled into view')
        } finally { FakeElement.prototype.scrollIntoView = was }
        const line = m.get('composer-blocked'); expect((line.querySelector('p') ?? line).textContent).toBe(ko(key))
        expect((m.get('send') as unknown as { disabled: boolean }).disabled).toBe(true)
        await m.click('send')
        await m.settle(20)
        expect(calls.filter((c) => c.key === 'POST /api/chats' || c.key.includes('/messages'))).toEqual([])
        expect((m.get('composer-input') as unknown as { value: string }).value).toBe('이번 주 회의록 정리해 줘')
      } finally { await m.unmount() }
      calls = []
      localStorage.clear()
      useAiAccess.getState().reset()
    }
  })

  test('connected but used up until a known time (QA TC-5192): no "connect an AI" card for anyone; the answer itself says until when', async () => {
    for (const [role, action] of [['owner', 'connect_team'], ['member', 'ask_owner'], ['member', 'connect_own']] as const) {
      signIn(role)
      access = { usable: false, action, requested: false, limitedUntil: '2026-11-21T07:00:00.000Z' } as typeof access
      const m = await home()
      try {
        await m.until(() => useAiAccess.getState().loaded, 'the access read')
        await m.until(() => m.find('home-box') ?? m.find('chat-input') ?? document.querySelector('textarea'), 'the box')
        expect(useAiAccess.getState()).toMatchObject({ usable: true, limitedUntil: '2026-11-21T07:00:00.000Z' })
        expect(m.find('no-ai-card')).toBeNull()
        expect(m.find('ai-access-banner')).toBeNull()
      } finally { await m.unmount() }
      calls = []
      useAiAccess.getState().reset()
    }
  })
})

describe('"팀에 준비된 것" without AI (docs/DECISIONS.md "W6.3")', () => {
  test('a member: the block read-only under the card (rows, no 써 보기 or 물어보기); an owner or admin: the card alone', async () => {
    signIn('member')
    useChats.setState({ chats: [], chatsLoaded: true })
    access = { usable: false, action: 'ask_owner', requested: false }
    let m = await home()
    try {
      await m.until(() => m.find('no-ai-card') && m.find('team-prepared'), 'the card and the block')
      expect(m.get('team-prepared-skill').textContent).toContain('카드뉴스')
      expect(m.find('team-prepared-try')).toBeNull()
      expect(m.find('team-prepared-ask')).toBeNull()
      expect(m.get('team-prepared-files').textContent).toContain('Acme')
    } finally { await m.unmount() }
    for (const role of ['owner', 'admin'] as const) {
      calls = []
      useAiAccess.getState().reset()
      signIn(role)
      useChats.setState({ chats: [], chatsLoaded: true })
      access = { usable: false, action: 'connect_team', requested: false }
      markStepsSeen('olga')
      m = await home()
      try {
        await m.until(() => m.find('no-ai-card'), 'the card')
        await m.settle(40)
        expect(m.find('team-prepared')).toBeNull()
        expect(called('GET /api/skills/examples')).toEqual([])
      } finally { await m.unmount() }
    }
  })

  // one block under the box at a time: "팀에 준비된 것" while it shows anything, else what the team often asks; the skill
  // rows end once the person ran a team skill or has 5 chats
  test('what the team often asks stays out while the block shows; after a team skill run or 5 chats it takes the place', async () => {
    const chat = (n: number) => ({ id: `01900000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`, projectId: null, title: `채팅 ${n}`, engine: 'claude-code' as const, model: null, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: `2026-11-0${n}T00:00:00.000Z`, deletedAt: null, runState: 'idle' as const })
    signIn('member')
    useChats.setState({ chats: [chat(1)], chatsLoaded: true })
    access = { usable: true, action: 'ask_owner', requested: false }
    asked = { scope: 'team', items: ['회의록을 요약해 줘', '주간 보고서 초안 써 줘', '메일 답장 써 줘'] }
    let m = await home()
    try {
      await m.until(() => m.find('team-prepared-skill'), 'the skill rows')
      await m.settle(60)
      expect(m.find('often-asked')).toBeNull()
    } finally { await m.unmount() }
    ranTeamSkill = true
    m = await home()
    try {
      await m.until(() => m.find('often-asked'), 'what the team often asks')
      expect(m.find('team-prepared')).toBeNull()
      expect(m.get('often-asked').textContent).toContain(ko('home.oftenAsked.team'))
    } finally { await m.unmount() }
    // never ran a team skill, but 5 chats: the skill rows end too
    ranTeamSkill = false
    useChats.setState({ chats: [1, 2, 3, 4, 5].map(chat), chatsLoaded: true })
    m = await home()
    try {
      await m.until(() => m.find('often-asked'), 'what the team often asks after 5 chats')
      expect(m.find('team-prepared-skill')).toBeNull()
    } finally { await m.unmount() }
  })

  test('with AI: a member gets the block with its one filled 써 보기 under the box', async () => {
    signIn('member')
    useChats.setState({ chats: [], chatsLoaded: true })
    access = { usable: true, action: 'ask_owner', requested: false }
    const m = await home()
    try {
      await m.until(() => m.find('team-prepared-try'), 'the block')
      expect(m.get('team-prepared').getAttribute('data-primary')).toBe('skill')
      expect(m.find('no-ai-card')).toBeNull()
    } finally { await m.unmount() }
  })
})

describe('coming back resumes the welcome steps (docs/DECISIONS.md "W4")', () => {
  function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname}</p> }
  /** Home at the last entry: one entry is the tab's first page (a landing); after others, a page reached in the app */
  const open = (entries: InitialEntry[] = ['/']) => mount(
    <MemoryRouter initialEntries={entries.map(boxAt)} initialIndex={entries.length - 1}>
      <Routes><Route path="/" element={<Home />} /><Route path="/new" element={<Home />} /><Route path="*" element={<Where />} /></Routes>
    </MemoryRouter>,
  )
  const where = (m: Awaited<ReturnType<typeof open>>) => m.find('where')?.textContent ?? (m.find('composer-input') ? '/' : null)
  /** 회사 소개 done, 첫 결과 open, AI answers */
  const unfinished = (): WelcomeProgress => ({ ...putOff(), steps: { ai: 'done', profile: 'done', result: null, invite: null } })
  const settled = async (m: Awaited<ReturnType<typeof open>>) => {
    await m.until(() => useWelcome.getState().loaded, 'the progress')
    await m.settle(40)
  }

  test('the owner opening the app on Home with unfinished steps lands on them (nothing of Home first), once per tab session', async () => {
    signIn('owner')
    access = { usable: true, action: 'connect_team', requested: false }
    progress = unfinished()
    let m = await open()
    try {
      // Home's box never shows first: the page waits for the progress, then goes
      expect(m.find('composer-input')).toBeNull()
      await m.until(() => where(m) === '/welcome', 'the steps')
      expect(stepsSeen('olga')).toBe(true)
    } finally { await m.unmount() }
    // the same tab again (a reload, "나중에 하기" back to Home): Home, with its row (a phone's quiet row)
    useWelcome.getState().reset()
    phoneWidth()
    m = await open()
    try {
      await m.until(() => m.find('welcome-resume'), 'Home\'s row')
      expect(where(m)).toBe('/')
    } finally { await m.unmount() }
    // a new tab session: the steps again
    forgetStepsSeen()
    useWelcome.getState().reset()
    m = await open()
    try {
      await m.until(() => where(m) === '/welcome', 'the steps again')
    } finally { await m.unmount() }
  })

  test('not while the lead link\'s card waits on Home (QA TC-477): the card shows at once; once it is closed, the next landing resumes', async () => {
    signIn('owner')
    access = { usable: true, action: 'connect_team', requested: false }
    progress = unfinished()
    const card = { inviteId: '01900000-0000-7000-8000-0000000000c1', leadFor: '김팀장', user: { id: 'dana', name: '다나', username: 'dana' }, joinedAt: '2026-11-13T00:00:00.000Z', dismissed: false }
    handover = { flag: true, recovery: null, openLead: null, card, connections: [] }
    let m = await open()
    try {
      await m.until(() => m.find('handover-card'), 'the lead card')
      await m.settle(40)
      expect(where(m)).toBe('/')
      // not marked: the steps were not on screen
      expect(stepsSeen('olga')).toBe(false)
      // ✕ on the card: it goes, the owner stays on Home (decided when the page opened)
      await act(async () => { m.get('handover-card-close').click() })
      await m.until(() => !m.find('handover-card'), 'the card closed')
      await m.settle(40)
      expect(where(m)).toBe('/')
      expect(called('POST /api/admin/handover/dismiss')).toHaveLength(1)
    } finally { await m.unmount() }
    // closed (✕): a new tab session lands on the steps again
    handover = { flag: true, recovery: null, openLead: null, card: { ...card, dismissed: true }, connections: [] }
    useHandover.getState().reset()
    useWelcome.getState().reset()
    m = await open()
    try {
      await m.until(() => where(m) === '/welcome', 'the steps')
    } finally { await m.unmount() }
  })

  test('a sign-in landing counts (no ?next: LANDING_STATE), a click on Home from elsewhere in the app does not', async () => {
    signIn('owner')
    access = { usable: true, action: 'connect_team', requested: false }
    progress = unfinished()
    let m = await open(['/login', { pathname: '/', state: LANDING_STATE }])
    try {
      await m.until(() => where(m) === '/welcome', 'the steps')
    } finally { await m.unmount() }
    forgetStepsSeen()
    useWelcome.getState().reset()
    // a chat opened first (a deep link), then Home: not a landing (a phone's quiet row shows)
    phoneWidth()
    m = await open(['/c/0190', '/'])
    try {
      await m.until(() => m.find('welcome-resume'), 'Home\'s row')
      expect(where(m)).toBe('/')
      expect(stepsSeen('olga')).toBe(false)
    } finally { await m.unmount() }
  })

  test('never for a member or an admin (the steps are the owner\'s), and their Home does not wait for them', async () => {
    progress = unfinished()
    for (const role of ['member', 'admin'] as const) {
      signIn(role)
      access = { usable: true, action: 'connect_own', requested: false }
      const m = await open()
      try {
        expect(m.find('home-resuming')).toBeNull()
        await m.settle(40)
        expect(where(m)).toBe('/')
      } finally { await m.unmount() }
      useWelcome.getState().reset()
      calls = []
    }
  })

  test('never when the steps are hidden, finished, never started, or (a phone) only 내 스킬 is left, put off for a computer', async () => {
    signIn('owner')
    access = { usable: true, action: 'connect_team', requested: false }
    const done = { ai: 'done', profile: 'done', result: 'done', skills: 'done', files: 'done' } as const
    for (const [p, phone] of [
      [{ ...unfinished(), dismissedAt: '2026-11-05T01:00:00.000Z' }, false],
      [{ ...putOff(), steps: { ...done, invite: 'done' }, finishedAt: '2026-11-05T01:00:00.000Z' }, false],
      [null, false],
      [{ ...putOff(), skillsLater: true, steps: { ...done, skills: 'skipped', invite: 'done' } }, true],
    ] as [WelcomeProgress | null, boolean][]) {
      progress = p
      g.matchMedia = computerMedia
      if (phone) phoneWidth()
      const m = await open()
      try {
        await settled(m)
        expect(where(m)).toBe('/')
        expect(m.find('home-resuming')).toBeNull()
      } finally { await m.unmount() }
      useWelcome.getState().reset()
    }
    expect(stepsSeen('olga')).toBe(false)
  })

  test('without sessionStorage (refused by the browser) it is still once: the page keeps the mark', async () => {
    const g = globalThis as any
    const was = Object.getOwnPropertyDescriptor(g, 'sessionStorage')
    Object.defineProperty(g, 'sessionStorage', { configurable: true, get() { throw new Error('SecurityError') } })
    try {
      signIn('owner')
      access = { usable: true, action: 'connect_team', requested: false }
      progress = unfinished()
      let m = await open()
      try { await m.until(() => where(m) === '/welcome', 'the steps') } finally { await m.unmount() }
      useWelcome.getState().reset()
      phoneWidth()
      m = await open()
      try {
        await m.until(() => m.find('welcome-resume'), 'Home\'s row')
        expect(where(m)).toBe('/')
      } finally { await m.unmount() }
    } finally {
      if (was) Object.defineProperty(g, 'sessionStorage', was)
      else delete g.sessionStorage
    }
  })
})

