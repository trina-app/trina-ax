// The one suggestion under a result (docs/DECISIONS.md "X — Lean onboarding"; server/src/onboarding/suggestions.ts):
// the weekly "매주 이 시간에 자동으로 받을까요?" is never picked since docs/decisions/20261209-simple-member-ui.md (Phase 1b),
// whatever skill ran and however often; a long report-like answer gets nothing (it offered slides
// until docs/decisions/20261121-remove-slides-offer.md); a suggestion the person closed never comes back for them. The promo video from the intro deck (`deck-video`,
// docs/DECISIONS.md "D2") is in the contract but never offered while DECK_VIDEO_SUGGESTION is off.
import { afterEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { addMember, harness, withOwner, type Harness } from './a-lib'
import { DECK_ARTIFACT_KEY, DECK_VIDEO_SUGGESTION, ResultSuggestion } from '@mycel/shared/api'

let h: Harness
afterEach(async () => { await h?.close() })

const REPORT = 'skills/marketing/weekly-report/SKILL.md'
/** a team skill whose work comes back every week (its metadata says so) */
const WEEKLY = 'skills/team/weekly-notes/SKILL.md'
const skillFile = (rel: string, meta: string) => {
  const abs = path.join(h.ctx.config.teamRoot, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const name = rel.split('/').at(-2)!
  fs.writeFileSync(abs, `---\nname: ${name}\ndescription: test skill\nmetadata:\n  title: Test\n${meta}---\n# Test\n`)
}

async function setup() {
  h = await harness('b-result-suggestions')
  const owner = await withOwner(h)
  const ownerId = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
  const mia = await addMember(h, owner, { username: 'mia' })
  return { owner, ownerId, mia }
}

/** One answer of a person in a new chat of theirs: the turn, its answer and the skill it ran (if any). */
function answer(userId: string, o: { skill?: { path: string; name: string; source?: 'command' | 'tool' }; status?: string; scheduleId?: string; content?: string } = {}) {
  const chatId = crypto.randomUUID()
  const messageId = crypto.randomUUID()
  const turnId = crypto.randomUUID()
  const db = h.ctx.db
  db.query('INSERT INTO chats (id, user_id) VALUES (?, ?)').run(chatId, userId)
  db.query("INSERT INTO messages (id, chat_id, role, content, status) VALUES (?, ?, 'assistant', ?, 'done')").run(messageId, chatId, o.content ?? 'Three options.')
  db.query("INSERT INTO turns (id, chat_id, user_id, engine, status, message_id, schedule_id) VALUES (?, ?, ?, 'claude', ?, ?, ?)").run(turnId, chatId, userId, o.status ?? 'done', messageId, o.scheduleId ?? null)
  if (o.skill) db.query('INSERT INTO turn_skill_runs (turn_id, skill_path, skill_name, source) VALUES (?, ?, ?, ?)').run(turnId, o.skill.path, o.skill.name, o.skill.source ?? 'command')
  return { chatId, messageId }
}
const ask = async (c: { call: (m: string, p: string, b?: unknown) => Promise<any> }, a: { chatId: string; messageId: string }) =>
  (await c.call('GET', `/api/onboarding/suggestion?chatId=${a.chatId}&messageId=${a.messageId}`)).suggestion

test('the same weekly skill a 2nd time, by command or by the tool: no "every week?" line any more (Phase 1b)', async () => {
  const { owner, ownerId, mia } = await setup()
  // weekly notes: weekly work (its metadata says so), which got the line before
  skillFile(WEEKLY, '  recurring: weekly\n')
  const ad = { path: WEEKLY, name: 'weekly-notes' }
  expect(await ask(owner, answer(ownerId, { skill: ad }))).toBeNull()
  expect(await ask(owner, answer(ownerId, { skill: ad }))).toBeNull()
  expect(await ask(owner, answer(ownerId, { skill: { ...ad, source: 'tool' } }))).toBeNull()
  answer(mia.id, { skill: ad })
  expect(await ask(mia.client, answer(mia.id, { skill: ad }))).toBeNull()
  // an older app may still close a schedule key: that still works
  expect((await owner.try('POST', '/api/onboarding/suggestion/dismiss', { key: `schedule:${WEEKLY}` })).status).toBe(204)
})

test('a long report-like answer: no slides offer any more, whatever skill ran; the 2nd run of weekly work gets nothing either', async () => {
  const { owner, ownerId } = await setup()
  const long = '## 이번 주\n' + '가'.repeat(4000)
  expect(await ask(owner, answer(ownerId, { content: long }))).toBeNull()
  expect(await ask(owner, answer(ownerId, { skill: { path: REPORT, name: 'weekly-report' }, content: long }))).toBeNull()
  skillFile(WEEKLY, '  recurring: weekly\n')
  const weekly = { path: WEEKLY, name: 'weekly-notes' }
  answer(ownerId, { skill: weekly })
  expect(await ask(owner, answer(ownerId, { skill: weekly, content: long }))).toBeNull()
  // the contract has no such kind, and its key is not one to close
  expect(ResultSuggestion.safeParse({ kind: 'ppt', key: 'ppt' }).success).toBe(false)
  expect((await owner.try('POST', '/api/onboarding/suggestion/dismiss', { key: 'ppt' })).status).toBe(400)
})

test('own chats only; keys are checked', async () => {
  const { owner, ownerId, mia } = await setup()
  const a = answer(ownerId, { content: 'x' })
  expect((await mia.client.try('GET', `/api/onboarding/suggestion?chatId=${a.chatId}&messageId=${a.messageId}`)).status).toBe(404)
  expect((await owner.try('GET', `/api/onboarding/suggestion?chatId=${a.chatId}&messageId=nope`)).status).toBe(200)
  expect((await owner.try('GET', '/api/onboarding/suggestion?chatId=nope&messageId=nope')).status).toBe(404)
  for (const key of ['', 'schedule:', 'schedule:shared/x.md', 'other', 'ppt', 'team-skill\nmore']) expect((await owner.try('POST', '/api/onboarding/suggestion/dismiss', { key })).status, key).toBe(400)
  expect((await owner.try('POST', '/api/onboarding/suggestion/dismiss', { key: 'team-skill', extra: 1 })).status).toBe(400)
})

test('the promo video from the intro deck: off, so never offered (not under a deck, not under a long one); its key is valid', async () => {
  const { owner, ownerId } = await setup()
  expect(DECK_VIDEO_SUGGESTION).toBe(false)
  const DECK = { path: 'skills/general/intro-deck/SKILL.md', name: 'intro-deck' }
  const deck = (content = '회사 소개서를 만들었어요.') => {
    const a = answer(ownerId, { skill: DECK, content })
    h.ctx.db.query("INSERT INTO artifacts (id, chat_id, message_id, key, version, type, title, content) VALUES (?, ?, ?, ?, 1, 'html', 'Acme 회사 소개서', '<p>deck</p>')")
      .run(crypto.randomUUID(), a.chatId, a.messageId, DECK_ARTIFACT_KEY)
    return a
  }
  expect(await ask(owner, deck())).toBeNull()
  // a long answer under a deck: nothing either (never the video line)
  expect(await ask(owner, deck('가'.repeat(4000)))).toBeNull()
  // the contract knows the kind (for when it is on), and its key can be closed
  expect(ResultSuggestion.parse({ kind: 'deck-video', key: 'deck-video' })).toEqual({ kind: 'deck-video', key: 'deck-video' })
  expect((await owner.try('POST', '/api/onboarding/suggestion/dismiss', { key: 'deck-video' })).status).toBe(204)
})
