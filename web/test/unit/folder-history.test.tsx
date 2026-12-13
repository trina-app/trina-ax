// A synced folder's Version history on the Files screen (components/FolderHistory.tsx; docs/decisions/20261203-folder-
// history.md): only a folder the server keeps the history of (mode 'trina') offers it; the list names people as they
// are now ("Former member", "The team", merges as both people's changes combined); the media line; an editor restores a
// point after a confirm and can start the history again; a reader sees the list only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { SyncFolder, SyncHistory } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { FolderHistoryModal, folderHistoryOf } from '../../src/components/FolderHistory'
import { DialogHost } from '../../src/components/ui'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom } from './dom-host'

const en = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('en', k, p)
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
const realFetch = globalThis.fetch
let routes: Record<string, (body: unknown) => Response> = {}
let calls: { key: string; body: unknown }[] = []
const before = { status: useSession.getState().status }

const SYNC = '01900000-0000-7000-8000-000000000001'
const c = (n: number) => String(n).repeat(40)
const point = (n: number, o: Partial<SyncHistory['points'][number]> = {}) => ({ commit: c(n), kind: 'computer' as const, people: [{ id: 'dion', name: 'Dion' }], files: 5, at: `2026-12-0${n}T05:02:00.000Z`, ...o })
const list = (o: Partial<SyncHistory> = {}): SyncHistory => ({
  syncId: SYNC, folder: 'projects/Promo', mode: 'trina', canRestore: true, bytes: 12 * 1024 * 1024, maxBytes: 1024 ** 3, more: false,
  points: [
    point(4, { kind: 'restore', restoredTo: '2026-12-01T05:02:00.000Z' }),
    point(3, { kind: 'merge', people: [{ id: 'dion', name: 'Dion' }, { id: 'raka', name: 'Raka' }], files: 2 }),
    point(2, { kind: 'team', people: [], files: 1 }),
    point(1, { people: [{ id: 'gone', name: null }] }),
  ],
  ...o,
})

beforeAll(() => {
  installDom()
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'dion', name: 'Dion', role: 'member' }, groups: [], team: { name: 'Acme', defaultLocale: 'en', projectCreators: 'members' }, server: { version: '0', dev: false } } } } as never)
})
afterAll(() => {
  removeDom()
  useSession.setState({ status: before.status })
})
beforeEach(() => {
  routes = {}
  calls = []
  useLocaleStore.setState({ locale: 'en' })
  useUi.setState({ toasts: [] })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${decodeURIComponent(new URL(String(input), 'http://team.localhost').pathname)}`
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ key, body })
    return routes[key]?.(body) ?? json({ error: { code: 'not_found', message: `no route ${key}` } }, 404)
  }) as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch })

const open = () => mount(<MemoryRouter><FolderHistoryModal syncId={SYNC} path="projects/Promo" onClose={() => {}} onRestored={() => {}} /><DialogHost /></MemoryRouter>)
const texts = (_m: Awaited<ReturnType<typeof open>>, id: string) => [...document.body.querySelectorAll(`[data-testid="${id}"]`)].map((e) => e.textContent)
const dialog = () => document.body.querySelector('[data-testid="dialog-confirm"]')

describe('which folders offer it', () => {
  const folders: SyncFolder[] = [
    { syncId: SYNC, folder: 'projects/Promo', mode: 'trina', canRestore: false },
    { syncId: '01900000-0000-7000-8000-000000000002', folder: 'projects/Site', mode: 'github', canRestore: true },
  ]
  test('a synced folder in Trina mode only: not GitHub mode, not a folder that is not synced', () => {
    expect(folderHistoryOf(folders, 'projects/Promo')?.syncId).toBe(SYNC)
    expect(folderHistoryOf(folders, 'projects/Site')).toBeNull()
    expect(folderHistoryOf(folders, 'projects/Other')).toBeNull()
    expect(folderHistoryOf(null, 'projects/Promo')).toBeNull()
  })
})

describe('the list', () => {
  test('names now, Former member, the team, a merge, a restore; the media line; a row opens to its file names', async () => {
    routes = {
      [`GET /api/sync/${SYNC}/history`]: () => json(list()),
      [`GET /api/sync/${SYNC}/history/${c(3)}`]: () => json({ files: [{ path: 'index.html', change: 'changed' }, { path: 'src/scene2.js', change: 'added' }] }),
    }
    const m = await open()
    try {
      await m.until(() => m.find('folder-history-list'), 'the list')
      expect(m.find('folder-history-media')!.textContent).toBe(en('folderHistory.media'))
      const who = texts(m, 'folder-history-who')
      expect(who[0]).toStartWith('Dion restored the folder to ')
      expect(who[1]).toBe(en('folderHistory.merge', { names: 'Dion and Raka' }))
      expect(who[1]).toBe('Dion and Raka combined two versions')
      expect(who[2]).toBe('1 file changed in the team\'s files')
      expect(who[3]).toBe('Former member changed 5 files on their computer')
      // every row is a sentence: the count is in it, never on a line of its own
      for (const row of texts(m, 'folder-history-point')) expect(row).not.toMatch(/\b0 files\b|^\S+ · /)
      // the newest point is the folder now: no restore on it
      expect(texts(m, 'folder-history-restore')).toHaveLength(3)
      await m.click(document.body.querySelectorAll('[data-testid="folder-history-open"]')[1] as never)
      const files = await m.until(() => m.find('folder-history-files')?.textContent?.includes('src/scene2.js') && m.find('folder-history-files'), 'the file names')
      expect(files!.textContent).toContain(`${en('folderHistory.change.added')} · src/scene2.js`)
    } finally { await m.unmount() }
  })

  test('a sentence for every point: a first send, a send and a team change with or without a count; never "0 files"', async () => {
    routes = {
      [`GET /api/sync/${SYNC}/history`]: () => json(list({
        points: [
          point(7, { kind: 'merge', people: [{ id: 'raka', name: 'Raka' }], files: 0 }),
          point(6, { files: 0 }),
          point(5, { kind: 'team', people: [{ id: 'raka', name: 'Raka' }], files: 2 }),
          point(4, { kind: 'team', people: [], files: 0 }),
          point(3, { files: 1 }),
          point(2, { first: true, files: 0 }),
          point(1, { first: true, files: 3 }),
        ],
      })),
    }
    const m = await open()
    try {
      await m.until(() => m.find('folder-history-list'), 'the list')
      expect(texts(m, 'folder-history-who')).toEqual([
        'Raka combined two versions',
        'Dion sent changes from their computer',
        "Raka changed 2 files in the team's files",
        "The team's files changed",
        'Dion changed 1 file on their computer',
        'Dion sent the folder for the first time',
        'Dion sent the folder for the first time (3 files)',
      ])
      // a send whose changes only wait to be combined says so on its second line (a first send never waits)
      expect(texts(m, 'folder-history-waiting')).toEqual([en('folderHistory.waiting'), en('folderHistory.waiting')])
      for (const row of texts(m, 'folder-history-point')) expect(row).not.toMatch(/\b0 files\b/)
    } finally { await m.unmount() }
  })

  test('a reader sees the list only: no restore, no start again', async () => {
    routes = { [`GET /api/sync/${SYNC}/history`]: () => json(list({ canRestore: false })) }
    const m = await open()
    try {
      await m.until(() => m.find('folder-history-list'), 'the list')
      expect(m.find('folder-history-restore')).toBeNull()
      expect(m.find('folder-history-restart')).toBeNull()
      expect(m.find('folder-history-media')).not.toBeNull()
    } finally { await m.unmount() }
  })
})

describe('restore and start again', () => {
  test('restore asks first, then restores that point', async () => {
    routes = {
      [`GET /api/sync/${SYNC}/history`]: () => json(list()),
      [`POST /api/sync/${SYNC}/restore`]: () => json({ head: c(5), written: 3, removed: 1, skipped: [], closed: 0 }),
    }
    const m = await open()
    try {
      await m.click(await m.until(() => m.find('folder-history-restore'), 'Restore the folder to this point'))
      // the short word shown (owner 12-12: the sentences on one line), the whole action its accessible name
      expect(m.find('folder-history-restore')!.textContent).toContain(en('folderHistory.restoreShort'))
      expect(m.find('folder-history-restore')!.getAttribute('aria-label')).toBe(en('folderHistory.restoreAction'))
      await m.until(() => dialog(), 'the confirm')
      const box = [...document.body.querySelectorAll('[role="dialog"]')].at(-1)!.textContent
      expect(box).toContain(en('folderHistory.restoreBody'))
      expect(box).toContain('Videos and pictures stay as they are.')
      expect(calls.some((x) => x.key.endsWith('/restore'))).toBe(false)
      await m.click('dialog-confirm')
      await m.until(() => calls.some((x) => x.key === `POST /api/sync/${SYNC}/restore`), 'the restore')
      expect(calls.find((x) => x.key.endsWith('/restore'))!.body).toEqual({ commit: c(3) })
    } finally { await m.unmount() }
  })

  test('the size line, the full line, and Start the history again says what it removes', async () => {
    routes = {
      [`GET /api/sync/${SYNC}/history`]: () => json(list({ bytes: 1024 ** 3, points: [point(1, { kind: 'restart' })] })),
      [`POST /api/sync/${SYNC}/restart`]: () => json({ head: c(6), bytes: 1000 }),
    }
    const m = await open()
    try {
      await m.until(() => m.find('folder-history-size'), 'the size line')
      expect(m.find('folder-history-full')!.textContent).toBe(en('folderHistory.full'))
      expect(m.find('folder-history-earlier-gone')).not.toBeNull()
      await m.click('folder-history-restart')
      await m.until(() => dialog(), 'the confirm')
      expect([...document.body.querySelectorAll('[role="dialog"]')].at(-1)!.textContent).toContain(en('folderHistory.restartBody'))
      await m.click('dialog-confirm')
      await m.until(() => calls.some((x) => x.key === `POST /api/sync/${SYNC}/restart`), 'the restart')
    } finally { await m.unmount() }
  })
})
