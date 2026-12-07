// Management by AI tools needs no step-up (docs/decisions/20261207-step-up-google-data-only.md: only the team's Google
// data connections ask): an owner or admin whose sign-in has not stepped up manages through the tools as through Admin,
// and a member keeps the old answers. The helpers of server/src/chat/step-up.ts stay for a principal built without
// `manage` (never one of an owner's or admin's request or turn now).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { spokenText, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { keepAlways } from '../../server/src/chat/always-allow'
import { STEP_UP_REASON, STEP_UP_TOOL_TEXT, needsStepUp, stepUpWouldAllow } from '../../server/src/chat/step-up'
import { planFolderAction } from '../../server/src/skills/folder-actions'
import { proposeFromChat } from '../../server/src/skills/suggestions'

setDefaultTimeout(120_000)

const cm = () => 'cm-' + crypto.randomUUID()
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
let h: Harness
const socks: Record<string, TestSocket> = {}
let folder = ''
let carolsFolder = ''
const db = () => h.ctx.db
const toolResult = (turnId: string, tool: string) => db().query('SELECT ok, summary FROM tool_events WHERE turn_id = ? AND tool = ? ORDER BY rowid DESC LIMIT 1').get(turnId, tool) as { ok: number; summary: string | null } | null
const members = () => (db().query("SELECT r.subject_id FROM folder_rules r JOIN folders f ON f.id = r.folder_id WHERE f.path = ? AND r.subject_type = 'user'").all(folder) as { subject_id: string }[]).map((r) => r.subject_id).sort()
const stepUp = (who: string, on: boolean) => {
  for (const s of db().query('SELECT id FROM sessions WHERE user_id = ?').all(who) as { id: string }[]) db().query('UPDATE sessions SET mfa_at = ? WHERE id = ?').run(on ? new Date().toISOString() : null, s.id)
}
const STEP_UP_WORDS = 'two-step verification'
const GROUP_SKILL = 'groups/marketing/skills/quote/SKILL.md'

async function call(who: string, tool: string, args: unknown): Promise<{ turnId: string; summary: string; ok: number; said: string }> {
  const chat = (await h.api(who).call(API.createChat, { body: {} })).id as string
  const r = await h.api(who).call(API.sendMessage, { params: { id: chat }, body: { content: fake({ tool, args, sayResult: true }), clientMessageId: cm(), attachmentIds: [] } })
  await socks[who]!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 60_000)
  const t = toolResult(r.turnId, tool)
  return { turnId: r.turnId, summary: t?.summary ?? '', ok: t?.ok ?? 0, said: spokenText(h, r.assistantMessage.id) }
}

beforeAll(async () => {
  h = await startHarness({ name: 'step-up-tools', stepUp: true, askUserTimeoutMs: 2500, stallTimeoutMs: 60_000, timeZone: 'Asia/Seoul' })
  for (const who of ['carol', 'dana', 'bob']) {
    socks[who] = await h.ws(who, { windowId: `win-step-up-tools-${who}` })
    await socks[who]!.next('hello')
  }
  // alice's team project: nobody else is in it, so changing its members is management for carol and dana
  const p = await h.api('alice').call(API.createProject, { body: { name: 'Wren', scope: 'team', instructions: '', participants: [] } })
  folder = p.folderPath
  // a team project carol is in: its folder is a project folder, moved only by a manager
  carolsFolder = (await h.api('alice').call(API.createProject, { body: { name: 'Finch', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: 'carol' }] } })).folderPath
  // a group skill: alice and erin are in marketing (the fixture); carol and dana are not
  h.ctx.db.query('UPDATE groups SET folder_id = (SELECT id FROM folders WHERE path = ?) WHERE id = ?').run('groups/marketing', 'marketing')
  fs.mkdirSync(path.join(h.team, 'groups/marketing/skills/quote'), { recursive: true })
  fs.writeFileSync(path.join(h.team, GROUP_SKILL), '---\nname: quote\ndescription: Marketing quotes\n---\n1. Ask for the items.\n')
  for (const who of ['carol', 'dana', 'bob']) {
    keepAlways(db(), who, 'project_members', null)
    stepUp(who, false)
  }
})
afterAll(async () => {
  for (const s of Object.values(socks)) s.close()
  await h?.close()
})

describe('the step-up helpers', () => {
  test('only an owner or admin who is not managing needs the step-up', () => {
    expect(needsStepUp({ role: 'admin', manage: false })).toBe(true)
    expect(needsStepUp({ role: 'owner' })).toBe(true)
    expect(needsStepUp({ role: 'admin', manage: true })).toBe(false)
    expect(needsStepUp({ role: 'member' })).toBe(false)
    expect(needsStepUp({ role: 'guest' })).toBe(false)
    expect(needsStepUp({ role: 'member', system: true })).toBe(false)
    expect(stepUpWouldAllow({ role: 'admin' as const, manage: false as boolean }, (q) => q.manage === true)).toBe(true)
    expect(stepUpWouldAllow({ role: 'member' }, () => true)).toBe(false)
    expect(stepUpWouldAllow({ role: 'admin', manage: false }, () => { throw new Error('x') })).toBe(false)
    expect(STEP_UP_TOOL_TEXT).toContain(STEP_UP_WORDS)
    expect(STEP_UP_TOOL_TEXT).toMatch(/Do not suggest creating anything/)
  })
})

describe('management by tools needs no step-up', () => {
  // [tool, args, the summary a member (bob) gets]
  const cases: { name: string; tool: string; args: unknown; member: RegExp }[] = [
    { name: 'change_folder_access', tool: 'change_folder_access', args: { folder: 'shared', action: 'add', who: { name: 'Erin Yoo' }, access: 'view' }, member: /needs admin/ },
    { name: 'connect_service for the team', tool: 'connect_service', args: { name: 'Zap', kind: 'mcp', url: 'https://mcp.zap.example/mcp', auth: 'none', scope: 'team' }, member: /team needs an admin/ },
  ]
  for (const c of cases) {
    test(`${c.name}: admin and owner not stepped up are never told to step up; a member the old answer`, async () => {
      for (const who of ['carol', 'dana']) {
        const r = await call(who, c.tool, c.args)
        expect(r.summary).not.toContain(STEP_UP_REASON)
        expect(r.said).not.toContain(STEP_UP_WORDS)
      }
      const m = await call('bob', c.tool, c.args)
      expect(m.summary).toMatch(c.member)
      expect(m.summary).not.toContain(STEP_UP_REASON)
    })
  }

  test('change_project_members: an admin who has not stepped up changes the members; a member gets "not found"', async () => {
    expect(members()).not.toContain('erin')
    const r = await call('carol', 'change_project_members', { project: 'Wren', add: [{ name: 'Erin Yoo' }] })
    expect(r.ok).toBe(1)
    expect(r.summary).not.toContain(STEP_UP_REASON)
    expect(members()).toContain('erin')
    expect((await call('bob', 'change_project_members', { project: 'Wren', add: [{ name: 'Carol Kim' }] })).summary).toMatch(/project_not_found/)
  })

  test('a project that does not exist is "not found" for an admin', async () => {
    const r = await call('carol', 'change_project_members', { project: 'Nowhere ' + crypto.randomUUID().slice(0, 6), add: [{ name: 'Bob Lee' }] })
    expect(r.summary).toContain('project_not_found')
  })

  test('move_files of a project folder: no step-up asked of an admin', async () => {
    const r = await call('carol', 'move_files', { paths: [carolsFolder], to_folder: 'users/carol/kept' })
    expect(r.said).not.toContain(STEP_UP_WORDS)
    expect(r.summary).not.toContain(STEP_UP_REASON)
  })
})

describe('skill tools: a group skill an admin outside the group manages', () => {
  test('move_skill naming another group\'s skill: no step-up for an admin, "no skill" for a member', async () => {
    const r = await call('carol', 'move_skill', { skill: 'quote', to: 'personal', keep: true })
    expect(r.summary).not.toContain(STEP_UP_REASON)
    expect(r.said).not.toContain(STEP_UP_WORDS)
    const m = await call('bob', 'move_skill', { skill: 'quote', to: 'personal', keep: true })
    expect(m.summary).toContain('not found')
  })

  // an admin who writes skills/ by the folder rules (the default) approves group skills (data reach,
  // skills/versions.ts managesSkillFolder)
  test('skill_files rename and an AI edit of a group skill: no step-up for an admin', async () => {
    const a = { action: 'rename' as const, path: 'groups/marketing/skills/quote', new_name: 'quote-two' }
    const carol = planFolderAction(h.ctx, h.ctx.files.principal('carol'), a)
    expect('refused' in carol).toBe(false)
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('carol'), GROUP_SKILL, (now) => now + '2. Add tax.\n', 'en')).toBeNull()
    // a member as before
    const alice = planFolderAction(h.ctx, h.ctx.files.principal('alice'), a)
    expect('refused' in alice && alice.refused.why).toContain('skill managers')
    expect('refused' in alice && alice.refused.stepUp).toBeFalsy()
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('alice'), 'groups/marketing/skills/quote/extra.md', () => 'x', 'en')?.summary).toContain('not an approver')
  })
})

describe('static: the tool layer\'s manage checks come with the step-up answer', () => {
  // A file of the AI tool layer that gates on management must say the step-up (import chat/step-up.ts), so a missing
  // step-up never reads as "not found" or "not an admin". A new file that gates without it fails here until it does, or
  // is reviewed into the list below (management that never reaches an AI tool result).
  const GATE = /\b(isManager|mayManageNow|mayManageProject|mayChangeSkill|movableGroupSkillRoots|otherGroupSkills|approvesSkill)\(/
  const REVIEWED_NO_TOOL_RESULT: Record<string, string> = {
    'chat/old-projects.ts': 'the update-notice card list (empty for a non-manager; no tool result)',
    'chat/projects.ts': 'the checks themselves',
    'chat/access-requests.ts': 'an access request card answered over HTTP (403 step_up_required there)',
    'chat/skills.ts': 'the skill lists the checks read',
    'chat/turn.ts': 'runAsCall (sets manage) and the shared chat\'s member line (display)',
    'chat/project-access.ts': 'the members panel\'s checks (HTTP)',
    'skills/versions.ts': 'the checks themselves; their AI callers say the step-up',
    'skills/share.ts': 'applying a share over HTTP',
    'skills/move.ts': 'planMove; move_skill (chat/tools.ts) says the step-up',
    'integrations/connections/service.ts': 'HTTP; 403 step_up_required',
    'team-files/service.ts': 'the file service; its AI callers say the step-up (tools/file-moves.ts, skills/folder-actions.ts)',
    // its own step-up refusal: a remote connector's sign-in, approved from the app's admin pages
    'connectors/remote-mcp/share.ts': 'refused: step_up (the connector\'s own approval anchor)',
  }
  test('every manage-gated file of the tool layer imports the step-up answer or is reviewed', () => {
    const root = path.join(import.meta.dir, '../../server/src')
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => { const p = path.join(d, e.name); return e.isDirectory() ? walk(p) : /\.ts$/.test(e.name) ? [p] : [] })
    const missing: string[] = []
    for (const dir of ['chat', 'tools', 'skills', 'connectors', 'integrations', 'team-files']) {
      for (const f of walk(path.join(root, dir))) {
        const rel = path.relative(root, f).split(path.sep).join('/')
        if (rel === 'chat/step-up.ts') continue
        const src = fs.readFileSync(f, 'utf8')
        if (!GATE.test(src)) continue
        if (/from '(\.\/|\.\.\/chat\/|\.\.\/\.\.\/chat\/)step-up'/.test(src)) continue
        if (!(rel in REVIEWED_NO_TOOL_RESULT)) missing.push(rel)
      }
    }
    expect(missing).toEqual([])
  })
})
