// Catalog pickers (docs/decisions/20261212-catalog-picker-grid.md; owner 12-12: "이런 세로로 김 ui 가 좋아보이진 않는데"):
// every "pick one of many services or templates" screen is the shared CatalogPicker grid
// (components/catalog/CatalogPicker.tsx), never a tall column of two- and three-line rows of its own. The guard below
// fails when one of them goes back to its own list; the rest checks the picker's rules: search past SEARCH_FROM items,
// categories as one row of chips, a fold as a chip, the catch-alls last in every view, one line a tile.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import { CatalogPicker, SEARCH_FROM, type CatalogItem } from '../../src/components/catalog/CatalogPicker'
import { AppsDialog } from '../../src/components/rooms/apps/AppsDialog'
import { useLocaleStore } from '../../src/i18n'
import { useRoomApps } from '../../src/store/roomApps'
import { PICKER_GROUPS } from '../../src/lib/roomApps'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom, type FakeElement } from './dom-host'

/** The catalog pickers: each file, and where the code that draws the picker starts (and, when it is not a whole
 * function, the text that ends it). A new catalog picker is added here. */
export const CATALOG_PICKERS: readonly { file: string; fn: string; end?: string }[] = [
  // a room's 앱 추가
  { file: 'components/rooms/apps/AppsDialog.tsx', fn: 'function Picker(' },
  // Admin › Connectors' Add (the list of apps before a form)
  { file: 'components/integrations/IntegrationDialog.tsx', fn: 'if (picking) {', end: '// the sign-in note' },
  // Discover in Settings › Connectors and Admin › Connectors
  { file: 'components/integrations/ConnectorsView.tsx', fn: 'export function DiscoverGrid(' },
  // Admin › Plugins' Discover
  { file: 'pages/admin/Plugins.tsx', fn: 'function DiscoverGrid(' },
  // Admin › Connectors › a team CLI tool: which tool
  { file: 'components/integrations/TeamCliAdmin.tsx', fn: '<section aria-label={t(\'teamCli.pick\')}>', end: '</section>' },
]
/** The pages that show a Discover section: the section (from its test id to its end) draws the grid and maps no rows
 * or cards of its own (DiscoverCard, PluginCard, ConnectionRow, ListRow, a `.map(` of any kind) */
const DISCOVER_PAGES: readonly { file: string; section: string }[] = [
  { file: 'pages/Connectors.tsx', section: 'data-testid="connector-discover"' },
  { file: 'pages/admin/Integrations.tsx', section: 'data-testid="connector-discover"' },
  { file: 'pages/admin/Plugins.tsx', section: 'data-testid="plugins-discover"' },
]

const src = (f: string) => readFileSync(join(import.meta.dir, '../../src', f), 'utf8')
const part = (s: string, from: string, end = '\n}\n') => {
  const a = s.indexOf(from)
  expect(a).toBeGreaterThan(-1)
  const b = s.indexOf(end, a)
  return s.slice(a, b < 0 ? undefined : b)
}

test('every catalog picker\'s code draws the shared CatalogPicker: no rows, headings or "show more" of its own', () => {
  for (const { file, fn, end } of CATALOG_PICKERS) {
    const body = part(src(file), fn, end)
    expect({ file, uses: body.includes('<CatalogPicker') }).toEqual({ file, uses: true })
    // the tall list it replaced: rows with a second and third line, a heading per group, a "더 보기" fold
    for (const gone of ['<ListRow', '<ConnectionRow', 'GroupHeading', 'showMore', 'needsOf(', '<h3']) expect({ file, gone, found: body.includes(gone) }).toEqual({ file, gone, found: false })
  }
})

test('Discover\'s pages draw the shared grid, with no list or cards of their own', () => {
  for (const { file, section } of DISCOVER_PAGES) {
    const body = part(src(file), section, '</section>')
    expect({ file, grid: body.includes('<DiscoverGrid') }).toEqual({ file, grid: true })
    for (const own of ['.map(', '<DiscoverCard', '<PluginCard', '<ConnectionRow', '<ListRow', 'data-testid="connector-list"']) expect({ file, own, found: body.includes(own) }).toEqual({ file, own, found: false })
  }
})

test('every catalog search says the same words: catalog.search ("Search services", en.ts), no "Search apps" of its own (QA 0.50.0 walk)', () => {
  for (const file of ['components/integrations/IntegrationDialog.tsx', 'components/rooms/apps/AppsDialog.tsx', 'components/integrations/ConnectorsView.tsx', 'pages/Connectors.tsx']) {
    const s = src(file)
    expect({ file, label: s.includes("t('catalog.search')") }).toEqual({ file, label: true })
    for (const old of ['integrations.search', 'integrations.pick.search', 'roomApps.search']) expect({ file, old, found: s.includes(`'${old}'`) }).toEqual({ file, old, found: false })
  }
})

test('a tile\'s control is icon-size, never words: Discover\'s Set up is a gear with its words as label (QA 0.50.0 walk)', () => {
  const body = part(src('components/integrations/ConnectorsView.tsx'), 'export function DiscoverGrid(')
  const setUp = body.slice(body.indexOf('data-testid="connector-set-up"') - 400, body.indexOf('data-testid="connector-set-up"') + 80)
  expect(setUp).toContain("aria-label={t('connectors.setUp')}")
  expect(setUp).toContain('size-8')
  expect(setUp).not.toContain(">{t('connectors.setUp')}<")
})

test('a choice inside a form (selected): a radio group, each tile a radio with aria-checked, the arrows move the choice', async () => {
  let chosen = 'b'
  const picked: string[] = []
  const a = await mount(<CatalogPicker items={[item('a'), item('b'), item('c')]} selected={chosen} searchLabel="Tool" onPick={(id) => { picked.push(id); chosen = id }} />)
  const grid = a.get('catalog-grid')
  expect(grid.getAttribute('role')).toBe('radiogroup')
  expect(grid.getAttribute('aria-label')).toBe('Tool')
  const tiles = all('catalog-tile')
  expect(tiles.map((e) => [e.getAttribute('role'), e.getAttribute('aria-checked'), e.getAttribute('tabindex')])).toEqual([['radio', 'false', '-1'], ['radio', 'true', '0'], ['radio', 'false', '-1']])
  await a.click(all('catalog-tile')[2] as unknown as FakeElement)
  expect(picked).toEqual(['c'])
  await a.unmount()
})

const locale = useLocaleStore.getState().locale
const session = useSession.getState().status
const realFetch = globalThis.fetch
const ROOM = '01900000-0000-7000-8000-0000000000c1'
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input).split('?')[0]!
    if (path === `/api/rooms/${ROOM}/apps`) return new Response(JSON.stringify({ items: [], available: true, max: 10, mail: { available: true } }), { status: 200, headers: { 'content-type': 'application/json' } })
    return new Response(JSON.stringify({ error: { code: 'not_found', message: path } }), { status: 404, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  useLocaleStore.setState({ locale })
  useSession.setState({ status: session })
  useRoomApps.setState({ lists: {}, dialog: null })
  removeDom()
})

/** every element with this selector in the page (a dialog is in <body>, outside the mounted root) */
const q = (sel: string) => (globalThis.document as unknown as { querySelectorAll: (s: string) => FakeElement[] }).querySelectorAll(sel)
const inside = (el: FakeElement, sel: string) => { for (let n: FakeElement | null = el; n; n = n.parentElement) if (n.getAttribute(sel) !== null) return true; return false }


const item = (id: string, category?: string, more: Partial<CatalogItem> = {}): CatalogItem => ({ id, name: `Name ${id}`, icon: <span />, line: `Line ${id}`, category, ...more })
const all = (id: string) => (globalThis.document as unknown as { querySelectorAll: (s: string) => { getAttribute: (n: string) => string | null; textContent: string | null }[] }).querySelectorAll(`[data-testid="${id}"]`)
const ids = () => all('catalog-tile').map((e) => e.getAttribute('data-id'))

test('a few items: no search, no chips for one category; tiles in order, one line each', async () => {
  const picked: string[] = []
  const a = await mount(<CatalogPicker items={[item('a', 'x'), item('b', 'x')]} categories={[{ id: 'x', label: 'X' }]} searchLabel="Search" onPick={(id) => picked.push(id)} />)
  expect(a.find('catalog-search')).toBeFalsy()
  expect(a.find('catalog-chips')).toBeFalsy()
  expect(ids()).toEqual(['a', 'b'])
  expect(all('catalog-tile')[0]!.textContent).toBe('Name aLine a')
  await a.click('catalog-tile')
  expect(picked).toEqual(['a'])
  await a.unmount()
})

test('a long name reads whole: the name may take two lines (never cut to one) and pushes its line out of the tile\'s two-line box', async () => {
  const a = await mount(<CatalogPicker items={[item('a'), item('w', undefined, { lineWrap: true, lineTestId: 'reason' })]} searchLabel="Search" onPick={() => {}} />)
  const tile = all('catalog-tile')[0] as unknown as FakeElement
  const box = tile.querySelectorAll('span').find((e) => e.className.includes('max-h-10'))!
  expect(box.className).toContain('overflow-hidden')
  const name = box.querySelectorAll('span')[0]!
  expect(name.textContent).toBe('Name a')
  expect(name.className).toContain('line-clamp-2')
  expect(name.className).not.toContain('truncate')
  // a reason: name and reason share three lines, the reason never cut to one when the name is short
  expect(a.get('reason').textContent).toBe('Line w')
  await a.unmount()
})

test('categories are chips (All first); a fold is a chip at the end and not under All; pinned items close every view', async () => {
  const items = [item('f1', 'forms'), item('p1', 'pay'), item('f2', 'forms'), item('r1', 'more'), item('other', undefined, { pinned: true })]
  const cats = [{ id: 'forms', label: 'Forms' }, { id: 'pay', label: 'Pay' }, { id: 'empty', label: 'Empty' }, { id: 'more', label: 'More', inAll: false }]
  const a = await mount(<CatalogPicker items={items} categories={cats} searchLabel="Search" onPick={() => {}} />)
  // a category with nothing in it has no chip
  expect(all('catalog-chip').map((e) => e.textContent)).toEqual(['All', 'Forms', 'Pay', 'More'])
  expect(ids()).toEqual(['f1', 'p1', 'f2', 'other'])
  const chip = (id: string) => (globalThis.document as unknown as { querySelector: (s: string) => FakeElement }).querySelector(`[data-chip="${id}"]`)
  await a.click(chip('forms'))
  expect(ids()).toEqual(['f1', 'f2', 'other'])
  expect(chip('forms').getAttribute('aria-pressed')).toBe('true')
  await a.click(chip('more'))
  expect(ids()).toEqual(['r1', 'other'])
  await a.unmount()
})

test(`more than ${SEARCH_FROM} items: a search field that looks in every category, the fold too, by name, line or keyword`, async () => {
  const items = [...Array.from({ length: SEARCH_FROM }, (_, i) => item(`s${i}`, 'x')), item('toss', 'more', { name: 'Toss Payments', keywords: ['토스'] }), item('other', undefined, { pinned: true })]
  const memory = { cat: 'x', scroll: 0 }
  const a = await mount(<CatalogPicker items={items} categories={[{ id: 'x', label: 'X' }, { id: 'more', label: 'More', inAll: false }]} searchLabel="Search services" memory={memory} onPick={() => {}} />)
  // it opens on the chip it was left on
  expect(ids()).toEqual([...Array.from({ length: SEARCH_FROM }, (_, i) => `s${i}`), 'other'])
  expect(a.find('catalog-search')).toBeTruthy()
  // the catch-all stays at the end of a search: the way out when nothing matches
  await a.type('catalog-search', '토스')
  expect(ids()).toEqual(['toss', 'other'])
  expect(a.find('catalog-none')).toBeFalsy()
  await a.type('catalog-search', 'payments')
  expect(ids()).toEqual(['toss', 'other'])
  await a.type('catalog-search', 'zzz')
  expect(ids()).toEqual(['other'])
  expect(a.get('catalog-none').textContent).toContain('zzz')
  await a.unmount()
})

test('앱 추가, rendered: the dialog\'s picker is the shared CatalogPicker, and every service is one of its tiles', async () => {
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'mia', name: 'Mia', role: 'owner' }, groups: [], team: { name: 'Acme', defaultLocale: 'en', projectCreators: 'members' }, server: { version: '0', dev: false } } } } as never)
  const m = await mount(<MemoryRouter><AppsDialog roomId={ROOM} start={{ view: 'pick' }} /></MemoryRouter>)
  await m.until(() => q('[data-testid="apps-picker"]').length > 0, 'the picker', 3000)
  // the picker on screen is CatalogPicker's root (its marker), not another list
  expect(q('[data-testid="apps-picker"]').map((e) => e.getAttribute('data-catalog-picker'))).toEqual([''])
  // a catalog dialog: wide enough for four columns on a computer, never the old 560 px column (owner 12-12; ui.tsx
  // MODAL_SIZES, web/test/unit/wide-dialogs.test.tsx)
  expect(q('[role="dialog"]').map((e) => e.getAttribute('data-size'))).toEqual(['catalog'])
  const services = [...PICKER_GROUPS.flatMap((g) => g.items), 'email', 'other']
  const tiles = services.map((id) => q(`[data-testid="apps-pick-${id}"]`)[0]!)
  expect(tiles.filter(Boolean).length).toBe(services.length)
  // every service a tile of the grid, none a row of a list of its own
  for (const tile of tiles) expect({ id: tile.getAttribute('data-testid'), inGrid: inside(tile, 'data-catalog-picker'), tag: tile.nodeName }).toEqual({ id: tile.getAttribute('data-testid'), inGrid: true, tag: 'BUTTON' })
  expect(q('[data-testid="apps-picker-grid"]')[0]!.querySelectorAll('li').length).toBe(tiles.length)
  await m.unmount()
})
