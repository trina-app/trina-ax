// The floating right-hand panel (components/floatPanel.ts, docs/decisions/20261211-right-panel-floating.md): it takes
// the keyboard only when opened from a control, never from a text box the person is typing in (an artifact the AI
// writes opens by itself); the frame floats from md up and keeps the phone's sheet.
import { expect, test } from 'bun:test'
import { FLOAT_PANEL, FLOAT_PANEL_CLIP, PANEL_HEAD, mayTakeFocus } from '../../src/components/floatPanel'

const el = (tag: string, props: Record<string, unknown> = {}) => ({ tagName: tag.toUpperCase(), isContentEditable: false, ...props }) as unknown as Element

test('a control (a button, a link) hands focus to the panel; a text box, the page or nothing keeps it', () => {
  expect(mayTakeFocus(el('button'))).toBe(true)
  expect(mayTakeFocus(el('a'))).toBe(true)
  expect(mayTakeFocus(el('input', { type: 'checkbox' }))).toBe(true)
  expect(mayTakeFocus(el('textarea'))).toBe(false)
  expect(mayTakeFocus(el('input', { type: 'text' }))).toBe(false)
  expect(mayTakeFocus(el('select'))).toBe(false)
  expect(mayTakeFocus(null)).toBe(false)
})

test('the frame floats only from md up: inset, 20px corners, the popup shadow, a slide-in; the header is 48px', () => {
  for (const c of ['md:my-3', 'md:mr-3', 'md:ml-2', 'md:rounded-[20px]', 'md:shadow-pop', 'animate-panel-in']) expect(FLOAT_PANEL.split(' ')).toContain(c)
  expect(FLOAT_PANEL.split(' ').filter((c) => !c.startsWith('md:') && c !== 'animate-panel-in')).toEqual([])
  expect(FLOAT_PANEL_CLIP).toContain('md:overflow-hidden')
  expect(PANEL_HEAD).toContain('h-12')
  expect(PANEL_HEAD).toContain('border-line-soft')
})
