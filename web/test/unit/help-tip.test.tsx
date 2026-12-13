// The (?) beside a control (components/HelpTip.tsx): its words are its description for screen readers at all times;
// keyboard focus shows them in the shared tooltip; a press (a tap on a phone, where no tooltip shows) opens them in a
// bubble, and a press elsewhere or Esc closes it.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { HelpTip } from '../../src/components/HelpTip'
import { FakeEvent, installDom, mount, removeDom } from './dom-host'

const media = (fine: boolean) => {
  ;(window as unknown as { matchMedia: (q: string) => { matches: boolean } }).matchMedia = (q: string) => ({ matches: fine && q.includes('fine'), addEventListener() {}, removeEventListener() {} } as never)
}
beforeAll(() => installDom())
afterEach(() => media(false))
afterAll(() => removeDom())

const fire = (el: unknown, type: string, o: Record<string, unknown> = {}) => (el as { dispatchEvent: (e: unknown) => void }).dispatchEvent(Object.assign(new FakeEvent(type, { bubbles: true, cancelable: true }), o))
const TEXT = 'Get a key at console.anthropic.com.'

test('named by its label, described by its words without opening anything', async () => {
  const m = await mount(<HelpTip label="Where to get an API key" text={TEXT} testId="h" />)
  try {
    const b = m.get('h')
    expect(b.getAttribute('aria-label')).toBe('Where to get an API key')
    const id = b.getAttribute('aria-describedby')!
    expect(document.body.querySelector(`[id="${id}"]`)?.textContent).toBe(TEXT)
    expect(b.getAttribute('aria-expanded')).toBe('false')
  } finally { await m.unmount() }
})

test('a tap opens the words in a bubble (no tooltip on touch); a press elsewhere and Esc close it', async () => {
  media(false)
  const m = await mount(<div><HelpTip label="Help" text={TEXT} testId="h" /><button data-testid="other">x</button></div>)
  try {
    const b = m.get('h')
    fire(b, 'pointerdown', { pointerType: 'touch' })
    fire(b, 'click')
    await m.settle(10)
    expect(document.body.querySelector('[data-testid="h-text"]')?.textContent).toBe(TEXT)
    expect(b.getAttribute('aria-expanded')).toBe('true')
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
    fire(m.get('other'), 'pointerdown', { pointerType: 'touch' })
    await m.settle(10)
    expect(document.body.querySelector('[data-testid="h-text"]')).toBeNull()
    fire(b, 'click')
    await m.settle(10)
    expect(document.body.querySelector('[data-testid="h-text"]')).not.toBeNull()
    fire(b, 'keydown', { key: 'Escape' })
    await m.settle(10)
    expect(document.body.querySelector('[data-testid="h-text"]')).toBeNull()
  } finally { await m.unmount() }
})

test('keyboard focus shows the words in the shared tooltip', async () => {
  media(true)
  const m = await mount(<HelpTip label="Help" text={TEXT} testId="h" />)
  try {
    const b = m.get('h')
    const own = b.getAttribute('aria-describedby')
    fire(b, 'focusin')
    await m.settle(10)
    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe(TEXT)
    // described once: by its own hidden copy, not by the tip as well
    expect(b.getAttribute('aria-describedby')).toBe(own)
  } finally { await m.unmount() }
})
