// "/invite @name" in a room's message box, as in Slack (docs/decisions/20261214-room-slash-invite.md;
// lib/roomCommands.ts, components/rooms/useSlashMenu.tsx, RoomComposer.tsx): "/" lists the command where Add people is
// offered; picked, the box reads "/invite @" and the "@" list offers the team's people who are not here; send adds them
// with Add people's call (POST /api/rooms/:id/members) and sends no message. Each refusal is one line in the box, the text
// kept: a name nobody has, someone already here, a DM or a channel or a project's room, a guest, a guest whose one place
// is taken. A message that only starts with "/" is sent as before.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { uuidv7, type Me, type Person, type Room, type UserRef } from '@mycel/shared/api'
import { LOCALES, translate, useLocaleStore } from '../../src/i18n'
import { RoomComposer } from '../../src/components/rooms/RoomComposer'
import { isInvite, matchCommands, parseInvite, slashQuery } from '../../src/lib/roomCommands'
import { placeKey, roomDrafts, useRooms } from '../../src/store/rooms'
import { usePeople } from '../../src/store/people'
import { useSession } from '../../src/store/session'
import { FakeElement, FakeEvent, installDom, mount as mountInDom, removeDom, type Mounted } from './dom-host'
import { BEN, CY, ME, at, message, room } from './rooms-fixtures'

const en = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('en', k, p)
const DAN = { id: 'dan', name: 'Dan Lee' }
const EVE = { id: 'eve', name: 'Eve' }

describe('the words (lib/roomCommands.ts)', () => {
  test('"/" and the start of a word, and nothing else, is a command being typed', () => {
    expect(slashQuery('/', null)).toBe('')
    expect(slashQuery('/inv', null)).toBe('inv')
    expect(slashQuery('/INV', 4)).toBe('inv')
    expect(slashQuery('/inv', 2)).toBeNull()
    expect(slashQuery('/invite @', null)).toBeNull()
    expect(slashQuery('a /inv', null)).toBeNull()
    expect(matchCommands('in', ['invite'])).toEqual(['invite'])
    expect(matchCommands('x', ['invite'])).toEqual([])
    expect(matchCommands('', [])).toEqual([])
  })

  test('only "/invite" as a word is an invite', () => {
    for (const s of ['/invite', '/invite @Ben', '/Invite @Ben', '/invite\n@Ben']) expect({ s, yes: isInvite(s) }).toEqual({ s, yes: true })
    for (const s of ['/invited', 'invite @Ben', '/usr/bin', 'hi /invite @Ben', ' /invite is broken?', '']) expect({ s, yes: isInvite(s) }).toEqual({ s, yes: false })
  })

  test('picked names count as themselves; typed ones by the whole name, the longest first, not case-sensitive', () => {
    const team = [BEN, CY, { id: 'c2', name: 'Cy' }, DAN]
    expect(parseInvite('/invite @Ben', [{ start: 8, end: 12, kind: 'person', id: 'ben' }], team)).toEqual({ ids: ['ben'], unknown: [] })
    expect(parseInvite('/invite @cy park, @Cy @dan lee', [], team)).toEqual({ ids: ['cy', 'c2', 'dan'], unknown: [] })
    expect(parseInvite('/invite Ben @Zed @Cy Parker @', [], team)).toEqual({ ids: ['ben', 'c2'], unknown: ['@Zed', 'Parker'] })
    // the same person twice is once; nobody named is an empty list
    expect(parseInvite('/invite @Ben @ben', [], team)).toEqual({ ids: ['ben'], unknown: [] })
    expect(parseInvite('/invite   ', [], team)).toEqual({ ids: [], unknown: [] })
    expect(parseInvite('hello @Ben', [], team)).toEqual({ ids: [], unknown: [] })
  })

  test('every language has the words', () => {
    for (const l of LOCALES) for (const k of ['rooms.slash.inviteHint', 'rooms.slash.unknown', 'rooms.slash.already', 'rooms.slash.notDm'] as const) {
      expect({ l: l.id, k, has: translate(l.id, k, { names: 'X' }) !== k }).toEqual({ l: l.id, k, has: true })
    }
  })
})

// ---------------- the box ----------------
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const realFetch = globalThis.fetch
const live = new Set<Mounted>()
const WAIT = 4000
const DOM_TEST_MS = 20_000
let sent: { body: string }[] = []
let invited: { userIds: string[] }[] = []
/** what POST /api/rooms/:id/members answers instead of the room: a refusal */
let inviteRefusal: { status: number; body: unknown } | null = null
/** POST /api/rooms/:id/members waits for this before it answers */
let inviteGate: Promise<void> | null = null

beforeAll(() => { installDom() })
beforeEach(() => { useLocaleStore.setState({ locale: 'en' }) })
afterEach(async () => {
  for (const m of [...live].reverse()) await m.unmount()
  globalThis.fetch = realFetch
  useSession.setState({ status })
  useRooms.getState().reset()
  usePeople.getState().reset()
  useLocaleStore.setState({ locale })
  inviteRefusal = null
  inviteGate = null
})
afterAll(() => { removeDom() })

const setValue = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'value')!.set!
type Box = FakeElement & { value: string; selectionStart: number; selectionEnd: number }
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })

async function open(o: { kind?: Room['kind']; role?: 'owner' | 'admin' | 'member' | 'guest'; members?: UserRef[]; team?: Person[]; project?: boolean; thread?: boolean } = {}) {
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: ME.id, name: ME.name, role: o.role ?? 'member', prefs: {} }, server: {} } as unknown as Me } })
  const members = o.members ?? [ME, BEN, CY]
  const kind = o.kind ?? 'group'
  const r = room({ kind, ...(kind === 'team' ? {} : { groupId: null }), name: kind === 'group' ? 'launch' : kind === 'team' ? 'design' : null, memberCount: members.length, ...(o.project ? { projectRoom: true } : {}) })
  sent = []
  invited = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://team.localhost').pathname
    if (init?.method === 'POST' && path === `/api/rooms/${r.id}/messages`) {
      const b = JSON.parse(String(init.body))
      sent.push(b)
      return json(message({ roomId: r.id, seq: 9, author: ME, body: b.body }), 201)
    }
    if (init?.method === 'POST' && path === `/api/rooms/${r.id}/members`) {
      const b = JSON.parse(String(init.body))
      invited.push(b)
      if (inviteGate) await inviteGate
      if (inviteRefusal) return json(inviteRefusal.body, inviteRefusal.status)
      return json({ ...r, memberCount: members.length + b.userIds.length })
    }
    if (path === `/api/rooms/${r.id}/members`) return json({ items: [...members, ...invited.flatMap((i) => i.userIds.map((id) => ({ id, name: id })))].map((user) => ({ user, joinedAt: at(0) })) })
    if (path === '/api/people') return json({ people: o.team ?? [BEN, CY, DAN, EVE] })
    return json({ error: { code: 'not_found', message: 'no' } }, 404)
  }) as typeof fetch
  useRooms.setState({ rooms: [r], loaded: true, openRoomId: r.id, members: { [r.id]: members.map((user) => ({ user, joinedAt: at(0) })) } })
  usePeople.setState({ people: o.team ?? [BEN, CY, DAN, EVE], loaded: true, byId: Object.fromEntries((o.team ?? [BEN, CY, DAN, EVE]).map((p) => [p.id, p])) })
  const m = await mountInDom(<RoomComposer roomId={r.id} threadRootId={o.thread ? uuidv7() : null} members={members} meId={ME.id} onSent={() => {}} />)
  live.add(m)
  const box = m.get('room-input') as Box
  await act(async () => {
    box.focus()
    box.dispatchEvent(new FakeEvent('focusin', { bubbles: true }))
  })
  return { m, box, r }
}
async function typeText(box: Box, s: string) {
  await act(async () => {
    const at = box.selectionEnd ?? box.value.length
    box.setSelectionRange(at, at)
    box.dispatchEvent(Object.assign(new FakeEvent('beforeinput', { bubbles: true, cancelable: true }), { inputType: 'insertText' }))
    setValue.call(box, box.value.slice(0, at) + s + box.value.slice(at))
    box.setSelectionRange(at + s.length, at + s.length)
    box.dispatchEvent(new FakeEvent('input', { bubbles: true }))
    box.dispatchEvent(new FakeEvent('keyup', { bubbles: true }))
  })
}
async function key(box: Box, k: string) {
  let ok = true
  await act(async () => { ok = box.dispatchEvent(new FakeEvent('keydown', { bubbles: true, cancelable: true, key: k })) })
  return ok
}
const slashRows = (m: Mounted) => (m.find('slash-menu')?.querySelectorAll('[data-testid="slash-option"]') ?? []).map((b) => b.textContent)
const mentionRows = (m: Mounted) => (m.find('mention-menu')?.querySelectorAll('[data-testid="mention-option"]') ?? []).map((b) => b.textContent)
const note = (m: Mounted) => m.find('room-command-note')

test('"/" lists /invite; picked, the "@" list offers the team\'s people who are not here; send adds them, no message', async () => {
  const { m, box } = await open()
  await typeText(box, '/')
  await m.until(() => m.find('slash-menu'), 'the command list', WAIT)
  expect(slashRows(m)).toEqual([`/invite${en('rooms.slash.inviteArgs')}${en('rooms.slash.inviteHint')}`])
  expect(await key(box, 'Enter')).toBe(false)
  await m.settle()
  expect(box.value).toBe('/invite @')
  await m.until(() => m.find('mention-menu'), 'the @ list', WAIT)
  // not Ben or Cy (here already), not me, no "@everyone"
  expect(mentionRows(m)).toEqual(['DDan Lee', 'EEve'])
  await key(box, 'Enter')
  await m.settle()
  expect(box.value).toBe('/invite @Dan Lee ')
  await typeText(box, '@Ev')
  await m.until(() => mentionRows(m).length === 1, 'Eve in the list', WAIT)
  await key(box, 'Enter')
  await m.settle()
  await m.click('room-send')
  await m.until(() => invited.length > 0, 'the invite', WAIT)
  expect(invited).toEqual([{ userIds: ['dan', 'eve'] }])
  await m.until(() => box.value === '', 'the box empty again', WAIT)
  expect(sent).toEqual([])
  expect(note(m)).toBeNull()
}, DOM_TEST_MS)

test('a name typed out without the list counts; one already here is said, the others are still added', async () => {
  const { m, box } = await open()
  await typeText(box, '/invite @ben, dan lee')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => invited.length > 0, 'the invite', WAIT)
  expect(invited).toEqual([{ userIds: ['dan'] }])
  await m.until(() => note(m), 'the note', WAIT)
  expect(note(m)!.textContent).toBe(en('rooms.slash.already', { names: 'Ben' }))
  expect(note(m)!.getAttribute('data-tone')).toBe('info')
  // the next word typed puts it away
  await typeText(box, 'ok')
  expect(note(m)).toBeNull()
}, DOM_TEST_MS)

test('everyone already here, a name nobody has, nobody named: one line, nothing sent, the text kept', async () => {
  const { m, box } = await open()
  await typeText(box, '/invite @Ben @Ada')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => note(m), 'already here', WAIT)
  expect(note(m)!.textContent).toBe(en('rooms.slash.already', { names: 'Ben, Ada' }))
  expect(box.value).toBe('/invite @Ben @Ada')
  await act(async () => { setValue.call(box, ''); box.dispatchEvent(new FakeEvent('input', { bubbles: true })) })
  await typeText(box, '/invite @Zed @Dan Lee')
  await key(box, 'Escape')
  await m.click('room-send')
  await m.until(() => note(m), 'unknown', WAIT)
  expect(note(m)!.textContent).toBe(en('rooms.slash.unknown', { names: '@Zed' }))
  expect(note(m)!.getAttribute('role')).toBe('alert')
  await act(async () => { setValue.call(box, ''); box.dispatchEvent(new FakeEvent('input', { bubbles: true })) })
  await typeText(box, '/invite')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => note(m), 'nobody named', WAIT)
  expect(note(m)!.textContent).toBe(en('rooms.slash.inviteEmpty'))
  expect(invited).toEqual([])
  expect(sent).toEqual([])
}, DOM_TEST_MS)

test('where Add people is not offered: no command list, and /invite says why instead of sending', async () => {
  const cases: [Parameters<typeof open>[0], Parameters<typeof en>[0]][] = [
    [{ kind: 'dm', members: [ME, BEN] }, 'rooms.slash.notDm'],
    [{ kind: 'team' }, 'rooms.slash.notChannel'],
    [{ kind: 'all' }, 'rooms.slash.notAll'],
    [{ project: true }, 'rooms.slash.notProject'],
    [{ role: 'guest' }, 'rooms.slash.notGuest'],
  ]
  for (const [o, words] of cases) {
    const { m, box } = await open(o)
    await typeText(box, '/')
    await m.settle()
    expect({ o, list: !!m.find('slash-menu') }).toEqual({ o, list: false })
    // the "@" list stays the room's: nobody it could not add
    await typeText(box, 'invite @')
    await m.settle()
    expect({ o, dan: mentionRows(m).some((r) => r.includes('Dan Lee')) }).toEqual({ o, dan: false })
    await typeText(box, 'Dan Lee')
    await key(box, 'Escape')
    await key(box, 'Enter')
    await m.until(() => note(m), `the reason for ${JSON.stringify(o)}`, WAIT)
    expect({ o, text: note(m)!.textContent }).toEqual({ o, text: en(words) })
    expect({ o, invited, sent }).toEqual({ o, invited: [], sent: [] })
    await m.unmount()
    live.clear()
    useRooms.getState().reset()
  }
}, DOM_TEST_MS * 2)

test('a guest whose one place is taken: Add people\'s words, before or after the server says so', async () => {
  const guest: Person = { id: 'gus', name: 'Gus', guest: true, guestPlaces: [{ kind: 'room', id: uuidv7(), name: 'Quote prep' }] }
  const { m, box } = await open({ team: [BEN, CY, DAN, guest] })
  await typeText(box, '/invite @Gus')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => note(m), 'the guest line', WAIT)
  expect(note(m)!.textContent).toContain(translate('en', 'guest.picker.inPlace', { name: 'Gus', place: 'Quote prep' }))
  expect(invited).toEqual([])
  // the directory did not know: the server's 409 says it
  await act(async () => { setValue.call(box, ''); box.dispatchEvent(new FakeEvent('input', { bubbles: true })) })
  inviteRefusal = { status: 409, body: { error: { code: 'conflict', message: 'one place', params: { reason: 'guest_one_place', userId: 'dan' } } } }
  await typeText(box, '/invite @Dan Lee')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => note(m), 'the server refusal', WAIT)
  expect(note(m)!.textContent).toContain(translate('en', 'guest.picker.rule'))
  expect(box.value).toBe('/invite @Dan Lee')
}, DOM_TEST_MS)

test('in a thread too; a message that only starts with "/" is sent as before', async () => {
  const { m, box } = await open({ thread: true })
  await typeText(box, '/invite @Dan Lee')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => invited.length > 0, 'the invite from the thread', WAIT)
  expect(invited).toEqual([{ userIds: ['dan'] }])
  await m.until(() => box.value === '', 'the box empty', WAIT)
  await typeText(box, '/usr/bin is full')
  await key(box, 'Enter')
  await m.until(() => sent.length > 0, 'the message', WAIT)
  expect(sent[0]!.body).toBe('/usr/bin is full')
}, DOM_TEST_MS)

test('the box empties and its draft goes after an invite; a refusal that comes after more typing still shows', async () => {
  const { m, box, r } = await open()
  await typeText(box, '/invite @Dan Lee')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => box.value === '', 'the box empty', WAIT)
  expect(roomDrafts.has(placeKey(r.id, null))).toBe(false)
  // the server refuses (any reason) after the person typed on: the line is there, with what they typed
  let release = () => {}
  inviteGate = new Promise<void>((ok) => { release = ok })
  inviteRefusal = { status: 403, body: { error: { code: 'forbidden', message: 'Not allowed here' } } }
  await typeText(box, '/invite @Eve')
  await key(box, 'Escape')
  await key(box, 'Enter')
  await m.until(() => invited.length === 2, 'the second invite on its way', WAIT)
  await typeText(box, ' ')
  await act(async () => { release() })
  await m.until(() => note(m), 'the refusal', WAIT)
  expect(note(m)!.textContent).toBe('Not allowed here')
  expect(box.value).toBe('/invite @Eve ')
}, DOM_TEST_MS)
