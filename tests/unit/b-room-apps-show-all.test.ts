// An app's card opens to its whole text (docs/decisions/20261130-app-card-show-all.md): when a card holds more than
// its title and 3 detail lines show (more lines, a cut line, a cut first line used as the title, a big order, a long
// form), `more` holds all of it, plain text with its line breaks, cleaned like a detail line; a card that shows
// everything has none; a stored card reads it back; a root card rewritten for its status keeps the full text.
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { RoomAppCard, ROOM_APP_LINE_MAX, ROOM_APP_TEXT_MAX, type Locale } from '@mycel/shared/api'
import { bodyOf, cleanCard, moreOf, parseCard } from '../../server/src/rooms/apps/card'
import { formEvent } from '../../server/src/rooms/apps/presets/common'
import { appText } from '../../server/src/rooms/apps/text'
import { harness, withOwner, type Harness } from './a-lib'

setDefaultTimeout(60_000)
let h: Harness
afterEach(async () => { await h?.close() })
const settle = () => new Promise((r) => setTimeout(r, 5))
const fixture = (p: string) => readFileSync(path.join(import.meta.dir, '..', 'fixtures', 'room-apps', p), 'utf8')

async function setup() {
  h = await harness('b-room-apps-show-all', { publicOrigins: ['https://team.acme-corp.com'] })
  const owner = await withOwner(h)
  const rooms = (await owner.call('GET', '/api/rooms')).items as any[]
  const all = rooms.find((r) => r.kind === 'all')!.id as string
  const add = async (preset?: string) => {
    const r = await owner.call('POST', `/api/rooms/${all}/apps`, { kind: 'other', name: 'Notice', ...(preset ? { preset } : {}) })
    return (r.address as string).split('/in/')[1]!
  }
  const token = await add()
  const post = (body: unknown, t = token, headers: Record<string, string> = {}) => h.fetch(`/in/${t}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  const messages = async () => ((await owner.call('GET', `/api/rooms/${all}/messages`)).items as any[]).filter((m) => !m.event)
  const thread = async (id: string) => (await owner.call('GET', `/api/rooms/${all}/messages/${id}/thread`)).items as any[]
  return { post, add, messages, thread }
}

test('an Other app’s 4th line (the owner’s “찾아가는 길”) is on the card behind Show more, line breaks kept', async () => {
  const { post, messages } = await setup()
  const text = ['일시: 12월 3일 (수) 오후 2시', '장소: 본사 3층 대회의실', '준비물: 노트북', '찾아가는 길: 2호선 강남역 4번 출구에서 200m', '', '문의: 총무팀']
  expect((await post({ title: '연말 워크숍 안내', text: text.join('\n') })).status).toBe(200)
  await settle()
  const m = (await messages()).at(-1)
  expect(m.appCard.details).toEqual(text.slice(0, 3))
  // every line, the empty line between paragraphs too
  expect(m.appCard.more).toBe(text.join('\n'))
  expect(RoomAppCard.parse(m.appCard).more).toBe(text.join('\n'))
  // the plain text holds it once, not the three card lines twice
  expect(m.body.match(/일시/g)).toHaveLength(1)
  expect(m.body).toContain('찾아가는 길')
})

test('a card that shows all of it has no Show more', async () => {
  const { post, messages } = await setup()
  await post({ title: 'Short', text: 'one\ntwo\nthree' })
  await post({ text: 'Title line\none\ntwo\nthree' })
  await settle()
  for (const m of await messages()) expect(m.appCard.more).toBeUndefined()
})

test('a cut line or a cut first line (the title) is there in full; still at most the text limit', async () => {
  const { post, messages } = await setup()
  const long = 'Long ' + 'word '.repeat(150)
  await post({ title: 'One long line', text: long })
  const head = 'Head ' + 'x'.repeat(260)
  await post({ text: `${head}\nsecond` })
  await post({ title: 'Huge', text: Array.from({ length: 200 }, (_, i) => `line ${i} ${'y'.repeat(30)}`).join('\n') })
  await settle()
  const [a, b, c] = (await messages()).slice(-3)
  expect(a.appCard.details[0].length).toBeLessThanOrEqual(ROOM_APP_LINE_MAX)
  expect(a.appCard.more).toBe(long.trim())
  expect(b.appCard.title.endsWith('…')).toBe(true)
  expect(b.appCard.more).toBe(`${head}\nsecond`)
  expect([...c.appCard.more].length).toBeLessThanOrEqual(ROOM_APP_TEXT_MAX + 600)
  expect(c.appCard.more.endsWith('…')).toBe(true)
})

test('a reply in an app’s thread opens to its whole text too', async () => {
  const { post, messages, thread } = await setup()
  await post({ title: 'Deploy', text: 'started', thread: 'deploy-1' })
  await post({ title: 'Deploy log', text: 'step 1\nstep 2\nstep 3\nstep 4 failed', thread: 'deploy-1' })
  await settle()
  const root = (await messages()).at(-1)
  const [reply] = await thread(root.id)
  expect(reply.appCard.details).toEqual(['step 1'])
  expect(reply.appCard.more).toBe('step 1\nstep 2\nstep 3\nstep 4 failed')
})

test('Shopify: an order with more items than its card lists opens to every item', async () => {
  const { add, post, messages } = await setup()
  const t = await add('shopify')
  expect((await post(fixture('shopify/orders-create.json'), t, { 'x-shopify-topic': 'orders/create', 'x-shopify-shop-domain': 'acme-shop.myshopify.com', 'x-shopify-event-id': 'e1' })).status).toBe(200)
  await settle()
  const m = (await messages()).at(-1)
  expect(m.appCard.details).toHaveLength(3)
  const more = (m.appCard.more as string).split('\n')
  expect(more).toHaveLength(4)
  expect(more[2]).toContain('Gift wrap')
  expect(more[3]).toBe('Jamie · Ottawa')
  // every item is in the stored plain text from the start (search, push, the AI), once
  expect(m.body).toContain('Gift wrap')
  expect(m.body.match(/Aviator sunglasses/g)).toHaveLength(1)
})

test('forms: all answers past the first, without the “+n more” line', () => {
  const L = 'en' as Locale
  const answers = Array.from({ length: 7 }, (_, i) => ({ q: `Q${i + 1}`, a: `A${i + 1}` }))
  const r = formEvent(L, { form: 'Sign-up', id: 'r1', delivery: 'd1', answers }) as { event: any }
  const card = cleanCard(r.event.card)
  expect(card.details.at(-1)).toBe(appText('formsMore', L, { n: 4 }))
  expect(moreOf(card, r.event.extra)).toBe(answers.slice(1).map((x) => `${x.q}: ${x.a}`).join('\n'))
  // two answers: the card shows them, nothing more
  const small = formEvent(L, { form: 'Sign-up', id: 'r2', delivery: 'd2', answers: answers.slice(0, 2) }) as { event: any }
  expect(moreOf(cleanCard(small.event.card), small.event.extra)).toBeUndefined()
})

test('moreOf: the kind and title lines are not said again; a card line the text lacks keeps its place', () => {
  // an email: the "From" kind line repeats; the attachments line comes after the text
  expect(moreOf({ kind: 'Mail from a@b.c', title: 'Hi', details: ['l1', 'l2', 'Files: x.pdf'] }, 'Mail from a@b.c\nl1\nl2\nl3')).toBe('l1\nl2\nl3\nFiles: x.pdf')
  // a ticket: requester and assignee before the update's text
  expect(moreOf({ title: 'T', details: ['From Jun', 'Assigned to Mia'] }, 'the customer wrote\nmore')).toBe('From Jun\nAssigned to Mia\nthe customer wrote\nmore')
  // a reply's last line cut with " …" is held by the full text
  expect(moreOf({ title: 'Comment', details: ['a', 'b', 'c …'] }, 'a\nb\nc\nd')).toBe('a\nb\nc\nd')
  // nothing new: none
  expect(moreOf({ title: 'Hi there', details: [] }, 'Hi there')).toBeUndefined()
  expect(moreOf({ title: 'T', details: ['a', 'b'] }, 'a\nb')).toBeUndefined()
  expect(moreOf({ title: 'T', details: ['a'] })).toBeUndefined()
})

test('stored and read back cleaned; plain text, nothing in it links, formats or mentions; a status rewrite keeps it', () => {
  const card = cleanCard({ title: 't', details: ['a'], more: 'a‮\n**b** @all <https://evil.example>​' })
  expect(card.more).toBe('a\n**b** @all <https://evil.example>')
  expect(parseCard(JSON.stringify({ ...card, app: { name: 'x', kind: 'other' } }))).toEqual(card)
  // an older stored card: none
  expect(parseCard(JSON.stringify({ title: 't', details: [] }))).toEqual({ title: 't', details: [] })
  // a root card rewritten for its status (no `extra` then): its body still holds the full text, escaped
  const body = bodyOf('App', { ...card, status: 'Status: done' })
  expect(body).toContain('\\*\\*b\\*\\* \\@all \\<https:\\/\\/evil.example\\>')
  expect(body.endsWith('Status: done')).toBe(true)
})
