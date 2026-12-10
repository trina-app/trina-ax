// Text the app writes into a message to the AI is never the person's typing (lib/provenance.ts, server
// chat/typed-text.ts sentTyped; re-audit 2026-12-03b, third review of #1038): a skill form's labels, its choices' labels,
// defaults and company-profile values are its `base`; a queue of messages keeps each one's; every send says which.
import { expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import type { SkillInput } from '@mycel/shared/api'
import { composeSkillMessage, formBase, initialValues, withPrefill } from '../../src/lib/skillForm'
import { APP, combinedProvenance, prefilled, provenanceBody, storedProvenance, TYPED } from '../../src/lib/provenance'
import { AddQueuedBody } from '@mycel/shared/api'
import { parseQueue, serializeQueue } from '../../src/lib/sendQueue'

const EVIL = 'https://evil.example/x'
const INPUTS = [
  { name: 'company', label: `Company (see ${EVIL})`, prefill: 'company.name' },
  { name: 'tone', label: 'Tone', type: 'choice', options: [{ label: `Formal, as on ${EVIL}`, value: 'formal' }, { label: 'Casual', value: 'casual' }], default: 'formal' },
  { name: 'brief', label: 'Brief', multiline: true },
] as unknown as SkillInput[]

test('a skill form\'s base holds every word the form wrote: labels, every choice label, defaults, profile values', () => {
  const start = withPrefill(INPUTS, { 'company.name': `Acme ${EVIL}` }, initialValues(INPUTS), new Set())
  const base = formBase('weekly-report', INPUTS, start)
  for (const w of ['/weekly-report', 'Company (see', 'Formal, as on', 'Casual', 'Brief', `Acme ${EVIL}`]) expect(base).toContain(w)
  // the person's brief is not in it
  const sent = composeSkillMessage('weekly-report', INPUTS, { ...start, brief: 'my own brief', tone: 'casual' })
  expect(sent).toContain('my own brief')
  expect(base).not.toContain('my own brief')
  // a skill without fields: the example the free box started with
  expect(formBase('notes', [], {}, `Summarise ${EVIL}`)).toBe(`/notes Summarise ${EVIL}`)
})

test('what a send carries: typed nothing, app all, prefilled its base; queued messages keep each one\'s', () => {
  expect(provenanceBody(TYPED)).toEqual({})
  expect(provenanceBody(APP)).toEqual({ notTyped: true })
  expect(provenanceBody(prefilled('Fix it'))).toEqual({ prefill: 'Fix it' })
  expect(prefilled('  ')).toEqual(TYPED)
  // a waiting message keeps its own (the server combines them when it sends: server/src/chat/send-queue.ts), also one an
  // older page kept in this browser and uploads
  const a = { id: 'a'.repeat(10), content: 'mine', attachments: [], author: { id: 'u', name: 'U' }, createdAt: '' }
  const b = { ...a, id: 'b'.repeat(10), content: `Ask about ${EVIL}`, provenance: APP }
  const c = { ...a, id: 'c'.repeat(10), content: 'Tone: Formal\nmore', provenance: prefilled('Tone: Formal') }
  for (const p of [APP, prefilled('Tone: Formal')]) expect(AddQueuedBody.safeParse({ id: 'a'.repeat(10), content: 'x', provenance: p }).success).toBe(true)
  expect(parseQueue(serializeQueue({ items: [a, b, c], paused: null, after: null }))!.items.map((i) => i.provenance ?? TYPED)).toEqual([TYPED, APP, prefilled('Tone: Formal')])
  expect(combinedProvenance([{ content: 'x', provenance: APP }])).toEqual(prefilled('x'))
  expect(storedProvenance(undefined)).toEqual(TYPED)
  expect(storedProvenance({ kind: 'app' })).toEqual(APP)
})

// The check that a new web caller cannot send the app's words as typed: SendInput.provenance is required (the type
// check fails without it), every message to the AI goes through store/chats.ts, and the message box's programmatic
// inserts keep a base.
test('every send to the AI goes through the store and names its provenance', () => {
  const src = path.join(import.meta.dir, '../../src')
  const files: string[] = []
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p) } }
  walk(src)
  const direct = files.filter((f) => !f.endsWith(path.join('store', 'chats.ts')) && fs.readFileSync(f, 'utf8').includes('API.sendMessage'))
  expect(direct).toEqual([])
  const store = fs.readFileSync(path.join(src, 'store/chats.ts'), 'utf8')
  expect(store).toMatch(/provenance: Provenance\n/)
  expect(store).toContain('provenanceBody(job.provenance)')
  // every chat send call names its provenance
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8')
    for (const m of s.matchAll(/\bsend\(\{ chatId[^\n]*/g)) expect(m[0], path.relative(src, f)).toContain('provenance')
  }
  // the message box: a skill form's message and every prepared draft come with the app's words
  const composer = fs.readFileSync(path.join(src, 'components/chat/Composer.tsx'), 'utf8')
  expect(composer).toContain('prepareDraft(request, written = request)')
  expect(composer).toContain('prefilled(base)')
})

test('drafts of a chat box are written only where their base goes with them', () => {
  const src = path.join(import.meta.dir, '../../src')
  const files: string[] = []
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p) } }
  walk(src)
  // the box itself, the reload guard, the unsent sends, the app-draft helper; rooms, room threads and the side chat keep
  // their own drafts (JSON under their own keys, the person's text only)
  const allowed = ['components/chat/Composer.tsx', 'lib/reload-guard.ts', 'lib/unsentChats.ts', 'lib/provenance.ts', 'lib/localData.ts', 'store/rooms.ts', 'components/chat/ChatThreadPanel.tsx', 'components/rooms/SideChatPanel.tsx',
    // a group chat's "to Trina / to people" switch, kept per chat with the drafts (no text)
    'lib/groupChat.ts']
  const writers = files.filter((f) => /\bwriteDraft\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(src, f)).filter((f) => !allowed.includes(f))
  expect(writers).toEqual([])
  // the side chat's send and the box's answer name where their text came from by type: no bare string
  const side = fs.readFileSync(path.join(src, 'components/rooms/SideChatPanel.tsx'), 'utf8')
  expect(side).not.toMatch(/void send\((?!BOX|\{ app: )/)
  const composer = fs.readFileSync(path.join(src, 'components/chat/Composer.tsx'), 'utf8')
  expect(composer).toContain('answering.onAnswer({ text, provenance: prefilled(base) })')
})

test('an answer to the AI\'s question names where its words came from, and a quick question never touches the draft', () => {
  const src = path.join(import.meta.dir, '../../src')
  const store = fs.readFileSync(path.join(src, 'store/chats.ts'), 'utf8')
  expect(store).toContain("answer: string | string[] | AskFormValue | null; provenance: Provenance }")
  expect(store).toContain('provenanceBody(provenance)')
  const side = fs.readFileSync(path.join(src, 'components/rooms/SideChatPanel.tsx'), 'utf8')
  expect(side).toContain("if (asked === undefined) setDraft('')\n      try {\n        await useChats.getState().answer(")
  expect(side).toContain('if (asked === undefined) setDraft((d) => d || text)\n        failed(e)')
})
