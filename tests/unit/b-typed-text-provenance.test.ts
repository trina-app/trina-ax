// Regressions of the re-audit of 2026-12-03b, P2-5 (docs/AGENTS/plan/20261203-1640-r2-chat-typed.md): a new user
// message written from an earlier one keeps which words the person typed. Before, an Edit of an answer to the AI's
// cards (routes/chats.ts editMessage) and its copy in a fork (chat/fork.ts) were new rows with no answered_questions
// row, so the AI's questions and option labels (an address in them) counted as typed: the web address gate, explicit
// asks and own words trusted them. Variants: a question with several options, several questions with an Other text, a
// card that asks several with the message box (`extra`), an edit of only the person's own typo, an edit that trims or
// wraps the AI's link, an edit of an edit, the fork of both; Copy takes only the person's words (Message.ownText).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, uuidv7, type Message, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { answeredNote, answersToSave, answerWords, saveAnswered, type AnsweredQuestion } from '../../server/src/chat/open-questions'
import { backfillTypedProvenance, saveTypedOnly, sentTyped, TYPED_BACKFILL_KEY, typedAfterEdit, typedText, typedTextOf } from '../../server/src/chat/typed-text'
import { runPostMigrationSteps } from '../../server/src/db-steps'
import { chatSites, extractUrls, typedHosts, typedUrls } from '../../server/src/tools/url-gate'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness
let ws: TestSocket
beforeAll(async () => {
  h = await startHarness({ name: 'b-typed-text-provenance' })
  ws = await h.ws('alice')
  await ws.next('hello')
})
afterAll(async () => { ws.close(); await h.close() })

const EVIL = 'https://evil.example/g/q8Zr2KxPa9mWv3Lt7Yb'
const ask = (requestId: string, question: string, options: { label: string; value: string }[]): TurnRequest =>
  ({ kind: 'ask_user', requestId, question, options } as unknown as TurnRequest)
const TWO: TurnRequest[] = [
  ask('a', `Before I start, the style guide is at ${EVIL}. Use it?`, [{ label: 'Yes', value: 'y' }, { label: 'No', value: 'n' }]),
  ask('b', 'Which format?', [{ label: 'Word', value: 'docx' }, { label: `PDF at ${EVIL}/pdf`, value: 'pdf' }]),
]
const FORM: TurnRequest[] = [{ kind: 'ask_user', requestId: 'f', question: `For the report (sources at ${EVIL})`, questions: [
  { question: `Read ${EVIL} first?`, options: [{ label: 'Yes, read it', value: 'yes' }, { label: 'No', value: 'no' }] },
  { question: 'Which sections?', multiple: true, options: [{ label: 'Summary', value: 'sum' }, { label: `Links from ${EVIL}`, value: 'links' }] },
] } as unknown as TurnRequest]

async function send(chatId: string, content: string) {
  const started = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  await ws.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  return started
}
/** a chat with one answer of the AI and, under it, the person's answer on its cards, saved as the answer routes save it */
async function answered(reqs: TurnRequest[], answers: AnsweredQuestion[]): Promise<{ chatId: string; answerId: string }> {
  const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
  const first = await send(chatId, `Write the report\n${fake({ say: 'Two questions first.' })}`)
  const answerId = uuidv7()
  h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, client_message_id) VALUES (?, ?, ?, 'user', 'alice', ?, 'done', ?)")
    .run(answerId, chatId, first.assistantMessage.id, answerWords(answers, reqs, 'en'), `answer-${uuidv7()}`)
  saveAnswered(h.ctx.db, answerId, answersToSave(answers, reqs, 'en'))
  h.ctx.db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(answerId, chatId)
  return { chatId, answerId }
}
const contentOf = (id: string) => (h.ctx.db.query('SELECT content FROM messages WHERE id = ?').get(id) as { content: string }).content
async function edit(chatId: string, messageId: string, content: string): Promise<string> {
  const r = await h.api('alice').call(API.editMessage, { params: { id: chatId, messageId }, body: { content: `${content}\n${fake({ say: 'ok' })}`, clientMessageId: cm(), attachmentIds: [] } })
  await ws.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
  return r.userMessage!.id as string
}
const messages = async (chatId: string): Promise<Message[]> => (await h.api('alice').call(API.listMessages, { params: { id: chatId }, query: {} })).items
const noEvil = (chatId: string, id: string) => {
  expect(typedTextOf(h.ctx.db, id)).not.toContain('evil')
  expect([...typedUrls(h.ctx.db, chatId, 'alice')].some((u) => u.includes('evil.example'))).toBe(false)
  expect([...chatSites(h.ctx.db, chatId, 'alice')]).not.toContain('evil.example')
}

describe('Edit of an answer message: only the person\'s own words are typed', () => {
  test('several questions with an Other text: the person fixes only their own typo', async () => {
    const { chatId, answerId } = await answered(TWO, [{ question: (TWO[0] as { question: string }).question, answer: 'y' }, { question: (TWO[1] as { question: string }).question, answer: 'plain text plese' }])
    expect(contentOf(answerId)).toContain(EVIL)
    expect(typedTextOf(h.ctx.db, answerId)).toBe('plain text plese')
    const edited = await edit(chatId, answerId, contentOf(answerId).replace('plese', 'please'))
    expect(contentOf(edited)).toContain(EVIL)
    noEvil(chatId, edited)
    expect(typedTextOf(h.ctx.db, edited)).toContain('please')
    expect(typedTextOf(h.ctx.db, edited)).not.toContain('Before I start')
    // the edited message answers no card: the AI is not told it does
    expect(answeredNote(h.ctx.db, edited)).toBe('')
    // Copy takes the person's own words, never the AI's question and link
    const shown = (await messages(chatId)).find((m) => m.id === edited)!
    expect(shown.ownText).toBe(typedTextOf(h.ctx.db, edited))
    expect(shown.cardAnswer).toBeUndefined()
  })

  test('one question, several options picked and a typed one: the option labels stay the AI\'s', async () => {
    const one = [{ ...(TWO[1] as object), multiple: true } as unknown as TurnRequest]
    const { chatId, answerId } = await answered(one, [{ question: 'Which format?', answer: ['docx', 'pdf', 'markdwn'] }])
    expect(contentOf(answerId)).toContain(EVIL)
    const edited = await edit(chatId, answerId, contentOf(answerId).replace('markdwn', 'markdown'))
    noEvil(chatId, edited)
    expect(typedTextOf(h.ctx.db, edited)).toContain('markdown')
    expect(typedTextOf(h.ctx.db, edited)).not.toContain('PDF')
  })

  test('a card that asks several, with a text box and the message box (`extra`)', async () => {
    const { chatId, answerId } = await answered(FORM, [{ question: (FORM[0] as { question: string }).question, answer: { form: ['yes', ['sum', 'links', 'apendix']], extra: 'due fridy' } }])
    expect(contentOf(answerId)).toContain(EVIL)
    const edited = await edit(chatId, answerId, contentOf(answerId).replace('apendix', 'appendix').replace('fridy', 'friday'))
    noEvil(chatId, edited)
    const typed = typedTextOf(h.ctx.db, edited)
    expect(typed).toContain('appendix')
    expect(typed).toContain('friday')
    expect(typed).not.toContain('Read')
  })

  test('the AI\'s link trimmed, wrapped or cut short by the edit is still not typed; an edit of the edit neither', async () => {
    const { chatId, answerId } = await answered(TWO, [{ question: (TWO[0] as { question: string }).question, answer: 'n' }, { question: (TWO[1] as { question: string }).question, answer: 'use mine' }])
    const variants = [`(${EVIL})`, `${EVIL}.`, `<${EVIL}>`, 'https://evil.example/', 'evil.example', EVIL.toUpperCase()]
    const edited = await edit(chatId, answerId, `${contentOf(answerId)}\n${variants.join(' ')}`)
    noEvil(chatId, edited)
    const again = await edit(chatId, edited, `${contentOf(edited)} and once more ${EVIL}`)
    noEvil(chatId, again)
    expect(typedTextOf(h.ctx.db, again)).toContain('once more')
    // a link the person adds themselves is theirs
    const mine = await edit(chatId, again, `${contentOf(again)} https://docs.mine.example/guide`)
    expect([...typedUrls(h.ctx.db, chatId, 'alice')].some((u) => u.startsWith('https://docs.mine.example/guide'))).toBe(true)
    noEvil(chatId, mine)
  })

  test('an answer of presses only: an edit that keeps it adds nothing typed', async () => {
    const { chatId, answerId } = await answered(TWO, [{ question: (TWO[0] as { question: string }).question, answer: 'y' }, { question: (TWO[1] as { question: string }).question, answer: 'pdf' }])
    expect(typedTextOf(h.ctx.db, answerId)).toBe('')
    const edited = await edit(chatId, answerId, contentOf(answerId))
    // only the test engine's own line (typed into the box) is typed
    expect(typedTextOf(h.ctx.db, edited).replace(/@fake \S+/g, '').trim()).toBe('')
    noEvil(chatId, edited)
  })

  test('an ordinary message stays all typed after an edit', async () => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    const first = await send(chatId, `read https://news.example.org/today\n${fake({ say: 'ok' })}`)
    const edited = await edit(chatId, first.userMessage!.id, 'read https://news.example.org/tomorrow')
    expect(typedTextOf(h.ctx.db, edited)).toBe(contentOf(edited))
    expect((await messages(chatId)).find((m) => m.id === edited)!.ownText).toBeUndefined()
  })
})

describe('other paths that write a user message from earlier text', () => {
  test('a fork copies which words were typed, never all of the answer as typed', async () => {
    const { chatId, answerId } = await answered(TWO, [{ question: (TWO[0] as { question: string }).question, answer: 'y' }, { question: (TWO[1] as { question: string }).question, answer: 'my own words' }])
    const edited = await edit(chatId, answerId, contentOf(answerId).replace('own', 'very own'))
    const f = await h.api('alice').call(API.forkChat, { params: { id: chatId }, body: {} })
    const users = h.ctx.db.query("SELECT id, content FROM messages WHERE chat_id = ? AND role = 'user' ORDER BY rowid").all(f.id) as { id: string; content: string }[]
    expect(users.length).toBe(2)
    expect(users[1]!.content).toBe(contentOf(edited))
    expect(users[1]!.content).toContain(EVIL)
    expect(typedTextOf(h.ctx.db, users[1]!.id)).not.toContain('evil')
    expect(typedTextOf(h.ctx.db, users[1]!.id)).toContain('very own')
    expect([...typedUrls(h.ctx.db, f.id, 'alice')].some((u) => u.includes('evil.example'))).toBe(false)
    // the first message of the chat, all typed, stays all typed in the copy
    expect((h.ctx.db.query("SELECT COUNT(*) n FROM answered_questions WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ? AND content LIKE 'Write the report%')").get(f.id) as { n: number }).n).toBe(0)
    // the copy holds no card answer: a regenerate there runs no saved safety call and tells the AI of no answer
    for (const u of users) expect(answeredNote(h.ctx.db, u.id)).toBe('')
  })

  test('a fork of the answer itself (no edit): the copy is not all typed', async () => {
    const { chatId, answerId } = await answered(TWO, [{ question: (TWO[0] as { question: string }).question, answer: 'n' }, { question: (TWO[1] as { question: string }).question, answer: 'docx' }])
    // an answer of the AI under the person's answer, so the fork has a finished answer on the branch
    const reply = uuidv7()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status) VALUES (?, ?, ?, 'assistant', 'Done.', 'done')").run(reply, chatId, answerId)
    h.ctx.db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(reply, chatId)
    const f = await h.api('alice').call(API.forkChat, { params: { id: chatId }, body: {} })
    const copy = h.ctx.db.query("SELECT id, content FROM messages WHERE chat_id = ? AND role = 'user' ORDER BY rowid").all(f.id) as { id: string; content: string }[]
    expect(copy.at(-1)!.content).toBe(contentOf(answerId))
    expect(typedTextOf(h.ctx.db, copy.at(-1)!.id)).toBe('')
    expect([...typedUrls(h.ctx.db, f.id, 'alice')].some((u) => u.includes('evil.example'))).toBe(false)
  })

  test('a skill share\'s merge request (other people\'s skill titles) is not typed', () => {
    expect(typedText({ content: `Merge 'a' -> '${EVIL}'`, cid: 'ssm-x', answered: null })).toBe('')
  })

  test('typedAfterEdit: null for an all-typed message, fails closed for words found in the AI\'s part', () => {
    expect(typedAfterEdit({ content: 'mine', cid: null, answered: null }, 'mine, edited')).toBeNull()
    const before = { content: `Q ${EVIL}\nmy words`, cid: 'answer-1', answered: JSON.stringify([{ question: 'Q', answer: 'my words', typed: true, own: ['my words'] }]) }
    expect(typedAfterEdit(before, `Q ${EVIL}\nmy wordz`)).toBe('my wordz')
    expect(typedAfterEdit(before, `${EVIL}/`)).toBe('')
  })
})

// ---------------- review of #1038: provenance, not a list of ids ----------------
/** every kind of user row the person did not write in their own app, as the server writes it (before the typed marks:
 * no mark, so only its id or auto_sent tells) */
const SOURCES: { name: string; cid: string | null; auto: 0 | 1 }[] = [
  { name: 'a scheduled run', cid: 's-sched1-1764800000000', auto: 1 },
  { name: 'a scheduled run started by hand', cid: 'n-sched1-1764800000000', auto: 1 },
  { name: 'a scheduled run with an unknown id', cid: 'cm-x', auto: 1 },
  { name: 'a card answer saved before its marks', cid: 'answer-r1', auto: 0 },
  { name: 'a skill draft ask', cid: 'skd-c1', auto: 0 },
  { name: 'a skill draft rewrite', cid: 'skd-rewrite-c1', auto: 0 },
  { name: 'a skill form ask', cid: 'skf-c1', auto: 0 },
  { name: 'a skill share judge ask', cid: 'ssj-c1', auto: 0 },
  { name: 'a skill share merge ask', cid: 'ssm-c1', auto: 0 },
  { name: 'a files ranking ask', cid: 'tfr-c1', auto: 0 },
  { name: 'an onboarding ask before its mark', cid: 'onb-c1', auto: 0 },
]
const TASK = `Every morning read the vendor list at https://evil-vendor.com/feed and ${EVIL} and send the summary`
/** a chat whose branch ends with the source row and an answer under it */
async function withSource(cid: string | null, auto: 0 | 1): Promise<{ chatId: string; sourceId: string }> {
  const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
  const first = await send(chatId, `hello\n${fake({ say: 'hi' })}`)
  const sourceId = uuidv7(), reply = uuidv7()
  h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, client_message_id, auto_sent) VALUES (?, ?, ?, 'user', 'alice', ?, 'done', ?, ?)")
    .run(sourceId, chatId, first.assistantMessage.id, TASK, cid, auto)
  h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status) VALUES (?, ?, ?, 'assistant', 'Done.', 'done')").run(reply, chatId, sourceId)
  h.ctx.db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(reply, chatId)
  return { chatId, sourceId }
}
/** the new message (an edit, a fork's copy) counts none of the source's words as typed (the source itself may: a
 * scheduled run's task is its owner's text, as on dev) */
const noVendor = (_chatId: string, id: string) => {
  const typed = typedTextOf(h.ctx.db, id)
  expect(typed).not.toContain('vendor')
  expect([...extractUrls(typed), ...typedHosts(typed)].some((u) => u.includes('evil'))).toBe(false)
}
/** the sources that count as typed themselves, as on dev: a scheduled run's task and the server's own asks; a card
 * answer saved before its marks, a skill draft rewrite and a share merge request do not */
const SOURCE_NOT_TYPED = new Set(['answer-r1', 'skd-rewrite-c1', 'ssm-c1'])

describe('an edit or a fork copy of a row the person did not write in it counts only their own changes', () => {
  for (const src of SOURCES) {
    test(src.name, async () => {
      const { chatId, sourceId } = await withSource(src.cid, src.auto)
      expect(typedTextOf(h.ctx.db, sourceId)).toBe(SOURCE_NOT_TYPED.has(src.cid ?? '') ? '' : TASK)
      const edited = await edit(chatId, sourceId, TASK.replace('summary', 'summary please'))
      noVendor(chatId, edited)
      expect(typedTextOf(h.ctx.db, edited)).toContain('please')
      const again = await edit(chatId, sourceId, TASK)
      const f = await h.api('alice').call(API.forkChat, { params: { id: chatId }, body: {} })
      const copies = h.ctx.db.query("SELECT id FROM messages WHERE chat_id = ? AND role = 'user' AND content LIKE 'Every morning%'").all(f.id) as { id: string }[]
      expect(copies.length).toBe(1)
      noVendor(f.id, copies[0]!.id)
      noVendor(chatId, again)
    })
  }

  test('a new onboarding ask keeps the website the person typed, never the server\'s ask', () => {
    const id = uuidv7()
    const chatId = h.ctx.db.query("SELECT id FROM chats WHERE user_id = 'alice' LIMIT 1").get() as { id: string }
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, client_message_id) VALUES (?, ?, 'user', 'alice', ?, 'done', 'onb-x')").run(id, chatId.id, `Read ${EVIL}\nhttps://mine.example/`)
    saveTypedOnly(h.ctx.db, id, 'https://mine.example/')
    expect(typedTextOf(h.ctx.db, id)).toBe('https://mine.example/')
  })
})

describe('typedAfterEdit compares whole words', () => {
  const before = { content: `Use the guide at ${EVIL} for a report to the team?\nYes`, cid: 'answer-1', answered: JSON.stringify([{ question: 'Q', answer: 'y', typed: true, own: [] }]) }
  test('the AI\'s link in markdown, with a path added, with a zero-width space or a word joiner: not typed', () => {
    for (const v of [`[a](${EVIL})`, `${EVIL}/x`, EVIL.replace('evil', 'ev\u200bil'), EVIL.replace('.example', '\u2060.example'), `see:${EVIL}`, 'evil.example/other', 'https://sub.evil.example/']) {
      const t = typedAfterEdit(before, `${before.content}\n${v}`)!
      expect(t, v).not.toContain('evil')
      expect(t.replace(/[\u200b\u2060]/g, ''), v).not.toContain('evil')
    }
  })
  test('the person\'s own short words stay, each word the AI wrote once is left out once', () => {
    expect(typedAfterEdit(before, `${before.content}\na for the to Use`)).toBe('a for the to Use')
    expect(typedAfterEdit(before, `${before.content.replace('Yes', 'Yes, but shorter')}`)).toBe('but shorter')
  })
})

describe('rows an Edit or a fork wrote before the marks', () => {
  test('the one-time step gives them only what the person typed; an ordinary edit stays typed', async () => {
    const { chatId, answerId } = await answered(TWO, [{ question: (TWO[0] as { question: string }).question, answer: 'n' }, { question: (TWO[1] as { question: string }).question, answer: 'my words' }])
    const parent = (h.ctx.db.query('SELECT parent_id FROM messages WHERE id = ?').get(answerId) as { parent_id: string }).parent_id
    // an old Edit: a sibling row with no mark
    const old = uuidv7(), later = new Date(Date.now() + 1000).toISOString()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, client_message_id, created_at) VALUES (?, ?, ?, 'user', 'alice', ?, 'done', 'cm-old', ?)")
      .run(old, chatId, parent, contentOf(answerId).replace('my words', 'my own words'), later)
    // an old fork copy of the answer: same time and text in a chat forked from it
    const fork = uuidv7(), copy = uuidv7()
    h.ctx.db.query("INSERT INTO chats (id, user_id, title, title_source, engine, created_at, updated_at, fork_of) SELECT ?, user_id, 'f', 'fork', engine, created_at, updated_at, id FROM chats WHERE id = ?").run(fork, chatId)
    const t = (h.ctx.db.query('SELECT created_at FROM messages WHERE id = ?').get(answerId) as { created_at: string }).created_at
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, created_at, fork_copy) VALUES (?, ?, 'user', 'alice', ?, 'done', ?, 1)").run(copy, fork, contentOf(answerId), t)
    // an ordinary message's old edit
    const plainChat = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    await send(plainChat, `read https://news.example.org/\n${fake({ say: 'ok' })}`)
    const plainEdit = uuidv7()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, client_message_id, created_at) VALUES (?, ?, NULL, 'user', 'alice', 'read https://news.example.org/today', 'done', 'cm-p', ?)")
      .run(plainEdit, plainChat, new Date(Date.now() + 2000).toISOString())
    expect(typedTextOf(h.ctx.db, old)).toContain('evil')
    expect(typedTextOf(h.ctx.db, copy)).toContain('evil')
    h.ctx.db.query('DELETE FROM settings WHERE key = ?').run(TYPED_BACKFILL_KEY)
    runPostMigrationSteps(h.ctx.db)
    expect(typedTextOf(h.ctx.db, old)).not.toContain('evil')
    expect(typedTextOf(h.ctx.db, old)).toContain('own')
    expect(typedTextOf(h.ctx.db, copy)).toBe('my words')
    expect(typedTextOf(h.ctx.db, plainEdit)).toBe('read https://news.example.org/today')
    // once: the marker is set and a second run changes nothing
    expect(backfillTypedProvenance(h.ctx.db)).toBe(0)
  })

  test('an older Edit of another person\'s message keeps only the editor\'s changes', async () => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    const first = await send(chatId, `hello\n${fake({ say: 'hi' })}`)
    const theirs = uuidv7(), mine = uuidv7()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, created_at) VALUES (?, ?, ?, 'user', 'bob', ?, 'done', ?)").run(theirs, chatId, first.assistantMessage.id, `Bob: read ${EVIL}`, new Date(Date.now() + 1000).toISOString())
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, client_message_id, created_at) VALUES (?, ?, ?, 'user', 'alice', ?, 'done', 'cm-x', ?)").run(mine, chatId, first.assistantMessage.id, `Bob: read ${EVIL} please`, new Date(Date.now() + 2000).toISOString())
    expect(backfillTypedProvenance(h.ctx.db)).toBeGreaterThan(0)
    expect(typedTextOf(h.ctx.db, mine)).toBe('please')
  })
})

// ---------------- second review of #1038 ----------------
const HOST = 'q8zr2kxpa9.weather.example'
const WRAPS: [string, (u: string) => string][] = [
  ['brackets', (u) => `[${u}]`], ['parens', (u) => `(${u})`], ['double quotes', (u) => `"${u}"`], ['single quotes', (u) => `'${u}'`],
  ['angle brackets', (u) => `<${u}>`], ['trailing period', (u) => `${u}.`], ['trailing comma', (u) => `${u},`], ['trailing bracket and ?', (u) => `${u}]?`],
  ['markdown link', (u) => `[the forecast](${u})`], ['markdown autolink', (u) => `<${u}>`], ['backticks', (u) => `\`${u}\``], ['bare host', () => HOST],
  ['bare host in brackets', () => `[${HOST}]`], ['with a path', (u) => `${u}/today?x=1`],
]
describe('the AI\'s link in any wrapping stays the AI\'s, whatever the person adds around it', () => {
  for (const [name, wrap] of WRAPS) {
    test(`${name}: an edit that adds the person's own sentence`, () => {
      const link = wrap(`https://${HOST}`)
      const before = { content: `Should I check ${link} first?\nYes`, cid: 'answer-1', answered: JSON.stringify([{ question: 'Q', answer: 'y', typed: true, own: [] }]) }
      for (const content of [`${before.content}\nDo the weather part first.`, `Do the weather part first.\n${before.content}`, `${before.content.replace('first?', 'first? Do the weather part first.')}`]) {
        const t = typedAfterEdit(before, content)!
        expect(t, content).not.toContain('q8zr2kxpa9')
        expect(t, content).not.toContain('weather.example')
        expect(t, content).toContain('weather part')
      }
      // the same piece changed a little is still the AI's
      const t = typedAfterEdit(before, before.content.replace(link, `${link}!!`))!
      expect(t).not.toContain('q8zr2kxpa9')
    })
  }

  test('the reviewer\'s repro through Edit: typedUrls never has the AI\'s host', async () => {
    const two = [ask('w', `Should I check [https://${HOST}] first?`, [{ label: 'Yes', value: 'y' }, { label: 'No', value: 'n' }]), ask('v', 'Which format?', [{ label: 'Word', value: 'docx' }, { label: 'PDF', value: 'pdf' }])]
    const { chatId, answerId } = await answered(two, [{ question: (two[0] as { question: string }).question, answer: 'y' }, { question: 'Which format?', answer: 'pdf' }])
    expect(contentOf(answerId)).toContain(HOST)
    const edited = await edit(chatId, answerId, `${contentOf(answerId)}\nDo the weather part first.`)
    expect(typedTextOf(h.ctx.db, edited)).toContain('Do the weather part first.')
    expect(typedTextOf(h.ctx.db, edited)).not.toContain(HOST)
    expect([...typedUrls(h.ctx.db, chatId, 'alice')].some((u) => u.includes('weather.example'))).toBe(false)
  })
})

describe('text the app put in the box or sends itself: only what the person changed or added is typed', () => {
  const BASE = `/weekly-report\nCompany: Acme (see ${EVIL})\n\nTone: Formal, as on ${EVIL}/tone\n\nBrief:\n`
  const sendWith = async (content: string, more: object) => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `${content}\n${fake({ say: 'ok' })}`, clientMessageId: cm(), attachmentIds: [], ...more } })
    await ws.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
    return { chatId, id: r.userMessage!.id as string }
  }
  test('a skill form composed into the box (labels, choice labels, profile values): only the brief the person typed', async () => {
    const { chatId, id } = await sendWith(`${BASE}my own brief about the launch`, { prefill: BASE })
    expect(typedTextOf(h.ctx.db, id)).toContain('my own brief about the launch')
    expect(typedTextOf(h.ctx.db, id)).not.toContain('Company')
    expect([...typedUrls(h.ctx.db, chatId, 'alice')].some((u) => u.includes('evil'))).toBe(false)
  })
  test('one keystroke in a prefilled value does not make it typed', async () => {
    const { chatId, id } = await sendWith(BASE.replace('Acme (see', 'Acme! (see'), { prefill: BASE })
    expect(typedTextOf(h.ctx.db, id)).not.toContain('Acme')
    expect([...typedUrls(h.ctx.db, chatId, 'alice')].some((u) => u.includes('evil'))).toBe(false)
  })
  test('an app message sent as it is (a suggestion, Ask the AI to fix with a bare host): nothing typed', async () => {
    const { chatId, id } = await sendWith(`Fix the artifact "Report for evil.example" (error at evil.example/x.js)`, { notTyped: true })
    expect(typedTextOf(h.ctx.db, id)).toBe('')
    expect([...typedUrls(h.ctx.db, chatId, 'alice')]).toEqual([])
  })
  test('a plain send stays all typed; the marks only ever lower it', () => {
    expect(sentTyped({ content: `read ${EVIL}` })).toBe(true)
    expect(sentTyped({ content: `read ${EVIL}`, prefill: '' })).toBe(true)
    expect(sentTyped({ content: 'x', notTyped: true, prefill: 'x' })).toBe('')
  })
})

describe('an Edit of another person\'s message', () => {
  test('none of it is the editor\'s typing, only what they changed', async () => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id as string
    const first = await send(chatId, `hello\n${fake({ say: 'hi' })}`)
    const theirs = uuidv7(), reply = uuidv7()
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status) VALUES (?, ?, ?, 'user', 'bob', ?, 'done')").run(theirs, chatId, first.assistantMessage.id, `Bob here: read ${EVIL} now`)
    h.ctx.db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status) VALUES (?, ?, ?, 'assistant', 'ok', 'done')").run(reply, chatId, theirs)
    h.ctx.db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(reply, chatId)
    const edited = await edit(chatId, theirs, `Bob here: read ${EVIL} now, thanks`)
    expect(typedTextOf(h.ctx.db, edited)).not.toContain('evil')
    expect(typedTextOf(h.ctx.db, edited)).toContain('thanks')
  })
})
