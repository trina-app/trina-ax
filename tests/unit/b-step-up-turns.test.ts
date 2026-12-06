// Management from Trina AI needs the step-up of the sign-in that asked (docs/decisions/20261205-admin-step-up-mfa.md,
// review 2 finding 8; server/src/auth/manage-context.ts, chat/turn.ts runAsCall, turns.session_id): an admin's turn
// whose sign-in has not passed its step-up cannot change another person's team project, and can once it has; a
// scheduled run never manages, whatever its owner's sign-ins did.
import crypto from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { CONFIRMED } from '../lib/schedule-card'
import { keepAlways } from '../../server/src/chat/always-allow'

setDefaultTimeout(90_000)

const cm = () => 'cm-' + crypto.randomUUID()
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
let h: Harness
let carol: TestSocket
let projectId = ''
let folder = ''
const db = () => h.ctx.db
const farTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + 12 * 3_600_000))
const toolResult = (turnId: string, tool: string) => db().query('SELECT ok, summary FROM tool_events WHERE turn_id = ? AND tool = ? ORDER BY rowid DESC LIMIT 1').get(turnId, tool) as { ok: number; summary: string | null } | null
const members = () => (db().query("SELECT r.subject_id FROM folder_rules r JOIN folders f ON f.id = r.folder_id WHERE f.path = ? AND r.subject_type = 'user'").all(folder) as { subject_id: string }[]).map((r) => r.subject_id).sort()
const carolSessions = () => db().query("SELECT id FROM sessions WHERE user_id = 'carol'").all() as { id: string }[]

async function turn(chatId: string, content: string) {
  const r = await h.api('carol').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  await carol.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 40_000)
  return r.turnId as string
}

beforeAll(async () => {
  h = await startHarness({ name: 'step-up-turns', stepUp: true, askUserTimeoutMs: 2500, stallTimeoutMs: 60_000, timeZone: 'Asia/Seoul' })
  carol = await h.ws('carol', { windowId: 'win-step-up-carol' })
  await carol.next('hello')
  // alice's team project: carol (an admin) is not in it, so changing its members is management for her
  const p = await h.api('alice').call(API.createProject, { body: { name: 'Wren', scope: 'team', instructions: '', participants: [] } })
  projectId = p.id
  folder = p.folderPath
  keepAlways(db(), 'carol', 'project_members', null)
})
afterAll(async () => {
  carol?.close()
  await h?.close()
})

describe('an admin\'s AI turn manages only from a stepped-up sign-in', () => {
  test('not stepped up: another person\'s team project is not changed; stepped up: it is', async () => {
    const chat = (await h.api('carol').call(API.createChat, { body: {} })).id as string
    const ask = fake({ tool: 'change_project_members', args: { project: 'Wren', add: [{ name: 'Erin Yoo' }] }, sayResult: true })
    const t1 = await turn(chat, ask)
    // the turn remembers the sign-in that asked for it
    expect((db().query('SELECT session_id FROM turns WHERE id = ?').get(t1) as { session_id: string | null }).session_id).toBeTruthy()
    expect(toolResult(t1, 'change_project_members')?.ok ?? 0).toBe(0)
    expect(members()).not.toContain('erin')
    // the same sign-in passes its step-up: the next turn's tool call reads it live
    for (const s of carolSessions()) db().query('UPDATE sessions SET mfa_at = ? WHERE id = ?').run(new Date().toISOString(), s.id)
    const t2 = await turn(chat, ask)
    expect(toolResult(t2, 'change_project_members')?.ok).toBe(1)
    expect(members()).toContain('erin')
  })

  test('a scheduled run of an admin never manages, even while their sign-ins are stepped up', async () => {
    for (const s of carolSessions()) db().query('UPDATE sessions SET mfa_at = ? WHERE id = ?').run(new Date().toISOString(), s.id)
    const chat = (await h.api('carol').call(API.createChat, { body: {} })).id as string
    const s = h.rt().schedules.create('carol', { title: 'T ' + crypto.randomUUID().slice(0, 6), prompt: fake({ tool: 'change_project_members', args: { project: 'Wren', remove: [{ name: 'Erin Yoo' }] }, sayResult: true }), repeat: 'daily', time: farTime() }, undefined, CONFIRMED, { chatId: chat })
    db().query('UPDATE schedules SET next_run_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), s.id)
    expect(h.rt().schedules.runDue(new Date())).toEqual([s.id])
    const t = db().query('SELECT id, session_id FROM turns WHERE schedule_id = ? ORDER BY started_at DESC LIMIT 1').get(s.id) as { id: string; session_id: string | null }
    expect(t.session_id).toBeNull()
    await waitFor(() => !['queued', 'running'].includes((db().query('SELECT status FROM turns WHERE id = ?').get(t.id) as { status: string }).status)
      && (db().query("SELECT status FROM messages WHERE turn_id = ? AND role = 'assistant'").get(t.id) as { status: string } | null)?.status !== 'streaming', { timeoutMs: 30_000 })
    expect(toolResult(t.id, 'change_project_members')?.ok ?? 0).toBe(0)
    expect(members()).toContain('erin')
    void projectId
  })
})
