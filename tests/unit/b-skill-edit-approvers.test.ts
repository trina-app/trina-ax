// Only approvers change team skills (docs/decisions/20261201-skill-edit-approvers.md): a group member who may write
// their group's folder still PROPOSES a change to its skills (Suggest edit, and the AI in their chat), and only the owner,
// admins and the team's skill managers approve. A plain save on the Files screen by a folder writer stays as it is and is
// still a version. Fixture: alice + erin = marketing (the group writes groups/marketing), carol = admin, dana = owner.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, ApiError } from '@mycel/shared/api'
import { sha256 } from '../../server/src/files/store'
import { proposeFromChat } from '../../server/src/skills/suggestions'
import { planFolderAction } from '../../server/src/skills/folder-actions'
import { setNoteDrafter } from '../../server/src/skills/versions'
import { startHarness, type Harness } from '../lib/b-harness'

setDefaultTimeout(60_000)
const SKILL = 'groups/marketing/skills/quote/SKILL.md'
const text = (body: string) => `---\nname: quote\ndescription: Marketing quotes\n---\n${body}`

let h: Harness
beforeAll(async () => {
  h = await startHarness({ name: 'skill-edit-approvers' })
  setNoteDrafter(null)
  for (const g of ['marketing', 'finance']) h.ctx.db.query('UPDATE groups SET folder_id = (SELECT id FROM folders WHERE path = ?) WHERE id = ?').run(`groups/${g}`, g)
  fs.mkdirSync(path.join(h.team, 'groups/marketing/skills/quote'), { recursive: true })
  fs.writeFileSync(path.join(h.team, SKILL), text('1. Ask for the items.\n'))
})
afterAll(async () => { await h?.close() })

const status = async (p: Promise<unknown>) => { try { await p; return 200 } catch (e) { if (e instanceof ApiError) return e.status; throw e } }
const read = () => fs.readFileSync(path.join(h.team, SKILL), 'utf8')

describe('a member who may write the group folder proposes', () => {
  test('the editor offers a suggestion, never a direct save; a direct save is refused', async () => {
    const d = await h.api('alice').call(API.skillEditDraft, { query: { path: SKILL } })
    expect(d).toMatchObject({ canChange: false, canSuggest: true })
    expect((await h.api('alice').call(API.skillVersions, { query: { path: SKILL } })).canChange).toBe(false)
    expect(await status(h.api('alice').call(API.saveSkillEdit, { body: { path: SKILL, baseVersion: null, files: [{ path: 'SKILL.md', text: text('changed\n') }], note: '' } }))).toBe(403)
    expect(await status(h.api('alice').call(API.restoreSkillVersion, { body: { path: SKILL, number: 1 } }))).toBe(403)
    expect(read()).toBe(text('1. Ask for the items.\n'))
  })

  test('her suggestion waits for an approver; another writer of the group neither sees nor applies it', async () => {
    const s = await h.api('alice').call(API.suggestSkillEdit, { body: { path: SKILL, baseVersion: null, files: [{ path: 'SKILL.md', text: text('1. Ask for the items.\n- Say when it expires.\n') }], note: 'Expiry' } })
    expect(s.status).toBe('pending')
    expect(await status(h.api('erin').call(API.getSkillSuggestion, { params: { id: s.id } }))).toBe(404)
    expect((await h.api('erin').call(API.listSkillSuggestions, { query: { scope: 'review' } })).items.some((x) => x.id === s.id)).toBe(false)
    expect(await status(h.api('erin').call(API.approveSkillSuggestion, { params: { id: s.id }, body: { targetFolder: 'skills', name: 'quote', description: '', content: 'x' } }))).toBe(404)
    const r = await h.api('carol').call(API.getSkillSuggestion, { params: { id: s.id } })
    expect(r.canReview).toBe(true)
    // carol's Activity line names alice, and is unread until the proposal is handled (QA TC-9543)
    const line = async () => (await h.api('carol').call(API.listNotifications, { query: {} } as never) as { items: { sourceId: string; readAt: string | null; suggestedBy?: string; skillEdit?: true }[] }).items.find((n) => n.sourceId === s.id)
    expect(await line()).toMatchObject({ readAt: null, suggestedBy: 'Alice Kim', skillEdit: true })
    await h.api('carol').call(API.approveSkillSuggestion, { params: { id: s.id }, body: { targetFolder: 'skills', name: 'quote', description: '', content: 'x' } })
    expect((await line())?.readAt).not.toBeNull()
    // Recent changes credits alice beside carol (QA TC-9545)
    const change = (await h.api('carol').call(API.listSkillChanges, { query: {} } as never)).items.find((c) => c.path === SKILL)
    expect(change).toMatchObject({ actor: { id: 'carol' }, suggestedBy: { id: 'alice' } })
    expect(read()).toContain('- Say when it expires.')
    expect((await h.api('alice').call(API.skillVersions, { query: { path: SKILL } })).items[0]).toMatchObject({ noteSource: 'suggestion', suggestion: { suggester: { id: 'alice' } } })
  })

  test('her AI\'s change is sent as her suggestion, not saved; an approver\'s AI goes on to the usual card', () => {
    const before = read()
    const out = proposeFromChat(h.ctx, h.ctx.files.principal('alice'), SKILL, (now) => now + '- Add the tax.\n', 'en')
    expect(out?.refusal).toContain('sent as their suggested edit')
    expect(read()).toBe(before)
    const waiting = h.ctx.db.query("SELECT COUNT(*) AS n FROM skill_suggestions WHERE suggester_id = 'alice' AND status = 'pending' AND edit_of = ?").get(SKILL) as { n: number }
    expect(waiting.n).toBe(1)
    // the same change again: not sent twice
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('alice'), SKILL, (now) => now + '- Add the tax.\n', 'en')?.summary).toContain('already suggested')
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('carol'), SKILL, (now) => now + 'x\n', 'en')).toBeNull()
    // a new file inside her group's skill, or a made file: refused, nothing saved
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('alice'), 'groups/marketing/skills/quote/extra.md', () => 'x', 'en')?.summary).toContain('not an approver')
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('alice'), SKILL, () => undefined, 'en')?.summary).toContain('not an approver')
    expect(fs.existsSync(path.join(h.team, 'groups/marketing/skills/quote/extra.md'))).toBe(false)
    // a NEW skill in her group's folder: not this rule (its own save card follows)
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('alice'), 'groups/marketing/skills/brand-new/SKILL.md', () => text('x\n'), 'en')).toBeNull()
  })

  test('a plain save on the Files screen by a folder writer stays as it is, and is a version', async () => {
    const n = (await h.api('carol').call(API.skillVersions, { query: { path: SKILL } })).items[0]!.number
    await h.api('alice').call(API.saveContent, { body: { path: SKILL, content: read() + '- From Files.\n', baseSha256: sha256(fs.readFileSync(path.join(h.team, SKILL))) } })
    const v = (await h.api('carol').call(API.skillVersions, { query: { path: SKILL } })).items[0]!
    expect(v).toMatchObject({ number: n + 1, actor: { id: 'alice' } })
  })
})

describe('a team skill manager on a group skill: one rule for the menu, the editor, the save, the review queue and the AI (QA TC-9551)', () => {
  test('erin, made a skill manager of skills/, edits her group\'s skill at once everywhere; alice still proposes', async () => {
    await h.api('carol').call(API.setSkillManager, { body: { subjectType: 'user', subjectId: 'erin', path: 'skills', enabled: true } })
    const flag = async (who: string) => (await h.api(who).call(API.listSkills, { query: { shadowed: '1' } })).items.find((s) => s.path === SKILL)?.mayChange
    expect(await flag('erin')).toBe(true)
    expect(await flag('alice')).toBe(false)
    // an admin outside the group, managing its skills (?groups=1)
    expect((await h.api('carol').call(API.listSkills, { query: { shadowed: '1', groups: '1' } })).items.find((x) => x.path === SKILL)?.mayChange).toBe(true)
    // the "/" menu's list carries no flag
    expect((await h.api('erin').call(API.listSkills, {})).items.find((s) => s.path === SKILL)?.mayChange).toBeUndefined()
    const d = await h.api('erin').call(API.skillEditDraft, { query: { path: SKILL } })
    expect(d.canChange).toBe(true)
    expect((await h.api('erin').call(API.skillVersions, { query: { path: SKILL } })).canChange).toBe(true)
    const main = d.files.find((f) => f.path === 'SKILL.md')!
    const v = await h.api('erin').call(API.saveSkillEdit, { body: { path: SKILL, baseVersion: d.version, files: [{ path: 'SKILL.md', text: main.text + '- Erin direct.\n', baseSha256: main.sha256 }], note: 'Erin direct' } })
    expect(v).toMatchObject({ noteSource: 'person', actor: { id: 'erin' } })
    // alice's proposal: erin reviews it
    const s = await h.api('alice').call(API.suggestSkillEdit, { body: { path: SKILL, baseVersion: null, files: [{ path: 'SKILL.md', text: read() + '- Alice proposes.\n' }], note: 'Alice' } })
    expect((await h.api('erin').call(API.getSkillSuggestion, { params: { id: s.id } })).canReview).toBe(true)
    expect((await h.api('erin').call(API.listSkillSuggestions, { query: { scope: 'review' } })).items.some((x) => x.id === s.id)).toBe(true)
    // erin's AI goes on to the usual card; alice's becomes a proposal
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('erin'), SKILL, (now) => now + 'x\n', 'en')).toBeNull()
    expect(proposeFromChat(h.ctx, h.ctx.files.principal('alice'), SKILL, (now) => now + 'y\n', 'en')?.summary).toContain('suggested edit')
    await h.api('carol').call(API.setSkillManager, { body: { subjectType: 'user', subjectId: 'erin', path: 'skills', enabled: false } })
    expect(await flag('erin')).toBe(false)
  })
})

describe('moving or renaming a team or group skill follows the same rule', () => {
  test('a group member who writes the folder cannot move or rename its skill (Move, move_skill, skill_files); an approver can', async () => {
    const opts = await h.api('alice').call(API.skillMoveOptions, { query: { path: SKILL } })
    expect(opts.targets.length).toBeGreaterThan(0)
    expect(opts.targets.every((t) => !!t.blocked)).toBe(true)
    // her own level (no folder rule says no there): only approvers move it
    expect(opts.targets.find((t) => t.to.level === 'personal')?.blocked).toContain('skill managers')
    expect(await status(h.api('alice').call(API.moveSkill, { body: { path: SKILL, to: { level: 'personal' }, token: 'x' } }))).toBe(409)
    const rename = planFolderAction(h.ctx, h.ctx.files.principal('alice'), { action: 'rename', path: 'groups/marketing/skills/quote', new_name: 'quote-two' })
    expect('refused' in rename && rename.refused.why).toContain('skill managers')
    const out = planFolderAction(h.ctx, h.ctx.files.principal('alice'), { action: 'move', path: 'groups/marketing/skills/quote', to_folder: 'groups/marketing' })
    expect('refused' in out && out.refused.why).toContain('skill managers')
    // an approver: not refused for this reason
    await h.api('carol').call(API.setSkillManager, { body: { subjectType: 'user', subjectId: 'erin', path: 'skills', enabled: true } })
    const e = await h.api('erin').call(API.skillMoveOptions, { query: { path: SKILL } })
    expect(e.targets.some((t) => !t.blocked || !/skill managers/.test(t.blocked))).toBe(true)
    const er = planFolderAction(h.ctx, h.ctx.files.principal('erin'), { action: 'rename', path: 'groups/marketing/skills/quote', new_name: 'quote-two' })
    expect('refused' in er ? er.refused.why : '').not.toContain('skill managers')
    await h.api('carol').call(API.setSkillManager, { body: { subjectType: 'user', subjectId: 'erin', path: 'skills', enabled: false } })
  })
})
