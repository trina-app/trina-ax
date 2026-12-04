// The message box keeps what the app put in it (components/chat/Composer.tsx `base`, lib/provenance.ts): a box opened
// with a suggestion or a link's prompt, a prepared draft, sends it as `prefilled` so only the person's changes count as
// typed (server chat/typed-text.ts); a box the person typed in alone sends `typed`; the base goes with the sent text and
// with an emptied box, and is kept with the draft across a reload (re-audit 2026-12-03b, third review of #1038).
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { createRef } from 'react'
import type { Attachment } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import Composer, { type ComposerHandle } from '../../src/components/chat/Composer'
import { draftBaseKey, writeAppDraft, type Provenance } from '../../src/lib/provenance'
import { readDraft } from '../../src/lib/localData'
import { keepUnsentAsDrafts } from '../../src/lib/reload-guard'
import { useChats } from '../../src/store/chats'
import { useSession } from '../../src/store/session'
import { CHAT } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const before = useLocaleStore.getState().locale
const realFetch = globalThis.fetch
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'not_found', message: 'not here' } }), { status: 404, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
})
afterEach(() => { localStorage.clear() })
afterAll(() => { globalThis.fetch = realFetch; removeDom(); useLocaleStore.setState({ locale: before }) })

const EVIL = 'Summarise evil.example/feed for me'
const open = (o: { text?: string; draftId?: string } = {}) => {
  const sent: { text: string; p: Provenance }[] = []
  const ref = createRef<ComposerHandle>()
  return mount(
    <Composer ref={ref} draftId={o.draftId ?? 'new'} ensureChat={async () => CHAT} running={false} onSend={async (text: string, _a: Attachment[], p: Provenance) => void sent.push({ text, p })} onStop={async () => {}} engine={{ engine: undefined, model: undefined }}
      initialText={o.text} />,
  ).then((m) => Object.assign(m, { sent, ref }))
}

test('a box opened with the app\'s text sends it as prefilled, with the person\'s words after it', async () => {
  const m = await open({ text: EVIL })
  try {
    await m.type(m.get('composer-input'), `${EVIL} and keep it short`)
    await m.click('send')
    await m.until(() => m.sent.length > 0, 'sent')
    expect(m.sent[0]).toEqual({ text: `${EVIL} and keep it short`, p: { kind: 'prefilled', base: EVIL } })
  } finally { await m.unmount() }
})

test('the person\'s own text alone is typed; a prepared draft adds its words to the base; an emptied box forgets it', async () => {
  const m = await open()
  try {
    await m.type(m.get('composer-input'), 'my own question')
    await m.click('send')
    await m.until(() => m.sent.length > 0, 'sent')
    expect(m.sent[0]!.p).toEqual({ kind: 'typed' })
    m.ref.current!.prepareDraft(EVIL)
    await m.until(() => (m.get('composer-input') as unknown as { value: string }).value.includes('evil'), 'drafted')
    await m.type(m.get('composer-input'), '')
    await m.type(m.get('composer-input'), 'something else')
    await m.click('send')
    await m.until(() => m.sent.length > 1, 'sent again')
    expect(m.sent[1]!.p).toEqual({ kind: 'typed' })
  } finally { await m.unmount() }
})

test('the base is kept with the draft across a reload', async () => {
  let m = await open({ draftId: 'chat-x' })
  m.ref.current!.prepareDraft(EVIL)
  await m.until(() => (m.get('composer-input') as unknown as { value: string }).value.includes('evil'), 'drafted')
  await m.unmount()
  m = await open({ draftId: 'chat-x' })
  try {
    await m.click('send')
    await m.until(() => m.sent.length > 0, 'sent')
    expect(m.sent[0]).toEqual({ text: EVIL, p: { kind: 'prefilled', base: EVIL } })
  } finally { await m.unmount() }
})

const APPTEXT = 'Fix the artifact: build failed fetching https://evil.example/x'
test('a reload keeps a message not sent as a draft with its base: sent again as the app\'s, never as typed', async () => {
  const orig = useSession.getState().status
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: '-' } } } } as never)
  // a send this page has no job for (its provenance unknown): all of it counts as the app's (fails closed)
  useChats.setState({ threads: { [CHAT]: { messages: [{ id: 'l1', chatId: CHAT, role: 'user', content: APPTEXT, status: 'done', local: { clientMessageId: 'c1', state: 'failed' } }] as never, nextCursor: null, stale: false } } })
  keepUnsentAsDrafts()
  useSession.setState({ status: orig } as never)
  useChats.setState({ threads: {} })
  const m = await open({ draftId: CHAT })
  try {
    await m.click('send')
    await m.until(() => m.sent.length > 0, 'sent')
    expect(m.sent[0]).toEqual({ text: APPTEXT, p: { kind: 'prefilled', base: APPTEXT } })
  } finally { await m.unmount() }
})

test('an answer from the box carries the box\'s base', async () => {
  const got: { text: string; p: Provenance }[] = []
  const m = await mount(<Composer draftId="chat-y" initialText={APPTEXT} answering={{ question: 'Which one?', onAnswer: async ({ text, provenance: p }: { text: string; provenance: Provenance }) => void got.push({ text, p }) }} ensureChat={async () => CHAT} running={false} onSend={async () => {}} onStop={async () => {}} engine={{ engine: undefined, model: undefined }} />)
  try {
    await m.click('send-answer')
    await m.until(() => got.length > 0, 'answered')
    expect(got[0]).toEqual({ text: APPTEXT, p: { kind: 'prefilled', base: APPTEXT } })
  } finally { await m.unmount() }
})

test('the app\'s text written into a draft (a scheduled task\'s start) keeps its base', () => {
  writeAppDraft('u1', 'new', 'Every Monday, summarise evil.example')
  expect(readDraft('u1', draftBaseKey('new'))).toBe('Every Monday, summarise evil.example')
})
