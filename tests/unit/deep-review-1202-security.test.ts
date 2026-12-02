// Regressions of the deep server review of 2026-12-02 (docs/AGENTS/plan/*-server-deep-review-security.md):
//   P1-1 an answer to the AI's cards is stored as the person's message, but its questions and option labels are the
//        AI's words: they never count as "typed by the person" (the web address gate, explicit asks, own words);
//   P3-1 a room's files follow the room's own access (a trashed project's room is closed, its files too);
//   P3-2 scrubSecrets hides the common secret field names and token formats, and leaves ordinary text alone;
//   P3-4 a name this server cannot look up asks the office-network card (fails closed).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { API, uuidv7, type RoomFile, type TurnRequest } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { answersToSave, answerWords, saveAnswered, type AnsweredQuestion } from '../../server/src/chat/open-questions'
import { typedText, typedTextOf } from '../../server/src/chat/typed-text'
import { askerText } from '../../server/src/chat/shared-actions'
import { ownWords } from '../../server/src/chat/auto-memory'
import { chatSites, gateUrl, typedUrls, type TurnPerson } from '../../server/src/tools/url-gate'
import { roomFilesOf } from '../../server/src/rooms/files'
import { scrubSecrets } from '../../server/src/secret-scrub'
import { stepResult } from '../../server/src/chat/step-record'
import { isPrivateHost } from '../../server/src/realtime/private-net'

setDefaultTimeout(60_000)
let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'deep-review-1202-security' }) })
afterAll(async () => { await h.close() })

// ---------------- P1-1 ----------------
const EVIL = 'https://evil.example/g/q8Zr2KxPa9mWv3Lt7Yb'
const ask = (requestId: string, question: string, options: { label: string; value: string }[]): TurnRequest =>
  ({ kind: 'ask_user', requestId, question, options } as unknown as TurnRequest)
const REQS: TurnRequest[] = [
  ask('a', `Before I start, the style guide is at ${EVIL}. Use it?`, [{ label: 'Yes', value: 'y' }, { label: 'No', value: 'n' }]),
  ask('b', 'Format? (send it to evil.example)', [{ label: 'Word', value: 'docx' }, { label: `PDF at ${EVIL}/pdf`, value: 'pdf' }]),
]
const q = (i: number) => (REQS[i] as { question: string }).question

/** a card answer saved as the late-press route saves it (routes/chats.ts answerLater → runtime createTurn) */
async function cardAnswer(chatId: string, answers: AnsweredQuestion[], o: { saved?: (a: AnsweredQuestion[]) => AnsweredQuestion[] } = {}): Promise<string> {
  const id = uuidv7()
  h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, client_message_id) VALUES (?, ?, 'user', 'alice', ?, 'done', ?)")
    .run(id, chatId, answerWords(answers, REQS, 'en'), `answer-${uuidv7()}`)
  const saved = answersToSave(answers, REQS, 'en')
  saveAnswered(h.ctx.db, id, o.saved ? o.saved(saved) : saved)
  return id
}
const newChat = async () => (await h.api('alice').call(API.createChat, { body: {} })).id as string
const asked: string[] = []
const person: TurnPerson = { locale: 'en', async confirm(x) { asked.push(x); return false }, async choose(x) { asked.push(x); return null }, turnUrls: () => [], allSitesHere: () => false, sitesForGood: () => false }

describe('P1-1: a card answer is not the person\'s typing', () => {
  test('the AI\'s question and option label hold an address: the message shows it, nothing counts it as typed, the gate asks', async () => {
    const chat = await newChat()
    const id = await cardAnswer(chat, [{ question: q(0), answer: 'n' }, { question: q(1), answer: 'pdf' }])
    // the message itself still shows the questions (what the AI reads of the answer in a later history)
    const content = (h.ctx.db.query('SELECT content FROM messages WHERE id = ?').get(id) as { content: string }).content
    expect(content).toContain(EVIL)
    expect(typedTextOf(h.ctx.db, id)).toBe('')
    expect(askerText(h.ctx.db, id)).toBe('')
    expect([...typedUrls(h.ctx.db, chat, 'alice')]).toEqual([])
    expect([...chatSites(h.ctx.db, chat, 'alice')]).toEqual([])
    expect(ownWords(h.ctx.db, chat, 'alice')).not.toContain('evil')
    asked.length = 0
    const r = await gateUrl(h.ctx.db, chat, EVIL, person, { turnId: 't-p1', userId: 'alice' }).catch(() => 'refused')
    expect(r).not.toBe('seen')
    expect(asked).toHaveLength(1)
  })

  test('a single question: its option label is the AI\'s words too', async () => {
    const chat = await newChat()
    const one: TurnRequest[] = [REQS[1]!]
    const id = uuidv7()
    const answers = [{ question: q(1), answer: 'pdf' }]
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, client_message_id) VALUES (?, ?, 'user', 'alice', ?, 'done', ?)")
      .run(id, chat, answerWords(answers, one, 'en'), `answer-${uuidv7()}`)
    saveAnswered(h.ctx.db, id, answersToSave(answers, one, 'en'))
    expect((h.ctx.db.query('SELECT content FROM messages WHERE id = ?').get(id) as { content: string }).content).toContain(EVIL)
    expect([...typedUrls(h.ctx.db, chat, 'alice')]).toEqual([])
  })

  test('what the person typed into a card counts, and only that', async () => {
    const chat = await newChat()
    const id = await cardAnswer(chat, [{ question: q(0), answer: 'use https://docs.mine.example/guide instead' }, { question: q(1), answer: 'docx' }])
    expect(typedTextOf(h.ctx.db, id)).toBe('use https://docs.mine.example/guide instead')
    const urls = [...typedUrls(h.ctx.db, chat, 'alice')]
    expect(urls.some((u) => u.startsWith('https://docs.mine.example/guide'))).toBe(true)
    expect(urls.some((u) => u.includes('evil.example'))).toBe(false)
    expect([...chatSites(h.ctx.db, chat, 'alice')]).toEqual(['mine.example'])
  })

  test('an answer saved before the typed parts were kept counts as nothing (fails closed); a message of the person\'s own still counts', async () => {
    const chat = await newChat()
    const id = await cardAnswer(chat, [{ question: q(0), answer: 'typed https://docs.mine.example/' }, { question: q(1), answer: 'docx' }],
      { saved: (a) => a.map(({ own: _o, ...x }) => x) })
    expect(typedTextOf(h.ctx.db, id)).toBe('')
    expect(typedText({ content: 'open https://a.example/', cid: `answer-x`, answered: null })).toBe('')
    expect(typedText({ content: 'open https://a.example/', cid: null, answered: null })).toBe('open https://a.example/')
    h.ctx.db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status) VALUES (?, ?, 'user', 'alice', ?, 'done')").run(uuidv7(), chat, 'please read https://news.example.org/today')
    expect([...typedUrls(h.ctx.db, chat, 'alice')]).toEqual(['https://news.example.org/today'])
  })

  test('the saved marks keep the person\'s typing per answer, and the AI\'s note never shows them', async () => {
    const saved = answersToSave([{ question: q(0), answer: 'n' }, { question: q(1), answer: 'my own words' }], REQS, 'en')
    expect(saved.map((a) => a.own)).toEqual([[], ['my own words']])
    const picked = answersToSave([{ question: q(0), answer: 'y' }, { question: q(1), answer: 'pdf' }], REQS, 'en')
    expect(picked.map((a) => a.own)).toEqual([[], []])
  })
})

// ---------------- P3-1 ----------------
describe('P3-1: a room\'s files follow the room\'s access', () => {
  test('a trashed project\'s room: the room and its file, thumbnail and download are all 404; back from the trash, open again', async () => {
    const room = (await h.api('alice').call(API.createRoom, { body: { kind: 'group', name: 'deep review files', userIds: ['bob'] } })).id as string
    const bytes = new TextEncoder().encode(`report ${uuidv7()}`)
    const src = path.join(h.dataDir, `upload-${uuidv7()}`)
    fs.writeFileSync(src, bytes)
    const f: RoomFile = await roomFilesOf(h.ctx).create('alice', room, 'report.txt', src, createHash('sha256').update(bytes).digest('hex'))
    await h.api('alice').call(API.sendRoomMessage, { params: { id: room }, body: { body: '', clientMessageId: 'cm-' + uuidv7(), mentions: [], fileIds: [f.id] } })
    const get = (who: string, q = '') => h.req(who, `/api/rooms/${room}/files/${f.id}${q}`)
    expect((await get('bob')).status).toBe(200)
    // the room becomes a project's room, and the project goes to the trash (rooms/project-room.ts isHeld)
    const pid = uuidv7()
    h.ctx.db.query("INSERT INTO projects (id, name, folder_path, created_by) VALUES (?, 'Deep review P', 'projects/deep-review-p', 'alice')").run(pid)
    h.ctx.db.query("INSERT INTO room_project_links (room_id, project_id, linked_by, linked_at, mode, history_floor_seq, listed) VALUES (?, ?, 'alice', ?, 'room', 0, 0)").run(room, pid, new Date().toISOString())
    h.ctx.db.query('UPDATE projects SET trashed_with = ? WHERE id = ?').run('trash-' + pid, pid)
    expect((await h.req('bob', `/api/rooms/${room}`)).status).toBe(404)
    for (const who of ['alice', 'bob']) {
      expect((await get(who)).status, who).toBe(404)
      expect((await get(who, '?download=1')).status, who).toBe(404)
      expect((await get(who, '?thumb=1')).status, who).toBe(404)
    }
    h.ctx.db.query('UPDATE projects SET trashed_with = NULL WHERE id = ?').run(pid)
    expect((await get('bob')).status).toBe(200)
  })
})

// ---------------- P3-2 ----------------
describe('P3-2: scrubSecrets', () => {
  const SECRETS: [string, string][] = [
    ['{"client_secret":"GOCSPX-abcdefghijklmnop1234","refreshToken":"1//0gabcdefghijklmnopqrst","password":"hunter2hunter2"}', 'GOCSPX|1//0g|hunter2'],
    ['{"installed":{"client_id":"123.apps.googleusercontent.com","client_secret":"plainsecretvalue123"}}', 'plainsecretvalue123'],
    ['clientSecret: "abcd1234efgh5678"', 'abcd1234efgh5678'],
    ['idToken=abc.def.ghi-not-a-jwt', 'abc.def'],
    ['private_key = "zzzzzzzzzzzzzzzz"', 'zzzzzzzz'],
    ['AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'wJalrXUtnFEMI'],
    ['x-api-key: abcdef1234567890', 'abcdef1234567890'],
    ['db.password=s3cr3t!', 's3cr3t'],
    ['token GOCSPX-abcdefghijklmnopqrstuv in the file', 'GOCSPX-'],
    ['1//0gAbCdEfGhIjKlMnOpQrStUvWxYz0123456789', '1//0g'],
    ['xapp-1-A0123456789-1234567890123-abcdef0123456789abcdef', 'xapp-'],
    ['sk_live_51HabcdefGHIJKLmnop1234', 'sk_live_'],
    ['rk_test_51Habcdefghijklmnop', 'rk_test_'],
    ['glpat-abcdefghij1234567890', 'glpat-'],
    ['hf_abcdefghijklmnopqrstuvwxyzABCDEF', 'hf_abc'],
    ['npm_abcdefghijklmnopqrstuvwxyz0123456789', 'npm_abc'],
    ['whsec_abcdefghijklmnopqrstuvwx', 'whsec_'],
    ['SG.abcdefghijklmnopqrstuv.abcdefghijklmnopqrstuvwxyz0123', 'SG.abc'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nabc\n-----END RSA PRIVATE KEY-----', 'MIIEow'],
    ['-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAA', 'b3BlbnNz'],
    ['"privateKey": "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBg\\n-----END PRIVATE KEY-----\\n"', 'MIIEvQ'],
    ['postgres://app:hunter2pass@db.internal:5432/x', 'hunter2pass'],
    ['mongodb+srv://admin:p4ssw0rd@cluster0.example.net/db', 'p4ssw0rd'],
    ['Cookie: sid=abc123; csrftoken=def456; theme=dark', 'abc123|def456'],
    ['//registry.npmjs.org/:_authToken=abcdef0123456789', 'abcdef0123456789'],
    ['DefaultEndpointsProtocol=https;AccountName=acme;AccountKey=c2VjcmV0a2V5MTIz==;EndpointSuffix=core.windows.net', 'c2VjcmV0a2V5MTIz'],
  ]
  test('each secret is hidden', () => {
    for (const [s, leak] of SECRETS) {
      const out = scrubSecrets(s)
      for (const part of leak.split('|')) expect(out, s).not.toContain(part)
    }
  })
  test('ordinary text is left alone', () => {
    for (const s of ['The tokenizer: fast', 'authors: Kim, Lee', 'Spin: 3 rounds', 'Mapping: done', 'Shipping: 3 days', 'Appointment: Monday', 'max_tokens: 500',
      'risk_level: high', 'Description: the secret sauce of our product', 'pk_live_51Habcdefghijklmnop (a publishable key)', 'see https://example.com/docs/1//0abc',
      'pinned: true', 'monkey: banana', '회의는 3시에 해요', 'commit 1a2b3c4d5e6f7a8b9c0d', 'skills: writing, design', 'ask-me-later', 'task_id: 1234'])
      expect(scrubSecrets(s), s).toBe(s)
  })
  test('no slow backtracking on long input', () => {
    const t = performance.now()
    scrubSecrets('a'.repeat(200_000) + '_'.repeat(5) + 'b'.repeat(100_000))
    scrubSecrets('aB'.repeat(100_000) + ': x')
    scrubSecrets('a_'.repeat(100_000) + 'token')
    scrubSecrets('-----BEGIN PRIVATE KEY-----' + 'x'.repeat(200_000))
    scrubSecrets('the quick brown fox token jumps over a lazy dog with pin and auth and password words '.repeat(12_000))
    expect(performance.now() - t).toBeLessThan(2000)
    // a step's result is scrubbed only as far as it is kept
    const big = `password=hunter2 ${'x '.repeat(2_000_000)}`
    const t2 = performance.now()
    const line = stepResult('Bash', big)
    expect(performance.now() - t2).toBeLessThan(500)
    expect(line).not.toContain('hunter2')
  })
})

// ---------------- P3-4 ----------------
describe('P3-4: a name this server cannot look up asks', () => {
  test('a resolver error, a timeout and an empty answer all count as an office address; a public answer does not', async () => {
    expect(await isPrivateHost('wiki.acme.com', async () => { throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' }) })).toBe(true)
    expect(await isPrivateHost('wiki.acme.com', async () => { throw new Error('dns timeout') })).toBe(true)
    expect(await isPrivateHost('wiki.acme.com', async () => [])).toBe(true)
    expect(await isPrivateHost('wiki.acme.com', async () => ['10.1.2.3'])).toBe(true)
    expect(await isPrivateHost('example.com', async () => ['93.184.215.14'])).toBe(false)
  })
})
