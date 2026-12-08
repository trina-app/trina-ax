// Admin-controlled engine / model choice (owner decision 2026-10-21, admin/engine-choice.ts): the team default
// answers everyone; owner and admins always pick; others only when "팀원이 엔진 고르기 허용" lets them (everyone or
// chosen groups / people). Requests naming an engine or model the person may not pick are refused (403); a chat whose
// engine the admin switched off is answered by the team default with a step note; "다른 AI로 대신 답하기" (off by
// default, on once for hosted servers, never while Codex is off) answers a Claude turn that hit the limit with Codex.
// Fake engine through the real launcher; fixture: alice, erin = marketing; bob = finance; carol = admin; dana = owner.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, ApiError, type MemberEngineChoice } from '@mycel/shared/api'
import fs from 'node:fs'
import path from 'node:path'
import { tr } from '../../server/src/chat/i18n'
import { QUIET_CUT_NOTE } from '../../server/src/chat/prompt'
import { textTokens } from '../../server/src/files/vision'
import { ask, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { canChooseEngine, filterEnginePrefs, HOSTED_FALLBACK_SET_KEY, LIMIT_FALLBACK_KEY, limitFallbackSetting, personalDefault, readyEngines, settleHostedFallback, turnEngine } from '../../server/src/admin/engine-choice'

setDefaultTimeout(30_000)
const LOCALES = ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
let alice: TestSocket
let carol: TestSocket
beforeAll(async () => {
  h = await startHarness({ name: 'engine-choice', memberChoice: { mode: 'off', groupIds: [], userIds: [] } })
  // This fixture runs managed fake engines with the harness's own API credentials. Do not let the
  // developer machine's Codex login decide whether an engine-choice permission test sees Codex.
  h.ctx.config.engine.authMode = 'managed'
  alice = await h.ws('alice')
  carol = await h.ws('carol')
  await alice.next('hello')
  await carol.next('hello')
})
afterAll(async () => { alice?.close(); carol?.close(); await h.close() })

const setChoice = (c: MemberEngineChoice) => h.api('dana').call(API.updateEngines, { body: { memberChoice: c } })
const OFF: MemberEngineChoice = { mode: 'off', groupIds: [], userIds: [] }
async function status(p: Promise<unknown>): Promise<{ status: number; code?: string; message?: string; reason?: unknown }> {
  try { await p; return { status: 200 } } catch (e) {
    if (e instanceof ApiError) return { status: e.status, code: e.code, message: e.message, reason: (e.body as { params?: { reason?: unknown } }).params?.reason }
    throw e
  }
}
const send = (user: string, chatId: string, extra: Record<string, unknown> = {}) =>
  h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content: fake({ say: 'ok' }), clientMessageId: cm(), attachmentIds: [], ...extra } })

describe('who may pick', () => {
  test('default: owner and admins only; GET /api/engines lists nothing for the others', async () => {
    const who = (id: string, role: string) => canChooseEngine(h.ctx, { id, role })
    expect([who('dana', 'owner'), who('carol', 'admin'), who('alice', 'member'), who('bob', 'member')]).toEqual([true, true, false, false])
    const a = await h.api('alice').call(API.chatEngines)
    expect(a).toMatchObject({ canChoose: false, defaultEngine: 'claude-code', engines: [] })
    const c = await h.api('carol').call(API.chatEngines)
    expect(c.canChoose).toBe(true)
    expect(c.engines.map((e) => e.id)).toEqual(['claude-code', 'codex'])
    expect(c.engines[0]!.models.map((m) => m.id)).toContain('opus')
  })

  test('everyone, or chosen groups and people; unknown groups / people are refused; members cannot change it', async () => {
    await setChoice({ mode: 'everyone', groupIds: [], userIds: [] })
    expect(canChooseEngine(h.ctx, { id: 'bob', role: 'member' })).toBe(true)
    await setChoice({ mode: 'selected', groupIds: ['marketing'], userIds: [] })
    expect([canChooseEngine(h.ctx, { id: 'alice', role: 'member' }), canChooseEngine(h.ctx, { id: 'bob', role: 'member' })]).toEqual([true, false])
    await setChoice({ mode: 'selected', groupIds: [], userIds: ['bob'] })
    expect([canChooseEngine(h.ctx, { id: 'alice', role: 'member' }), canChooseEngine(h.ctx, { id: 'bob', role: 'member' })]).toEqual([false, true])
    expect((await status(setChoice({ mode: 'selected', groupIds: ['nope'], userIds: [] }))).status).toBe(400)
    expect((await status(setChoice({ mode: 'selected', groupIds: [], userIds: ['ghost'] }))).status).toBe(400)
    expect((await status(h.api('alice').call(API.updateEngines, { body: { memberChoice: { mode: 'everyone', groupIds: [], userIds: [] } } }))).status).toBe(403)
    const r = await setChoice(OFF)
    expect(r.memberChoice).toEqual(OFF)
    expect(r.limitFallback).toBe(false)
    expect(h.ctx.db.query("SELECT 1 AS x FROM audit_log WHERE action = 'engines.update' AND detail LIKE '%memberChoice%'").get()).toEqual({ x: 1 })
  })
})

describe('enforcement', () => {
  test('a member who may not pick: naming another engine or model is refused (send, edit, regenerate, new chat, chat change)', async () => {
    await setChoice(OFF)
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    expect(chat.engine).toBe('claude-code')
    const first = await ask(h, alice, 'alice', chat.id, fake({ say: 'first' }))
    const refused = await status(send('alice', chat.id, { engine: 'codex' }))
    expect(refused).toMatchObject({ status: 403, code: 'forbidden', reason: 'engine_choice_not_allowed' })
    expect(refused.message).toContain('admin')
    expect((await status(send('alice', chat.id, { model: 'opus' }))).status).toBe(403)
    expect((await status(h.api('alice').call(API.regenerate, { params: { id: chat.id, messageId: first.started.assistantMessage.id }, body: { engine: 'codex' } }))).status).toBe(403)
    expect((await status(h.api('alice').call(API.editMessage, { params: { id: chat.id, messageId: first.started.userMessage!.id }, body: { content: 'x', attachmentIds: [], model: 'sonnet', clientMessageId: cm() } }))).status).toBe(403)
    expect((await status(h.api('alice').call(API.createChat, { body: { engine: 'codex' } }))).status).toBe(403)
    expect((await status(h.api('alice').call(API.updateChat, { params: { id: chat.id }, body: { engine: 'codex' } }))).status).toBe(403)
    expect((await status(h.api('alice').call(API.updateChat, { params: { id: chat.id }, body: { model: 'opus' } }))).status).toBe(403)
    // nothing was queued or changed by the refused requests
    expect((h.ctx.db.query('SELECT COUNT(*) AS n FROM turns WHERE chat_id = ?').get(chat.id) as { n: number }).n).toBe(1)
    expect((await h.api('alice').call(API.getChat, { params: { id: chat.id } })).engine).toBe('claude-code')
    // naming exactly what they get anyway (an older client echoing the chat's engine) is fine
    const same = await send('alice', chat.id, { engine: 'claude-code' })
    await alice.next('message.done', (f) => f.data.messageId === same.assistantMessage.id)
    // the rename part of a chat change still works
    expect((await h.api('alice').call(API.updateChat, { params: { id: chat.id }, body: { title: 'renamed' } })).title).toBe('renamed')
  })

  test('admins pick freely; a member allowed by group picks too; nobody picks an engine that is switched off', async () => {
    const chat = await h.api('carol').call(API.createChat, { body: {} })
    const r = await send('carol', chat.id, { engine: 'codex', content: fake({ say: 'codex here' }) })
    const done = await carol.next('message.done', (f) => f.data.messageId === r.assistantMessage.id)
    expect(done.data.message).toMatchObject({ engine: 'codex', status: 'done' })
    await setChoice({ mode: 'selected', groupIds: ['marketing'], userIds: [] })
    const ac = await h.api('alice').call(API.createChat, { body: { engine: 'codex', model: 'fake-2' } })
    expect(ac).toMatchObject({ engine: 'codex', model: 'fake-2' })
    await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: false } } })
    try {
      // an admin is told it is off for the team and where to turn it on; a member keeps "your admin turned it off" and
      // never sees who the admins are (QA TC-234)
      const admin = await status(send('carol', chat.id, { engine: 'codex' }))
      expect(admin).toMatchObject({ status: 409, reason: 'engine_off' })
      expect(LOCALES.map((l) => tr('engineOffAdmin', l))).toContain(admin.message!)
      const member = await status(h.api('alice').call(API.createChat, { body: { engine: 'codex' } }))
      expect(member).toMatchObject({ status: 409, reason: 'engine_off' })
      expect(LOCALES.map((l) => tr('engineOff', l))).toContain(member.message!)
      expect(tr('engineOffAdmin', 'en')).toBe('This AI is turned off for the team. Turn it on in Admin › AI providers, or pick another one.')
      expect((await h.api('carol').call(API.chatEngines)).engines.map((e) => e.id)).toEqual(['claude-code'])
    } finally {
      await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: true } } })
      await setChoice(OFF)
    }
  })

  test('a chat whose engine was switched off continues on the team default, with a step saying so', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    h.ctx.db.query("UPDATE chats SET engine = 'codex', model = 'fake-2' WHERE id = ?").run(chat.id) // made while Codex was allowed
    // still on: the chat keeps its engine, even for someone who may not pick
    const kept = await ask(h, alice, 'alice', chat.id, fake({ say: 'still codex' }))
    expect(kept.done.engine).toBe('codex')
    await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: false } } })
    try {
      const { done } = await ask(h, alice, 'alice', chat.id, fake({ say: 'now claude' }))
      expect(done).toMatchObject({ status: 'done', engine: 'claude-code', content: 'now claude' })
      const note = done.steps.find((s) => s.tool === 'engine')
      // no engine names (docs/DECISIONS.md "Plain words in errors, cards and steps")
      expect(note?.label).toBe("The AI picked for this chat is turned off, so your team's usual AI is answering")
      expect((await h.api('alice').call(API.getChat, { params: { id: chat.id } })).engine).toBe('claude-code')
    } finally {
      await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: true } } })
    }
  })

  test('a guest the team default cannot answer gets the guest error alone, no step about which AI would answer (QA TC-7050)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    h.ctx.db.query("UPDATE chats SET engine = 'codex', model = 'fake-2' WHERE id = ?").run(chat.id)
    await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: false } } })
    // alice a guest for this test, with her own sign-in (AI "own"); the team default runs on no managed proxy here
    const confs = h.rt().engines.get()
    const proxy = confs.claude?.modelProxy
    if (confs.claude) confs.claude.modelProxy = undefined
    h.ctx.db.query('UPDATE users SET guest = 1 WHERE id = ?').run('alice')
    h.ctx.db.query("INSERT INTO guests (user_id, place_kind, place_id, ai, created_at) VALUES ('alice', 'room', 'r-guest', 'own', ?)").run(new Date().toISOString())
    try {
      const { done } = await ask(h, alice, 'alice', chat.id, fake({ say: 'never' }))
      expect(done.error).toMatchObject({ params: { reason: 'guest_no_ai' } })
      expect(done.steps.filter((s) => s.tool === 'engine')).toEqual([])
    } finally {
      h.ctx.db.query("DELETE FROM guests WHERE user_id = 'alice'").run()
      h.ctx.db.query('UPDATE users SET guest = 0 WHERE id = ?').run('alice')
      if (confs.claude) confs.claude.modelProxy = proxy
      await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: true } } })
    }
  })

  test('turnEngine: the decision table', () => {
    const member = { id: 'alice', role: 'member' }
    const admin = { id: 'carol', role: 'admin' }
    const dm = () => null
    const chat = { engine: 'claude-code', model: 'opus' }
    expect(turnEngine(h.ctx, member, chat, {}, 'en', dm)).toEqual({ engine: 'claude-code', model: 'opus', effort: null })
    expect(turnEngine(h.ctx, member, chat, { engine: 'claude-code', model: 'opus' }, 'en', dm)).toEqual({ engine: 'claude-code', model: 'opus', effort: null })
    expect(() => turnEngine(h.ctx, member, chat, { model: null }, 'en', dm)).toThrow()
    expect(turnEngine(h.ctx, admin, chat, { engine: 'codex' }, 'en', dm)).toEqual({ engine: 'codex', model: null, effort: null })
    expect(turnEngine(h.ctx, admin, chat, { model: 'sonnet' }, 'en', dm)).toEqual({ engine: 'claude-code', model: 'sonnet', effort: null })
    expect(() => turnEngine(h.ctx, admin, chat, { model: '--evil' }, 'en', dm)).toThrow()
  })
})

describe('own default engine / model', () => {
  test('only for people who may pick; null clears it; a switched-off engine falls back to the team default', () => {
    h.ctx.db.query(`UPDATE users SET prefs = '{"engine":"codex","model":"fake-2"}' WHERE id IN ('alice', 'carol')`).run()
    expect(personalDefault(h.ctx, { id: 'alice', role: 'member' })).toEqual({ engine: 'claude-code', model: null, effort: null })
    expect(personalDefault(h.ctx, { id: 'carol', role: 'admin' })).toEqual({ engine: 'codex', model: 'fake-2', effort: null })
    expect(filterEnginePrefs(h.ctx, { id: 'alice', role: 'member' }, { engine: 'codex', model: 'x' })).toEqual({})
    expect(filterEnginePrefs(h.ctx, { id: 'carol', role: 'admin' }, { engine: null, model: null })).toEqual({ engine: null, model: null })
    expect(() => filterEnginePrefs(h.ctx, { id: 'carol', role: 'admin' }, { model: '-x' })).toThrow()
    h.ctx.db.query(`INSERT OR REPLACE INTO settings (key, value) VALUES ('engines.enabled', '{"claude-code":true,"codex":false}')`).run()
    expect(personalDefault(h.ctx, { id: 'carol', role: 'admin' })).toEqual({ engine: 'claude-code', model: null, effort: null })
    h.ctx.db.query(`INSERT OR REPLACE INTO settings (key, value) VALUES ('engines.enabled', '{"claude-code":true,"codex":true}')`).run()
    h.ctx.db.query(`UPDATE users SET prefs = '{}' WHERE id IN ('alice', 'carol')`).run()
  })
})

describe('Claude limit -> Codex fallback', () => {
  test('off by default: a Claude limit ends the answer with the limit error', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const { done } = await ask(h, alice, 'alice', chat.id, fake({ claudeFail: 'rate limit exceeded' }, { say: 'from codex' }))
    expect(done.status).toBe('error')
    expect(done.error?.code).toBe('rate_limited')
    expect(done.engine).toBe('claude-code')
  })

  test('cannot be turned on while Codex is off (switched off, or office mode); switching Codex off turns it off', async () => {
    await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: false } } })
    expect(await status(h.api('dana').call(API.updateEngines, { body: { limitFallback: true } }))).toMatchObject({ status: 409 })
    let r = await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: true }, limitFallback: true } })
    expect(r).toMatchObject({ limitFallback: true, limitFallbackAvailable: true })
    r = await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: false } } })
    expect(r).toMatchObject({ limitFallback: false, limitFallbackAvailable: false })
    r = await h.api('dana').call(API.updateEngines, { body: { enabled: { codex: true } } })
    expect(r.limitFallback).toBe(false) // not quietly back on
    const prev = h.ctx.config.engine.codexBin
    h.ctx.config.engine.codexBin = '' // office mode: Codex off by the installation
    try {
      expect((await status(h.api('dana').call(API.updateEngines, { body: { limitFallback: true } }))).status).toBe(409)
      expect((await h.api('dana').call(API.engines)).limitFallbackAvailable).toBe(false)
      expect((await h.api('carol').call(API.chatEngines)).engines.map((e) => e.id)).toEqual(['claude-code'])
    } finally { h.ctx.config.engine.codexBin = prev }
  })

  test('on: the turn continues with Codex, says so in a step, and is audited', async () => {
    // switching it tells open windows (it decides who has AI too: the "no AI" banner follows)
    alice.frames.length = 0
    await h.api('dana').call(API.updateEngines, { body: { limitFallback: true } })
    await alice.next('notice', (f) => f.data.code === 'engine_choice_changed')
    try {
      const chat = await h.api('alice').call(API.createChat, { body: {} })
      const { started, done } = await ask(h, alice, 'alice', chat.id, fake({ claudeFail: 'rate limit exceeded' }, { say: 'from codex' }))
      expect(done).toMatchObject({ status: 'done', engine: 'codex', content: 'from codex' })
      expect(done.error).toBeNull()
      expect(done.steps.find((s) => s.tool === 'engine')?.label).toBe('Usage limit reached; continuing with another AI')
      expect(h.ctx.db.query('SELECT engine FROM turns WHERE id = ?').get(started.turnId)).toEqual({ engine: 'codex' })
      const a = h.ctx.db.query("SELECT actor_id, detail FROM audit_log WHERE action = 'engine.limit_fallback' AND target = ?").get(started.turnId) as { actor_id: string; detail: string }
      expect(a.actor_id).toBe('alice')
      expect(JSON.parse(a.detail)).toMatchObject({ from: 'claude-code', to: 'codex' })
      // the chat stays a Claude chat: the next turn tries Claude again (fresh session from the history)
      expect((await h.api('alice').call(API.getChat, { params: { id: chat.id } })).engine).toBe('claude-code')
      const next = await ask(h, alice, 'alice', chat.id, fake({ echo: 'resume' }))
      expect(next.done).toMatchObject({ engine: 'claude-code', content: 'resumed=false' })
      // the Codex answer's instructions never offer Claude Code's Agent tool (sub-agents are Claude only)
      const sys = await ask(h, alice, 'alice', (await h.api('alice').call(API.createChat, { body: {} })).id, fake({ claudeFail: 'rate limit exceeded' }, { echo: 'system' }))
      expect(sys.done.engine).toBe('codex')
      expect(sys.done.content).toContain('team assistant')
      expect(sys.done.content).not.toContain('Agent tool')
      // the skill tool cuts to Codex's limit once the turn moved there (10,000 tokens; Claude's 22,000 would be cut
      // by Codex and lose the note to read on)
      const skillAbs = path.join(h.ctx.config.teamRoot, 'skills/fallback-long/SKILL.md')
      fs.mkdirSync(path.dirname(skillAbs), { recursive: true })
      fs.writeFileSync(skillAbs, `---\nname: fallback-long\ndescription: d\n---\n${'F'.repeat(100_000)}\n`)
      try {
        const sk = await ask(h, alice, 'alice', (await h.api('alice').call(API.createChat, { body: {} })).id, fake({ claudeFail: 'rate limit exceeded' }, { tool: 'skill', args: { name: 'fallback-long' }, sayResult: true }))
        expect(sk.done.engine).toBe('codex')
        expect(sk.done.content).toContain(QUIET_CUT_NOTE)
        expect(textTokens(sk.done.content)).toBeLessThanOrEqual(10_000)
      } finally { fs.rmSync(path.dirname(skillAbs), { recursive: true, force: true }) }
      // other errors never switch
      const crash = await ask(h, alice, 'alice', chat.id, fake({ claudeFail: 'context window exceeded' }))
      expect(crash.done.engine).toBe('claude-code')
      expect(crash.done.status).toBe('error')
    } finally {
      await h.api('dana').call(API.updateEngines, { body: { limitFallback: false } })
    }
  })
})

describe('"다른 AI로 대신 답하기" on hosted servers (settleHostedFallback, at start)', () => {
  const cleared = () => h.ctx.db.query('DELETE FROM settings WHERE key IN (?, ?)').run(LIMIT_FALLBACK_KEY, HOSTED_FALLBACK_SET_KEY)
  const audits = () => (h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'engines.update' AND actor_id IS NULL").all() as { detail: string }[]).map((r) => JSON.parse(r.detail))
  const as = (deployment: 'self' | 'hosted') => ({ db: h.ctx.db, config: { ...h.ctx.config, deployment } })
  test('a self-hosted server: never touched (off until an admin turns it on)', () => {
    cleared()
    expect(settleHostedFallback(as('self'))).toBe(false)
    expect(limitFallbackSetting(h.ctx)).toBe(false)
    expect(h.ctx.db.query('SELECT 1 FROM settings WHERE key = ?').get(HOSTED_FALLBACK_SET_KEY)).toBeNull()
  })
  test('hosted: on once, also over a "false" an earlier save wrote (it meant the limit case only), audited; an admin\'s later "off" stays', async () => {
    cleared()
    h.ctx.db.query('DELETE FROM audit_log').run()
    h.ctx.db.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(LIMIT_FALLBACK_KEY, 'false')
    expect(settleHostedFallback(as('hosted'))).toBe(true)
    expect(limitFallbackSetting(h.ctx)).toBe(true)
    expect(audits()).toEqual([{ limitFallback: true, reason: 'hosted_default' }])
    expect((await h.api('dana').call(API.engines)).limitFallback).toBe(true)
    // the admin turns it off: the next start leaves it off
    await h.api('dana').call(API.updateEngines, { body: { limitFallback: false } })
    expect(settleHostedFallback(as('hosted'))).toBe(false)
    expect(limitFallbackSetting(h.ctx)).toBe(false)
    expect(audits().length).toBe(1)
  })
  test('hosted with Codex off here: left off (switching Codex on later does not quietly turn it on)', () => {
    cleared()
    h.ctx.db.query(`INSERT OR REPLACE INTO settings (key, value) VALUES ('engines.enabled', '{"claude-code":true,"codex":false}')`).run()
    try {
      expect(settleHostedFallback(as('hosted'))).toBe(false)
      expect(limitFallbackSetting(h.ctx)).toBe(false)
      expect(settleHostedFallback(as('hosted'))).toBe(false) // once
    } finally {
      h.ctx.db.query(`INSERT OR REPLACE INTO settings (key, value) VALUES ('engines.enabled', '{"claude-code":true,"codex":true}')`).run()
      cleared()
    }
    expect(limitFallbackSetting(h.ctx)).toBe(false)
  })
})

describe('only engines that can answer are offered', () => {
  test('not installed (problems) or signed out (status check) is left out; a failed or slow check is not', async () => {
    const st = { 'claude-code': 'ok', codex: 'not_logged_in', api: 'ok', 'local-claude': 'ok' } as const
    expect(await readyEngines(['claude-code', 'codex', 'api'], {}, async (id) => st[id])).toEqual(['claude-code', 'api'])
    expect(await readyEngines(['claude-code', 'codex'], { 'claude-code': 'engine_missing' }, async () => 'ok')).toEqual(['codex'])
    expect(await readyEngines(['claude-code', 'codex'], { codex: 'engine_missing' }, async () => 'ok')).toEqual(['claude-code'])
    expect(await readyEngines(['claude-code', 'codex'], {}, async () => { throw new Error('boom') })).toEqual(['claude-code', 'codex'])
    expect(await readyEngines(['claude-code'], {}, async () => 'error')).toEqual(['claude-code'])
  })
})

describe('managed mode: the composer offers the engines this person has an AI connection for', () => {
  test('a Codex connection assigned to a group shows Codex to its members only; switching it off hides it again', async () => {
    const { credentialsOf, listRows } = await import('../../server/src/credentials/store')
    const { updateCredential } = await import('../../server/src/credentials/service')
    const cfg = h.ctx.config.engine
    const before = cfg.authMode
    cfg.authMode = 'managed'
    try {
      await setChoice({ mode: 'everyone', groupIds: [], userIds: [] })
      const codex = listRows(h.ctx.db).find((r) => r.kind === 'openai-api-key')!
      updateCredential(credentialsOf(h.ctx), codex.id, { assignments: [{ subjectType: 'group', subjectId: 'marketing' }] }, 'dana', 'en')
      const ids = async (u: string) => (await h.api(u).call(API.chatEngines)).engines.map((e) => e.id)
      expect(await ids('alice')).toEqual(['claude-code', 'codex']) // marketing
      expect(await ids('bob')).toEqual(['claude-code'])            // finance: no Codex connection for him
      updateCredential(credentialsOf(h.ctx), codex.id, { assignments: [], disabled: true }, 'dana', 'en')
      expect(await ids('alice')).toEqual(['claude-code'])
      updateCredential(credentialsOf(h.ctx), codex.id, { disabled: false }, 'dana', 'en')
      expect(await ids('bob')).toEqual(['claude-code', 'codex'])
    } finally { cfg.authMode = before; await setChoice(OFF) }
  })
})

test('a check slower than the wait keeps the engine now and reports when it turns out signed out', async () => {
  let late = 0
  const slow = (s: 'ok' | 'not_logged_in') => () => Bun.sleep(3_300).then(() => s)
  expect(await readyEngines(['codex'], {}, slow('not_logged_in'), () => late++)).toEqual(['codex'])
  expect(await readyEngines(['codex'], {}, slow('ok'), () => late++)).toEqual(['codex'])
  await Bun.sleep(600)
  expect(late).toBe(1)
})
