// Send while files are still uploading (docs/decisions/20261210-send-while-uploading.md): the message shows at once with
// its uploads, and is posted (the AI turn starts) only once every one of them is up, with their attachments. A failed
// upload keeps it "not sent", with Retry, ✕ on the file and "Send without the file". A group chat's message to people
// alike. Kept for a reload only as "not sent" (its files are gone with the tab).
import { TYPED } from '../../src/lib/provenance'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { uuidv7, type Attachment, type Me, type TurnStarted } from '@mycel/shared/api'
import { adoptUploads, forgetSendUploads, reportUpload, sendUpload, uploadsSettled, useSendUploads } from '../../src/lib/sendUploads'
import { SIGNED_OUT } from '../../src/lib/localData'
import { isBusy } from '../../src/lib/busy'
import { readUnsentChat } from '../../src/lib/unsentChats'
import { keepWaitingWords, takeBackWaitingWords, useChats } from '../../src/store/chats'
import { draftBaseKey, prefilled } from '../../src/lib/provenance'
import { readDraft, writeDraft } from '../../src/lib/localData'
import { usePeopleMessages } from '../../src/store/peopleMessages'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { CHAT, msg } from './fixtures'

const ME = { id: 'mina', name: 'Mina' }
const realFetch = globalThis.fetch
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const stored = new Map<string, string>()
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
let calls: { method: string; path: string; body: any }[] = []
let route: (method: string, path: string, body: any) => Response | Promise<Response>

const att = (name: string): Attachment => ({ id: uuidv7(), name, path: `chats/${name}`, size: 10, mime: 'application/zip', kind: 'other', source: 'upload' } as Attachment)
/** a box's upload handed over to the message (its own upload goes on and reports with reportUpload) */
function handOver(name: string) {
  const id = uuidv7()
  adoptUploads([{ id, chatId: CHAT, name, size: 1000, status: 'uploading', progress: null, file: new File(['x'], name, { type: 'application/zip' }), abort: new AbortController() }])
  return id
}
function started(content: string): TurnStarted {
  const userMessage = msg({ role: 'user', parentId: null, content, author: ME })
  return { userMessage, assistantMessage: msg({ role: 'assistant', parentId: userMessage.id, status: 'streaming', turnId: uuidv7() }), turnId: uuidv7(), queuePosition: 0 }
}
const posts = () => calls.filter((c) => c.method === 'POST')
const local = () => useChats.getState().threads[CHAT]!.messages.find((m) => m.local)

beforeEach(() => {
  stored.clear()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k),
    key: (i: number) => [...stored.keys()][i] ?? null, get length() { return stored.size },
  } })
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: ME.id, name: ME.name } } as unknown as Me } })
  useChats.getState().reset()
  usePeopleMessages.getState().reset()
  useSendUploads.setState({ items: {} })
  useUi.setState({ conn: 'open' })
  calls = []
  route = (_m, p, body) => (p.endsWith('/people') ? json({ id: uuidv7(), chatId: CHAT, author: ME, content: body.content, mentions: [], attachments: [], createdAt: new Date().toISOString(), editedAt: null, canEdit: true, canDelete: true }) : json(started(body?.content ?? ''), 202))
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://team.localhost')
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method: init?.method ?? 'GET', path: url.pathname, body })
    return route(init?.method ?? 'GET', url.pathname, body)
  }) as typeof fetch
  useChats.setState({ threads: { [CHAT]: { messages: [], nextCursor: null, stale: false } } })
})
afterEach(() => {
  globalThis.fetch = realFetch
  useChats.getState().reset()
  usePeopleMessages.getState().reset()
  useSendUploads.setState({ items: {} })
  useUi.setState({ conn: 'idle' })
  useSession.setState({ status: { kind: 'loading' } })
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

describe('the hand-over store', () => {
  test('settles once none is uploading; the page counts as busy meanwhile', async () => {
    const a = handOver('a.zip'), b = handOver('b.zip')
    expect(isBusy('upload')).toBe(true)
    let settled = false
    void uploadsSettled([a, b]).then(() => { settled = true })
    reportUpload(a, { status: 'done', attachment: att('a.zip') })
    await tick()
    expect(settled).toBe(false)
    reportUpload(b, { status: 'failed', error: 'no' })
    await tick()
    expect(settled).toBe(true)
    expect(isBusy('upload')).toBe(false)
  })

  test('a report for an upload never handed over adds nothing', () => {
    reportUpload('nope', { status: 'done' })
    expect(sendUpload('nope')).toBeUndefined()
  })
})

describe('a message to Trina', () => {
  test('shows at once with its uploads; posted only once they are up, with their attachments', async () => {
    const done = att('ready.pdf')
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: '이걸로 리서치해 줘', attachments: [done], author: ME, uploads: [id] })
    await tick(5)
    expect(local()?.local).toMatchObject({ state: 'sending', uploads: [id] })
    expect(local()?.attachments.map((a) => a.id)).toEqual([done.id])
    // no turn while the file uploads
    expect(posts()).toHaveLength(0)
    const up = att('big.zip')
    reportUpload(id, { status: 'done', attachment: up })
    await tick(5)
    expect(posts()).toHaveLength(1)
    expect(posts()[0]!.body.attachmentIds).toEqual([done.id, up.id])
    expect(local()).toBeUndefined()
    // let go of: nothing kept in this tab any more
    expect(sendUpload(id)).toBeUndefined()
  })

  test('a failed upload: "not sent", no turn; Send without the file posts it without', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: '파일 보고 답해 줘', attachments: [], author: ME, uploads: [id] })
    reportUpload(id, { status: 'failed', error: 'storage full' })
    await tick(5)
    expect(posts()).toHaveLength(0)
    expect(local()?.local).toMatchObject({ state: 'failed', uploadFailed: true, uploads: [id] })
    expect(local()?.local?.error).toContain('big.zip')
    await useChats.getState().sendWithoutFailed(CHAT, local()!.id)
    await tick(5)
    expect(posts()).toHaveLength(1)
    expect(posts()[0]!.body.attachmentIds).toEqual([])
    expect(posts()[0]!.body.content).toBe('파일 보고 답해 줘')
  })

  test('Retry uploads the failed file again, then posts it with the file', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'q', attachments: [], author: ME, uploads: [id] })
    reportUpload(id, { status: 'failed', error: 'network' })
    await tick(5)
    const up = att('big.zip')
    // the upload itself is lib/upload.ts's: its sessions answer the retry
    // the upload itself (lib/upload.ts over XMLHttpRequest) stays on its way: the test says when it is done
    const realXhr = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest
    ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = class { upload = {}; onabort: (() => void) | null = null; open() {} setRequestHeader() {} send() {} abort() { this.onabort?.() } }
    const retried = useChats.getState().retryUploads(CHAT, local()!.id)
    await tick(5)
    expect(local()?.local?.state).toBe('sending')
    // the retried upload's own run, stopped at the end: it holds one of lib/upload.ts's places until then
    const run = sendUpload(id)!.abort
    reportUpload(id, { status: 'done', attachment: up })
    await retried
    await tick(5)
    run.abort()
    await tick(5)
    ;(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = realXhr
    const sends = posts().filter((c) => c.path.endsWith('/messages'))
    expect(sends).toHaveLength(1)
    expect(sends[0]!.body.attachmentIds).toEqual([up.id])
  })

  test('✕ on the only failed file: it goes without it; on one still uploading: it stops and the rest goes', async () => {
    const a = handOver('a.zip'), b = handOver('b.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'two files', attachments: [], author: ME, uploads: [a, b] })
    const stopped = sendUpload(b)!.abort.signal
    await useChats.getState().dropUpload(CHAT, local()!.id, b)
    expect(stopped.aborted).toBe(true)
    expect(local()?.local?.uploads).toEqual([a])
    const up = att('a.zip')
    reportUpload(a, { status: 'done', attachment: up })
    await tick(5)
    expect(posts()).toHaveLength(1)
    expect(posts()[0]!.body.attachmentIds).toEqual([up.id])
  })

  test('a message sent after it, without files, waits and goes after it', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'first', attachments: [], author: ME, uploads: [id] })
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'second', attachments: [], author: ME })
    await tick(5)
    expect(posts()).toHaveLength(0)
    reportUpload(id, { status: 'done', attachment: att('big.zip') })
    await tick(10)
    expect(posts().map((c) => c.body.content)).toEqual(['first', 'second'])
  })

  test('deleted while it uploads: the upload stops and nothing is posted', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'never mind', attachments: [], author: ME, uploads: [id] })
    const signal = sendUpload(id)!.abort.signal
    useChats.getState().discardLocal(CHAT, local()!.id)
    expect(signal.aborted).toBe(true)
    await tick(5)
    expect(posts()).toHaveLength(0)
  })

  test('not kept on the device while its files upload (another tab would send it without them); kept once they are up', async () => {
    const id = handOver('big.zip')
    route = () => { throw new TypeError('Failed to fetch') }
    useUi.setState({ conn: 'offline' })
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'with a file', attachments: [], author: ME, uploads: [id] })
    expect(readUnsentChat(ME.id, CHAT)).toEqual([])
    const up = att('big.zip')
    reportUpload(id, { status: 'done', attachment: up })
    await tick(10)
    // up, and on its way (offline): kept with its file
    expect(readUnsentChat(ME.id, CHAT)).toMatchObject([{ content: 'with a file', attachments: [{ id: up.id }] }])
  })

  test('the page is hidden while it waits: its words go into an empty draft, and come out again when it is back', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: '이걸로 리서치해 줘', attachments: [], author: ME, uploads: [id] })
    keepWaitingWords()
    expect(readDraft(ME.id, CHAT)).toBe('이걸로 리서치해 줘')
    // typed: nothing of it is the app's
    expect(readDraft(ME.id, draftBaseKey(CHAT))).toBe('')
    // back in sight (or back from the back/forward cache): the message still goes, so the draft is empty again
    takeBackWaitingWords()
    expect(readDraft(ME.id, CHAT)).toBe('')
  })

  test('a draft that has words of its own is never written over, nor emptied when the page is back', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'waiting', attachments: [], author: ME, uploads: [id] })
    writeDraft(ME.id, CHAT, 'something new')
    keepWaitingWords()
    takeBackWaitingWords()
    expect(readDraft(ME.id, CHAT)).toBe('something new')
    // written while hidden, then changed by the person: kept
    writeDraft(ME.id, CHAT, '')
    keepWaitingWords()
    writeDraft(ME.id, CHAT, 'waiting, and more')
    takeBackWaitingWords()
    expect(readDraft(ME.id, CHAT)).toBe('waiting, and more')
  })

  test('the app\'s words go into the draft\'s base (sent again as the app\'s, never as typed); two waiting: a blank line between', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: prefilled('/humanizer 아래 글을'), chatId: CHAT, content: '/humanizer 아래 글을 다듬어줘', attachments: [], author: ME, uploads: [id] })
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'and this', attachments: [], author: ME })
    await tick(5)
    keepWaitingWords()
    expect(readDraft(ME.id, CHAT)).toBe('/humanizer 아래 글을 다듬어줘\n\nand this')
    expect(readDraft(ME.id, draftBaseKey(CHAT))).toBe('/humanizer 아래 글을')
  })

  test('sent once its files are up while the page is hidden: the words put in the draft go', async () => {
    const id = handOver('big.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'goes later', attachments: [], author: ME, uploads: [id] })
    keepWaitingWords()
    expect(readDraft(ME.id, CHAT)).toBe('goes later')
    reportUpload(id, { status: 'done', attachment: att('big.zip') })
    await tick(10)
    expect(posts()).toHaveLength(1)
    expect(readDraft(ME.id, CHAT)).toBe('')
  })

  test('✕ on the only file of a message with nothing else: it goes away, nothing is posted', async () => {
    const id = handOver('only.zip')
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: '', attachments: [], author: ME, uploads: [id] })
    await useChats.getState().dropUpload(CHAT, local()!.id, id)
    expect(local()).toBeUndefined()
    await tick(5)
    expect(posts()).toHaveLength(0)
  })

  test('sign-out stops every handed-over upload, and a message waiting for them is never posted without them', async () => {
    const id = handOver('big.zip')
    const signal = sendUpload(id)!.abort.signal
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'mine', attachments: [], author: ME, uploads: [id] })
    forgetSendUploads()
    expect(signal.aborted).toBe(true)
    expect(signal.reason).toBe(SIGNED_OUT)
    expect(useSendUploads.getState().items).toEqual({})
    await tick(10)
    expect(posts()).toHaveLength(0)
  })

  test('a message sent while an answer runs, behind one waiting for its files: shown as waiting for them, posted after it', async () => {
    const id = handOver('big.zip')
    const order: string[] = []
    let n = 0
    // the first post starts an answer; the next is turned away while it runs (409) and waits under it
    route = (_m, _p, body) => (n++ === 0 ? json(started(body.content), 202) : json({ error: { code: 'conflict', message: 'busy' } }, 409))
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'A', attachments: [], author: ME, uploads: [id], onConflict: () => order.push('A waits') })
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'B', attachments: [], author: ME, onConflict: () => order.push('B waits') })
    await tick(5)
    const b = useChats.getState().threads[CHAT]!.messages.find((m) => m.content === 'B')!
    expect(b.local?.afterUploads).toBe(true)
    expect(posts()).toHaveLength(0)
    reportUpload(id, { status: 'done', attachment: att('big.zip') })
    await tick(20)
    expect(posts().map((c) => c.body.content)).toEqual(['A', 'B'])
    expect(order).toEqual(['B waits'])
  })

  test('the server turns it away while an answer runs: it waits with all its files', async () => {
    const id = handOver('big.zip')
    let waited: Attachment[] | null = null
    route = () => json({ error: { code: 'conflict', message: 'busy' } }, 409)
    await useChats.getState().send({ provenance: TYPED, chatId: CHAT, content: 'later', attachments: [], author: ME, uploads: [id], onConflict: (_e, all) => { waited = all } })
    const up = att('big.zip')
    reportUpload(id, { status: 'done', attachment: up })
    await tick(10)
    expect(waited!.map((a) => a.id)).toEqual([up.id])
  })
})

describe('a message to people in a group chat', () => {
  test('shows at once; posted with its files once they are up (nobody sees it before)', async () => {
    const id = handOver('photo.zip')
    const sent = usePeopleMessages.getState().send({ chatId: CHAT, author: ME, content: '자료 공유해요', uploads: [id] })
    await tick(5)
    const mine = usePeopleMessages.getState().byChat[CHAT]!.items[0]!
    expect(mine.local).toMatchObject({ state: 'sending', uploads: [id] })
    expect(posts()).toHaveLength(0)
    const up = att('photo.zip')
    reportUpload(id, { status: 'done', attachment: up })
    await sent
    expect(posts()).toHaveLength(1)
    expect(posts()[0]!.body.attachmentIds).toEqual([up.id])
  })

  test('✕ on the only file of a message with nothing else: it goes away, nothing is posted', async () => {
    const id = handOver('only.zip')
    void usePeopleMessages.getState().send({ chatId: CHAT, author: ME, content: '', uploads: [id] })
    await tick(2)
    const mine = usePeopleMessages.getState().byChat[CHAT]!.items[0]!
    await usePeopleMessages.getState().dropUpload(CHAT, mine.local!.clientId, id)
    expect(usePeopleMessages.getState().byChat[CHAT]!.items).toHaveLength(0)
    await tick(5)
    expect(posts()).toHaveLength(0)
  })

  test('a failed upload: not sent; Send without the file posts the words', async () => {
    const id = handOver('photo.zip')
    const sent = usePeopleMessages.getState().send({ chatId: CHAT, author: ME, content: 'hi', uploads: [id] })
    reportUpload(id, { status: 'failed', error: 'x' })
    await sent
    const mine = usePeopleMessages.getState().byChat[CHAT]!.items[0]!
    expect(mine.local).toMatchObject({ state: 'failed', uploadFailed: true })
    expect(posts()).toHaveLength(0)
    await usePeopleMessages.getState().sendWithoutFailed(CHAT, mine.local!.clientId)
    expect(posts()).toHaveLength(1)
    expect(posts()[0]!.body.attachmentIds).toBeUndefined()
  })
})
