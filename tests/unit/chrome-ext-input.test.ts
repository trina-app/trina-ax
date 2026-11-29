/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// What a page sees when the AI acts in the person's Chrome: a pointer that arrives before it presses, a key down and up
// for each letter, a wheel in ticks (chrome-extension/src/input-events.ts). Bot checks read the bare alternatives.
import { describe, expect, test } from 'bun:test'
import { clickAt, mousePath, movePointer, strokeFor, typeText, typingPlan, wheel } from '../../chrome-extension/src/input-events'

type Call = { method: string; p: Record<string, any> }
const rig = () => {
  const calls: Call[] = []
  const waits: number[] = []
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  return { calls, waits, rand, send: async (method: string, p: Record<string, unknown>) => void calls.push({ method, p }), sleep: async (ms: number) => void waits.push(ms) }
}

describe('mouse', () => {
  test('a click moves over the page first, rests, holds the button, then lets go', async () => {
    const t = rig()
    await clickAt(t.send, t.sleep, t.rand, undefined, { x: 400, y: 300 }, 'left', 1, 0)
    const types = t.calls.map((c) => c.p.type)
    expect(types.filter((x) => x === 'mouseMoved').length).toBeGreaterThanOrEqual(2)
    expect(types.slice(-2)).toEqual(['mousePressed', 'mouseReleased'])
    expect(types.indexOf('mousePressed')).toBe(types.lastIndexOf('mouseMoved') + 1)
    const last = t.calls.find((c) => c.p.type === 'mousePressed')!
    expect([last.p.x, last.p.y]).toEqual([400, 300])
    // a pause before the press and a hold of a person's length between press and release
    expect(t.waits.some((w) => w >= 25)).toBe(true)
    expect(t.waits.filter((w) => w >= 40 && w <= 110).length).toBeGreaterThanOrEqual(1)
  })
  test('the path ends on the target and starts from where the pointer was', () => {
    const t = rig()
    const path = mousePath({ x: 10, y: 10 }, { x: 800, y: 500 }, t.rand)
    expect(path.length).toBeGreaterThan(3)
    expect(path[path.length - 1]).toEqual({ x: 800, y: 500 })
    expect(path[0]!.x).toBeLessThan(400)
    for (const p of path) expect(p.x).toBeLessThanOrEqual(800 + 100)
  })
  test('a double click presses twice with rising clickCount', async () => {
    const t = rig()
    await clickAt(t.send, t.sleep, t.rand, { x: 5, y: 5 }, { x: 50, y: 60 }, 'left', 2, 0)
    expect(t.calls.filter((c) => c.p.type === 'mousePressed').map((c) => c.p.clickCount)).toEqual([1, 2])
  })
  test('hover only moves', async () => {
    const t = rig()
    await movePointer(t.send, t.sleep, t.rand, { x: 0, y: 0 }, { x: 200, y: 100 })
    expect(new Set(t.calls.map((c) => c.p.type))).toEqual(new Set(['mouseMoved']))
  })
  test('a wheel turn comes in ticks of at most 100 px', async () => {
    const t = rig()
    await wheel(t.send, t.sleep, t.rand, { x: 1, y: 1 }, 0, 300)
    expect(t.calls.length).toBe(3)
    for (const c of t.calls) expect(Math.abs(c.p.deltaY)).toBeLessThanOrEqual(100)
    expect(t.calls.reduce((a, c) => a + c.p.deltaY, 0)).toBeCloseTo(300)
  })
})

describe('keyboard', () => {
  test('a US key for letters, digits, punctuation and shifted symbols', () => {
    expect(strokeFor('a')).toMatchObject({ code: 'KeyA', keyCode: 65, shift: false })
    expect(strokeFor('A')).toMatchObject({ code: 'KeyA', keyCode: 65, shift: true })
    expect(strokeFor('7')).toMatchObject({ code: 'Digit7', keyCode: 55, shift: false })
    expect(strokeFor('&')).toMatchObject({ code: 'Digit7', shift: true })
    expect(strokeFor('!')).toMatchObject({ code: 'Digit1', shift: true })
    expect(strokeFor(')')).toMatchObject({ code: 'Digit0', shift: true })
    expect(strokeFor('@')).toMatchObject({ code: 'Digit2', shift: true })
    expect(strokeFor('-')).toMatchObject({ code: 'Minus', shift: false })
    expect(strokeFor('?')).toMatchObject({ code: 'Slash', shift: true })
    expect(strokeFor(' ')).toMatchObject({ code: 'Space' })
  })
  test('no key for another script, an emoji or a newline: those arrive as text', () => {
    expect(strokeFor('안')).toBeNull()
    expect(strokeFor('é')).toBeNull()
    expect(strokeFor('\n')).toBeNull()
    expect(strokeFor('😀')).toBeNull()
  })
  test('typing sends keyDown and keyUp per character, shift around capitals', async () => {
    const t = rig()
    await typeText(t.send, t.sleep, t.rand, 'Hi 5')
    const seq = t.calls.map((c) => `${c.p.type}:${c.p.key}`)
    expect(seq).toEqual(['rawKeyDown:Shift', 'keyDown:H', 'keyUp:H', 'keyUp:Shift', 'keyDown:i', 'keyUp:i', 'keyDown: ', 'keyUp: ', 'keyDown:5', 'keyUp:5'])
    const h = t.calls.find((c) => c.p.key === 'H' && c.p.type === 'keyDown')!
    expect(h.p).toMatchObject({ text: 'H', unmodifiedText: 'h', modifiers: 8, code: 'KeyH' })
    expect(t.calls.some((c) => c.method === 'Input.insertText')).toBe(false)
    expect(t.waits.length).toBeGreaterThanOrEqual(8)
  })
  test('what has no key goes in as one text run, in order', () => {
    expect(typingPlan('ab안녕c')).toEqual([
      { kind: 'key', stroke: expect.objectContaining({ key: 'a' }) }, { kind: 'key', stroke: expect.objectContaining({ key: 'b' }) },
      { kind: 'text', text: '안녕' }, { kind: 'key', stroke: expect.objectContaining({ key: 'c' }) },
    ])
    expect(typingPlan('a\nb').map((s) => s.kind)).toEqual(['key', 'text', 'key'])
  })
  test('a long text is keyed for its first part only', () => {
    const plan = typingPlan('x'.repeat(300))
    expect(plan.filter((s) => s.kind === 'key').length).toBe(80)
    expect(plan[plan.length - 1]).toEqual({ kind: 'text', text: 'x'.repeat(220) })
  })
})
