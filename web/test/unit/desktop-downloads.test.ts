// The desktop app saved a download straight into Downloads (lib/desktopDownloads.ts, QA TC-4638): the page's usual
// notice says so with one action that names the download by its number; a failed one says so; a browser, the Mac App
// Store build and an older desktop app (no bridge.downloads) get nothing. With an app that tells progress
// (docs/decisions/20261212-download-progress.md): one running notice per download, matched to the click by its address,
// that turns into the done or failed notice; 취소 once the app has it; 열기 when the app offers it.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { DesktopBridge, DesktopDownloadDone, DesktopDownloadProgress, DesktopDownloadStart } from '@mycel/shared'
import { expectDesktopDownload, initDesktopDownloads, setGiveUpForTest } from '../../src/lib/desktopDownloads'
import { setShowAfterForTest } from '../../src/lib/downloadNotice'
import { useUi } from '../../src/store/ui'
import { translate } from '../../src/i18n'

const offs: (() => void)[] = []
beforeEach(() => {
  useUi.setState({ toasts: [] })
  setShowAfterForTest(0)
})
afterEach(() => {
  for (const off of offs.splice(0)) off()
  setShowAfterForTest()
  setGiveUpForTest()
})
const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const toasts = () => useUi.getState().toasts

function fakeBridge(o: { progress?: boolean } = {}) {
  let done: ((d: DesktopDownloadDone) => void) | null = null
  let start: ((d: DesktopDownloadStart) => void) | null = null
  let moved: ((d: DesktopDownloadProgress) => void) | null = null
  const shown: number[] = []
  const cancelled: number[] = []
  const opened: number[] = []
  const downloads: Record<string, unknown> = {
    onDone: (f: (d: DesktopDownloadDone) => void) => { done = f; return () => { done = null } },
    show: (id: number) => { shown.push(id) },
  }
  if (o.progress !== false) {
    Object.assign(downloads, {
      onStart: (f: (d: DesktopDownloadStart) => void) => { start = f; return () => { start = null } },
      onProgress: (f: (d: DesktopDownloadProgress) => void) => { moved = f; return () => { moved = null } },
      cancel: (id: number) => { cancelled.push(id) },
      open: async (id: number) => { opened.push(id); return true },
    })
  }
  const bridge = { bridgeVersion: 1, downloads } as unknown as DesktopBridge
  return {
    bridge, shown, cancelled, opened,
    init: () => { const off = initDesktopDownloads(bridge); offs.push(off); return off },
    done: (d: DesktopDownloadDone) => done?.(d),
    start: (d: DesktopDownloadStart) => start?.(d),
    moved: (d: DesktopDownloadProgress) => moved?.(d),
    listening: () => done !== null,
  }
}

test('a saved download: "Saved to Downloads", the name, and Show in folder by its number', () => {
  const f = fakeBridge({ progress: false })
  const off = initDesktopDownloads(f.bridge)
  expect(f.listening()).toBe(true)
  f.done({ id: 7, name: 'report (1).pdf', ok: true })
  const [toast] = toasts()
  expect(toast!.text).toBe(translate('en', 'desktopDownload.saved'))
  expect(toast!.detail).toBe('report (1).pdf')
  expect(toast!.level).toBe('info')
  expect(toast!.action!.label).toBe(translate('en', 'desktopDownload.show'))
  expect(toast!.action2).toBeUndefined()
  toast!.action!.run()
  expect(f.shown).toEqual([7])
  off()
  expect(f.listening()).toBe(false)
})

test('a failed download says so, with the name and no action', () => {
  const f = fakeBridge()
  f.init()
  f.done({ id: 8, name: 'big.zip', ok: false })
  const [toast] = toasts()
  expect(toast!.level).toBe('error')
  expect(toast!.text).toBe(translate('en', 'desktopDownload.failed', { name: 'big.zip' }))
  expect(toast!.action).toBeUndefined()
})

test('no bridge, or one without downloads: nothing listens', () => {
  initDesktopDownloads(null)()
  initDesktopDownloads({ bridgeVersion: 1 } as unknown as DesktopBridge)()
  expect(toasts()).toEqual([])
})

test('an older app (no onStart) with this page: nothing on the click, the done notice as before', async () => {
  const f = fakeBridge({ progress: false })
  f.init()
  expectDesktopDownload('https://team.example/api/files/a', 'a.pdf', 10)
  await wait()
  expect(toasts()).toEqual([])
  f.done({ id: 1, name: 'a.pdf', ok: true, open: true })
  expect(toasts().map((x) => x.text)).toEqual([translate('en', 'desktopDownload.saved')])
})

test('the click shows the running notice at once (a stripe, no 취소); the start, progress and done turn it in place', async () => {
  const f = fakeBridge()
  f.init()
  expectDesktopDownload('https://team.example/api/files/a', 'a.pdf', 1000)
  await wait()
  let [n] = toasts()
  expect(n!.text).toBe(translate('en', 'download.running', { name: 'a.pdf' }))
  expect(n!.sticky).toBe(true)
  expect(n!.progress).toEqual({ done: 0 })
  expect(n!.action).toBeUndefined()
  f.start({ id: 4, url: 'https://team.example/api/files/a', name: 'a (1).pdf', total: 0, direct: true })
  ;[n] = toasts()
  expect(n!.text).toBe(translate('en', 'download.running', { name: 'a (1).pdf' }))
  expect(n!.action!.label).toBe(translate('en', 'common.cancel'))
  f.moved({ id: 4, received: 250, total: 0 })
  ;[n] = toasts()
  expect(n!.progress).toEqual({ done: 250, total: 1000 })
  expect(n!.detail).toBe(translate('en', 'download.ofTotal', { done: '250 B', total: '1,000 B', percent: 25 }))
  const id = n!.id
  f.done({ id: 4, name: 'a (1).pdf', ok: true, open: true })
  expect(toasts().length).toBe(1)
  ;[n] = toasts()
  expect(n!.id).toBe(id)
  expect(n!.text).toBe(translate('en', 'desktopDownload.saved'))
  expect(n!.sticky).toBeFalsy()
  expect(n!.progress).toBeUndefined()
  expect(n!.action2!.label).toBe(translate('en', 'download.open'))
  n!.action2!.run()
  n!.action!.run()
  expect(f.opened).toEqual([4])
  expect(f.shown).toEqual([4])
})

test('취소 asks the app to stop that number; its cancel takes the notice away quietly', async () => {
  const f = fakeBridge()
  f.init()
  f.start({ id: 9, url: 'https://team.example/x', name: 'x.pdf', total: 100, direct: true })
  await wait()
  toasts()[0]!.action!.run()
  expect(f.cancelled).toEqual([9])
  f.moved({ id: 9, received: 0, total: 0, cancelled: true })
  expect(toasts()).toEqual([])
})

test('two clicks on one address are two downloads, matched first in first out; relative and absolute match', async () => {
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: 'https://team.example/rooms/1', origin: 'https://team.example' } })
  const f = fakeBridge()
  f.init()
  expectDesktopDownload('/api/files/a?download=1', 'first.pdf')
  expectDesktopDownload('/api/files/a?download=1', 'second.pdf')
  await wait()
  expect(toasts().map((x) => x.text)).toEqual([translate('en', 'download.running', { name: 'first.pdf' }), translate('en', 'download.running', { name: 'second.pdf' })])
  const url = 'https://team.example/api/files/a?download=1'
  f.start({ id: 1, url, name: '', total: 5, direct: true })
  f.done({ id: 1, name: 'first.pdf', ok: true })
  expect(toasts().map((x) => x.text)).toEqual([translate('en', 'desktopDownload.saved'), translate('en', 'download.running', { name: 'second.pdf' })])
})

test('a start nobody asked for (이미지 저장) gets its own notice with the app\'s name and size', async () => {
  const f = fakeBridge()
  f.init()
  f.start({ id: 3, url: 'https://team.example/img.png', name: 'img.png', total: 2048, direct: true })
  f.moved({ id: 3, received: 1024, total: 2048 })
  await wait()
  const [n] = toasts()
  expect(n!.text).toBe(translate('en', 'download.running', { name: 'img.png' }))
  expect(n!.progress).toEqual({ done: 1024, total: 2048 })
})

test('the save window: the click\'s notice goes (the system window is the sign)', async () => {
  const f = fakeBridge()
  f.init()
  expectDesktopDownload('https://team.example/setup.exe', 'setup.exe')
  await wait()
  expect(toasts().length).toBe(1)
  f.start({ id: 1, url: 'https://team.example/setup.exe', name: 'setup.exe', total: 0, direct: false })
  expect(toasts()).toEqual([])
})

test('no start from the app in time (an error page, no answer): the notice goes quietly', async () => {
  const f = fakeBridge()
  f.init()
  setGiveUpForTest(20)
  expectDesktopDownload('https://team.example/api/files/gone', 'gone.pdf')
  await wait()
  expect(toasts().length).toBe(1)
  await wait(40)
  expect(toasts()).toEqual([])
  // a start that comes after all is a download of its own
  f.start({ id: 2, url: 'https://team.example/api/files/gone', name: 'gone.pdf', total: 0, direct: true })
  await wait()
  expect(toasts().length).toBe(1)
})

test('more bytes than the size said: the size is not known after all (bytes received, the stripe)', async () => {
  const f = fakeBridge()
  f.init()
  expectDesktopDownload('https://team.example/a', 'a.pdf', 100)
  f.start({ id: 1, url: 'https://team.example/a', name: 'a.pdf', total: 0, direct: true })
  f.moved({ id: 1, received: 150, total: 0 })
  await wait()
  const [n] = toasts()
  expect(n!.progress).toEqual({ done: 150 })
  expect(n!.detail).toBe(translate('en', 'download.received', { done: '150 B' }))
  f.moved({ id: 1, received: 300, total: 200 })
  expect(toasts()[0]!.progress).toEqual({ done: 300 })
})

test('the % stops at 99 until the app says done', async () => {
  const f = fakeBridge()
  f.init()
  f.start({ id: 1, url: 'https://team.example/a', name: 'a.pdf', total: 100, direct: true })
  f.moved({ id: 1, received: 100, total: 100 })
  await wait()
  expect(toasts()[0]!.detail).toBe(translate('en', 'download.ofTotal', { done: '100 B', total: '100 B', percent: 99 }))
})

test('closed by the person mid-download: later progress never brings it back; the done notice still shows', async () => {
  const f = fakeBridge()
  f.init()
  f.start({ id: 1, url: 'https://team.example/a', name: 'a.pdf', total: 100, direct: true })
  await wait()
  useUi.getState().dismiss(toasts()[0]!.id)
  f.moved({ id: 1, received: 50, total: 100 })
  expect(toasts()).toEqual([])
  f.done({ id: 1, name: 'a.pdf', ok: false })
  expect(toasts().map((x) => x.level)).toEqual(['error'])
})

test('a quick download shows only its done notice (no running notice before the wait)', async () => {
  setShowAfterForTest(50)
  const f = fakeBridge()
  f.init()
  expectDesktopDownload('https://team.example/a', 'a.pdf')
  f.start({ id: 1, url: 'https://team.example/a', name: 'a.pdf', total: 3, direct: true })
  f.done({ id: 1, name: 'a.pdf', ok: true })
  await wait(80)
  expect(toasts().map((x) => x.text)).toEqual([translate('en', 'desktopDownload.saved')])
})

test('a blob or data address is saved at once: no running notice', async () => {
  const f = fakeBridge()
  f.init()
  expectDesktopDownload('blob:https://team.example/abc', 'code.txt')
  expectDesktopDownload('data:text/plain,hi', 'hi.txt')
  await wait()
  expect(toasts()).toEqual([])
})

test('two downloads of one name are two notices (a grouped toast never folds into another)', async () => {
  const f = fakeBridge()
  f.init()
  f.start({ id: 1, url: 'https://team.example/a', name: 'a.pdf', total: 0, direct: true })
  f.start({ id: 2, url: 'https://team.example/a', name: 'a.pdf', total: 0, direct: true })
  await wait()
  expect(toasts().length).toBe(2)
  expect(toasts().every((x) => !x.count)).toBe(true)
})

test('many other notices never push a running download out (it would count as closed by the person)', async () => {
  const f = fakeBridge()
  f.init()
  f.start({ id: 1, url: 'https://team.example/a', name: 'a.pdf', total: 100, direct: true })
  await wait()
  for (let i = 0; i < 8; i++) useUi.getState().toast({ level: 'info', text: `notice ${i}` })
  expect(toasts().length).toBe(5)
  expect(toasts()[0]!.progress).toBeDefined()
  f.moved({ id: 1, received: 40, total: 100 })
  expect(toasts()[0]!.progress).toEqual({ done: 40, total: 100 })
})
