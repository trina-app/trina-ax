// A guest's AI turn (docs/DECISIONS.md "Guests: only what they were invited to"; credentials/guest-ai.ts,
// chat/guest-tools.ts): real runtime and launcher, fake engine. With AI 'none' a send to Trina is refused before
// anything is saved (403 guest_ai_off), while the team-wide connection answers a member; with AI 'team' it runs on the one named connection,
// with only the guest tool list (no skills, rooms, project members, connections, web). This harness signs people in
// with test sessions (no invite page), so the guest is marked as the invite accept marks one: users.guest = 1 and
// its guests row (the invite and accept themselves are tested in tests/unit/a-guests-*.test.ts).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { credentialsOf } from '../../server/src/credentials/store'
import { addCred } from '../lib/credentials'
import { setSetting } from '../../server/src/admin/settings'
import { MEMBER_OWN_KEY } from '../../server/src/credentials/resolve'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
let h: Harness
let erin: TestSocket, alice: TestSocket

beforeAll(async () => {
  h = await startHarness({ name: 'b-guests-turn' })
  const db = h.ctx.db
  db.query('UPDATE users SET guest = 1 WHERE id = ?').run('erin')
  db.query("INSERT INTO guests (user_id, place_kind, place_id, ai, created_at) VALUES ('erin', 'room', 'r-1', 'none', ?)").run(new Date().toISOString())
  erin = await h.ws('erin', { windowId: 'win-erin' }); await erin.next('hello')
  alice = await h.ws('alice', { windowId: 'win-alice' }); await alice.next('hello')
})
afterAll(async () => { erin?.close(); alice?.close(); await h?.close() })

const newChat = (user: string) => h.api(user).call(API.createChat, { body: { engine: 'claude-code' } })

test('AI none: the guest\'s send to Trina is refused (403 guest_ai_off, nothing saved); the member\'s is answered by the team-wide connection', async () => {
  // a guest asks Trina only while their AI is on (docs/decisions/20261210-shared-chat-group-chat.md "Rule, guests"); they
  // may still write to the people of a shared chat they see (chat/people-messages.ts)
  const g = await newChat('erin')
  const refused = await h.req('erin', `/api/chats/${g.id}/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mycel-csrf': '1' }, body: JSON.stringify({ content: fake({ say: 'hello' }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] }) })
  expect(refused.status).toBe(403)
  expect(((await refused.json()) as { error: { params?: { reason?: string } } }).error.params?.reason).toBe('guest_ai_off')
  expect(h.ctx.db.query('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(g.id)).toEqual({ n: 0 })
  const m = await newChat('alice')
  const ok = await ask(h, alice, 'alice', m.id, fake({ say: 'hello' }))
  expect(ok.done.error ?? null).toBeNull()
  expect(ok.done.content).toContain('hello')
})

test('AI team: the guest runs on the named team connection, with the guest tools only', async () => {
  const db = h.ctx.db
  const team = (db.query("SELECT id FROM engine_credentials WHERE kind = 'anthropic-api-key' AND owner_user_id IS NULL").get() as { id: string }).id
  db.query("UPDATE guests SET ai = 'team', team_credential_id = ? WHERE user_id = 'erin'").run(team)
  db.query("INSERT INTO budgets (id, subject_type, subject_id, period, limit_usd, action) VALUES ('b-erin', 'user', 'erin', 'month', 5, 'block')").run()
  const g = await newChat('erin')
  const r = await ask(h, erin, 'erin', g.id, fake({ echo: 'tools' }))
  expect(r.done.error ?? null).toBeNull()
  const tools = String(r.done.content).trim().split(',')
  expect(tools).toContain('edit_files')
  // Word, Excel and PowerPoint as PDF (and Hangul, where its plugin is on): changed in place within the guest's own access
  for (const yes of ['edit_pdf', 'edit_office', 'comment_docx']) expect(tools).toContain(yes)
  for (const no of ['find_skills', 'skill', 'post_to_room', 'change_project_members', 'connect_service', 'web_fetch', 'schedule_create', 'hwp_render']) expect(tools).not.toContain(no)
  // the member's turn keeps the team's tools
  const m = await newChat('alice')
  const mine = String((await ask(h, alice, 'alice', m.id, fake({ echo: 'tools' }))).done.content).trim().split(',')
  expect(mine).toContain('find_skills')
})

test('a guest gets the team limit of tool rounds per answer, as a member does (parity audit D2: no 150 cap for guests)', async () => {
  // the guest is on AI 'team' from the test above
  const maxTurns = async (user: string, ws: TestSocket) => {
    const r = await ask(h, ws, user, (await newChat(user)).id, fake({ echo: 'args' }))
    const argv = JSON.parse(r.done.content) as string[]
    return argv[argv.indexOf('--max-turns') + 1]
  }
  expect(await maxTurns('erin', erin)).toBe('500')
  expect(await maxTurns('alice', alice)).toBe('500')
  // the team limit an admin sets (up to 2,000) is the guest's too
  setSetting(h.ctx.db, 'answerStepLimit', 2000)
  try {
    expect(await maxTurns('erin', erin)).toBe('2000')
    expect(await maxTurns('alice', alice)).toBe('2000')
  } finally { h.ctx.db.query("DELETE FROM settings WHERE key = 'answerStepLimit'").run() }
  // a lower team limit applies to the guest too
  setSetting(h.ctx.db, 'answerStepLimit', 40)
  try { expect(await maxTurns('erin', erin)).toBe('40') } finally { h.ctx.db.query("DELETE FROM settings WHERE key = 'answerStepLimit'").run() }
})

test('AI own: never the team-wide connection, with the members\' switch off too; once the guest connects their own, their turn is answered on it', async () => {
  const db = h.ctx.db
  db.query("UPDATE guests SET ai = 'own', team_credential_id = NULL WHERE user_id = 'erin'").run()
  // whatever the members' switch says: the team chose their own sign-in for this guest
  setSetting(db, MEMBER_OWN_KEY, false)
  const before = await newChat('erin')
  const r = await ask(h, erin, 'erin', before.id, fake({ say: 'hello' }))
  expect(r.done.error).toMatchObject({ params: { reason: 'no_credential' } })
  const own = addCred(credentialsOf(h.ctx), 'anthropic-api-key', 'sk-ant-api03-ERIN-OWN' + 'e'.repeat(40), { owner: 'erin', label: 'Erin own' })
  const g = await newChat('erin')
  const ok = await ask(h, erin, 'erin', g.id, fake({ say: 'hello from mine' }))
  expect(ok.done.error ?? null).toBeNull()
  expect(ok.done.content).toContain('hello from mine')
  const turn = db.query('SELECT credential_id FROM turns WHERE chat_id = ? ORDER BY rowid DESC LIMIT 1').get(g.id) as { credential_id: string | null } | null
  expect(turn?.credential_id).toBe(own)
})
