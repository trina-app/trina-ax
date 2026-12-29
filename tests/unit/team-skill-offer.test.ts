// "Suggest to team" under a skill the AI kept on its own (docs/decisions/20261229-team-skill-offer.md): the AI's
// `team: suggest` mark never stays in the file; the server offers the skill once per skill and person, only for a save
// the AI made on its own, never for a guest or in a chat where nothing is saved on its own, never when the team already
// has that skill with the same steps or the person already sent it; the step records "sent" / "dismissed" for its asker.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, type Step } from '@mycel/shared/api'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { takeTeamMark } from '../../server/src/skills/personal-guard'
import { originAuto } from '../../server/src/chat/personal-skills'
import { recordTeamOffer, teamOfferFor } from '../../server/src/chat/team-skill-offer'
import { autoSkillRule, TEAM_SKILL_MARK } from '../../server/src/chat/prompt'

setDefaultTimeout(30_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const STEPS = '1. Export the invoices from the accounting tool.\n2. Match each one with its order number.\n3. Mark the ones that do not match in red.'
const md = (name: string, body = STEPS, meta = '  team: suggest\n') => `---\nname: ${name}\ndescription: Check invoices against orders.\n${meta ? `metadata:\n${meta}` : ''}---\n\n${body}\n`

describe('the mark', () => {
  test('taken out of the header (an emptied metadata goes too); other text stays as it is', () => {
    const a = takeTeamMark(md('x'))
    expect(a.team).toBe(true)
    expect(a.text).toBe(md('x', STEPS, ''))
    const b = takeTeamMark(md('x', STEPS, '  title: 송장 확인\n  team: "suggest"\n'))
    expect(b).toEqual({ text: md('x', STEPS, '  title: 송장 확인\n'), team: true })
    // a top-level line counts too
    expect(takeTeamMark('---\nname: x\nteam: suggest\ndescription: d\n---\n\nbody\n')).toEqual({ text: '---\nname: x\ndescription: d\n---\n\nbody\n', team: true })
    // only in the header: the steps may say it
    const plain = md('x', 'team: suggest is just words here', '')
    expect(takeTeamMark(plain)).toEqual({ text: plain, team: false })
  })
  test('the rule tells the AI when, and when never', () => {
    expect(autoSkillRule('users/alice/skills')).toContain(TEAM_SKILL_MARK)
    expect(TEAM_SKILL_MARK).toContain('"  team: suggest"')
    expect(TEAM_SKILL_MARK).toContain('Never for a skill about the user\'s own accounts')
    expect(TEAM_SKILL_MARK).toContain('never mention it')
  })
})

let h: Harness
let alice: TestSocket
beforeAll(async () => {
  h = await startHarness({ name: 'team-skill-offer', askUserTimeoutMs: 3000, stallTimeoutMs: 60_000 })
  alice = await h.ws('alice', { windowId: 'win-alice-tso' })
  await alice.next('hello')
  fs.mkdirSync(path.join(h.ctx.files.fx.root, 'skills'), { recursive: true })
})
afterAll(async () => { alice?.close(); await h.close() })

const db = () => h.ctx.db
const root = () => h.ctx.files.fx.root
const newChat = async () => (await h.api('alice').call(API.createChat, { body: {} })).id
const setPrefs = (p: Record<string, unknown>) => db().query('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify(p), 'alice')
const rel = (name: string) => `users/alice/skills/${name}/SKILL.md`
const read = (name: string) => { try { return fs.readFileSync(path.join(root(), rel(name)), 'utf8') } catch { return null } }
const clean = () => {
  fs.rmSync(path.join(root(), 'users/alice/skills'), { recursive: true, force: true })
  db().query("DELETE FROM audit_log WHERE action IN ('skill.auto_save', 'skill.auto_delete', 'skill.team_offer')").run()
  db().query('DELETE FROM skill_suggestions').run()
  setPrefs({ autoSkillNotice: 'seen' })
}
const write = (name: string, text = md(name)) => ({ tool: 'write', args: { file_path: rel(name), content: text }, sayResult: true })
const skillStep = (r: { done: { steps: Step[] } }) => r.done.steps.find((s) => s.skill)

describe('in a turn', () => {
  test('marked and kept on its own: the file has no mark, the step offers it once; a later fix does not offer again', async () => {
    clean()
    const r = await ask(h, alice, 'alice', await newChat(), fake(write('invoice-check')))
    const text = read('invoice-check')!
    expect(text).not.toContain('team')
    expect(originAuto(text)).toBe(true)
    expect(skillStep(r)?.skill?.teamOffer).toBe('open')
    // a fix that marks it again: no second offer
    const fix = { tool: 'edit', args: { file_path: rel('invoice-check'), old_string: 'in red.', new_string: 'in red and tell Mina.' }, sayResult: true }
    const r2 = await ask(h, alice, 'alice', await newChat(), fake({ tool: 'read', args: { file_path: rel('invoice-check') } }, { ...fix, args: { ...fix.args, old_string: 'description: Check invoices against orders.', new_string: 'description: Check invoices against orders.\nmetadata:\n  team: suggest' } }))
    expect(skillStep(r2)?.skill?.teamOffer).toBeUndefined()
    expect(read('invoice-check')).not.toContain('team: suggest')
  })

  test('a fix of a skill that was never offered may offer it (the mark in the edit)', async () => {
    clean()
    await ask(h, alice, 'alice', await newChat(), fake(write('order-match', md('order-match', STEPS, '  title: Order match\n'))))
    const r = await ask(h, alice, 'alice', await newChat(), fake({ tool: 'read', args: { file_path: rel('order-match') } },
      { tool: 'edit', args: { file_path: rel('order-match'), old_string: '  title: Order match\n---\n\n1. Export the', new_string: '  title: Order match\n  team: suggest\n---\n\n1. Export all the' }, sayResult: true }))
    expect(skillStep(r)?.skill?.change).toBe('fixed')
    expect(skillStep(r)?.skill?.teamOffer).toBe('open')
    // the header exactly as before plus the edit: no mark, no blank line left behind (review of #1583)
    expect(read('order-match')!.replace(/\n  origin: auto/, '')).toBe(md('order-match', STEPS.replace('1. Export the', '1. Export all the'), '  title: Order match\n'))
  })

  test('an edit that only adds the mark changes nothing and offers nothing; the offer is recorded once it is on the step', async () => {
    clean()
    await ask(h, alice, 'alice', await newChat(), fake(write('only-mark', md('only-mark', STEPS, '  title: Only\n'))))
    const before = read('only-mark')
    const r = await ask(h, alice, 'alice', await newChat(), fake({ tool: 'read', args: { file_path: rel('only-mark') } },
      { tool: 'edit', args: { file_path: rel('only-mark'), old_string: '  title: Only\n', new_string: '  title: Only\n  team: suggest\n' }, sayResult: true }))
    expect(r.done.content).toContain('goes only with a real change')
    expect(read('only-mark')).toBe(before)
    expect(skillStep(r)?.skill).toBeUndefined()
    expect(db().query("SELECT COUNT(*) n FROM audit_log WHERE action = 'skill.team_offer' AND target = ?").get(rel('only-mark'))).toEqual({ n: 0 })
    // an edit whose old_string is there twice: refused by the tool as before, nothing changed
    const twice = await ask(h, alice, 'alice', await newChat(), fake({ tool: 'read', args: { file_path: rel('only-mark') } },
      { tool: 'edit', args: { file_path: rel('only-mark'), old_string: 'the', new_string: 'the\n  team: suggest' }, sayResult: true }))
    expect(read('only-mark')).toBe(before)
    expect(skillStep(twice)?.skill?.teamOffer).toBeUndefined()
    await ask(h, alice, 'alice', await newChat(), fake(write('marked-now')))
    expect(db().query("SELECT COUNT(*) n FROM audit_log WHERE action = 'skill.team_offer' AND target = ?").get(rel('marked-now'))).toEqual({ n: 1 })
  })

  test('no mark, or a save the person asked for: no offer', async () => {
    clean()
    const plain = await ask(h, alice, 'alice', await newChat(), fake(write('plain-kind', md('plain-kind', STEPS, ''))))
    expect(skillStep(plain)?.skill?.teamOffer).toBeUndefined()
    const asked = await ask(h, alice, 'alice', await newChat(), `Save this as a skill please.\n${fake(write('asked-kind'))}`)
    expect(skillStep(asked)?.skill?.change).toBe('saved')
    expect(skillStep(asked)?.skill?.teamOffer).toBeUndefined()
    expect(read('asked-kind')).not.toContain('team: suggest')
  })

  test('a chat where nothing is saved on its own (confidential), or the switch off: no save, no offer', async () => {
    clean()
    const chat = await newChat()
    db().query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(chat)
    const r = await ask(h, alice, 'alice', chat, fake(write('secret-kind')))
    expect(read('secret-kind')).toBeNull()
    expect(skillStep(r)?.skill).toBeUndefined()
    setPrefs({ autoMemory: 'off', autoSkillNotice: 'seen' })
    const off = await ask(h, alice, 'alice', await newChat(), fake(write('off-kind')))
    expect(read('off-kind')).toBeNull()
    expect(skillStep(off)?.skill).toBeUndefined()
    setPrefs({ autoSkillNotice: 'seen' })
  })

  test('the team has a skill of that name: the same steps, no offer; other steps, offered (the dialog sends it as an edit)', async () => {
    clean()
    const team = (name: string, body: string) => { fs.mkdirSync(path.join(root(), 'skills', name), { recursive: true }); fs.writeFileSync(path.join(root(), 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: Team copy.\n---\n\n${body}\n`) }
    team('same-kind', STEPS)
    team('other-kind', '1. Something else entirely.')
    try {
      const same = await ask(h, alice, 'alice', await newChat(), fake(write('same-kind')))
      expect(skillStep(same)?.skill?.change).toBe('saved')
      expect(skillStep(same)?.skill?.teamOffer).toBeUndefined()
      const other = await ask(h, alice, 'alice', await newChat(), fake(write('other-kind')))
      expect(skillStep(other)?.skill?.teamOffer).toBe('open')
    } finally {
      fs.rmSync(path.join(root(), 'skills', 'same-kind'), { recursive: true, force: true })
      fs.rmSync(path.join(root(), 'skills', 'other-kind'), { recursive: true, force: true })
    }
  })
})

describe('the gate itself', () => {
  const ctx = () => h.ctx
  /** the check, then the record as the step's patch makes it */
  const offer = (who: string, r: string, text = md('x')) => { const ok = teamOfferFor(ctx(), who, { rel: r, name: 'x', text }); if (ok) recordTeamOffer(ctx(), who, r, 't-' + crypto.randomUUID()); return ok }
  test('once per skill and person; a guest never; already sent from Drive never; at the waiting limit never', () => {
    clean()
    expect(offer('alice', rel('one'))).toBe(true)
    expect(offer('alice', rel('one'))).toBe(false)
    expect(offer('bob', 'users/bob/skills/one/SKILL.md')).toBe(true)
    db().query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    // erin as a guest: never; the same skill once she is a member: offered
    try { expect(offer('erin', 'users/erin/skills/one/SKILL.md')).toBe(false) } finally { db().query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
    expect(offer('erin', 'users/erin/skills/one/SKILL.md')).toBe(true)
    const now = new Date().toISOString()
    const sug = (id: string, ref: string | null, status = 'pending') => db().query("INSERT INTO skill_suggestions (id, suggester_id, target_folder, name, description, content, source_kind, source_ref, status, created_at) VALUES (?, 'alice', 'skills', 'x', 'd', 'c', 'file', ?, ?, ?)").run(id, ref, status, now)
    sug('s-sent', rel('two'))
    expect(offer('alice', rel('two'))).toBe(false)
    for (let i = 0; i < 20; i++) sug(`s-${i}`, `users/alice/other-${i}.md`)
    expect(offer('alice', rel('three'))).toBe(false)
    db().query('DELETE FROM skill_suggestions').run()
    expect(offer('alice', rel('three'))).toBe(true)
  })
})

describe('sent or closed', () => {
  test('the asker records it on the step; it is not open again, and nobody else may record it', async () => {
    clean()
    const chat = await newChat()
    const r = await ask(h, alice, 'alice', chat, fake(write('vendor-check')))
    const st = skillStep(r)!
    expect(st.skill?.teamOffer).toBe('open')
    const messageId = r.done.id
    // someone else: the 404 of a missing message, nothing changes
    const bob = await h.req('bob', `/api/chats/${chat}/messages/${messageId}/team-offer`, { method: 'POST', body: JSON.stringify({ stepId: st.id, outcome: 'dismissed' }), headers: { 'content-type': 'application/json' } })
    expect(bob.status).toBe(404)
    await h.api('alice').call(API.setStepTeamOffer, { params: { id: chat, messageId }, body: { stepId: st.id, outcome: 'sent' } })
    const stored = (JSON.parse((db().query('SELECT steps FROM messages WHERE id = ?').get(messageId) as { steps: string }).steps) as Step[]).find((s) => s.id === st.id)!
    expect(stored.skill?.teamOffer).toBe('sent')
    // once recorded it stays: a later close does not change it
    await h.api('alice').call(API.setStepTeamOffer, { params: { id: chat, messageId }, body: { stepId: st.id, outcome: 'dismissed' } })
    const again = (JSON.parse((db().query('SELECT steps FROM messages WHERE id = ?').get(messageId) as { steps: string }).steps) as Step[]).find((s) => s.id === st.id)!
    expect(again.skill?.teamOffer).toBe('sent')
  })
})
