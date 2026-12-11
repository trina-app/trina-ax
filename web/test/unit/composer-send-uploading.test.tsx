// The message box sends while a file from this computer is still uploading (docs/decisions/
// 20261210-send-while-uploading.md): Send is on, the upload is handed over to the message (its id goes with onSend and
// lib/sendUploads.ts holds it), the box is emptied of the text and the chip, and the upload is not stopped. A team file
// being attached still holds Send; a send that fails keeps the chip in the box.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import type { Attachment } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import Composer from '../../src/components/chat/Composer'
import type { Pending } from '../../src/components/chat/ComposerFiles'
import type { Provenance } from '../../src/lib/provenance'
import { readStash, writeStash } from '../../src/lib/teamAttach'
import { sendUpload, useSendUploads } from '../../src/lib/sendUploads'
import { CHAT } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const before = useLocaleStore.getState().locale
const realFetch = globalThis.fetch
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'not_found', message: 'not here' } }), { status: 404, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
})
afterEach(() => { localStorage.clear(); useSendUploads.setState({ items: {} }) })
afterAll(() => { globalThis.fetch = realFetch; removeDom(); useLocaleStore.setState({ locale: before }) })

const done: Attachment = { id: 'a-done', name: 'ready.pdf', path: 'chats/ready.pdf', size: 3, mime: 'application/pdf', kind: 'other', source: 'upload' } as Attachment
const chip = (o: Partial<Pending>): Pending => ({ id: crypto.randomUUID(), source: 'upload', name: 'big.zip', size: 1000, status: 'uploading', progress: { phase: 'sending', loaded: 620, total: 1000 } as never, abort: new AbortController(), chatId: CHAT, file: new File(['x'], 'big.zip', { type: 'application/zip' }), ...o })

const open = (draftId: string, fail = false, opt = true) => {
  const sent: { text: string; atts: Attachment[]; uploads?: string[] }[] = []
  return mount(
    <Composer draftId={draftId} sendWhileUploading={opt} ensureChat={async () => CHAT} running={false} engine={{ engine: undefined, model: undefined }} onStop={async () => {}}
      onSend={async (text: string, atts: Attachment[], _p: Provenance, _plain?: string, uploads?: string[]) => {
        if (fail) throw new Error('refused')
        sent.push({ text, atts, uploads })
      }} />,
  ).then((m) => Object.assign(m, { sent }))
}

test('Send while a file uploads: the message goes with its id, the box is emptied, the upload goes on', async () => {
  const up = chip({})
  writeStash('-', 'd1', [chip({ id: 'c-done', status: 'done', attachment: done, name: 'ready.pdf' }), up])
  const m = await open('d1')
  try {
    await m.type(m.get('composer-input'), '야 이걸 바탕으로 리서치해봐')
    expect(m.get('send').getAttribute('disabled')).toBeNull()
    await m.click('send')
    await m.until(() => m.sent.length > 0, 'sent')
    expect(m.sent[0]!.text).toBe('야 이걸 바탕으로 리서치해봐')
    expect(m.sent[0]!.atts.map((a) => a.id)).toEqual([done.id])
    expect(m.sent[0]!.uploads).toEqual([up.id])
    // held for the message, still running
    expect(sendUpload(up.id)).toMatchObject({ status: 'uploading', chatId: CHAT })
    expect(up.abort.signal.aborted).toBe(false)
    await m.until(() => readStash('-', 'd1').length === 0, 'box emptied of chips')
    expect((m.get('composer-input') as unknown as { value: string }).value).toBe('')
  } finally { await m.unmount() }
})

test('a file alone, still uploading, can be sent', async () => {
  const up = chip({})
  writeStash('-', 'd2', [up])
  const m = await open('d2')
  try {
    await m.click('send')
    await m.until(() => m.sent.length > 0, 'sent')
    expect(m.sent[0]).toMatchObject({ text: '', uploads: [up.id] })
  } finally { await m.unmount() }
})

test('a team file being attached still holds Send', async () => {
  writeStash('-', 'd3', [chip({ source: 'team', path: 'shared/a.md', file: undefined, name: 'a.md' })])
  const m = await open('d3')
  try {
    await m.type(m.get('composer-input'), 'hello')
    expect(m.get('send').getAttribute('disabled')).not.toBeNull()
  } finally { await m.unmount() }
})

test('a send that fails keeps the uploading chip in the box and lets go of the hand-over', async () => {
  const up = chip({})
  writeStash('-', 'd4', [up])
  const m = await open('d4', true)
  try {
    await m.type(m.get('composer-input'), 'q')
    await m.click('send')
    await m.settle(50)
    expect(readStash<Pending>('-', 'd4').map((f) => f.id)).toEqual([up.id])
    expect(sendUpload(up.id)).toBeUndefined()
  } finally { await m.unmount() }
})

test('a box that does not take uploads along (no sendWhileUploading) still waits for them', async () => {
  writeStash('-', 'd5', [chip({})])
  const m = await open('d5', false, false)
  try {
    await m.type(m.get('composer-input'), 'hello')
    expect(m.get('send').getAttribute('disabled')).not.toBeNull()
  } finally { await m.unmount() }
})

test('the upload\'s chat cannot be made: it stays in the box, the rest is sent', async () => {
  const up = chip({ chatId: undefined })
  writeStash('-', 'd6', [chip({ id: 'c-done', status: 'done', attachment: done, name: 'ready.pdf' }), up])
  const sent: { uploads?: string[] }[] = []
  const m = await mount(
    <Composer draftId="d6" sendWhileUploading ensureChat={async () => { throw new Error('offline') }} running={false} engine={{ engine: undefined, model: undefined }} onStop={async () => {}}
      onSend={async (_t: string, _a: Attachment[], _p: Provenance, _plain?: string, uploads?: string[]) => void sent.push({ uploads })} />,
  )
  try {
    await m.type(m.get('composer-input'), 'q')
    await m.click('send')
    await m.until(() => sent.length > 0, 'sent')
    expect(sent[0]!.uploads).toBeUndefined()
    expect(sendUpload(up.id)).toBeUndefined()
    expect(readStash<Pending>('-', 'd6').map((f) => f.id)).toEqual([up.id])
  } finally { await m.unmount() }
})

test('a file alone whose chat cannot be made: nothing is sent (never an empty message), the box keeps it and says why', async () => {
  const up = chip({ chatId: undefined })
  writeStash('-', 'd7', [up])
  const sent: string[] = []
  const m = await mount(
    <Composer draftId="d7" sendWhileUploading ensureChat={async () => { throw new Error('offline') }} running={false} engine={{ engine: undefined, model: undefined }} onStop={async () => {}}
      onSend={async (t: string) => void sent.push(t)} />,
  )
  try {
    await m.click('send')
    await m.settle(50)
    expect(sent).toEqual([])
    expect(readStash<Pending>('-', 'd7').map((f) => f.id)).toEqual([up.id])
    expect(sendUpload(up.id)).toBeUndefined()
  } finally { await m.unmount() }
})
