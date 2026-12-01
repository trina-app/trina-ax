// An Other app's card priority and labels (docs/decisions/20261130-app-card-priority.md): the JSON fields kept on the
// card, bad values dropped without refusing the message, the kind line in the team's language for every text reader,
// a stored card read back, and nothing in a label can link, format or mention.
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import { RoomAppCard } from '@mycel/shared/api'
import { cleanCard, labelsOf, parseCard, priorityOf } from '../../server/src/rooms/apps/card'
import { harness, withOwner, type Harness } from './a-lib'

setDefaultTimeout(60_000)
let h: Harness
afterEach(async () => { await h?.close() })
const settle = () => new Promise((r) => setTimeout(r, 5))

async function setup() {
  h = await harness('b-room-apps-card-priority', { publicOrigins: ['https://team.acme-corp.com'] })
  const owner = await withOwner(h)
  const rooms = (await owner.call('GET', '/api/rooms')).items as any[]
  const all = rooms.find((r) => r.kind === 'all')!.id as string
  const r = await owner.call('POST', `/api/rooms/${all}/apps`, { kind: 'other', name: 'AI watch' })
  const token = (r.address as string).split('/in/')[1]!
  const post = (body: unknown) => h.fetch(`/in/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) })
  const last = async () => ((await owner.call('GET', `/api/rooms/${all}/messages`)).items as any[]).filter((m) => !m.event).at(-1)
  return { post, last }
}

test('priority and labels: kept on the card, said in the kind line, readable by every text reader', async () => {
  const { post, last } = await setup()
  const r = await post({ title: 'Recommendation: Get listed', text: '"Best Open WebUI alternatives" · sliplane.io\nWhy: AI cites it.', url: 'https://sliplane.io/blog/x', priority: 'High', labels: ['Google #3', 'ChatGPT'] })
  expect(r.status).toBe(200)
  await settle()
  const m = await last()
  // the harness's team writes Korean: the kind line is in the team's language
  expect(m.appCard).toMatchObject({ title: 'Recommendation: Get listed', priority: 'high', labels: ['Google #3', 'ChatGPT'], kind: '높은 우선순위 · Google #3 · ChatGPT' })
  expect(m.body).toContain('높은 우선순위 · Google \\#3 · ChatGPT')
  expect(RoomAppCard.parse(m.appCard).priority).toBe('high')
})

test('a card without them is as before; bad values are dropped, the message still posts', async () => {
  const { post, last } = await setup()
  await post({ title: 'Plain', text: 'no tags' })
  await settle()
  const plain = await last()
  expect(plain.appCard.priority).toBeUndefined()
  expect(plain.appCard.labels).toBeUndefined()
  expect(plain.appCard.kind).toBeUndefined()
  const r = await post({ title: 'Odd', text: 'x', priority: 'urgent!!', labels: 'Google' })
  expect(r.status).toBe(200)
  await settle()
  const odd = await last()
  expect(odd.appCard.title).toBe('Odd')
  expect(odd.appCard.priority).toBeUndefined()
  expect(odd.appCard.labels).toBeUndefined()
  // labels alone: the kind line is the labels
  await post({ title: 'Only labels', text: 'another one', labels: ['Gemini'] })
  await settle()
  expect((await last()).appCard).toMatchObject({ kind: 'Gemini', labels: ['Gemini'] })
})

test('cleaning: case, limits, repeats, control and bidi characters; a stored card reads back the same', () => {
  expect(priorityOf(' LOW ')).toBe('low')
  expect(priorityOf('critical')).toBeUndefined()
  expect(priorityOf(3)).toBeUndefined()
  const long = 'x'.repeat(80)
  const labels = labelsOf(['A‮B', 'A‮B', '', 7, long, 'four', 'five'])!
  expect(labels).toEqual(['AB', '7', 'x'.repeat(39) + '…'])
  expect(labelsOf([])).toBeUndefined()
  expect(labelsOf(null)).toBeUndefined()
  const card = cleanCard({ title: 't', priority: 'medium', labels: ['Google #1'] })
  expect(parseCard(JSON.stringify({ ...card, app: { name: 'x', kind: 'other' } }))).toEqual(card)
  // an older stored card or a value this build does not know reads as none
  expect(parseCard(JSON.stringify({ title: 't', details: [], priority: 'urgent', labels: 'x' }))).toEqual({ title: 't', details: [] })
})

test('the kind line is in the team’s language', async () => {
  const { appText } = await import('../../server/src/rooms/apps/text')
  expect(appText('priorityHigh', 'ko')).toBe('높은 우선순위')
  expect(appText('priorityLow', 'ja')).toBe('優先度: 低')
})
