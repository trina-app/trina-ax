// The template picker in chat (artifacts PR 11; docs/design/artifacts.md §10.2; decision
// docs/decisions/20261209-artifacts-template-picker.md): the AI's own ask_user card whose options are template ids gets
// each template's card and "템플릿 없이" last; anything else stays the card the AI wrote. The tool text says when to ask
// (more than one fits, or the person asks) and when not (one fits, one named, "템플릿 없이"). Through the real launcher
// with the fake engine: the card carries the templates, a pick answers with the id, free-form with "free".
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, ASK_TEMPLATE_FREE, AskUserRequest, type Message } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { templatePicker } from '../../server/src/artifacts/catalogue'
import { BUILT_IN_TEMPLATES, registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { ARTIFACT_DOC_DESCRIPTION } from '../../server/src/artifacts/tool'
import { PREVIEW_SAMPLES } from '../../scripts/artifacts/template-previews'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const FREE = 'Without a template (free-form)'
const S1S3 = [{ label: 'Report', value: 'S1' }, { label: 'Weekly', value: 'S3' }]

beforeAll(() => registerBuiltInTemplates())

describe('templatePicker', () => {
  test('two template ids: a card each, in the options\' order, and the free-form option added last', () => {
    const p = templatePicker([...S1S3].reverse(), 'ko', '템플릿 없이')!
    expect(p.options).toEqual([{ label: '주간 보고', value: 'S3' }, { label: '보고·발표', value: 'S1' }, { label: '템플릿 없이', value: ASK_TEMPLATE_FREE }])
    expect(p.templates.map((t) => [t.id, t.kind, t.name])).toEqual([['S3', 'slides', '주간 보고'], ['S1', 'slides', '보고·발표']])
    expect(p.templates[1]!.layouts).toEqual(['cover', 'agenda', 'section', 'bullets', 'two-column', 'chart', 'table', 'closing'])
    // the card is a valid ask_user request
    expect(AskUserRequest.safeParse({ kind: 'ask_user', requestId: 'r', question: 'Which?', ...p }).success).toBe(true)
  })

  test('the AI\'s own free-form option goes last with the server\'s label, never the AI\'s', () => {
    const p = templatePicker([{ label: 'Make it a poster instead!', value: 'free' }, ...S1S3], 'en', FREE)!
    expect(p.options.map((o) => o.value)).toEqual(['S1', 'S3', 'free'])
    expect(p.options[2]!.label).toBe(FREE)
    expect(p.options[0]!.label).toBe('Report / pitch deck')
  })

  test('no picker: one template (with or without free), an unknown id, another value, a repeat, no options', () => {
    expect(templatePicker([S1S3[0]!], 'en', FREE)).toBeNull()
    expect(templatePicker([S1S3[0]!, { label: 'Free', value: 'free' }], 'en', FREE)).toBeNull()
    expect(templatePicker([...S1S3, { label: 'X', value: 'Z9' }], 'en', FREE)).toBeNull()
    expect(templatePicker([...S1S3, { label: 'Later', value: 'later' }], 'en', FREE)).toBeNull()
    expect(templatePicker([S1S3[0]!, S1S3[0]!], 'en', FREE)).toBeNull()
    expect(templatePicker(undefined, 'en', FREE)).toBeNull()
  })
})

describe('the tool text', () => {
  test('ask only when more than one fits or the person asks; one fitting or named, or "템플릿 없이": no card', () => {
    expect(ARTIFACT_DOC_DESCRIPTION).toContain('When exactly one template fits, or the user named one, just make it.')
    expect(ARTIFACT_DOC_DESCRIPTION).toContain('Only when the request fits more than one, or the user asks which templates there are, ask with ask_user')
    expect(ARTIFACT_DOC_DESCRIPTION).toContain('the user\'s own words win ("템플릿 없이": the artifact tool')
    expect(ARTIFACT_DOC_DESCRIPTION).toContain('{label: "템플릿 없이", value: "free"}')
    expect(ARTIFACT_DOC_DESCRIPTION).toContain('The answer is a template id, "free" for the artifact tool, or the user\'s own words.')
  })
})

describe('previews', () => {
  test('every built-in slide template has a sample and its static preview file', () => {
    for (const t of BUILT_IN_TEMPLATES.filter((x) => x.kind === 'slides')) {
      expect(PREVIEW_SAMPLES[t.id]).toBeDefined()
      const png = fs.readFileSync(path.join(import.meta.dir, '..', '..', 'web', 'public', 'artifact-templates', `${t.id}.png`))
      expect([...png.subarray(1, 4)].map((b) => String.fromCharCode(b)).join('')).toBe('PNG')
      expect(png.length).toBeLessThan(80_000)
    }
  })
})

describe('in a chat', () => {
  let h: Harness
  let alice: TestSocket
  beforeAll(async () => {
    h = await startHarness({ name: 'artifacts-template-picker', askUserTimeoutMs: 5000, stallTimeoutMs: 60_000 })
    registerBuiltInTemplates()
    alice = await h.ws('alice', { windowId: 'win-template-picker' })
    await alice.next('hello')
  })
  afterAll(async () => { alice?.close(); await h?.close() })

  const send = (chatId: string, content: string) => h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  const doneOf = async (messageId: string) => (await alice.next('message.done', (f) => f.data.messageId === messageId, 30_000)).data.message as Message
  const answer = (turnId: string, requestId: string, value: string | null) => h.api('alice').call(API.answerTurn, { params: { id: turnId }, body: { kind: 'ask_user', requestId, answer: value } })
  const ask = (options: { label: string; value: string }[]) => fake({ tool: 'ask_user', args: { question: '어떤 템플릿으로 만들까요?', options }, sayResult: true })

  test('the card shows the templates; picking S1 answers "S1"', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(chat.id, ask([...S1S3, { label: 'free!!', value: 'free' }]))
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    const req = card.data.request as { templates?: { id: string }[]; options?: { value: string }[]; allowText?: boolean }
    expect(req.templates?.map((t) => t.id)).toEqual(['S1', 'S3'])
    expect(req.options?.map((o) => o.value)).toEqual(['S1', 'S3', 'free'])
    expect(req.allowText).toBe(false)
    expect((req.options as { label: string }[] | undefined)?.at(-1)?.label).toBe(FREE)
    await answer(r.turnId, card.data.request.requestId, 'S1')
    expect(JSON.parse((await doneOf(r.assistantMessage.id)).content)).toEqual({ answer: 'S1' })
  })

  test('free-form answers "free"', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(chat.id, ask(S1S3))
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    await answer(r.turnId, card.data.request.requestId, ASK_TEMPLATE_FREE)
    expect(JSON.parse((await doneOf(r.assistantMessage.id)).content)).toEqual({ answer: 'free' })
  })

  test('an ordinary question stays as the AI wrote it (no templates)', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await send(chat.id, ask([{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }]))
    const card = await alice.next('turn.request', (f) => f.data.turnId === r.turnId)
    expect((card.data.request as { templates?: unknown }).templates).toBeUndefined()
    await answer(r.turnId, card.data.request.requestId, 'yes')
    await doneOf(r.assistantMessage.id)
  })
})
