// What an action's result says about the page (chrome-extension/src/outline.ts, docs/decisions/20261129-browser-outline-delta.md):
// on the same document only what changed, a whole new page with the site chrome the session already got folded, the
// main content first when the outline is over the cap.
import { describe, expect, test } from 'bun:test'
import { DELTA_HEAD, FULL_HEAD, forgetRun, forgetTab, pageOutline, rememberRead, SAME_HEAD } from '../../chrome-extension/src/outline'

const nav = (base: number) => [
  '  - navigation "Main" [ref_' + base + ']',
  ...Array.from({ length: 8 }, (_, i) => `    - link "Menu ${i}" [ref_${base + 1 + i}] href="/m${i}"`),
  `    - searchbox "Search" [ref_${base + 9}]`,
]
const page = (base: number, results: string[], extra: string[] = []) => [
  `- generic [ref_${base}]`,
  ...nav(base + 1),
  `  - main [ref_${base + 20}]`,
  `    - heading "Results" [ref_${base + 21}] level=1`,
  `    - list [ref_${base + 22}]`,
  ...results.map((r, i) => `      - listitem [ref_${base + 30 + i}]\n        - link "${r}" [ref_${base + 60 + i}] href="/r/${i}"`),
  ...extra,
].join('\n')

let n = 0
const key = () => `run|turn-${++n}`

describe('outline after an action', () => {
  test('the first outline of a tab is whole; the same document again with a change: only the change, under its parents', () => {
    const k = key()
    const first = pageOutline(k, 1, { text: page(1, ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']), doc: 'd1' }, 16_000)
    expect(first).toContain(FULL_HEAD)
    expect(first).toContain('link "Menu 3"')
    // one result renamed, one added: the rest of the page is not said again
    const second = pageOutline(k, 1, { text: page(1, ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon (sold out)']), doc: 'd1' }, 16_000)
    expect(second).toContain(DELTA_HEAD)
    expect(second).toContain('link "Epsilon (sold out)" [ref_65]')
    expect(second).toContain('- list [ref_23]')
    expect(second).toContain('- main [ref_21]')
    expect(second).not.toContain('Menu 3')
    expect(second).not.toContain('"Alpha"')
    expect(second).not.toContain('- generic [ref_1]')
    // main, list, the list item and its link
    expect(second.trim().split('\n').length).toBe(1 + 4)
  })

  test('nothing changed: one line; the focused element is named', () => {
    const k = key()
    const t = page(1, ['A', 'B', 'C'])
    pageOutline(k, 1, { text: t, doc: 'd1' }, 16_000)
    expect(pageOutline(k, 1, { text: t, doc: 'd1' }, 16_000).trim()).toBe(SAME_HEAD)
    const typed = t.replace('searchbox "Search" [ref_11]', 'searchbox "Search" [ref_11] value="pizza" focused')
    const r = pageOutline(k, 1, { text: typed, doc: 'd1' }, 16_000)
    expect(r).toContain(DELTA_HEAD)
    expect(r).toContain('searchbox "Search" [ref_11] value="pizza" focused')
    expect(pageOutline(k, 1, { text: typed, doc: 'd1' }, 16_000)).toContain('Focused: - searchbox "Search" [ref_11] value="pizza" focused')
  })

  test('what went away is counted, with its top lines', () => {
    const k = key()
    const dialog = ['  - dialog "Cookie settings" [ref_90]', '    - button "Accept all" [ref_91]', '    - button "Reject" [ref_92]']
    pageOutline(k, 1, { text: page(1, ['A', 'B', 'C', 'D', 'E', 'F']), doc: 'd1' }, 16_000)
    // the dialog arrives: it is in the change list
    expect(pageOutline(k, 1, { text: page(1, ['A', 'B', 'C', 'D', 'E', 'F'], dialog), doc: 'd1' }, 16_000)).toContain('button "Accept all" [ref_91]')
    const closed = pageOutline(k, 1, { text: page(1, ['A', 'B', 'C', 'D', 'E', 'F']), doc: 'd1' }, 16_000)
    expect(closed).toContain('Gone since the last outline: 3 elements, among them - dialog "Cookie settings" [ref_90].')
    expect(closed).not.toContain('Accept all')
  })

  test('another document, more than half changed, or another session: the whole outline', () => {
    const k = key()
    pageOutline(k, 1, { text: page(1, ['A', 'B']), doc: 'd1' }, 16_000)
    // a new document (refs start again): whole
    expect(pageOutline(k, 1, { text: page(1, ['A', 'B', 'C']), doc: 'd2' }, 16_000)).toContain(FULL_HEAD)
    // the same document, almost all of it new
    expect(pageOutline(k, 1, { text: page(200, ['X', 'Y', 'Z']), doc: 'd2' }, 16_000)).toContain(FULL_HEAD)
    // another tab or another session has no outline of it yet
    expect(pageOutline(k, 2, { text: page(1, ['A']), doc: 'd2' }, 16_000)).toContain(FULL_HEAD)
    expect(pageOutline(key(), 1, { text: page(1, ['A']), doc: 'd2' }, 16_000)).toContain(FULL_HEAD)
    // a tab closed: forgotten
    pageOutline(k, 3, { text: page(1, ['A']), doc: 'd3' }, 16_000)
    forgetTab(k, 3)
    expect(pageOutline(k, 3, { text: page(1, ['A']), doc: 'd3' }, 16_000)).toContain(FULL_HEAD)
  })

  test('a navigation block the session already got on an earlier page is one line with its ref; its search field stays', () => {
    const k = key()
    const first = pageOutline(k, 1, { text: page(1, ['A']), doc: 'd1' }, 16_000)
    expect(first).toContain('link "Menu 7"')
    // the next page of the site: the same menu with other refs
    const next = pageOutline(k, 1, { text: page(500, ['B']), doc: 'd2' }, 16_000)
    expect(next).toContain(FULL_HEAD)
    expect(next).toContain('- navigation "Main" [ref_501] (the same as on an earlier page: 9 lines left out; read_page with ref_id ref_501 lists them)')
    expect(next).toContain('    - searchbox "Search" [ref_510]')
    expect(next).not.toContain('Menu 7')
    expect(next).toContain('link "B" [ref_560]')
    // a menu that differs is shown
    const other = pageOutline(k, 1, { text: page(900, ['C']).replace('Menu 2', 'Deals'), doc: 'd3' }, 16_000)
    expect(other).toContain('link "Deals"')
    // another session never got it
    expect(pageOutline(key(), 1, { text: page(500, ['B']), doc: 'd2' }, 16_000)).toContain('Menu 7')
  })

  test('over the cap: dialogs and the main content first, what is left out marked where it was', () => {
    const k = key()
    const header = ['  - banner [ref_2]', ...Array.from({ length: 80 }, (_, i) => `    - link "Header link number ${i} with a long name" [ref_${3 + i}] href="/h${i}"`)]
    const main = ['  - main [ref_100]', ...Array.from({ length: 30 }, (_, i) => `    - paragraph "Main content line ${i}" [ref_${101 + i}]`)]
    const dialog = ['  - dialog "Choose your country" [ref_200]', '    - button "United States" [ref_201]']
    const t = ['- generic [ref_1]', ...header, ...main, ...dialog].join('\n')
    const r = pageOutline(k, 1, { text: t, doc: 'd1' }, 2500)
    expect(r).toContain('Main content line 29')
    expect(r).toContain('button "United States" [ref_201]')
    expect(r).toContain('- banner [ref_2]')
    expect(r).toMatch(/… \d+ lines left out here/)
    expect(r).toContain('the outline was cut at 2500 characters, dialogs and the main content first')
    expect(r.length).toBeLessThan(2500 + 400)
  })
})

describe('outline after an action: review cases', () => {
  test('a list sorted again (the same elements in another order) is a change, never "no change"', () => {
    const k = key()
    const t = page(1, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])
    pageOutline(k, 1, { text: t, doc: 'd1' }, 16_000)
    const lines = t.split('\n')
    const head = lines.slice(0, 14), items = lines.slice(14)
    const pairs: string[][] = []
    for (let i = 0; i < items.length; i += 2) pairs.push(items.slice(i, i + 2))
    // the last two results swapped: the AI hears it
    const swapped = [...head, ...pairs.slice(0, 6).flat(), ...pairs[7]!, ...pairs[6]!].join('\n')
    const r = pageOutline(k, 1, { text: swapped, doc: 'd1' }, 16_000)
    expect(r).toContain(DELTA_HEAD)
    expect(r).toContain('link "H"')
  })

  test('a notice put in above the content moves nothing else: only the notice is listed', () => {
    const k = key()
    const t = page(1, ['A', 'B', 'C', 'D', 'E', 'F'])
    pageOutline(k, 1, { text: t, doc: 'd1' }, 16_000)
    const withNotice = t.replace('  - main [ref_21]', '  - status "Filters applied" [ref_300]\n  - main [ref_21]')
    const r = pageOutline(k, 1, { text: withNotice, doc: 'd1' }, 16_000)
    expect(r).toContain('status "Filters applied" [ref_300]')
    expect(r).not.toContain('link "A"')
    expect(r.trim().split('\n').length).toBe(2)
  })

  test('a menu cut off by the cap is not folded later as one already shown', () => {
    const k = key()
    const big = ['- generic [ref_1]', '  - navigation "Big" [ref_2]', ...Array.from({ length: 300 }, (_, i) => `    - link "Menu entry ${i}" [ref_${3 + i}] href="/e${i}"`), '  - main [ref_400]', '    - paragraph "Body" [ref_401]'].join('\n')
    pageOutline(k, 1, { text: big, doc: 'd1' }, 4000)
    const again = pageOutline(k, 1, { text: big.replace(/ref_(\d+)/g, (_, n) => `ref_${Number(n) + 1000}`), doc: 'd2' }, 4000)
    expect(again).not.toContain('the same as on an earlier page')
  })

  test('"focused" inside a value is not the focus; a read cut at its limit counts nothing past it as gone', () => {
    const k = key()
    const t = page(1, ['A', 'B', 'C', 'D'])
    pageOutline(k, 1, { text: t, doc: 'd1' }, 16_000)
    const typed = t.replace('searchbox "Search" [ref_11]', 'searchbox "Search" [ref_11] value="stay focused now"')
    const r = pageOutline(k, 1, { text: typed, doc: 'd1' }, 16_000)
    expect(r).not.toContain('Focused:')
    const cut = typed.split('\n').slice(0, -2).join('\n')
    expect(pageOutline(k, 1, { text: cut, doc: 'd1', more: true }, 16_000)).not.toContain('Gone since')
  })

  test('read_page of the whole page is what the next change list compares with; a run that ended keeps nothing', () => {
    const k = 'run-x|t1'
    pageOutline(k, 1, { text: page(1, ['A', 'B', 'C', 'D']), doc: 'd1' }, 16_000)
    // the page changed, and the AI read it itself
    rememberRead(k, 1, { text: page(1, ['A', 'B', 'C', 'D2']), doc: 'd1' })
    expect(pageOutline(k, 1, { text: page(1, ['A', 'B', 'C', 'D2']), doc: 'd1' }, 16_000).trim()).toBe(SAME_HEAD)
    forgetRun('run-x')
    expect(pageOutline(k, 1, { text: page(1, ['A', 'B', 'C', 'D2']), doc: 'd1' }, 16_000)).toContain(FULL_HEAD)
  })

  test('after many change lists in a row the whole outline comes again', () => {
    const k = key()
    const t = page(1, ['A', 'B', 'C', 'D'])
    pageOutline(k, 1, { text: t, doc: 'd1' }, 16_000)
    const heads: string[] = []
    for (let i = 0; i < 16; i++) heads.push(pageOutline(k, 1, { text: t.replace('link "D"', `link "D${i}"`), doc: 'd1' }, 16_000).trim().split('\n')[0]!)
    expect(heads.slice(0, 15).every((h) => h === DELTA_HEAD)).toBe(true)
    expect(heads[15]).toBe(FULL_HEAD)
  })
})
