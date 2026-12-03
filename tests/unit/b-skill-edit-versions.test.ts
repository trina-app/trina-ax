// Edit suggestions and skill versions (docs/decisions/20261130-team-skill-edit-suggestions.md): every saved change to a
// skill is v1, v2, … with a "what changed" line; anyone but a guest who reads a team skill suggests an edit, the
// managers of its folder apply it (a new version, the suggester credited) or decline it with a reason; a restore is a
// new version. Fixture: alice + erin marketing members, bob finance member, carol admin, dana owner; skills/ everyone
// read, only admins write.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, ApiError, type SkillSuggestion } from '@mycel/shared/api'
import { HttpError } from '../../server/src/http/errors'
import { sha256 } from '../../server/src/files/store'
import { setNoteDrafter, versionNumbers } from '../../server/src/skills/versions'
import { cleanNote, draftNote } from '../../server/src/skills/version-note'
import { suggestEdit, withBody } from '../../server/src/skills/suggestions'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const SKILL = 'skills/quote/SKILL.md'
const skillText = (body: string) => `---\nname: quote\ndescription: Writes a quote for a customer\n---\n${body}`

let h: Harness
const socks: Record<string, TestSocket> = {}
beforeAll(async () => {
  h = await startHarness({ name: 'skill-edit-versions', askUserTimeoutMs: 4000, stallTimeoutMs: 60_000 })
  // the AI's line is asked for explicitly below (draftNote): no turn starts by itself during these tests
  setNoteDrafter(null)
  for (const u of ['alice', 'bob', 'carol', 'dana']) {
    socks[u] = await h.ws(u, { windowId: `win-sev-${u}` })
    await socks[u]!.next('hello')
  }
})
afterAll(async () => { for (const s of Object.values(socks)) s.close(); await h?.close() })

const status = async (p: Promise<unknown>) => { try { await p; return 200 } catch (e) { if (e instanceof ApiError) return e.status; throw e } }
const shaOf = (rel: string) => { try { return sha256(fs.readFileSync(path.join(h.team, rel))) } catch { return null } }
const save = (user: string, p: string, content: string) => h.api(user).call(API.saveContent, { body: { path: p, content, baseSha256: shaOf(p) } })
const read = (rel: string) => fs.readFileSync(path.join(h.team, rel), 'utf8')
const versions = (user: string, p = SKILL) => h.api(user).call(API.skillVersions, { query: { path: p } })
const age = (ms: number) => h.ctx.db.query('UPDATE skill_versions SET created_at = ?').run(new Date(Date.now() - ms).toISOString())

describe('versions', () => {
  test('a new skill is v1; a change is v2 with the changed files as its line; one person\'s saves close together are one version', async () => {
    await save('carol', SKILL, skillText('1. Ask for the items.\n'))
    let v = await versions('carol')
    expect(v.items.map((x) => x.number)).toEqual([1])
    expect(v.items[0]).toMatchObject({ actor: { id: 'carol' }, noteSource: 'files', note: '', current: true })
    age(60_000)
    await save('carol', SKILL, skillText('1. Ask for the items.\n2. Ask for the budget.\n'))
    await save('carol', 'skills/quote/examples.md', '# Examples\n')
    v = await versions('carol')
    expect(v.items.map((x) => x.number)).toEqual([2, 1])
    expect(v.items[0]).toMatchObject({ noteSource: 'files', note: 'SKILL.md, examples.md' })
    expect(v.items[0]!.files.map((f) => f.path)).toEqual(['SKILL.md', 'examples.md'])
    expect(v.canChange).toBe(true)
    const d = await h.api('alice').call(API.skillVersionDiff, { query: { path: SKILL, number: 2 } })
    expect(d.against).toBe(1)
    expect(d.files.find((f) => f.path === 'SKILL.md')?.diff).toContain('+2. Ask for the budget.')
    expect(d.files.find((f) => f.path === 'examples.md')?.change).toBe('added')
  })

  test('a skill made before versions were kept: its first change keeps the text before it as v1', async () => {
    fs.mkdirSync(path.join(h.team, 'skills/memo'), { recursive: true })
    fs.writeFileSync(path.join(h.team, 'skills/memo/SKILL.md'), '---\nname: memo\ndescription: Writes a memo\n---\nOld steps.\n')
    await save('carol', 'skills/memo/SKILL.md', '---\nname: memo\ndescription: Writes a memo\n---\nNew steps.\n')
    const v = await versions('alice', 'skills/memo/SKILL.md')
    expect(v.items.map((x) => [x.number, x.noteSource])).toEqual([[2, 'files'], [1, 'earlier']])
    const d = await h.api('alice').call(API.skillVersionDiff, { query: { path: 'skills/memo/SKILL.md', number: 2 } })
    expect(d.files[0]!.diff).toContain('-Old steps.')
    // a skill nobody changed yet lists its text now as v1
    fs.writeFileSync(path.join(h.team, 'skills/untouched.md'), '---\nname: untouched\ndescription: x\n---\nA\n')
    expect((await versions('alice', 'skills/untouched.md')).items.map((x) => x.noteSource)).toEqual(['earlier'])
    // a team rule is not a skill
    expect(await status(versions('alice', 'skills/team-rules.md'))).toBe(404)
  })

  test('readers list versions; only who may change the skill restores or edits a line; hidden is 404', async () => {
    expect((await versions('alice')).canChange).toBe(false)
    expect(await status(h.api('alice').call(API.restoreSkillVersion, { body: { path: SKILL, number: 1 } }))).toBe(403)
    expect(await status(h.api('alice').call(API.setSkillVersionNote, { body: { path: SKILL, number: 2, note: 'x' } }))).toBe(403)
    expect(await status(versions('alice', 'skills/nothing/SKILL.md'))).toBe(404)
    const n = await h.api('carol').call(API.setSkillVersionNote, { body: { path: SKILL, number: 2, note: '  Asks for the budget  ' } })
    expect(n).toMatchObject({ note: 'Asks for the budget', noteSource: 'person', noteBy: { id: 'carol' } })
  })

  test('the AI\'s line replaces the files\' line, never a person\'s; no AI: the files stay', async () => {
    age(60_000)
    await save('carol', SKILL, skillText('1. Ask for the items.\n2. Ask for the budget.\n3. Add the tax.\n'))
    const v = (await versions('carol')).items[0]!
    expect(v).toMatchObject({ number: 3, noteSource: 'files', note: 'SKILL.md' })
    expect(await draftNote(h.ctx, v.id, { ask: fake({ say: 'Adds the tax to the quote' }) })).toBe(true)
    expect((await versions('carol')).items[0]).toMatchObject({ note: 'Adds the tax to the quote', noteSource: 'ai' })
    // a person's line is never replaced
    expect(await draftNote(h.ctx, (await versions('carol')).items[1]!.id, { ask: fake({ say: 'nope' }) })).toBe(false)
    expect((await versions('carol')).items[1]!.note).toBe('Asks for the budget')
    expect(cleanNote('```\n- **"Shorter subject lines"**\n')).toBe('Shorter subject lines')
  })
})

describe('edit suggestions', () => {
  let sug: SkillSuggestion
  test('a member suggests an edit: it waits outside the team files, the folder\'s managers are told and see the diff', async () => {
    const draft = await h.api('alice').call(API.skillEditDraft, { query: { path: SKILL } })
    expect(draft).toMatchObject({ canChange: false, canSuggest: true, version: 3 })
    // who reviews it, by name, the owner first (QA 12-03 #32: "someone who manages this skill" named nobody)
    expect(draft.reviewers).toEqual({ names: ['Dana Choi', 'Carol Park'], more: 0 })
    // someone who saves at once is told no reviewers
    expect((await h.api('carol').call(API.skillEditDraft, { query: { path: SKILL } })).reviewers).toBeUndefined()
    const main = draft.files.find((f) => f.path === 'SKILL.md')!.text!
    sug = await h.api('alice').call(API.suggestSkillEdit, { body: { path: SKILL, baseVersion: draft.version, files: [{ path: 'SKILL.md', text: main.replace('3. Add the tax.', '3. Add the tax.\n4. Say when it expires.') }], note: 'Quotes should say when they expire' } })
    expect(sug).toMatchObject({ status: 'pending', source: { kind: 'edit', path: SKILL }, description: 'Quotes should say when they expire', canReview: false })
    expect(read(SKILL)).not.toContain('expires')
    await socks.carol!.next('notice', (f) => f.data.code === 'skill_suggested' && f.data.message.includes('quote') && f.data.link === `/skills?review=${sug.id}`)
    const review = await h.api('dana').call(API.getSkillSuggestion, { params: { id: sug.id } })
    expect(review.canReview).toBe(true)
    expect(review.edit).toMatchObject({ baseVersion: 3, currentVersion: 3, stale: false, gone: false, skill: { path: SKILL, name: 'quote' } })
    expect(review.edit!.files[0]).toMatchObject({ path: 'SKILL.md', change: 'changed', added: 1, removed: 0 })
    expect(review.edit!.files[0]!.diff).toContain('+4. Say when it expires.')
    // nobody else sees it
    expect(await status(h.api('bob').call(API.getSkillSuggestion, { params: { id: sug.id } }))).toBe(404)
    expect((await h.api('alice').call(API.listSkillSuggestions, { query: { scope: 'mine' } })).items.some((s) => s.id === sug.id)).toBe(true)
  })

  test('only text files the skill has; a SKILL.md that would not load and an edit with no change are refused', async () => {
    const body = (files: { path: string; text: string }[]) => ({ body: { path: SKILL, baseVersion: null, files, note: 'x' } })
    expect(await status(h.api('alice').call(API.suggestSkillEdit, body([{ path: 'new.md', text: 'x' }])))).toBe(400)
    expect(await status(h.api('alice').call(API.suggestSkillEdit, body([{ path: 'SKILL.md', text: 'no header' }])))).toBe(400)
    expect(await status(h.api('alice').call(API.suggestSkillEdit, body([{ path: 'SKILL.md', text: read(SKILL) }])))).toBe(400)
    expect(await status(h.api('alice').call(API.suggestSkillEdit, { body: { path: SKILL, baseVersion: null, files: [{ path: 'SKILL.md', text: 'x' }], note: '' } }))).toBe(400)
    expect(await status(h.api('alice').call(API.suggestSkillEdit, { body: { path: 'shared/glossary.md', baseVersion: null, files: [{ path: 'glossary.md', text: 'x' }], note: 'x' } }))).toBe(404)
  })

  test('a guest never suggests', () => {
    h.ctx.db.query("INSERT INTO users (id, username, name, role, guest) VALUES ('gwen', 'gwen', 'Gwen Guest', 'member', 1)").run()
    let code = 0
    try { suggestEdit(h.ctx, 'gwen', { path: SKILL, baseVersion: null, files: [{ path: 'SKILL.md', text: 'x' }], note: 'x' }, 'en') } catch (e) { code = e instanceof HttpError ? e.status : -1 }
    expect(code).toBe(403)
  })

  test('changed since: the review says so and diffs against the text now; applying is one version that credits the suggester', async () => {
    age(60_000)
    await save('carol', SKILL, read(SKILL).replace('1. Ask for the items.', '1. Ask for the items and amounts.'))
    const review = await h.api('carol').call(API.getSkillSuggestion, { params: { id: sug.id } })
    expect(review.edit).toMatchObject({ baseVersion: 3, currentVersion: 4, stale: true })
    expect(review.edit!.files[0]!.diff).toContain('-1. Ask for the items and amounts.')
    const done = await h.api('carol').call(API.approveSkillSuggestion, { params: { id: sug.id }, body: { targetFolder: 'skills', name: review.name, description: review.description, content: review.content } })
    expect(done).toMatchObject({ status: 'approved', resultPath: SKILL, reviewer: { id: 'carol' } })
    expect(read(SKILL)).toContain('4. Say when it expires.')
    const v = (await versions('alice')).items[0]!
    expect(v).toMatchObject({ number: 5, noteSource: 'suggestion', note: 'Quotes should say when they expire', actor: { id: 'carol' }, suggestion: { id: sug.id, suggester: { id: 'alice' } } })
    await socks.alice!.next('notice', (f) => f.data.code === 'skill_suggestion_reviewed' && f.data.message.includes('quote'))
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM skill_suggestion_files WHERE suggestion_id = ?').get(sug.id)).toEqual({ n: 0 })
  })

  test('declined: the reason goes back to the suggester, with an Inbox line that says it was an edit', async () => {
    const draft = await h.api('alice').call(API.skillEditDraft, { query: { path: SKILL } })
    const s = await h.api('alice').call(API.suggestSkillEdit, { body: { path: SKILL, baseVersion: draft.version, files: [{ path: 'examples.md', text: '# Examples\n- A quote for 3 chairs\n' }], note: 'An example helps' } })
    await h.api('carol').call(API.rejectSkillSuggestion, { params: { id: s.id }, body: { note: 'Examples come later' } })
    await socks.alice!.next('notice', (f) => f.data.code === 'skill_suggestion_reviewed' && f.data.message.includes('Examples come later'))
    const inbox = await h.api('alice').call(API.listNotifications, { query: {} } as never) as { items: { sourceId: string; skillEdit?: true }[] }
    expect(inbox.items.find((n) => n.sourceId === s.id)?.skillEdit).toBe(true)
    expect(read('skills/quote/examples.md')).toBe('# Examples\n')
  })

  test('a new-skill suggestion with a taken name becomes an edit to that skill (its reviewer asks)', async () => {
    fs.writeFileSync(path.join(h.team, 'users/alice/quote.md'), 'My own quote steps.\n')
    const s = await h.api('alice').call(API.createSkillSuggestion, { body: { source: { kind: 'file', path: 'users/alice/quote.md' }, targetFolder: 'skills', name: 'quote', content: 'My own quote steps.\n' } })
    expect(await status(h.api('alice').call(API.suggestionAsEdit, { params: { id: s.id }, body: { path: SKILL } }))).toBe(403)
    const e = await h.api('carol').call(API.suggestionAsEdit, { params: { id: s.id }, body: { path: SKILL } })
    expect(e).toMatchObject({ source: { kind: 'edit', path: SKILL }, status: 'pending' })
    expect(e.edit!.files[0]!.diff).toContain('+My own quote steps.')
    // the header stays
    expect(e.content.startsWith('---\nname: quote\n')).toBe(true)
    expect(withBody('---\nname: a\n---\nold\n', 'new')).toBe('---\nname: a\n---\nnew\n')
    await h.api('carol').call(API.rejectSkillSuggestion, { params: { id: e.id }, body: {} })
  })
})

describe('saving and restoring', () => {
  test('who may change the skill saves at once (their line, else the files); a stale base is refused', async () => {
    const draft = await h.api('carol').call(API.skillEditDraft, { query: { path: SKILL } })
    expect(draft.canChange).toBe(true)
    expect(await status(h.api('alice').call(API.saveSkillEdit, { body: { path: SKILL, baseVersion: draft.version, files: [{ path: 'examples.md', text: 'x' }], note: '' } }))).toBe(403)
    expect(await status(h.api('carol').call(API.saveSkillEdit, { body: { path: SKILL, baseVersion: draft.version! - 1, files: [{ path: 'examples.md', text: 'x' }], note: '' } }))).toBe(409)
    const v = await h.api('carol').call(API.saveSkillEdit, { body: { path: SKILL, baseVersion: draft.version, files: [{ path: 'examples.md', text: '# Examples\n- chairs\n' }], note: 'One example' } })
    expect(v).toMatchObject({ number: draft.version! + 1, note: 'One example', noteSource: 'person', current: true })
  })

  test('restore: the files as they were (files added since go to the trash), as a new version "restored from"', async () => {
    const before = (await versions('carol')).items[0]!.number
    const r = await h.api('carol').call(API.restoreSkillVersion, { body: { path: SKILL, number: 1 } })
    expect(r).toMatchObject({ number: before + 1, noteSource: 'restore', restoredFrom: 1, current: true })
    expect(read(SKILL)).toBe(skillText('1. Ask for the items.\n'))
    expect(fs.existsSync(path.join(h.team, 'skills/quote/examples.md'))).toBe(false)
    expect(r.files.map((f) => f.path)).toEqual(['SKILL.md'])
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'skills.version_restore'").get()).toEqual({ n: 1 })
  })

  test('a file changed since the editor read it is refused, even within the same version', async () => {
    const draft = await h.api('carol').call(API.skillEditDraft, { query: { path: SKILL } })
    const main = draft.files.find((f) => f.path === 'SKILL.md')!
    await save('carol', SKILL, main.text + 'x\n')
    expect(await status(h.api('carol').call(API.saveSkillEdit, { body: { path: SKILL, baseVersion: null, files: [{ path: 'SKILL.md', text: main.text + 'y\n', baseSha256: main.sha256 }], note: '' } }))).toBe(409)
  })

  test('a deleted skill\'s versions are put aside: a new skill at that path starts at v1; a restore from the trash brings them back', async () => {
    await save('carol', 'skills/gone/SKILL.md', '---\nname: gone\ndescription: x\n---\nA\n')
    age(60_000)
    await save('carol', 'skills/gone/SKILL.md', '---\nname: gone\ndescription: x\n---\nB\n')
    expect((await versions('carol', 'skills/gone/SKILL.md')).items.length).toBe(2)
    await h.api('carol').call(API.remove, { query: { path: 'skills/gone/SKILL.md' } })
    await save('carol', 'skills/gone/SKILL.md', '---\nname: gone\ndescription: x\n---\nC\n')
    const v = await versions('carol', 'skills/gone/SKILL.md')
    expect(v.items.map((x) => x.number)).toEqual([1])
  })

  test('the MCP skills list carries the newest version number', () => {
    const m = versionNumbers(h.ctx.db, [SKILL, 'skills/none/SKILL.md'])
    expect(m.get(SKILL)).toBeGreaterThan(5)
    expect(m.has('skills/none/SKILL.md')).toBe(false)
  })
})
