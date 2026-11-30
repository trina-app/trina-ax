// share-in-v1, the page's side (lib/mobile.ts takeShareFromApp / finishShareInApp, store/shareIn.ts): what another app
// shared to the phone app arrives whole, only from an app that offers it, and is put away by its id. The app's side is
// tests/unit/mobile-share-in.test.ts.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { appTakesShares, finishShareInApp, initMobile, takeShareFromApp } from '../../src/lib/mobile'
import { checkShareIn, finishShareIn, SHARE_RETRY_MS, useShareIn, watchShareIn } from '../../src/store/shareIn'
import { setMobileSession } from '../../src/lib/mobile'
import { roomTakesFiles, shareBatches } from '../../src/components/ShareInSheet'
import { MOBILE_CAPABILITIES, PICK_CHUNK_BYTES, SHARE_IN_CAPABILITY, type MobileConfig, type MobileMessage, type MobileReply } from '../../../mobile/src/protocol'

const config: MobileConfig = { protocol: 1, appVersion: '1.0.15', platform: 'android', nonce: 'c'.repeat(64), generation: 1, capabilities: [...MOBILE_CAPABILITIES, SHARE_IN_CAPABILITY] }
const win = Object.assign(new EventTarget(), { self: null as unknown, top: null as unknown, mycelMobile: { ...config } as MobileConfig, ReactNativeWebView: { postMessage: (_raw: string) => {} } })
win.self = win; win.top = win
const prior = new Map(['window', 'document', 'location'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
let messages: MobileMessage[] = []
let handler: (m: MobileMessage) => void
function reply(m: MobileMessage, over: Partial<MobileReply> = {}) {
  win.dispatchEvent(new CustomEvent('mycel:mobile', { detail: { v: 1, type: 'mobile-result', id: m.id, nonce: m.nonce, generation: m.generation, for: m.type, ok: true, ...('seq' in m ? { seq: m.seq } : {}), ...over } }))
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const fill = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255))

/** an app holding this share */
function sharingApp(files: { name: string; mime: string; bytes: Buffer }[], text?: string, over: (m: MobileMessage) => Partial<MobileReply> | null = () => ({})) {
  handler = (m) => {
    const extra = over(m)
    if (extra === null) return
    if (m.type === 'share-take') reply(m, { files: files.map((f) => ({ name: f.name, mime: f.mime, size: f.bytes.length })), tooBig: [], ...(text ? { text } : {}), ...(files.length || text ? { shareId: 'share-1-abc' } : {}), ...extra })
    else if (m.type === 'share-chunk') reply(m, { b64: files[m.index]!.bytes.subarray(m.offset, m.offset + PICK_CHUNK_BYTES).toString('base64'), ...extra })
    else reply(m, extra)
  }
}
beforeAll(() => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: new EventTarget() })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://team.example', href: 'https://team.example/' } })
  initMobile()
})
afterAll(() => { for (const [k, d] of prior) { if (d) Object.defineProperty(globalThis, k, d); else Reflect.deleteProperty(globalThis, k) } })
beforeEach(() => {
  messages = []; win.top = win; win.mycelMobile = { ...config }
  useShareIn.setState({ share: null })
  handler = m => reply(m)
  win.ReactNativeWebView.postMessage = raw => { const m = JSON.parse(raw) as MobileMessage; messages.push(m); handler(m) }
})

test('only an app that offers share-in-v1 is asked; a browser or an older app never is', async () => {
  expect(appTakesShares()).toBe(true)
  win.mycelMobile = { ...config, capabilities: [...MOBILE_CAPABILITIES] }
  expect(appTakesShares()).toBe(false)
  expect(await takeShareFromApp()).toBeNull()
  await checkShareIn()
  expect(messages).toHaveLength(0)
  win.top = {}
  expect(appTakesShares()).toBe(false)
})

test('the shared files arrive whole, in order, with names and types; the text with them; nothing is put away by itself', async () => {
  const photo = fill(PICK_CHUNK_BYTES + 5, 1), pdf = fill(7, 2)
  sharingApp([{ name: 'IMG_1.jpg', mime: 'image/jpeg', bytes: photo }, { name: 'Quote.pdf', mime: 'application/pdf', bytes: pdf }], 'https://example.com')
  const s = await takeShareFromApp()
  expect(s?.shareId).toBe('share-1-abc')
  expect(s?.text).toBe('https://example.com')
  expect(s?.files.map((f) => [f.name, f.type, f.size])).toEqual([['IMG_1.jpg', 'image/jpeg', photo.length], ['Quote.pdf', 'application/pdf', 7]])
  expect(Buffer.from(await s!.files[0]!.arrayBuffer()).equals(photo)).toBe(true)
  expect(Buffer.from(await s!.files[1]!.arrayBuffer()).equals(pdf)).toBe(true)
  expect(messages.map((m) => (m.type === 'share-chunk' ? [m.seq, m.index, m.offset] : m.type))).toEqual(['share-take', [0, 0, 0], [1, 0, PICK_CHUNK_BYTES], [2, 1, 0]])
  // the app keeps it until the person is done (a reload or a team change shows it again)
  expect(messages.some((m) => m.type === 'share-done')).toBe(false)
  await finishShareInApp('share-1-abc')
  expect(messages.at(-1)).toMatchObject({ type: 'share-done', shareId: 'share-1-abc' })
})

test('nothing waiting is null; a forged answer (a path, a missing id) or a short chunk is refused', async () => {
  sharingApp([])
  expect(await takeShareFromApp()).toBeNull()
  sharingApp([{ name: 'a.pdf', mime: 'application/pdf', bytes: fill(4, 1) }], undefined, (m) => (m.type === 'share-take' ? { files: [{ name: '../../a.pdf', mime: 'application/pdf', size: 4 }] } : {}))
  await expect(takeShareFromApp()).rejects.toThrow('mobile_protocol_mismatch')
  sharingApp([{ name: 'a.pdf', mime: 'application/pdf', bytes: fill(4, 1) }], undefined, (m) => (m.type === 'share-take' ? { shareId: undefined } : {}))
  await expect(takeShareFromApp()).rejects.toThrow('mobile_protocol_mismatch')
  sharingApp([{ name: 'a.pdf', mime: 'application/pdf', bytes: fill(4, 1) }], undefined, (m) => (m.type === 'share-chunk' ? { b64: 'AAAA' } : {}))
  await expect(takeShareFromApp()).rejects.toThrow('mobile_protocol_mismatch')
})

test('the store: a signed-in page takes it once, a new share replaces it, finishing tells the app', async () => {
  sharingApp([], 'hello')
  const stop = watchShareIn()
  for (let i = 0; i < 20 && !useShareIn.getState().share; i++) await tick()
  expect(useShareIn.getState().share?.text).toBe('hello')
  // the bridge again (a new document): the one on screen stays, nothing is read twice
  const before = messages.length
  win.dispatchEvent(new Event('mycel:mobile-ready'))
  await tick(); await tick()
  expect(messages.length).toBe(before)
  // the app says a new share came: it replaces the one on screen
  sharingApp([], 'newer', (m) => (m.type === 'share-take' ? { shareId: 'share-2-abc' } : {}))
  win.dispatchEvent(new Event('mycel:mobile-share'))
  for (let i = 0; i < 20 && useShareIn.getState().share?.text !== 'newer'; i++) await tick()
  expect(useShareIn.getState().share?.shareId).toBe('share-2-abc')
  finishShareIn()
  await tick()
  expect(useShareIn.getState().share).toBeNull()
  expect(messages.at(-1)).toMatchObject({ type: 'share-done', shareId: 'share-2-abc' })
  // the done was lost (Android put the bridge in again for the box's page): the same share is not shown again, and the
  // app is told again under the new bridge
  messages = []
  sharingApp([], 'newer', (m) => (m.type === 'share-take' ? { shareId: 'share-2-abc' } : {}))
  win.dispatchEvent(new Event('mycel:mobile-ready'))
  for (let i = 0; i < 20 && !messages.some((m) => m.type === 'share-done'); i++) await tick()
  expect(useShareIn.getState().share).toBeNull()
  expect(messages.map((m) => m.type)).toEqual(['share-take', 'share-done'])
  // leaving the signed-in page forgets it on screen (the app still has what was not finished)
  useShareIn.setState({ share: { shareId: 'share-3-abc', files: [], text: 'x', leftOut: [] } })
  stop()
  expect(useShareIn.getState().share).toBeNull()
})

test('a room takes files unless it is a project room I may only read; files go 10 to a message', () => {
  expect(roomTakesFiles({})).toBe(true)
  expect(roomTakesFiles({ projectRoom: true })).toBe(false)
  expect(roomTakesFiles({ project: { id: 'p', name: 'P', folderPath: 'projects/p', canSave: true, room: true } } as never)).toBe(true)
  expect(roomTakesFiles({ project: { id: 'p', name: 'P', folderPath: 'projects/p', canSave: true, room: true, attach: 'folder' } } as never)).toBe(false)
  expect(roomTakesFiles({ project: { id: 'p', name: 'P', folderPath: 'projects/p', canSave: false, room: true } } as never)).toBe(false)
  expect(shareBatches([]).length).toBe(1)
  expect(shareBatches(Array.from({ length: 21 }, (_, i) => i)).map((b) => b.length)).toEqual([10, 10, 1])
})

test('a take cut off by the sign-in (its session reset) is asked again; a share that came during a take is taken after it', async () => {
  // the first take is left unanswered, then the sign-in's reset fences it
  let first = true
  sharingApp([], 'after sign-in', (m) => {
    if (m.type === 'share-take' && first) { first = false; return null }
    if (m.type === 'session-reset') { win.mycelMobile = { ...win.mycelMobile, generation: m.generation + 1 }; return { nextGeneration: m.generation + 1 } }
    return {}
  })
  const stop = watchShareIn()
  await tick()
  setMobileSession('signed-in-session')
  for (let i = 0; i < 40 && !useShareIn.getState().share; i++) await new Promise((r) => setTimeout(r, SHARE_RETRY_MS / 4))
  expect(useShareIn.getState().share?.text).toBe('after sign-in')
  expect(messages.filter((m) => m.type === 'share-take').length).toBeGreaterThanOrEqual(2)
  stop()
})
