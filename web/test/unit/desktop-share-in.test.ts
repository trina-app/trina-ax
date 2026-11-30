// The Mac app's share menu, the page's side (lib/desktop.ts takeShareFromDesktop, store/shareIn.ts): what the desktop
// app holds arrives whole as Files, only from an app that offers it, a new one replaces the one on screen, and the person
// putting it away tells the app by its id. The app's side is tests/unit/desktop-share-in.test.ts.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { DesktopBridge, DesktopSharedIn } from '@mycel/shared'
import { desktopTakesShares, takeShareFromDesktop } from '../../src/lib/desktop'
import { checkShareIn, finishShareIn, useShareIn, watchShareIn } from '../../src/store/shareIn'

const win = Object.assign(new EventTarget(), {})
const prior = new Map(['window', 'mycelDesktop'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
let held: DesktopSharedIn | null = null
let done: string[] = []
let listeners: (() => void)[] = []
const bridge = {
  bridgeVersion: 1,
  appVersion: '0.30.0',
  platform: 'darwin',
  shareIn: {
    take: async () => held,
    done: (id: string) => { done.push(id); if (held?.shareId === id) held = null },
    onShare: (cb: () => void) => { listeners.push(cb); return () => { listeners = listeners.filter((l) => l !== cb) } },
  },
} as unknown as DesktopBridge
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const png = (n: number) => ({ name: `photo-${n}.png`, type: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, n]) })

beforeAll(() => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win })
  Object.defineProperty(globalThis, 'mycelDesktop', { configurable: true, writable: true, value: bridge })
})
afterAll(() => { for (const [k, d] of prior) { if (d) Object.defineProperty(globalThis, k, d); else Reflect.deleteProperty(globalThis, k) } })
beforeEach(() => {
  held = null
  done = []
  useShareIn.setState({ share: null })
})

test('only an app that offers it takes shares', async () => {
  expect(desktopTakesShares()).toBe(true)
  expect(desktopTakesShares({ ...bridge, shareIn: undefined })).toBe(false)
  expect(desktopTakesShares(null)).toBe(false)
  expect(await takeShareFromDesktop(undefined, { ...bridge, shareIn: undefined })).toBeNull()
})

test('the files arrive whole, as Files with the app’s names and types; the text and what was left out too', async () => {
  held = { shareId: 'a1', files: [png(1), { name: 'report.pdf', type: 'application/pdf', bytes: new Uint8Array(3000).fill(7) }], text: 'https://example.com/page', leftOut: ['huge.mov'] }
  const s = await takeShareFromDesktop()
  expect(s?.shareId).toBe('a1')
  expect(s?.files.map((f) => [f.name, f.type, f.size])).toEqual([['photo-1.png', 'image/png', 5], ['report.pdf', 'application/pdf', 3000]])
  expect(new Uint8Array(await s!.files[0]!.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71, 1]))
  expect(s?.text).toBe('https://example.com/page')
  expect(s?.leftOut).toEqual(['huge.mov'])
})

test('nothing, or an answer not of the contract’s shape, is no share', async () => {
  expect(await takeShareFromDesktop()).toBeNull()
  held = { shareId: 'a2', files: [], text: '  ', leftOut: [] }
  expect(await takeShareFromDesktop()).toBeNull()
  held = { shareId: '', files: [png(1)], text: null, leftOut: [] }
  expect(await takeShareFromDesktop()).toBeNull()
  held = { shareId: 'a3', files: [{ name: 'x', type: 'image/png', bytes: 'not bytes' as unknown as Uint8Array }], text: null, leftOut: [] }
  expect(await takeShareFromDesktop()).toBeNull()
})

test('one the page is done with is told done again, not shown', async () => {
  held = { shareId: 'a4', files: [png(1)], text: null, leftOut: [] }
  expect(await takeShareFromDesktop((id) => id === 'a4')).toBeNull()
  expect(done).toEqual(['a4'])
})

test('the store shows it, a new share replaces it, and putting it away tells the app by its id', async () => {
  held = { shareId: 'b1', files: [png(1)], text: null, leftOut: [] }
  // the page takes what waits as it comes up
  const stop = watchShareIn()
  await tick(); await tick()
  expect(useShareIn.getState().share?.shareId).toBe('b1')
  // the app says a new one came while the page is up
  held = { shareId: 'b2', files: [png(2)], text: 'look', leftOut: [] }
  expect(listeners.length).toBe(1)
  listeners[0]!()
  await tick(); await tick()
  expect(useShareIn.getState().share?.shareId).toBe('b2')
  finishShareIn()
  expect(useShareIn.getState().share).toBeNull()
  expect(done).toEqual(['b2'])
  // the same id again (a reload under way) is not shown twice: told done again
  held = { shareId: 'b2', files: [png(2)], text: null, leftOut: [] }
  await checkShareIn()
  expect(useShareIn.getState().share).toBeNull()
  expect(done).toEqual(['b2', 'b2'])
  stop()
  expect(listeners.length).toBe(0)
})
