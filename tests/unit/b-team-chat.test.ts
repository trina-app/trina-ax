// The team setting teamChat (server/src/admin/team-chat.ts; docs/decisions/20261209-simple-member-ui.md, plan Phase
// 1a): its one-time default (2 people with real messages in non-project rooms in 30 days → shown, else hidden; stored
// once, never flipped by itself), Me.team.teamChat (never a guest's), the AI's room tools while hidden (no rooms list,
// no post_to_room; room_read and room_file stay), and the welcome card's count without "Say hi".
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, uuidv7 } from '@mycel/shared/api'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { addMember, harness, withOwner, type Harness as AHarness } from './a-lib'
import { getSetting, setSetting } from '../../server/src/admin/settings'
import { ensureTeamChat, TEAM_CHAT_KEY, teamChatDefault, teamChatHidden } from '../../server/src/admin/team-chat'
import { countedDone } from '../../server/src/onboarding/member-welcome'
import { postToRoomOff } from '../../server/src/chat/post-to-room'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
let h: Harness
let alice: TestSocket
const DAY = 86_400_000
const NOW = Date.parse('2026-12-09T12:00:00Z')
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString()

beforeAll(async () => {
  h = await startHarness({ name: 'b-team-chat' })
  alice = await h.ws('alice', { windowId: 'win-alice' }); await alice.next('hello')
})
afterAll(async () => { alice?.close(); await h?.close() })

let seq = 0
function room(kind: 'all' | 'team' | 'group' | 'dm', project = false): string {
  const db = h.ctx.db
  const id = uuidv7()
  db.query('INSERT INTO rooms (id, kind, created_at, activity_at) VALUES (?, ?, ?, ?)').run(id, kind, iso(40), iso(40))
  if (project) {
    const p = uuidv7()
    db.query('INSERT INTO projects (id, name, folder_path, created_by, created_at) VALUES (?,?,?,?,?)').run(p, `P ${id}`, `projects/p-${id}`, 'alice', iso(40))
    db.query('INSERT INTO room_project_links (room_id, project_id, linked_by, linked_at) VALUES (?, ?, ?, ?)').run(id, p, 'alice', iso(40))
  }
  return id
}
function say(roomId: string, author: string | null, body: string, daysAgo: number, o: { ai?: boolean; event?: boolean; app?: boolean; deleted?: boolean } = {}) {
  h.ctx.db.query('INSERT INTO room_messages (id, room_id, seq, author_kind, author_id, body, created_at, event, app_id, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(uuidv7(), roomId, ++seq, o.ai ? 'ai' : 'user', author, body, iso(daysAgo), o.event ? '{"type":"added"}' : null, o.app ? 'app-1' : null, o.deleted ? iso(daysAgo) : null)
}
const clean = () => {
  const db = h.ctx.db
  db.query('DELETE FROM room_messages').run()
  db.query('DELETE FROM room_project_links').run()
  db.query("DELETE FROM rooms WHERE kind <> 'all'").run()
  db.query("DELETE FROM settings WHERE key = 'teamChat'").run()
}

describe('the one-time default', () => {
  beforeEach(clean)
  test('a new team (no messages) starts hidden', () => {
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
  })
  test('2 different people in a group, channel or DM in the last 30 days: shown', () => {
    const r = room('team')
    say(r, 'alice', 'morning', 3)
    say(room('dm'), 'bob', 'ok', 29)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('shown')
  })
  test('one person alone, however much they wrote: hidden', () => {
    const r = room('group')
    for (let i = 0; i < 5; i++) say(r, 'alice', `note ${i}`, 1)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
  })
  test('older than 30 days does not count', () => {
    const r = room('team')
    say(r, 'alice', 'hi', 2)
    say(r, 'bob', 'old', 31)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
  })
  test('only "Say hi" posts in the everyone room: hidden', () => {
    const all = (h.ctx.db.query("SELECT id FROM rooms WHERE kind = 'all'").get() as { id: string } | null)?.id ?? room('all')
    say(all, 'alice', "👋 Hi, I'm Alice Kim", 1)
    say(all, 'bob', '👋 안녕하세요, Bob Lee입니다', 1)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
    // a real line in the everyone room counts
    say(all, 'bob', 'Lunch at noon?', 1)
    say(all, 'alice', 'Sure', 1)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('shown')
  })
  test('system, app, AI and deleted posts do not count', () => {
    const r = room('team')
    say(r, 'alice', 'hello', 1)
    say(r, 'bob', '', 1, { event: true })
    say(r, null, 'Build failed', 1, { app: true })
    say(r, 'carol', 'An answer', 1, { ai: true })
    say(r, 'dana', 'oops', 1, { deleted: true })
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
  })
  test('only project rooms: hidden', () => {
    const r = room('team', true)
    say(r, 'alice', 'plan', 1)
    say(r, 'bob', 'agreed', 1)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
  })
  test('stored once, and never flipped by itself', () => {
    const r = room('team')
    say(r, 'alice', 'a', 1)
    say(r, 'bob', 'b', 1)
    expect(ensureTeamChat(h.ctx.db, NOW)).toBe('shown')
    expect(getSetting<string>(h.ctx.db, TEAM_CHAT_KEY)).toBe('shown')
    // the rooms go quiet: the next start keeps what was stored
    h.ctx.db.query('DELETE FROM room_messages').run()
    expect(ensureTeamChat(h.ctx.db, NOW + 60 * DAY)).toBeNull()
    expect(getSetting<string>(h.ctx.db, TEAM_CHAT_KEY)).toBe('shown')
  })
})

describe('Me, the switch and the AI tools', () => {
  beforeAll(clean)
  test('hidden: a member\'s turn has no rooms or post_to_room; room_read and room_file stay', async () => {
    setSetting(h.ctx.db, TEAM_CHAT_KEY, 'hidden')
    const c = await h.api('alice').call(API.createChat, { body: { engine: 'claude-code' } })
    const tools = String((await ask(h, alice, 'alice', c.id, fake({ echo: 'tools' }))).done.content).trim().split(',')
    expect(tools).not.toContain('rooms')
    expect(tools).not.toContain('post_to_room')
    expect(tools).toContain('room_read')
    expect(tools).toContain('room_file')
    // reached anyway (a stale tool list): refused with its own reason
    const exec = { restricted: false, templateRun: false, spec: { userId: 'alice', chatId: c.id, turnId: 't', locale: 'en', clientKind: 'web' }, rt: { db: h.ctx.db } } as unknown as Parameters<typeof postToRoomOff>[0]
    expect(postToRoomOff(exec)?.summary).toBe('post_to_room -> refused: team chat hidden')
  })

  test('shown: the same turn has both again', async () => {
    setSetting(h.ctx.db, TEAM_CHAT_KEY, 'shown')
    const c = await h.api('alice').call(API.createChat, { body: { engine: 'claude-code' } })
    const tools = String((await ask(h, alice, 'alice', c.id, fake({ echo: 'tools' }))).done.content).trim().split(',')
    expect(tools).toContain('rooms')
    expect(tools).toContain('post_to_room')
  })
})

describe('the welcome card while hidden', () => {
  const steps = { rooms: true as const, hi: false, photo: false, asked: true, files: false, tools: true }
  test('a member is all set without "Say hi" while rooms are hidden, not while shown', () => {
    expect(countedDone('member', steps, false, true)).toBe(true)
    expect(countedDone('member', steps, false, false)).toBe(false)
  })
})

describe('the switch and Me.team.teamChat', () => {
  let a: AHarness
  afterAll(async () => { await a?.close() })
  test('an admin switches it (a notice tells every window); Me says hidden to members and admins, never to a guest', async () => {
    a = await harness('team-chat-me')
    const owner = await withOwner(a)
    const admin = await addMember(a, owner, { username: 'adam', role: 'admin' })
    const member = await addMember(a, owner, { username: 'mia', role: 'member' })
    expect((await member.client.call('GET', '/api/me')).team.teamChat).toBeUndefined()
    const s = await admin.client.call('PATCH', '/api/admin/settings', { teamChat: 'hidden' })
    expect(s.teamChat).toBe('hidden')
    expect(teamChatHidden(a.ctx.db)).toBe(true)
    expect(a.hub.events.some((e) => (e.data as { data?: { code?: string } })?.data?.code === 'team_chat_changed')).toBe(true)
    expect((await member.client.call('GET', '/api/me')).team.teamChat).toBe('hidden')
    expect((await admin.client.call('GET', '/api/me')).team.teamChat).toBe('hidden')
    // a guest: their place is their room or project, so they are never told
    a.ctx.db.query("UPDATE users SET guest = 1, role = 'member' WHERE id = ?").run(member.id)
    a.ctx.db.query("INSERT INTO rooms (id, kind, created_at, activity_at) VALUES ('g-room', 'group', ?, ?)").run(iso(1), iso(1))
    a.ctx.db.query("INSERT INTO guests (user_id, place_kind, place_id, ai, created_at) VALUES (?, 'room', 'g-room', 'none', ?)").run(member.id, iso(1))
    expect((await member.client.call('GET', '/api/me')).team.teamChat).toBeUndefined()
  })
})
