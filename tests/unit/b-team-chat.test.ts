// The team setting teamChat (server/src/admin/team-chat.ts; docs/decisions/20261209-simple-member-ui.md, plan Phase
// 1a): its one-time default (2 people with real messages in non-project rooms in 30 days → shown, else hidden; stored
// once, never flipped by itself), Me.team.teamChat (never a guest's), the AI's room tools while hidden (the rooms list
// and post_to_room keep a project's own rooms only; room_read and room_file stay), and the welcome card's count without
// "Say hi".
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, uuidv7 } from '@mycel/shared/api'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { addMember, harness, withOwner, type Harness as AHarness } from './a-lib'
import { getSetting, setSetting } from '../../server/src/admin/settings'
import { ensureTeamChat, TEAM_CHAT_KEY, teamChatDefault, teamChatHidden } from '../../server/src/admin/team-chat'
import { roomMatchCount } from '../../server/src/rooms/reader'
import { roomKeep } from '../../server/src/chat/room-tools'
import { countedDone } from '../../server/src/onboarding/member-welcome'
import { TEAM_CHAT_HIDDEN_POST } from '../../server/src/chat/post-to-room'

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
    db.query("INSERT INTO room_project_links (room_id, project_id, linked_by, linked_at, mode) VALUES (?, ?, ?, ?, 'room')").run(id, p, 'alice', iso(40))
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
  test('a new team (nobody ever wrote in a room) starts shown: the setup steps ask, ON by default (20261213-team-chat-switch)', () => {
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('shown')
  })
  test('a team whose talk is older than 30 days, or one person\'s alone: hidden', () => {
    say(room('team'), 'alice', 'long ago', 60)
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
  test('only active members count: a guest or a disabled account is no second person', () => {
    const r = room('team')
    say(r, 'alice', 'hello', 1)
    say(r, 'erin', 'hi from a guest', 1)
    h.ctx.db.query('UPDATE users SET guest = 1 WHERE id = ?').run('erin')
    try {
      expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
      h.ctx.db.query('UPDATE users SET guest = 0, status = ? WHERE id = ?').run('disabled', 'erin')
      expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
    } finally { h.ctx.db.query("UPDATE users SET guest = 0, status = 'active' WHERE id = 'erin'").run() }
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('shown')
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
  test('only project rooms (a project\'s own room): hidden; a room only linked to a project counts as a general room', () => {
    const r = room('team', true)
    say(r, 'alice', 'plan', 1)
    say(r, 'bob', 'agreed', 1)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('hidden')
    // (a 'linked' room is a channel tied to a project, not the project's own room: its talk counts)
    const linked = room('group')
    const p = uuidv7()
    h.ctx.db.query('INSERT INTO projects (id, name, folder_path, created_by, created_at) VALUES (?,?,?,?,?)').run(p, 'Linked', `projects/linked-${p}`, 'alice', iso(40))
    h.ctx.db.query("INSERT INTO room_project_links (room_id, project_id, linked_by, linked_at, mode) VALUES (?, ?, ?, ?, 'linked')").run(linked, p, 'alice', iso(40))
    say(linked, 'alice', 'a', 1)
    say(linked, 'bob', 'b', 1)
    expect(teamChatDefault(h.ctx.db, NOW)).toBe('shown')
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
  test('hidden: a member\'s turn keeps every room tool (the rooms list shows project rooms only, below)', async () => {
    setSetting(h.ctx.db, TEAM_CHAT_KEY, 'hidden')
    const c = await h.api('alice').call(API.createChat, { body: { engine: 'claude-code' } })
    const tools = String((await ask(h, alice, 'alice', c.id, fake({ echo: 'tools' }))).done.content).trim().split(',')
    expect(tools).toContain('rooms')
    expect(tools).toContain('post_to_room')
    expect(tools).toContain('room_read')
    expect(tools).toContain('room_file')
  })

  test('hidden: a general room or a DM refuses a post; a project\'s own room is read and posted to as today', async () => {
    setSetting(h.ctx.db, TEAM_CHAT_KEY, 'hidden')
    const db = h.ctx.db
    const now = new Date().toISOString()
    const general = room('group')
    const proj = room('group', true)
    for (const r of [general, proj]) for (const u of ['alice', 'bob']) db.query('INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(r, u, now)
    db.query('UPDATE rooms SET last_seq = 1, name = ? WHERE id = ?').run('launch-room', proj)
    db.query('UPDATE rooms SET name = ? WHERE id = ?').run('random-talk', general)
    db.query("INSERT INTO room_messages (id, room_id, seq, author_kind, author_id, body, created_at) VALUES (?, ?, 1, 'user', 'bob', 'Launch moves to Friday', ?)").run(uuidv7(), proj, now)
    const chat = async () => (await h.api('alice').call(API.createChat, { body: { engine: 'claude-code' } })).id as string
    // a general room: refused with the team-chat reason, nothing posted
    const refused = await ask(h, alice, 'alice', await chat(), fake({ tool: 'post_to_room', args: { room: general, text: 'hello all' }, sayResult: true }))
    expect(String(refused.done.content)).toContain(TEAM_CHAT_HIDDEN_POST.slice(0, 60))
    expect((db.query('SELECT COUNT(*) n FROM room_messages WHERE room_id = ?').get(general) as { n: number }).n).toBe(0)
    // a teammate by name (a DM): refused the same way
    const dm = await ask(h, alice, 'alice', await chat(), fake({ tool: 'post_to_room', args: { room: 'person:bob', text: 'hi' }, sayResult: true }))
    expect(String(dm.done.content)).toContain(TEAM_CHAT_HIDDEN_POST.slice(0, 60))
    // the rooms list: the project's room, never the general one
    const listed = await ask(h, alice, 'alice', await chat(), fake({ tool: 'rooms', args: {}, sayResult: true }))
    expect(String(listed.done.content)).toContain('launch-room')
    expect(String(listed.done.content)).not.toContain('random-talk')
    // a search with words: the project room's message, never the general room's
    db.query('UPDATE rooms SET last_seq = 1 WHERE id = ?').run(general)
    db.query("INSERT INTO room_messages (id, room_id, seq, author_kind, author_id, body, created_at) VALUES (?, ?, 1, 'user', 'bob', 'Launch party in the general room', ?)").run(uuidv7(), general, now)
    const searched = String((await ask(h, alice, 'alice', await chat(), fake({ tool: 'rooms', args: { query: 'Launch' }, sayResult: true }))).done.content)
    expect(searched).toContain('Launch moves to Friday')
    expect(searched).not.toContain('Launch party in the general room')
    // the grep line's count (chat/room-hint.ts) is taken in the same rooms: the project room's message only
    expect(roomMatchCount(db, 'alice', 'Launch', 20, roomKeep(db, 'alice')).messages).toBe(1)
    expect(roomMatchCount(db, 'alice', 'Launch').messages).toBe(2)
    // the project's own room: read as today
    const read = await ask(h, alice, 'alice', await chat(), fake({ tool: 'room_read', args: { room: proj }, sayResult: true }))
    expect(String(read.done.content)).toContain('Launch moves to Friday')
    // ...and a post there reaches its card as today (not refused); the person says no, so nothing is sent
    const c = await chat()
    const r = await h.api('alice').call(API.sendMessage, { params: { id: c }, body: { content: fake({ tool: 'post_to_room', args: { room: proj, text: 'Friday works' }, sayResult: true }), clientMessageId: uuidv7(), attachmentIds: [] } })
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: card.data.request.requestId, answer: 'no' } })
    const done = await alice.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
    expect(String(done.data.message.content)).not.toContain(TEAM_CHAT_HIDDEN_POST.slice(0, 60))
  })

  test('a guest\'s turn is the same whether the team hides its rooms or not', async () => {
    const db = h.ctx.db
    const g = room('group')
    db.query('INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(g, 'erin', new Date().toISOString())
    const team = (db.query("SELECT id FROM engine_credentials WHERE kind = 'anthropic-api-key' AND owner_user_id IS NULL").get() as { id: string }).id
    db.query('UPDATE users SET guest = 1 WHERE id = ?').run('erin')
    db.query("INSERT INTO guests (user_id, place_kind, place_id, ai, team_credential_id, created_at) VALUES ('erin', 'room', ?, 'team', ?, ?)").run(g, team, new Date().toISOString())
    // (a guest on the team's AI runs within a budget of their own, as chat/guest-ai.ts requires)
    db.query("INSERT OR IGNORE INTO budgets (id, subject_type, subject_id, period, limit_usd, action) VALUES ('b-erin-tc', 'user', 'erin', 'month', 5, 'block')").run()
    const erin = await h.ws('erin', { windowId: 'win-erin' }); await erin.next('hello')
    try {
      const toolsAs = async () => {
        const c = await h.api('erin').call(API.createChat, { body: { engine: 'claude-code' } })
        return String((await ask(h, erin, 'erin', c.id, fake({ echo: 'tools' }))).done.content).trim().split(',').sort()
      }
      setSetting(db, TEAM_CHAT_KEY, 'hidden')
      const hidden = await toolsAs()
      setSetting(db, TEAM_CHAT_KEY, 'shown')
      expect(await toolsAs()).toEqual(hidden)
      expect(hidden).toContain('room_read')
    } finally {
      erin.close()
      db.query("DELETE FROM guests WHERE user_id = 'erin'").run()
      db.query("DELETE FROM budgets WHERE id = 'b-erin-tc'").run()
      db.query('UPDATE users SET guest = 0 WHERE id = ?').run('erin')
    }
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
    // a member may not switch it
    const refused = await member.client.try('PATCH', '/api/admin/settings', { teamChat: 'hidden' })
    expect(refused.status).toBe(403)
    expect(teamChatHidden(a.ctx.db)).toBe(false)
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
