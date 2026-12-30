// Department cards use the admin service and recheck identity, people and membership on yes.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, uuidv7, type Locale, type Step, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { createGroupTool, groupMembersTool, groupToolsOff, groupCard, GROUP_TEXT, type GroupExec } from '../../server/src/chat/group-tools'
import { createGroupAs, getGroup, listGroups } from '../../server/src/admin/groups'
import { TurnFiles } from '../../server/src/files/service'
import { shareFixesOf } from '../../server/src/files/share-fixes'
import { STEP_UP_REASON } from '../../server/src/chat/step-up'
import { SHARED_TOOLS, ROOMS_SEEN_READ_ONLY_TOOLS, NO_OUTSIDE_TOOLS, OWN_WORDS_TOOLS } from '../../server/src/rooms/ai-tools'
import { PARENT_ONLY_TOOLS } from '../../server/src/chat/subagents'
import { CARD_LATER_TOOLS } from '../../server/src/chat/open-questions'
import { ON_DEMAND_TOOLS } from '../../server/src/engine/api-tools-defer'

setDefaultTimeout(120_000)
let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'group-tools', askUserTimeoutMs: 1000 }) })
afterAll(async () => { await h?.close() })
const db = () => h.ctx.db
const text = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text
const audits = (turn: string) => (db().query("SELECT detail FROM audit_log WHERE action = 'groups.ai'").all() as { detail: string }[]).map((r) => JSON.parse(r.detail)).filter((r) => r.turnId === turn)
async function setup(o: { who?: string; L?: Locale; answer?: string | null; during?: () => void; words?: string } = {}) {
  const who = o.who ?? 'carol'
  const chat = await h.api(who).call(API.createChat, { body: {} })
  const userMessageId = uuidv7(), assistantId = uuidv7()
  const at = new Date().toISOString()
  db().query("INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)").run(userMessageId, chat.id, o.words ?? 'Make Sales with Alice Kim and Bob Lee', at)
  db().query("INSERT INTO messages (id, chat_id, parent_id, role, content, created_at) VALUES (?, ?, ?, 'assistant', '', ?)").run(assistantId, chat.id, userMessageId, at)
  const asked: TurnRequest[] = [], patches: Partial<Step>[] = []
  const exec = {
    spec: { userId: who, chatId: chat.id, userMessageId, turnId: uuidv7(), assistantId, locale: o.L ?? 'en', clientKind: 'web' },
    shared: null, restricted: false, templateRun: false, roomsSeen: false, otherAuthors: false, fromSlack: false,
    files: new TurnFiles(), rt: h.rt(), livePrincipal: () => ({ ...h.ctx.files.principal(who), manage: true }), openRequests: () => [],
    patchToolStep: (_: string, f: () => Partial<Step>) => { patches.push(f()) },
    askPerson: async (r: TurnRequest, options: unknown) => {
      expect(options).toMatchObject({ exclusive: true })
      asked.push(r); o.during?.()
      return { value: o.answer === undefined ? 'create' : o.answer, missing: o.answer === null ? 'timeout' : null }
    },
  } as unknown as GroupExec
  return { exec, asked, patches, create: createGroupTool(exec), change: groupMembersTool(exec) }
}

test('admin create: mandatory localized card, members, folder, and both audits', async () => {
  for (const L of ['en', 'ko'] as const) {
    const name = `Sales-${L}`
    const f = await setup({ L, words: `${name} Alice Kim Bob Lee` })
    const r = await f.create.call({ name, description: 'Sales work', members: [{ name: 'Alice Kim' }, { name: 'Bob Lee' }] }, f.exec.files)
    expect(r.isError).toBeFalsy()
    expect(f.asked).toHaveLength(1)
    const card = f.asked[0]!
    expect(card.kind).toBe('ask_user')
    const raw = JSON.stringify(card)
    expect(raw).toContain(name); expect(raw).toContain('Alice Kim'); expect(raw).toContain('Bob Lee'); expect(raw).toContain('Sales work')
    expect(raw).toContain(L === 'ko' ? '부서를 만들까요?' : 'Make the department')
    expect(raw).not.toContain('always')
    const g = listGroups(h.ctx).find((g) => g.name === name)!
    expect(g.memberIds.sort()).toEqual(['alice', 'bob'])
    expect(fs.existsSync(path.join(h.team, `groups/${name}`))).toBe(true)
    const row = db().query("SELECT detail FROM audit_log WHERE action = 'group.create' AND target = ?").get(g.id) as { detail: string }
    expect(JSON.parse(row.detail).via).toBe('ai')
    expect(audits(f.exec.spec.turnId)).toMatchObject([{ tool: 'create_group', outcome: 'done' }])
    expect(text(r)).toContain('confirmed by the user on the card')
  }
})

test('no and no answer never save; no further department cards in the answer', async () => {
  for (const answer of ['skip', null]) {
    const f = await setup({ answer }), name = `No-${answer}`
    await f.create.call({ name }, f.exec.files)
    expect(listGroups(h.ctx).some((g) => g.name === name)).toBe(false)
    expect(audits(f.exec.spec.turnId)[0].outcome).toBe(answer ? 'declined' : 'no_answer')
    const again = await f.change.call({ group: 'marketing', add: [{ name: 'Bob Lee' }] }, f.exec.files)
    expect(again.summary).toContain('declined'); expect(f.asked).toHaveLength(1)
    expect(audits(f.exec.spec.turnId)).toHaveLength(2)
  }
})

test('ambiguous names require ids; correct id shows username, wrong id and unknown names never ask', async () => {
  db().query("UPDATE users SET name = 'Same Name' WHERE id IN ('alice', 'bob')").run()
  try {
    const f = await setup()
    const r = await f.create.call({ name: 'Ambiguous', members: [{ name: 'Same Name' }] }, f.exec.files)
    expect(text(r)).toContain('id alice'); expect(text(r)).toContain('id bob'); expect(f.asked).toHaveLength(0)
    const wrong = await f.create.call({ name: 'Ambiguous', members: [{ name: 'Same Name', id: 'erin' }] }, f.exec.files)
    expect(text(wrong)).toContain('wrong id'); expect(f.asked).toHaveLength(0)
    await f.create.call({ name: 'Ambiguous', members: [{ name: 'Same Name', id: 'bob' }] }, f.exec.files)
    expect(JSON.stringify(f.asked)).toContain('@bob')
  } finally { db().query("UPDATE users SET name = CASE id WHEN 'alice' THEN 'Alice Kim' ELSE 'Bob Lee' END WHERE id IN ('alice', 'bob')").run() }
  const f = await setup()
  const r = await f.create.call({ name: 'Unknown', members: [{ name: 'Nobody' }, { name: 'Another Missing' }] }, f.exec.files)
  expect(text(r)).toContain('Nobody'); expect(text(r)).toContain('Another Missing'); expect(f.asked).toHaveLength(0)
})

test('guest person is rejected; honorific matches a team member', async () => {
  db().query("UPDATE users SET name = '김철수', guest = 1 WHERE id = 'bob'").run()
  try {
    const f = await setup()
    const r = await f.create.call({ name: 'Guest person', members: [{ name: '김철수님' }] }, f.exec.files)
    expect(text(r)).toContain('is a guest'); expect(f.asked).toHaveLength(0)
    db().query("UPDATE users SET guest = 0 WHERE id = 'bob'").run()
    const yes = await f.create.call({ name: 'Honorific', members: [{ name: '김철수님' }, { name: '김철수' }] }, f.exec.files)
    expect(yes.isError).toBeFalsy(); expect(listGroups(h.ctx).find((g) => g.name === 'Honorific')!.memberIds).toEqual(['bob'])
  } finally { db().query("UPDATE users SET name = 'Bob Lee', guest = 0 WHERE id = 'bob'").run() }
})

test('same name and skeleton refuse without asking', async () => {
  createGroupAs(h.ctx, 'carol', { name: '영업팀', memberIds: ['alice'] }, 'en')
  for (const name of ['영업팀', '영업 팀']) {
    const f = await setup()
    const r = await f.create.call({ name }, f.exec.files)
    expect(r.summary).toContain('same_name'); expect(r.isError).toBeFalsy()
    expect(text(r)).toContain('change_group_members'); expect(f.asked).toHaveLength(0)
  }
})

test('member gets one admin button without resolving the group; tapping sends each admin a DM', async () => {
  const f = await setup({ who: 'alice' })
  const r = await f.create.call({ name: 'Requested Sales', members: [{ name: 'Bob Lee' }, { name: 'Unknown' }] }, f.exec.files)
  expect(r.isError).toBeFalsy(); expect(f.asked).toHaveLength(0)
  const fixes = f.patches.flatMap((p) => p.fixes ?? [])
  expect(fixes).toHaveLength(1); expect(fixes[0]).toMatchObject({ kind: 'ask_admin', reason: 'group', count: 1 })
  expect(audits(f.exec.spec.turnId)).toMatchObject([{ outcome: 'needs_admin' }])
  const done = shareFixesOf(h.ctx).run('alice', fixes[0]!.id, 'en')
  expect(done).toMatchObject({ state: 'done', doneCount: 2 })
  const messages = db().query("SELECT body FROM room_messages WHERE body LIKE '%Requested Sales%'").all() as { body: string }[]
  expect(messages).toHaveLength(2)
  expect(messages[0]!.body).toContain("Could you make a department called 'Requested Sales' with Bob Lee")
  expect(listGroups(h.ctx).some((g) => g.name === 'Requested Sales')).toBe(false)
})

test('guests, scheduled, Slack, confidential, restricted, templates and subagents cannot act', async () => {
  for (const mode of ['schedule', 'slack', 'fromSlack', 'confidential', 'restricted', 'templateRun', 'guest']) {
    const f = await setup()
    if (mode === 'schedule' || mode === 'slack') f.exec.spec.clientKind = mode
    else if (mode === 'confidential') db().query('INSERT INTO safe_ops_chats (chat_id, material) VALUES (?, 1)').run(f.exec.spec.chatId)
    else if (mode === 'guest') db().query("UPDATE users SET guest = 1 WHERE id = 'carol'").run()
    else (f.exec as unknown as Record<string, unknown>)[mode] = true
    try {
      expect(groupToolsOff(f.exec)).not.toBeNull()
      const r = await f.create.call({ name: 'Forbidden' }, f.exec.files)
      expect(r.isError).toBe(true); expect(f.asked).toHaveLength(0)
      expect(f.create.refuse?.({})).not.toBeNull()
    } finally { db().query("UPDATE users SET guest = 0 WHERE id = 'carol'").run() }
  }
  const f = await setup()
  expect((await f.create.call({ name: 'Subtask' }, new TurnFiles())).summary).toContain('sub-agent')
})

test('step-up and demotion while waiting never save', async () => {
  const f = await setup()
  f.exec.livePrincipal = () => ({ ...h.ctx.files.principal('carol'), manage: false })
  expect((await f.create.call({ name: 'Step-up' }, f.exec.files)).summary).toContain(STEP_UP_REASON)
  expect(f.asked).toHaveLength(0)
  const d = await setup({ during: () => { db().query("UPDATE users SET role = 'member' WHERE id = 'carol'").run() } })
  try {
    expect((await d.create.call({ name: 'Demoted' }, d.exec.files)).summary).toContain('changed')
    expect(listGroups(h.ctx).some((g) => g.name === 'Demoted')).toBe(false)
  } finally { db().query("UPDATE users SET role = 'admin' WHERE id = 'carol'").run() }
})

test('membership change: card, add/remove, unchanged people, and group.update via ai', async () => {
  const g = createGroupAs(h.ctx, 'carol', { name: 'Changes', memberIds: ['alice', 'erin'] }, 'en')
  const f = await setup({ answer: 'change' })
  const r = await f.change.call({ group: 'Changes', add: [{ name: 'Bob Lee' }, { name: 'Erin Yoo' }], remove: [{ name: 'Alice Kim' }] }, f.exec.files)
  expect(r.isError).toBeFalsy(); expect(f.asked).toHaveLength(1)
  expect(JSON.stringify(f.asked)).toContain('everything given to the department')
  expect(getGroup(h.ctx, g.id)!.memberIds.sort()).toEqual(['bob', 'erin'])
  expect(text(r)).toContain('Unchanged (already in): Erin Yoo')
  const row = db().query("SELECT detail FROM audit_log WHERE action = 'group.update' AND target = ?").get(g.id) as { detail: string }
  expect(JSON.parse(row.detail).via).toBe('ai')
})

test('changed members or name while waiting invalidate yes; group word is accepted', async () => {
  for (const rename of [false, true]) {
    const g = createGroupAs(h.ctx, 'carol', { name: `Waiting-${rename}`, memberIds: ['alice'] }, 'en')
    const f = await setup({ answer: 'change', during: () => {
      if (rename) db().query('UPDATE groups SET name = ? WHERE id = ?').run('Renamed', g.id)
      else db().query('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(g.id, 'erin')
    } })
    const r = await f.change.call({ group: g.name, add: [{ name: 'Bob Lee' }] }, f.exec.files)
    expect(text(r)).toContain('changed while the card waited'); expect(getGroup(h.ctx, g.id)!.memberIds).not.toContain('bob')
  }
  const g = createGroupAs(h.ctx, 'carol', { name: '개발', memberIds: [] }, 'en')
  const f = await setup({ answer: 'change' })
  expect((await f.change.call({ group: '개발팀', add: [{ name: 'Bob Lee' }] }, f.exec.files)).isError).toBeFalsy()
  expect(getGroup(h.ctx, g.id)!.memberIds).toEqual(['bob'])
})

test('people or name changing while create waits cannot save; busy cards do not ask', async () => {
  const f = await setup({ during: () => { db().query("UPDATE users SET status = 'disabled' WHERE id = 'bob'").run() } })
  try { expect((await f.create.call({ name: 'Stale person', members: [{ name: 'Bob Lee' }] }, f.exec.files)).summary).toContain('changed') }
  finally { db().query("UPDATE users SET status = 'active' WHERE id = 'bob'").run() }
  const c = await setup({ during: () => { createGroupAs(h.ctx, 'carol', { name: 'Taken meanwhile', memberIds: [] }, 'en') } })
  expect((await c.create.call({ name: 'Taken meanwhile' }, c.exec.files)).summary).toContain('changed')
  const busy = await setup()
  busy.exec.openRequests = (() => [{}]) as GroupExec['openRequests']
  expect((await busy.create.call({ name: 'Busy' }, busy.exec.files)).summary).toContain('busy'); expect(busy.asked).toHaveLength(0)
})

test('pure cards: red marks, titles, plurals and room explanation in all six languages', () => {
  const p = { subjectType: 'user' as const, subjectId: 'a', name: 'Alice', title: 'Sales lead', handle: 'alice' }
  for (const L of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
    const card = groupCard({ kind: 'create', name: 'Sales', adds: [p], removes: [], before: 0, everyone: [p], members: [] }, { L, words: '', readRooms: true })
    expect(card.notSaid).toBe(2); expect(card.question).toContain(GROUP_TEXT.red[L])
    expect(card.question).not.toContain('plural,'); expect(card.details[1]!.text).toBe('Alice · Sales lead · @alice')
    expect(card.details.every((d) => d.noSize)).toBe(true)
  }
})

test('registries: shared and room-read cards, own words, main only, immediate engine tools', () => {
  for (const name of ['create_group', 'change_group_members']) {
    for (const set of [SHARED_TOOLS, ROOMS_SEEN_READ_ONLY_TOOLS, NO_OUTSIDE_TOOLS, OWN_WORDS_TOOLS, PARENT_ONLY_TOOLS, CARD_LATER_TOOLS]) expect(set.has(name)).toBe(true)
    expect(ON_DEMAND_TOOLS.has(name)).toBe(false)
  }
})

test('card red marks use the asker history, excluding quotes and other authors', async () => {
  const f = await setup({ words: '> Quoted Alice Kim\nRed Sales Bob Lee' })
  const older = uuidv7()
  db().query("INSERT INTO messages (id, chat_id, role, author_id, content, created_at) VALUES (?, ?, 'user', 'alice', 'Erin Yoo', ?)").run(older, f.exec.spec.chatId, new Date().toISOString())
  db().query('UPDATE messages SET parent_id = ? WHERE id = ?').run(older, f.exec.spec.userMessageId)
  await f.create.call({ name: 'Red Sales', members: [{ name: 'Alice Kim' }, { name: 'Bob Lee' }, { name: 'Erin Yoo' }] }, f.exec.files)
  const card = f.asked[0] as Extract<TurnRequest, { kind: 'ask_user' }>
  expect(card.details![0]!.alerts).toBeUndefined()
  const alerts = card.details![1]!.alerts!.map((a) => a.text)
  expect(alerts).toContain('Alice Kim'); expect(alerts).toContain('Erin Yoo'); expect(alerts).not.toContain('Bob Lee')
})

test('member requests for addition, removal and no admins keep groups private', async () => {
  for (const [change, args, phrase] of [
    ['add', { group: 'Unseen group', add: [{ name: 'Bob Lee' }] }, 'Could you add Bob Lee'],
    ['change', { group: 'Unseen group', remove: [{ name: 'Bob Lee' }] }, 'Could you change who is in'],
  ] as const) {
    const f = await setup({ who: 'alice' })
    const r = await f.change.call(args, f.exec.files)
    expect(r.isError).toBeFalsy(); expect(text(r)).not.toContain('no department matches')
    const fix = f.patches[0]!.fixes![0]!
    const row = db().query('SELECT payload FROM share_fix_offers WHERE id = ?').get(fix.id) as { payload: string }
    expect(JSON.parse(row.payload).change).toBe(change)
    shareFixesOf(h.ctx).run('alice', fix.id, 'en')
    const messages = db().query('SELECT body FROM room_messages WHERE client_id LIKE ?').all(`fix-${fix.id}-%`) as { body: string }[]
    expect(messages).toHaveLength(2); expect(messages[0]!.body).toContain(phrase)
  }
  const f = await setup({ who: 'alice' })
  db().query("UPDATE users SET status = 'disabled' WHERE id IN ('carol', 'dana')").run()
  try {
    const r = await f.create.call({ name: 'No admins' }, f.exec.files)
    expect(r.isError).toBeFalsy(); expect(text(r)).toContain('no admin can be messaged here'); expect(f.patches).toHaveLength(0)
  } finally { db().query("UPDATE users SET status = 'active' WHERE id IN ('carol', 'dana')").run() }
})

test('a person sharing a department label needs an id; removals must be members and contradictory changes refuse', async () => {
  createGroupAs(h.ctx, 'carol', { name: 'Label Sales', memberIds: [] }, 'en')
  db().query("UPDATE users SET name = 'Label Sales group' WHERE id = 'bob'").run()
  try {
    const f = await setup()
    const args = { name: 'Label ambiguity', members: [{ name: 'Label Sales group' }] }
    expect((await f.create.call(args, f.exec.files)).isError).toBe(true); expect(f.asked).toHaveLength(0)
    expect((await f.create.call({ ...args, members: [{ name: 'Label Sales group', id: 'bob' }] }, f.exec.files)).isError).toBeFalsy()
    expect(JSON.stringify(f.asked)).toContain('@bob')
  } finally { db().query("UPDATE users SET name = 'Bob Lee' WHERE id = 'bob'").run() }
  const g = createGroupAs(h.ctx, 'carol', { name: 'Removal checks', memberIds: ['alice'] }, 'en')
  const f = await setup({ answer: 'change' })
  expect(text(await f.change.call({ group: g.name, remove: [{ name: 'Bob Lee' }] }, f.exec.files))).toContain('not a member')
  expect(text(await f.change.call({ group: g.name, add: [{ name: 'Alice Kim' }], remove: [{ name: 'Alice Kim' }] }, f.exec.files))).toContain('both added and removed')
  expect(f.asked).toHaveLength(0)
})

test('the admin message never carries a link from the AI-chosen name (review of #1584)', async () => {
  const f = await setup({ who: 'alice' })
  await f.create.call({ name: 'Finance see https://evil.example/x and www.evil.example [here](https://x.y)' }, f.exec.files)
  const fix = f.patches.flatMap((p) => p.fixes ?? [])[0]!
  shareFixesOf(h.ctx).run('alice', fix.id, 'en')
  const bodies = (db().query("SELECT body FROM room_messages WHERE body LIKE '%Finance see%'").all() as { body: string }[]).map((m) => m.body)
  expect(bodies.length).toBeGreaterThan(0)
  for (const b of bodies) { expect(b).not.toMatch(/https?:|www\.|\]\(/i); expect(b).toContain("'Finance see and") }
})
