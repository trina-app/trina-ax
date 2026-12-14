// People who see a shared project chat later (docs/DECISIONS.md "People who see a shared chat later: nothing new is
// hidden", QA TC-1404). From the cutover (migration 296) on no answer is hidden ("from the cutover on" below). An answer
// from before it keeps the old rule where no card covered it (rule b): it stays visible to its runner, to the people who
// saw the chat when it read what it used, to anyone who may read those places now, and for a group a card's yes covered
// to everyone; everyone else gets one line in its place and nothing of it anywhere. Most tests here are about such older
// answers: the cutover is set after them (9999), and an older answer whose card's yes left no mark (no y: an answer the
// card asked about before migration 296 whose audit row did not say so) stands for one no card covered. The project is on projects/falcon:
// alice writes it, the finance group (bob) reads it; carol (admin) and dana (owner) are not its members, so they do not
// see its chats (docs/DECISIONS.md "Project contents only for members"; a test that needs carol in its audience makes her
// a member). gina (finance, added here) joins later and cannot read groups/marketing; erin (marketing) gets the project
// later and reads it. Covered: a
// confirmed read and a read nobody had to confirm, the covered viewer, the viewer who reads the place, an answer built
// on a hidden one, a later reader continuing the chat (nothing hidden reaches their engine, and their answer is not
// hidden from the others), search, the sources list, artifacts, export, older answers, a missing record, and a
// group's skill in a shared chat (members only, as in a room).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, ApiError, type Message } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { addTestPerson } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { recordOlderAnswers, WITHHELD_ANSWER } from '../../server/src/chat/shared'
import { answerRecord, setHiddenAnswersCutover, withheldFrom } from '../../server/src/chat/shared-answers'
import { runExport } from '../../server/src/system/export'
import { strictSharedChats } from '../lib/strict-shared'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const BRIEF = 'groups/marketing/campaign-brief.md'
/** a cutover after every answer of the test: they are all judged by the old rule (b) */
const OLD_RULE = '9999-12-31T00:00:00.000Z'
const CANARY = 'Autumn Upgrade'

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectId: string
beforeAll(async () => {
  h = await startHarness({ name: 'b-shared-chat-audience', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000 })
  // the strict shared-chat rules are the subject here (a chat only one person wrote in: tests/unit/g-solo-chat.test.ts)
  strictSharedChats(h.ctx.db)
  h.ctx.db.query("INSERT INTO users (id, username, name, role) VALUES ('gina', 'gina', 'Gina Han', 'member')").run()
  addTestPerson('gina', { id: 'gina', name: 'Gina Han', role: 'member', locale: 'en' })
  for (const u of ['alice', 'bob', 'carol', 'erin', 'gina']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
  // every answer here is older than the cutover, unless a test says otherwise
  setHiddenAnswersCutover(h.ctx.db, OLD_RULE)
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

const db = () => h.ctx.db
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
const newShared = async (user = 'alice') => h.api(user).call(API.createChat, { body: { projectId } })
const send = (user: string, chatId: string, content: string) =>
  h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
async function ask(user: string, chatId: string, content: string) {
  const started = await send(user, chatId, content)
  const done = await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  await waitFor(() => !h.rt().activeTurn(chatId), { timeoutMs: 15_000 })
  return { started, done: done.data.message }
}
async function askWithCard(user: string, chatId: string, content: string, value: 'share' | 'skip') {
  const started = await send(user, chatId, content)
  const card = await ws[user]!.next('turn.request', (f) => f.data.turnId === started.turnId, 15_000)
  await h.api(user).call(API.answerTurn, { params: { id: started.turnId }, body: { kind: 'ask_user', requestId: card.data.request.requestId, answer: value } })
  const done = await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  await waitFor(() => !h.rt().activeTurn(chatId), { timeoutMs: 15_000 })
  return { started, card: card.data.request as { question: string }, done: done.data.message }
}
const messages = async (user: string, chatId: string): Promise<Message[]> => (await h.api(user).call(API.listMessages, { params: { id: chatId }, query: {} })).items
const answerFor = async (user: string, chatId: string, id: string) => (await messages(user, chatId)).find((m) => m.id === id)!
const found = async (user: string, q: string) => (await h.api(user).call(API.listChats, { query: { projectId, q } })).items.map((c) => c.id)

/** gina joins the finance group (so the project: finance reads it), or leaves it */
const join = () => db().query("INSERT OR IGNORE INTO group_members VALUES ('finance', 'gina')").run()
const leave = () => db().query("DELETE FROM group_members WHERE group_id = 'finance' AND user_id = 'gina'").run()
/** erin gets the project (she reads groups/marketing already) */
const erinJoins = () => db().query("INSERT INTO folder_rules (id, folder_id, subject_type, subject_id, access) VALUES ('aud-erin', 'f_projects_falcon', 'user', 'erin', 'read')").run()
const erinLeaves = () => db().query("DELETE FROM folder_rules WHERE id = 'aud-erin'").run()
/** carol (admin) is added as a member (a person rule on the project folder): the owner and admins see a project's chats
 * only as members */
const carolJoins = () => db().query("INSERT INTO folder_rules (id, folder_id, subject_type, subject_id, access) VALUES ('aud-carol', 'f_projects_falcon', 'user', 'carol', 'read')").run()
const carolLeaves = () => db().query("DELETE FROM folder_rules WHERE id = 'aud-carol'").run()

/** an older answer whose card's yes left no mark (no y): one no card covered (rule b keeps hiding it) */
const noYes = (answerId: string) => db().query(`UPDATE shared_answer_reads SET reads = (SELECT json_group_array(json_remove(g.value, '$.y')) FROM json_each(shared_answer_reads.reads) g) WHERE message_id = ?`).run(answerId)

/** what a hidden answer shows: its place, nothing of it */
const shell = (m: Message) => ({ withheld: m.withheld, content: m.content, steps: m.steps, files: m.files, model: m.model, sourceCount: m.sourceCount, error: m.error })
const HIDDEN = { withheld: true as const, content: '', steps: [], files: null, model: null, sourceCount: undefined, error: null }

describe('a read the card confirmed', () => {
  let chatId: string, answerId: string, questionId: string
  beforeAll(async () => {
    chatId = (await newShared()).id
    // two people see the chat (alice and bob: the owner and admins are not members); bob cannot read groups/marketing:
    // the card, and alice says yes
    const r = await askWithCard('alice', chatId, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }), 'share')
    // the card's words: what it finds stays in the chat, also for people who get access later
    expect(r.card.question).toContain("1 of the 2 people who see this chat can't open it")
    expect(r.card.question).toContain('stays in this chat for everyone who sees the chat, including people who get access later')
    expect(r.done.content).toContain(CANARY)
    answerId = r.done.id
    questionId = r.started.userMessage!.id
    join()
  })
  afterAll(() => { leave(); erinLeaves() })

  test("the card's yes covers its group (y): a later reader who cannot read the place sees the older answer too (rule b)", async () => {
    // the group of the place the card asked about has y; the team rules everyone reads went in silently (no y)
    const yOf = () => answerRecord(db(), answerId)!.reads.map((g) => [g.s.map((s) => (s as { id?: string }).id).join(), g.y ?? 0])
    expect(yOf()).toEqual([['f_skills', 0], ['f_groups_marketing', 1]])
    const forGina = await answerFor('gina', chatId, answerId)
    expect(forGina.withheld).toBeUndefined()
    expect(forGina.content).toContain(CANARY)
    // the rest of this block: the same answer as one no card covered
    noYes(answerId)
    expect(yOf()).toEqual([['f_skills', 0], ['f_groups_marketing', 0]])
  })

  test('a later reader who cannot read the place gets one line in its place; the question stays', async () => {
    // alice, bob and gina
    expect((await h.api('gina').call(API.getChat, { params: { id: chatId } })).shared?.audience).toBe(3)
    const forGina = await messages('gina', chatId)
    expect(forGina.find((m) => m.id === questionId)!.content).toContain(BRIEF)
    expect(shell(forGina.find((m) => m.id === answerId)!)).toEqual(HIDDEN)
    expect(JSON.stringify(forGina)).not.toContain(CANARY)
  })

  test('the people the card covered keep it (bob cannot read the place); its runner too; a later reader who reads the place sees it', async () => {
    expect((await answerFor('bob', chatId, answerId)).content).toContain(CANARY)
    expect((await answerFor('alice', chatId, answerId)).content).toContain(CANARY)
    erinJoins()
    try {
      const forErin = await answerFor('erin', chatId, answerId)
      expect(forErin.withheld).toBeUndefined()
      expect(forErin.content).toContain(CANARY)
    } finally { erinLeaves() }
  })

  test('search finds it only by what the person sees; the sources list and artifacts of the hidden answer are empty for them', async () => {
    expect(await found('bob', 'Autumn')).toContain(chatId)
    expect(await found('gina', 'Autumn')).not.toContain(chatId)
    // the question is everyone's to find
    expect(await found('gina', 'campaign-brief')).toContain(chatId)
    // every word must be found through what the person sees: a word of the hidden answer does not count
    expect(await found('bob', 'campaign-brief Autumn')).toContain(chatId)
    expect(await found('gina', 'campaign-brief Autumn')).not.toContain(chatId)
    expect(await found('gina', 'Autumn campaign-brief')).not.toContain(chatId)
    expect(await h.api('gina').call(API.messageSources, { params: { id: chatId, messageId: answerId } })).toEqual({ files: [], unavailable: 0 })
    const forBob = await h.api('bob').call(API.messageSources, { params: { id: chatId, messageId: answerId } })
    expect(forBob.unavailable + forBob.files.length).toBeGreaterThan(0)
  })

  test('a later reader continues the chat: nothing of the hidden answer reaches their engine, and their answer is not hidden from the others', async () => {
    const r = await ask('gina', chatId, fake({ echo: 'system' }))
    expect(r.done.content).toContain(WITHHELD_ANSWER)
    expect(r.done.content).not.toContain(CANARY)
    // her answer records that the hidden one was not in its context
    expect(answerRecord(db(), r.done.id)!.left).toEqual([answerId])
    expect((await answerFor('bob', chatId, r.done.id)).withheld).toBeUndefined()
    // carol (admin) is not a member: she does not see the chat at all
    expect((await errOf(messages('carol', chatId))).status).toBe(404)
    // bob (covered) asks next: his engine had alice's answer, so his answer is hidden from gina, not from erin
    const b = await ask('bob', chatId, 'summary?\n' + fake({ say: 'BOB-SUMMARY' }))
    expect(b.done.content).toBe('BOB-SUMMARY')
    expect(shell(await answerFor('gina', chatId, b.done.id))).toEqual(HIDDEN)
    erinJoins()
    try { expect((await answerFor('erin', chatId, b.done.id)).content).toBe('BOB-SUMMARY') } finally { erinLeaves() }
    // and gina's next answer, built on hers and bob's, keeps both out of her engine
    const again = await ask('gina', chatId, fake({ echo: 'system' }))
    // (the two hidden answers, and her own earlier answer, which echoed the first line)
    expect(again.done.content.split(WITHHELD_ANSWER).length - 1).toBe(3)
    expect(again.done.content).not.toContain(CANARY)
    expect(answerRecord(db(), again.done.id)!.left.sort()).toEqual([answerId, b.done.id].sort())
    expect((await answerFor('bob', chatId, again.done.id)).withheld).toBeUndefined()
  })
})

describe('a read nobody had to confirm', () => {
  test('everyone who saw the chat read the place: a later reader who cannot read it gets the line', async () => {
    // bob is out of the project for a moment, carol (admin) a member: alice and carol both read groups/marketing, no card
    db().query("DELETE FROM group_members WHERE group_id = 'finance' AND user_id = 'bob'").run()
    carolJoins()
    let chatId: string, answerId: string
    try {
      try {
        chatId = (await newShared()).id
        const r = await ask('alice', chatId, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }))
        expect(r.done.content).toContain(CANARY)
        answerId = r.done.id
      } finally { db().query("INSERT INTO group_members VALUES ('finance', 'bob')").run() }
      expect(shell(await answerFor('bob', chatId, answerId))).toEqual(HIDDEN)
      expect((await answerFor('carol', chatId, answerId)).content).toContain(CANARY)
      expect(withheldFrom(db(), h.ctx.files.rules(), chatId, 'bob').has(answerId)).toBe(true)
    } finally { carolLeaves() }
    // no longer a member, she does not see the chat (her role does not bring her back)
    expect((await errOf(messages('carol', chatId))).status).toBe(404)
  })

  test('an answer that read only what everyone may read stays visible to a later reader', async () => {
    const chatId = (await newShared()).id
    const r = await ask('alice', chatId, fake({ tool: 'read', args: { file_path: 'projects/falcon/plan.md' }, sayResult: true }))
    join()
    try { expect((await answerFor('gina', chatId, r.done.id)).withheld).toBeUndefined() } finally { leave() }
  })
})

describe('around the transcript', () => {
  test('artifacts of a hidden answer: not listed, not opened, and an update by the later reader finds nothing', async () => {
    const chatId = (await newShared()).id
    const r = await askWithCard('alice', chatId, fake({ tool: 'read', args: { file_path: BRIEF } }, { tool: 'artifact', args: { action: 'create', key: 'brief', type: 'markdown', title: 'ART-TITLE', content: `# ${CANARY}` } }, { say: 'made' }), 'share')
    expect(r.done.content).toBe('made')
    noYes(r.done.id)
    const art = (await h.api('bob').call(API.listChatArtifacts, { params: { id: chatId } })).items
    expect(art.map((a) => a.key)).toEqual(['brief'])
    const artId = art[0]!.versions[0]!.id
    join()
    try {
      expect((await h.api('gina').call(API.listChatArtifacts, { params: { id: chatId } })).items).toEqual([])
      expect((await errOf(h.api('gina').call(API.getArtifact, { params: { id: artId } }))).status).toBe(404)
      const g = await ask('gina', chatId, fake({ tool: 'artifact', args: { action: 'update', key: 'brief', type: 'markdown', edits: [{ old: 'Autumn', new: 'x' }] }, sayResult: true }, { tool: 'artifact', args: { action: 'create', key: 'brief', type: 'markdown', content: 'GINA-OWN' } }, { say: 'ok' }))
      expect(g.done.status).toBe('done')
      // the update finds nothing (the same words as for a key that is not there)
      expect(g.done.content).toContain("no artifact with key 'brief' in this chat yet")
      const mine = (await h.api('gina').call(API.listChatArtifacts, { params: { id: chatId } })).items
      // her own version only, without the hidden one's title
      expect(mine.map((a) => a.versions.map((v) => [v.version, v.title]))).toEqual([[[2, null]]])
      const steps = JSON.stringify(g.done.steps)
      expect(steps).not.toContain('ART-TITLE')
      expect(h.ctx.db.query("SELECT summary FROM tool_events WHERE turn_id = ? AND tool = 'artifact' ORDER BY id").all(g.started.turnId)).toHaveLength(2)
      // bob, whom the card covered, sees both versions; gina's own stays hers to see too
      expect((await h.api('bob').call(API.listChatArtifacts, { params: { id: chatId } })).items[0]!.versions.map((v) => v.version)).toEqual([2, 1])
    } finally { leave() }
  })

  test('an artifact version built on a hidden one on another branch is hidden too (it may carry its content)', async () => {
    const chatId = (await newShared()).id
    const first = await askWithCard('alice', chatId, fake({ tool: 'read', args: { file_path: BRIEF } }, { tool: 'artifact', args: { action: 'create', key: 'brief', type: 'markdown', title: 'XB-TITLE', content: 'XB-BODY' } }, { say: 'made' }), 'share')
    noYes(first.done.id)
    // alice edits her first question: a new branch, whose answer reads nothing and updates the key (v2 holds v1's text)
    const edited = await h.api('alice').call(API.editMessage, { params: { id: chatId, messageId: first.started.userMessage!.id }, body: { content: fake({ tool: 'artifact', args: { action: 'update', key: 'brief', type: 'markdown', edits: [{ old: 'XB-BODY', new: 'XB-BODY v2' }] } }, { say: 'updated' }), clientMessageId: cm(), attachmentIds: [] } })
    await ws.alice!.next('message.done', (f) => f.data.messageId === edited.assistantMessage.id, 30_000)
    await waitFor(() => !h.rt().activeTurn(chatId), { timeoutMs: 15_000 })
    // (carol, an admin who is not a member, does not see them; alice, who ran both, sees both)
    expect((await errOf(h.api('carol').call(API.listChatArtifacts, { params: { id: chatId } }))).status).toBe(404)
    const all = (await h.api('alice').call(API.listChatArtifacts, { params: { id: chatId } })).items[0]!.versions
    expect(all.map((v) => [v.version, v.title])).toEqual([[2, 'XB-TITLE'], [1, 'XB-TITLE']])
    join()
    try {
      // the answer of the new branch is not hidden from gina, its artifact version is
      expect((await answerFor('gina', chatId, edited.assistantMessage.id)).withheld).toBeUndefined()
      expect((await h.api('gina').call(API.listChatArtifacts, { params: { id: chatId } })).items).toEqual([])
      for (const v of all) expect((await errOf(h.api('gina').call(API.getArtifact, { params: { id: v.id } }))).status).toBe(404)
    } finally { leave() }
  })

  test("export: the creator's own shared chat with an answer hidden from them has the line in its place", async () => {
    // bob makes the chat, is out of the project while alice reads marketing (no card: alice, the only one who sees it
    // then, reads it)
    const chatId = (await newShared('bob')).id
    await ask('bob', chatId, 'start\n' + fake({ say: 'BOB-START' }))
    db().query("DELETE FROM group_members WHERE group_id = 'finance' AND user_id = 'bob'").run()
    try { await ask('alice', chatId, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true })) }
    finally { db().query("INSERT INTO group_members VALUES ('finance', 'bob')").run() }
    const out = await runExport(db(), h.team, { ownerId: 'bob', locale: 'ko', what: ['chats'], sharedVisible: () => true, sharedWithheld: (id) => withheldFrom(db(), h.ctx.files.rules(), id, 'bob') })
    const text = Buffer.from(Bun.zstdDecompressSync(fs.readFileSync(path.join(h.team, out.path)))).toString('utf8')
    const LINE = '(볼 수 없는 자료를 참고한 답이라 가려졌어요)'
    // his own answer as it is, alice's as the line
    expect(text).toContain('\n\nBOB-START\n')
    expect(text).not.toContain(CANARY)
    expect(text.split(LINE).length - 1).toBe(1)
    // without the check, every answer of a shared chat is the line
    const none = await runExport(db(), h.team, { ownerId: 'bob', locale: 'ko', what: ['chats'], sharedVisible: () => true })
    const all = Buffer.from(Bun.zstdDecompressSync(fs.readFileSync(path.join(h.team, none.path)))).toString('utf8')
    expect(all).not.toContain('\n\nBOB-START\n')
    expect(all.split(LINE).length - 1).toBe(2)
  })

  test('older answers (no record): hidden from everyone but their runner until recorded at start, then seen by who sees the chat then', async () => {
    const chatId = (await newShared()).id
    const r = await ask('alice', chatId, 'old\n' + fake({ say: 'OLD-ANSWER' }))
    db().query('DELETE FROM shared_answer_reads WHERE message_id = ?').run(r.done.id)
    // fails closed: no record, nobody but its runner
    expect(shell(await answerFor('bob', chatId, r.done.id))).toEqual(HIDDEN)
    expect((await answerFor('alice', chatId, r.done.id)).content).toBe('OLD-ANSWER')
    expect(recordOlderAnswers(db(), h.ctx.files)).toBeGreaterThanOrEqual(1)
    expect((await answerFor('bob', chatId, r.done.id)).content).toBe('OLD-ANSWER')
    // what it read is not known: a later reader does not see it, even one who reads everything the project has
    join()
    try { expect(shell(await answerFor('gina', chatId, r.done.id))).toEqual(HIDDEN) } finally { leave() }
    erinJoins()
    try { expect((await answerFor('erin', chatId, r.done.id)).withheld).toBe(true) } finally { erinLeaves() }
    // a second start changes nothing
    expect(recordOlderAnswers(db(), h.ctx.files)).toBe(0)
  })
})

describe('search by words never counts a word of an answer hidden from me', () => {
  test('a title word with a hidden word; the project page, my own list, my trash, and my chat once no longer shared', async () => {
    // bob's shared chat: his question, then alice's answer that read marketing while bob was out of the project (no
    // card: everyone then could read it), hidden from bob
    const chatId = (await newShared('bob')).id
    await ask('bob', chatId, 'WORDS-START\n' + fake({ say: 'BOB-WORDS' }))
    db().query("DELETE FROM group_members WHERE group_id = 'finance' AND user_id = 'bob'").run()
    try { await ask('alice', chatId, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true })) }
    finally { db().query("INSERT INTO group_members VALUES ('finance', 'bob')").run() }
    await h.api('bob').call(API.updateChat, { params: { id: chatId }, body: { title: 'TITLEWORD notes' } })
    const list = async (user: string, q: string, extra: { projectId?: string; trash?: 'true' } = {}) =>
      (await h.api(user).call(API.listChats, { query: { q, ...extra } })).items.map((c) => c.id)
    // shared: on the project's page and in his own list. Every word through what he sees, never through the answer
    for (const extra of [{ projectId }, {}]) {
      expect(await list('bob', 'TITLEWORD WORDS-START', extra)).toContain(chatId)
      expect(await list('bob', 'BOB-WORDS titleword', extra)).toContain(chatId)
      // one word only in the title, the other only in the hidden answer
      expect(await list('bob', 'TITLEWORD Autumn', extra)).not.toContain(chatId)
      // one in his question, the other only in the hidden answer
      expect(await list('bob', 'WORDS-START Autumn', extra)).not.toContain(chatId)
      // alice ran the answer: hers to find, on the page and in her list (she wrote in the chat)
      expect(await list('alice', 'TITLEWORD Autumn', extra)).toContain(chatId)
    }
    // the project is deleted (routes/chats.ts deleteProject): the chat goes to its creator's trash, no longer shared;
    // others wrote in it, so it is still found only through what he sees (the rollback guard: severalAuthors)
    db().query('UPDATE chats SET shared_at = NULL, project_id = NULL, deleted_at = ?, deleted_by = ? WHERE id = ?').run(new Date().toISOString(), 'bob', chatId)
    expect(await list('bob', 'TITLEWORD WORDS-START', { trash: 'true' })).toContain(chatId)
    expect(await list('bob', 'TITLEWORD Autumn', { trash: 'true' })).not.toContain(chatId)
    expect(await list('bob', 'Autumn', { trash: 'true' })).not.toContain(chatId)
    // restored: his own chat with several authors, not shared
    db().query('UPDATE chats SET deleted_at = NULL, deleted_by = NULL WHERE id = ?').run(chatId)
    expect(await list('bob', 'TITLEWORD WORDS-START')).toContain(chatId)
    expect(await list('bob', 'TITLEWORD Autumn')).not.toContain(chatId)
    expect(await list('bob', 'WORDS-START Autumn')).not.toContain(chatId)
    expect(await list('bob', 'Autumn')).not.toContain(chatId)
  })
})

describe("a group's skills in a shared chat are its members' only (as in a room)", () => {
  test('not on the list while someone who sees the chat is not in the group; loading it asks with its own words', async () => {
    // a group of alice and erin, its folder groups/<name>/ (the owner and admins read it too), a project on that folder
    const g = await h.api('dana').call(API.createGroup, { body: { name: 'Brief team', memberIds: ['alice', 'erin'] } })
    const folder = (db().query('SELECT f.path FROM groups g JOIN folders f ON f.id = g.folder_id WHERE g.id = ?').get(g.id) as { path: string }).path
    const abs = path.join(h.team, folder, 'skills/brief-writer.md')
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, '---\nname: GROUP-BRIEF-SKILL\ndescription: write a brief\n---\nGROUP-SKILL-BODY-55\n')
    const p = await oldProject(h, 'alice', { name: 'Briefs', folderPath: folder, instructions: '' })
    await h.api('alice').call(API.updateProject, { params: { id: p.id }, body: { shareChats: true } })
    const chat = await h.api('alice').call(API.createChat, { body: { projectId: p.id } })
    // alice, erin, carol and dana see it; carol and dana read the folder but are not in the group
    expect(chat.shared?.audience).toBe(4)
    const sys = await ask('alice', chat.id, fake({ echo: 'system' }))
    expect(sys.done.content).not.toContain('GROUP-BRIEF-SKILL')
    const r = await askWithCard('alice', chat.id, fake({ tool: 'skill', args: { name: 'GROUP-BRIEF-SKILL' }, sayResult: true }), 'skip')
    expect(r.card.question).toContain('The AI wants to use a skill in')
    expect(r.card.question).toContain("2 of the 4 people who see this chat can't use it")
    expect(r.card.question).toContain('including people who get access later')
    expect(r.done.content).not.toContain('GROUP-SKILL-BODY-55')
    const yes = await askWithCard('alice', chat.id, fake({ tool: 'skill', args: { name: 'GROUP-BRIEF-SKILL' }, sayResult: true }), 'share')
    expect(yes.done.content).toContain('GROUP-SKILL-BODY-55')
    // a "/name" run asks the same (in another chat: this one's yes holds for the skill here,
    // docs/decisions/20261210-solo-project-chat-private-rules.md)
    const other = await h.api('alice').call(API.createChat, { body: { projectId: p.id } })
    const cmd = await askWithCard('alice', other.id, '/GROUP-BRIEF-SKILL\n' + fake({ echo: 'message' }), 'skip')
    expect(cmd.done.content).not.toContain('GROUP-SKILL-BODY-55')
  })
})

describe('from the cutover on nothing is hidden (TC-1404)', () => {
  // an answer from before the cutover, then the cutover, then new answers
  let chatId: string, oldId: string
  beforeAll(async () => {
    chatId = (await newShared('bob')).id
    await ask('bob', chatId, 'start\n' + fake({ say: 'CUT-START' }))
    // bob is out of the project while alice reads marketing: no card (everyone then could read it): hidden from bob
    db().query("DELETE FROM group_members WHERE group_id = 'finance' AND user_id = 'bob'").run()
    try { oldId = (await ask('alice', chatId, fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }))).done.id }
    finally { db().query("INSERT INTO group_members VALUES ('finance', 'bob')").run() }
    await Bun.sleep(5)
    setHiddenAnswersCutover(db(), new Date().toISOString())
  })
  afterAll(() => { setHiddenAnswersCutover(db(), OLD_RULE); leave() })

  test('the older answer no card covered keeps the old hiding; a new one read the same way is visible to the later reader', async () => {
    expect(shell(await answerFor('bob', chatId, oldId))).toEqual(HIDDEN)
    db().query("DELETE FROM group_members WHERE group_id = 'finance' AND user_id = 'bob'").run()
    let newId: string
    try { newId = (await ask('alice', chatId, 'again\n' + fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }))).done.id }
    finally { db().query("INSERT INTO group_members VALUES ('finance', 'bob')").run() }
    // still recorded (the widening warning reads it), hidden from nobody
    expect(answerRecord(db(), newId)!.reads.length).toBe(1)
    const forBob = await answerFor('bob', chatId, newId)
    expect(forBob.withheld).toBeUndefined()
    expect(forBob.content).toContain(CANARY)
    expect(withheldFrom(db(), h.ctx.files.rules(), chatId, 'bob').has(newId)).toBe(false)
    // search finds it by its words now; the older answer's words still do not count
    expect(await found('bob', 'again Autumn')).toContain(chatId)
  })

  test('a new answer after a card is visible to someone who joins later; their own AI still gets the older hidden answer as the line', async () => {
    const r = await askWithCard('alice', chatId, 'card\n' + fake({ tool: 'read', args: { file_path: BRIEF }, sayResult: true }), 'share')
    expect(r.card.question).toContain('including people who get access later')
    join()
    const forGina = await answerFor('gina', chatId, r.done.id)
    expect(forGina.withheld).toBeUndefined()
    expect(forGina.content).toContain(CANARY)
    // the older answer stays hidden from her too, and out of her engine
    expect(shell(await answerFor('gina', chatId, oldId))).toEqual(HIDDEN)
    const g = await ask('gina', chatId, fake({ echo: 'system' }))
    expect(g.done.content).toContain(WITHHELD_ANSWER)
    leave()
    // taken out of the project again: the chat is not found for her
    expect((await errOf(messages('gina', chatId))).status).toBe(404)
  })
})
