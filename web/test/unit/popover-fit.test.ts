// Where the composer's AI list and "retry with another model" open (lib/popoverFit.ts): on their side when they fit,
// else on the other side, else on the side with more room capped to it; never under the desktop app's title bar
// (Local Claude Code QA 12-08: the list's first model was cut off by the window's top).
import { expect, test } from 'bun:test'
import { POPOVER_EDGE, POPOVER_GAP, popoverFit } from '../../src/lib/popoverFit'

const at = (top: number, h = 32) => ({ top, bottom: top + h })

test('room above: above, its whole height', () => {
  expect(popoverFit(at(700), 300, { height: 900 })).toEqual({ side: 'above', maxHeight: 300 })
})

test('the box high on the page: below, its whole height (it used to open above and lose its top)', () => {
  expect(popoverFit(at(180), 300, { height: 900 })).toEqual({ side: 'below', maxHeight: 300 })
})

test('the title bar counts as taken: a list that fits only up to the window\'s very top goes below', () => {
  // 320 above the button, 300 + gap + edge fits without the bar, not with a 28px bar
  expect(popoverFit(at(320), 300, { height: 900 }).side).toBe('above')
  expect(popoverFit(at(320), 300, { height: 900, inset: 28 }).side).toBe('below')
})

test('no room either way: the side with more room, capped to it (it scrolls inside)', () => {
  const short = { height: 400 }
  const f = popoverFit(at(250), 380, short)
  expect(f.side).toBe('above')
  expect(f.maxHeight).toBe(250 - POPOVER_GAP - POPOVER_EDGE)
  const g = popoverFit(at(100), 380, short)
  expect(g.side).toBe('below')
  expect(g.maxHeight).toBe(400 - POPOVER_EDGE - 132 - POPOVER_GAP)
})

test('prefer below (the retry list): below when it fits, above near the window\'s bottom', () => {
  expect(popoverFit(at(200), 280, { height: 900 }, 'below').side).toBe('below')
  expect(popoverFit(at(800), 280, { height: 900 }, 'below').side).toBe('above')
})

test('never a negative height', () => {
  expect(popoverFit(at(-50), 300, { height: 20 }).maxHeight).toBeGreaterThanOrEqual(0)
})
