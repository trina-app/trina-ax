// How a room's page lays out a thread and the ✦ side chat together (lib/roomColumns.ts;
// docs/decisions/20261117-thread-plus-trina.md): by the width of the page's own row.
import { expect, test } from 'bun:test'
import { clampPanel, SIDE_PANEL, SIDE_PANEL_BESIDE_THREAD, THREAD_PANEL } from '../../src/lib/panelWidth'
import { PAIR_MIN, PANEL_MIN, ROOM_MIN, roomColumns, roomSqueezed, SQUEEZE_HYSTERESIS, THREE_MIN, yieldingRow } from '../../src/lib/roomColumns'

test('the minimums are the single panel\'s: the room 420, a panel 320', () => {
  expect([ROOM_MIN, PANEL_MIN]).toEqual([THREAD_PANEL.otherMin, THREAD_PANEL.min])
  expect([THREE_MIN, PAIR_MIN]).toEqual([1060, 640])
})

test('three columns from 1060, the two over the room from 640, one at a time below', () => {
  // 1440 and 1280 with the list folded, a 1512 window with the list
  for (const row of [1368, 1208, 1152, 1060]) expect(roomColumns(row)).toBe('three')
  // 1024, the desktop app's smallest window, a 768 window
  for (const row of [1059, 952, 828, 696, 640]) expect(roomColumns(row)).toBe('pair')
  // a phone, a small window with a file preview beside the page
  for (const row of [639, 508, 390, 1]) expect(roomColumns(row)).toBe('one')
})

test('not measured (a test without layout): as a wide row', () => {
  expect(roomColumns(null)).toBe('three')
  expect(roomColumns(0)).toBe('three')
})

test('one panel alone: a sheet over the room when the row leaves the room under 420 beside it (QA TC-r2b-06)', () => {
  // 1440 with the list and a 660 px file preview beside the page: 1440 - 72 - 288 - 660 = 420 (the room was one character)
  for (const row of [420, 600, 739]) expect(roomSqueezed(row)).toBe(true)
  // 740 holds the room's 420 and a 320 panel; wider rows keep the column beside the room
  for (const row of [740, 1080, 1368]) expect(roomSqueezed(row)).toBe(false)
  expect(roomSqueezed(null)).toBe(false)
  expect(roomSqueezed(0)).toBe(false)
})

test('a sheet stays one until the row is a few px past the line: a wobbling width does not flip it', () => {
  expect(SQUEEZE_HYSTERESIS).toBe(8)
  for (const row of [740, 744, 747, 747.4]) expect(roomSqueezed(row, true)).toBe(true)
  for (const row of [748, 760]) expect(roomSqueezed(row, true)).toBe(false)
  // fractional widths (Windows at 125 % or 150 %) round as the screen draws them
  expect(roomSqueezed(739.6, false)).toBe(false)
  expect(roomSqueezed(739.4, false)).toBe(true)
  // a drag back and forth around the line: one change each way, never a flip per pixel
  let was = false
  const seen: boolean[] = []
  for (const row of [752, 745, 741, 739, 741, 745, 747, 744, 739, 735, 742, 749, 746, 741, 740]) seen.push((was = roomSqueezed(row, was)))
  const flips = seen.filter((v, i) => i > 0 && v !== seen[i - 1]).length
  expect(flips).toBe(2)
  expect(seen.at(-1)).toBe(false)
})

/** The file preview beside a room with its thread open, as components/PanelDivider.tsx fits it, and the page left: the
 * area right of the list holds the page and the preview (`avail`), the preview at its default 42 % up to 640 px. */
function laidOut(avail: number, squeezedBefore: boolean) {
  // the preview's limits do not depend on the answer: beside a thread it always leaves the page 760 where it can (the
  // room's 420, the thread's 320 and its 20 px gutter)
  const panel = clampPanel(Math.min(avail * 0.42, 640), avail, SIDE_PANEL_BESIDE_THREAD)
  const page = avail - panel
  return { page, panel, squeezed: roomSqueezed(yieldingRow(page, panel), squeezedBefore) }
}

test('a thread beside a file preview: the page alone sits on the line, the row it decides by does not', () => {
  // a window where its 42 % would take more: the preview narrows itself until the page keeps exactly 760, 20 px past
  // the line (the thread's gutter: a row that tight keeps the thread beside the room and the room gives the gutter up)
  for (const avail of [1080, 1200, 1310]) expect(laidOut(avail, false).page).toBe(760)
  expect(laidOut(1070, false).page).toBe(750)
  // so the page alone would be read as 760 or, for a frame while the window shrinks, 757: either answer. The row it
  // decides by is the page plus what the preview gives up over its own 320: the window's, whatever the frame
  expect(yieldingRow(740, 600)).toBe(1020)
  expect(yieldingRow(737, 603)).toBe(1020)
  expect(yieldingRow(740, null)).toBe(740)
  expect(yieldingRow(null, 600)).toBe(null)
  expect(yieldingRow(700, SIDE_PANEL.min - 10)).toBe(700)
  // the same answer whichever it was before, away from the line, for every window
  for (let avail = 900; avail <= 1500; avail += 1) {
    const a = laidOut(avail, false), b = laidOut(avail, true)
    if (avail < 1060 || avail >= 1068) expect(a.squeezed).toBe(b.squeezed)
    expect(a.squeezed).toBe(avail < 1060)
  }
})
