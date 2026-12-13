// The new-chat picker (components/rooms/PeoplePicker.tsx, docs/DECISIONS.md "그룹 대화와 방 이름"): tick people (a group
// ticks its people now); one person opens the DM, two or more make a group chat with an optional name that shows only
// then (docs/decisions/20261212-group-dm-name-on-create.md); inviting leaves out the people already in the chat. What it sends is checked against a fake server. Create a
// channel's "Make it a project" (docs/decisions/20261121-create-channel-as-project.md): the team project with the
// people picked, then its room opened listed; the taken-name hint; guests by the project rules.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7, type Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { PeoplePicker } from '../../src/components/rooms/PeoplePicker'
import { steppedProjectFolder } from '../../src/components/rooms/MakeProjectDialog'
import { setNavigator } from '../../src/lib/nav'
import { useProjects } from '../../src/store/projects'
import { usePeople } from '../../src/store/people'
import { useRooms } from '../../src/store/rooms'
import { useSession } from '../../src/store/session'
import { act } from 'react'
import { FakeElement, FakeEvent, installDom, mount, removeDom } from './dom-host'
import { BEN, CY, ME, room } from './rooms-fixtures'

const ko = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ko', k, p)
const GROUP = { id: uuidv7(), name: '디자인팀' }
const LONG = { id: 'long', name: '아주아주긴이름을가진디자인팀의팀장님' }
const team = room({ kind: 'team', groupId: GROUP.id, name: GROUP.name })
// a group an admin sees in Admin › Groups whose channel is not in their list; one of its members' accounts is gone
const OTHER = { id: uuidv7(), name: '영업팀' }
const me = { user: { id: ME.id, username: ME.id, name: ME.name, email: null, role: 'member', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} }, groups: [GROUP],
  team: { name: 'Acme', defaultLocale: 'ko' }, session: { id: uuidv7(), client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' }, server: { version: '0', dev: false } } as unknown as Me

const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const sent: { key: string; body: unknown; url: string }[] = []
const PROJECT_ROOM = room({ kind: 'group', name: '출시 준비', peers: [BEN], projectRoom: true })
const MADE = { id: uuidv7(), name: '출시 준비', folderPath: 'projects/출시 준비', instructions: '', createdBy: { id: ME.id, name: ME.name }, createdAt: '2026-11-22T00:00:00.000Z', canEdit: true }
// a team project I see whose folder is projects/주간 회의 (the taken-name hint)
const WEEKLY = { ...MADE, id: uuidv7(), name: '주간 회의', folderPath: 'projects/주간 회의' }
// guests: one whose project place is taken, one in a group chat only (a project place free)
const GINA = { id: 'gina', name: 'Gina', guest: true, guestPlaces: [{ kind: 'project' as const, name: 'Launch' }] }
const RHEA = { id: 'rhea', name: 'Rhea', guest: true, guestPlaces: [{ kind: 'room' as const, name: '견적' }] }
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    sent.push({ key, body, url: String(input) })
    if (key === 'GET /api/projects') return json({ items: [WEEKLY] })
    if (key === 'POST /api/projects') return json({ ...MADE, name: body.name }, 201)
    if (key === `POST /api/projects/${MADE.id}/room`) return json(PROJECT_ROOM)
    if (key === 'GET /api/admin/groups') return json({ items: [{ id: OTHER.id, name: OTHER.name, description: null, memberIds: [ME.id, BEN.id, CY.id, 'gone'] }] })
    if (key === `GET /api/rooms/${team.id}/members`) return json({ items: [ME, BEN, CY].map((user) => ({ user, joinedAt: '2026-11-05T00:00:00.000Z' })) })
    if (key === 'POST /api/rooms') return json(room({ kind: body.kind, name: body.name ?? null, peers: [BEN] }), 201)
    if (key.startsWith('POST /api/rooms/') && key.endsWith('/members')) return json(room({ kind: 'group' }))
    return json({ error: { code: 'not_found', message: key } }, 404)
  }) as unknown as typeof fetch
})
afterEach(() => {
  sent.length = 0
  useRooms.getState().reset()
  usePeople.setState({ people: null, byId: {}, loaded: false, failed: false })
  useProjects.getState().reset()
  useSession.setState({ status })
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale })
})

async function open(mode?: Parameters<typeof PeoplePicker>[0]['mode'], who: Me = me, extra: { id: string; name: string }[] = []) {
  useSession.setState({ status: { kind: 'signed-in', me: who } } as never)
  const people = [ME, BEN, CY, LONG, ...extra]
  usePeople.setState({ people, byId: Object.fromEntries(people.map((p) => [p.id, p])), loaded: true, failed: false })
  useRooms.setState({ rooms: [team], loaded: true })
  const m = await mount(<MemoryRouter><PeoplePicker open onClose={() => {}} mode={mode} /></MemoryRouter>)
  await m.until(() => m.find('picker-groups'), 'the groups section')
  const rowOf = (testid: string, text: string) => m.container.ownerDocument!.body.querySelectorAll(`[data-testid="${testid}"]`).find((r) => (r.textContent ?? '').includes(text))!
  // a click on a checkbox turns it over before its handlers run (the browser's own step, which the fake DOM leaves out)
  const tick = async (testid: string, text: string) => {
    const box = rowOf(testid, text).querySelector('[data-testid="picker-tick"]')!
    const checked = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'checked')!
    await act(async () => {
      checked.set!.call(box, !checked.get!.call(box))
      box.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }))
    })
  }
  return { m, tick, rowOf }
}

test('one person ticked opens our DM; the name field shows only with two or more', async () => {
  const { m, tick } = await open()
  try {
    expect(m.get('picker-go').hasAttribute('disabled')).toBe(true)
    await tick('people-row', 'Ben')
    expect(m.get('picker-go').textContent).toBe(ko('rooms.picker.start'))
    expect(m.find('picker-name')).toBeNull()
    expect(m.get('picker-count').textContent).toBe(ko('rooms.picker.selected', { n: 1 }))
    await m.click('picker-go')
    await m.until(() => sent.find((s) => s.key === 'POST /api/rooms'), 'the request')
    expect(sent.find((s) => s.key === 'POST /api/rooms')!.body).toEqual({ kind: 'dm', userId: BEN.id })
  } finally {
    await m.unmount()
  }
})

test('New message: a group ticks its people at once (me left out); two or more make a group DM, its optional name left empty', async () => {
  const { m, tick, rowOf } = await open()
  try {
    // channels are under the Chats list's word for them, each with the count its header shows: the team room's
    // memberCount, me included, in the same word (TC-3935); ticking it ticks the two others
    expect(m.container.ownerDocument!.body.textContent).toContain(ko('rooms.section.team'))
    expect(rowOf('picker-group', GROUP.name).textContent).toContain(ko('rooms.members', { n: team.memberCount }))
    expect(team.memberCount).toBe(3)
    expect(m.container.ownerDocument!.body.textContent).toContain(ko('rooms.newChat'))
    // I am never in the list
    expect(m.container.ownerDocument!.body.querySelectorAll('[data-testid="people-row"]').map((r) => r.textContent)).not.toContain(ME.name)
    await tick('picker-group', GROUP.name)
    expect(m.get('picker-count').textContent).toBe(ko('rooms.picker.selected', { n: 2 }))
    expect(m.get('picker-go').textContent).toBe(ko('rooms.picker.start'))
    // two or more: the optional name (docs/decisions/20261212-group-dm-name-on-create.md), the people's names as its
    // placeholder, the title the room gets without one
    expect(m.get('picker-group-name').textContent).toBe(ko('rooms.picker.nameOptional'))
    expect(m.get('picker-name').getAttribute('placeholder')).toBe(`${BEN.name}${ko('rooms.nameSep')}${CY.name}`)
    await tick('people-row', LONG.name)
    await m.click('picker-go')
    await m.until(() => sent.find((s) => s.key === 'POST /api/rooms'), 'the request')
    expect(sent.find((s) => s.key === 'POST /api/rooms')!.body).toEqual({ kind: 'group', userIds: [BEN.id, CY.id, LONG.id] })
  } finally {
    await m.unmount()
  }
})

test('New message names a group chat while making it; one person left is the DM, sent without the name', async () => {
  const { m, tick } = await open()
  try {
    await tick('people-row', BEN.name)
    await tick('people-row', CY.name)
    await m.type('picker-name', '  주간 회의 ')
    // back to one person: no name field, and the 1:1 DM gets no name
    await tick('people-row', CY.name)
    expect(m.find('picker-name')).toBeNull()
    await tick('people-row', CY.name)
    // the name typed is still there when the second person comes back
    expect(m.get('picker-name').getAttribute('value') ?? (m.get('picker-name') as unknown as { value: string }).value).toBe('  주간 회의 ')
    await m.click('picker-go')
    await m.until(() => sent.find((s) => s.key === 'POST /api/rooms'), 'the request')
    expect(sent.find((s) => s.key === 'POST /api/rooms')!.body).toEqual({ kind: 'group', userIds: [BEN.id, CY.id], name: '주간 회의' })
  } finally {
    await m.unmount()
  }
  sent.length = 0
  useRooms.getState().reset()
  const one = await open()
  try {
    await one.tick('people-row', BEN.name)
    await one.tick('people-row', CY.name)
    await one.m.type('picker-name', '둘이서')
    await one.tick('people-row', CY.name)
    await one.m.click('picker-go')
    await one.m.until(() => sent.find((s) => s.key === 'POST /api/rooms'), 'the request')
    expect(sent.find((s) => s.key === 'POST /api/rooms')!.body).toEqual({ kind: 'dm', userId: BEN.id })
  } finally {
    await one.m.unmount()
  }
})

test('Create a channel: the name is required; one person is enough; it is sent with the name (a private channel)', async () => {
  const { m, tick } = await open({ kind: 'channel' })
  try {
    expect(m.container.ownerDocument!.body.textContent).toContain(ko('rooms.section.newChannel'))
    await tick('people-row', BEN.name)
    expect(m.get('picker-go').textContent).toBe(ko('rooms.picker.createPrivate'))
    // no name yet: nothing to create
    expect(m.get('picker-go').getAttribute('disabled')).not.toBeNull()
    await m.type('picker-name', '  주간 회의 ')
    expect(m.get('picker-go').getAttribute('disabled')).toBeNull()
    await m.click('picker-go')
    await m.until(() => sent.find((s) => s.key === 'POST /api/rooms'), 'the request')
    expect(sent.find((s) => s.key === 'POST /api/rooms')!.body).toEqual({ kind: 'group', userIds: [BEN.id], name: '주간 회의' })
  } finally {
    await m.unmount()
  }
})

test('a group ticked again unticks its people; a DM\'s invite starts with the other person ticked', async () => {
  const { m, tick } = await open({ kind: 'new', preselect: [BEN.id] })
  try {
    expect(m.get('picker-count').textContent).toBe(ko('rooms.picker.selected', { n: 1 }))
    await tick('picker-group', GROUP.name)
    expect(m.get('picker-count').textContent).toBe(ko('rooms.picker.selected', { n: 2 }))
    await tick('picker-group', GROUP.name)
    expect(m.get('picker-count').textContent).toBe('')
  } finally {
    await m.unmount()
  }
})

test('inviting into a group chat leaves out the people already in it', async () => {
  const chat = room({ kind: 'group', name: null, memberCount: 2, peers: [BEN] })
  useRooms.setState({ members: { [chat.id]: [ME, BEN].map((user) => ({ user, joinedAt: '2026-11-05T00:00:00.000Z' })) } })
  const { m, tick } = await open({ kind: 'invite', roomId: chat.id })
  try {
    const names = m.container.ownerDocument!.body.querySelectorAll('[data-testid="people-row"]').map((r) => r.textContent ?? '')
    expect(names.some((n) => n.includes('Ben'))).toBe(false)
    expect(names.some((n) => n.includes('Cy Park'))).toBe(true)
    expect(m.find('picker-name')).toBeNull()
    await tick('people-row', 'Cy Park')
    expect(m.get('picker-go').textContent).toBe(ko('rooms.info.addPeople'))
    await m.click('picker-go')
    await m.until(() => sent.find((s) => s.key === `POST /api/rooms/${chat.id}/members`), 'the request')
    expect(sent.find((s) => s.key === `POST /api/rooms/${chat.id}/members`)!.body).toEqual({ userIds: [CY.id] })
  } finally {
    await m.unmount()
  }
})

test("a DM's 초대하기 whose other person is gone ticks nobody: no count, nothing to send", async () => {
  const { m } = await open({ kind: 'new', preselect: ['gone-person'] })
  try {
    expect(m.get('picker-count').textContent).toBe('')
    expect(m.get('picker-go').hasAttribute('disabled')).toBe(true)
  } finally {
    await m.unmount()
  }
})

test('an admin\'s group whose channel is not in their list counts its active people, me included, as a channel header would (TC-3935)', async () => {
  const admin = { ...me, user: { ...me.user, role: 'admin' } } as unknown as Me
  const { m, rowOf } = await open(undefined, admin)
  try {
    expect(rowOf('picker-group', OTHER.name).textContent).toContain(ko('rooms.members', { n: 3 }))
  } finally {
    await m.unmount()
  }
})

// a team that lets members make team projects
const maker = { ...me, team: { ...me.team, projectCreators: 'members' } } as unknown as Me
/** a click on a plain checkbox (the fake DOM leaves out the browser's own turn-over) */
async function check(m: Awaited<ReturnType<typeof open>>['m'], testid: string) {
  const box = m.get(testid)
  const checked = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'checked')!
  await act(async () => {
    checked.set!.call(box, !checked.get!.call(box))
    box.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }))
  })
}

describe('Create a channel: Make it a project', () => {
  test('only for whoever may make team projects, never in New message; off by default', async () => {
    const a = await open({ kind: 'channel' })
    try { expect(a.m.find('picker-as-project')).toBeNull() } finally { await a.m.unmount() }
    const b = await open(undefined, maker)
    try { expect(b.m.find('picker-as-project')).toBeNull() } finally { await b.m.unmount() }
    const c = await open({ kind: 'channel' }, maker)
    try {
      expect(c.m.get('picker-as-project').textContent).toBe(ko('rooms.picker.asProject') + ko('rooms.picker.asProjectHint'))
      expect(Object.getOwnPropertyDescriptor(FakeElement.prototype, 'checked')!.get!.call(c.m.get('picker-as-project-tick'))).toBe(false)
    } finally { await c.m.unmount() }
  })

  test('ticked: Create project makes the team project with the people picked, then opens its room listed (no channel)', async () => {
    const went: string[] = []
    setNavigator((to) => went.push(to))
    const { m, tick } = await open({ kind: 'channel' }, maker)
    try {
      await check(m, 'picker-as-project-tick')
      await tick('people-row', BEN.name)
      expect(m.get('picker-go').textContent).toBe(ko('rooms.picker.createProject'))
      await m.type('picker-name', ' 출시 준비 ')
      await m.click('picker-go')
      await m.until(() => went.length, 'the room opened')
      expect(sent.find((s) => s.key === 'POST /api/projects')!.body).toEqual({ name: '출시 준비', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: BEN.id }] })
      expect(sent.find((s) => s.key === `POST /api/projects/${MADE.id}/room`)!.url).toContain('listed=1')
      expect(sent.some((s) => s.key === 'POST /api/rooms')).toBe(false)
      expect(went).toEqual([`/rooms/${PROJECT_ROOM.id}`])
    } finally {
      setNavigator(null)
      await m.unmount()
    }
  })

  test('a name a team project I see has: the "-2" hint; a reserved name: refused; unticked: neither', async () => {
    const { m, tick } = await open({ kind: 'channel' }, maker)
    try {
      await tick('people-row', BEN.name)
      await m.type('picker-name', '주간 회의')
      expect(m.find('picker-name-taken')).toBeNull()
      await check(m, 'picker-as-project-tick')
      await m.until(() => m.find('picker-name-taken'), 'the hint')
      expect(m.get('picker-name-taken').textContent).toBe(ko('rooms.makeProject.nameTaken', { name: '주간 회의', folder: '주간 회의-\u20602' }))
      expect(m.get('picker-go').getAttribute('disabled')).toBeNull()
      await m.type('picker-name', 'CLAUDE.md')
      expect(m.get('picker-name-error').textContent).toBe(ko('rooms.makeProject.nameReserved'))
      expect(m.get('picker-go').getAttribute('disabled')).not.toBeNull()
      await check(m, 'picker-as-project-tick')
      expect(m.find('picker-name-error')).toBeNull()
      expect(m.get('picker-go').getAttribute('disabled')).toBeNull()
    } finally { await m.unmount() }
  })

  test('guests: a channel takes none; a project takes one whose project place is free, never one in another project', async () => {
    const { m, tick, rowOf } = await open({ kind: 'channel' }, maker, [GINA, RHEA])
    try {
      await tick('people-row', RHEA.name)
      // a private channel: not Rhea, whose one chat place is '견적' already (the words say who, where and what to do;
      // a guest in a project only may come: final-qa-b-1204.test.tsx)
      expect(m.get('picker-count').textContent).toContain(ko('guest.picker.inPlace', { name: 'Rhea', place: '견적' }))
      expect(m.get('picker-count').textContent).toContain(ko('guest.picker.rule'))
      expect(m.get('picker-go').getAttribute('disabled')).not.toBeNull()
      await check(m, 'picker-as-project-tick')
      // a project: Rhea (a group chat only) can come; Gina (in another project) is greyed out with no tick
      expect(m.get('picker-count').textContent).toBe(ko('rooms.picker.selected', { n: 1 }))
      await m.type('picker-name', '견적 프로젝트')
      expect(m.get('picker-go').getAttribute('disabled')).toBeNull()
      const gina = rowOf('people-row', GINA.name)
      expect(gina.getAttribute('data-testid')).toBe('people-row')
      expect(gina.querySelector('[data-testid="picker-tick"]')).toBeNull()
      expect(gina.textContent).toContain(ko('guest.inProject', { place: 'Launch' }))
    } finally { await m.unmount() }
  })
})

test('New message (QA 12-04 NEW-B-10): a guest in a project only joins a group chat; one whose chat place is taken is refused with who, where and what to do', async () => {
  // Gina holds a project only: her chat place is free (server auth/guests.ts claimGuestRoom gives her this one)
  {
    const { m, tick } = await open(undefined, me, [GINA, RHEA])
    try {
      await tick('people-row', GINA.name)
      await tick('people-row', 'Ben')
      expect(m.get('picker-count').textContent).toBe(ko('rooms.picker.selected', { n: 2 }))
      expect(m.get('picker-go').getAttribute('disabled')).toBeNull()
      await m.click('picker-go')
      await m.until(() => sent.find((x) => x.key === 'POST /api/rooms'), 'the group sent')
      expect(sent.find((x) => x.key === 'POST /api/rooms')!.body).toEqual({ kind: 'group', userIds: [GINA.id, BEN.id] })
    } finally { await m.unmount() }
  }
  sent.length = 0
  // Rhea is in '견적' already: the button stays off, the words name her, the place, the rule and what a member can do
  const { m, tick } = await open(undefined, me, [GINA, RHEA])
  try {
    await tick('people-row', RHEA.name)
    await tick('people-row', 'Ben')
    expect(m.get('picker-go').getAttribute('disabled')).not.toBeNull()
    expect(m.get('picker-count').textContent).toBe([ko('guest.picker.inPlace', { name: 'Rhea', place: '견적' }), ko('guest.picker.rule'), ko('guest.picker.doMember')].join(' '))
    expect(m.get('picker-count').getAttribute('role')).toBe('alert')
  } finally { await m.unmount() }
})

test('the folder a new team project gets: the name, or "-2", "-3" past the team projects I see (letter case aside)', () => {
  expect(steppedProjectFolder('Launch', ['projects/Other'])).toBeNull()
  expect(steppedProjectFolder(' Launch ', ['projects/launch'])).toBe('Launch-2')
  expect(steppedProjectFolder('Launch', ['projects/Launch', 'projects/Launch-2'])).toBe('Launch-3')
  // only team projects' folders count (a personal one is elsewhere)
  expect(steppedProjectFolder('Launch', ['users/ada/projects/Launch'])).toBeNull()
  expect(steppedProjectFolder('  ', ['projects/Launch'])).toBeNull()
})
