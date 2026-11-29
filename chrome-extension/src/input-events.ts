// What the page sees when the AI clicks, types and scrolls. A person's mouse arrives over the page before the button goes
// down, a key goes down and up for every letter, and a wheel turns in ticks; a bare Input.dispatchMouseEvent at the spot
// followed at once by a press, a single Input.insertText and one 300 px wheel jump are what scripted browsers do, and
// bot checks read them. These helpers send the sequence a real device would (tests/unit/chrome-ext-input.test.ts). They
// are pure: the caller gives the command sender, a sleep and a random source.
export type Send = (method: string, params: Record<string, unknown>) => Promise<unknown>
export type Sleep = (ms: number) => Promise<void>
export type Rand = () => number

const between = (r: Rand, lo: number, hi: number) => lo + (hi - lo) * r()

// ---------------------------------------------------------------- mouse

export interface Point { x: number; y: number }

/** Points from `from` to `to` along a gentle arc: more points for a longer way, none past the target. */
export function mousePath(from: Point, to: Point, r: Rand): Point[] {
  const dx = to.x - from.x, dy = to.y - from.y
  const dist = Math.hypot(dx, dy)
  const n = Math.max(2, Math.min(7, Math.round(dist / 110)))
  const bend = between(r, -0.08, 0.08) * dist
  const nx = dist ? -dy / dist : 0, ny = dist ? dx / dist : 0
  const out: Point[] = []
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const e = t * t * (3 - 2 * t) // ease in and out
    const arc = Math.sin(Math.PI * t) * bend
    out.push(i === n ? { x: to.x, y: to.y } : { x: Math.round((from.x + dx * e + nx * arc) * 10) / 10, y: Math.round((from.y + dy * e + ny * arc) * 10) / 10 })
  }
  return out
}

/** Where the pointer was last on this tab (unknown: somewhere up and left of the target, as if it came from the page's corner). */
export function startPoint(last: Point | undefined, to: Point, r: Rand): Point {
  if (last) return last
  return { x: Math.max(1, Math.round(to.x - between(r, 60, 260))), y: Math.max(1, Math.round(to.y - between(r, 30, 140))) }
}

/** Move the pointer to `to` (visible hover, several moves) and say where it ended. */
export async function movePointer(send: Send, sleep: Sleep, r: Rand, last: Point | undefined, to: Point, modifiers = 0, buttons = 0): Promise<Point> {
  for (const p of mousePath(startPoint(last, to, r), to, r)) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, modifiers, buttons })
    await sleep(between(r, 6, 18))
  }
  return to
}

/** A click: the pointer arrives, rests a moment, the button is held for a human's 40-110 ms, then let go. */
export async function clickAt(send: Send, sleep: Sleep, r: Rand, last: Point | undefined, to: Point, button: 'left' | 'right', clickCount: number, modifiers: number): Promise<Point> {
  await movePointer(send, sleep, r, last, to, modifiers)
  await sleep(between(r, 25, 80))
  const down = button === 'left' ? 1 : 2
  for (let i = 1; i <= clickCount; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: to.x, y: to.y, button, clickCount: i, modifiers, buttons: down })
    await sleep(between(r, 40, 110))
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button, clickCount: i, modifiers })
    if (i < clickCount) await sleep(between(r, 40, 90))
  }
  return to
}

/** A wheel turn in ticks of at most 100 px a few ms apart (a mouse wheel's notch), not one jump. */
export async function wheel(send: Send, sleep: Sleep, r: Rand, at: Point, deltaX: number, deltaY: number): Promise<void> {
  const ticks = Math.max(1, Math.min(40, Math.ceil(Math.max(Math.abs(deltaX), Math.abs(deltaY)) / 100)))
  for (let i = 0; i < ticks; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: deltaX / ticks, deltaY: deltaY / ticks })
    if (i < ticks - 1) await sleep(between(r, 8, 30))
  }
}

// ---------------------------------------------------------------- keyboard (US layout)

export interface Stroke { key: string; code: string; keyCode: number; text: string; shift: boolean }

const PUNCT: Record<string, { code: string; keyCode: number; shifted?: string }> = {
  '`': { code: 'Backquote', keyCode: 192, shifted: '~' }, '-': { code: 'Minus', keyCode: 189, shifted: '_' }, '=': { code: 'Equal', keyCode: 187, shifted: '+' },
  '[': { code: 'BracketLeft', keyCode: 219, shifted: '{' }, ']': { code: 'BracketRight', keyCode: 221, shifted: '}' }, '\\': { code: 'Backslash', keyCode: 220, shifted: '|' },
  ';': { code: 'Semicolon', keyCode: 186, shifted: ':' }, "'": { code: 'Quote', keyCode: 222, shifted: '"' }, ',': { code: 'Comma', keyCode: 188, shifted: '<' },
  '.': { code: 'Period', keyCode: 190, shifted: '>' }, '/': { code: 'Slash', keyCode: 191, shifted: '?' },
}
const DIGIT_SHIFT = ')!@#$%^&*('

/** The key a US keyboard presses for this character, or null (another script, an emoji: those arrive as text, as an input method sends them). */
export function strokeFor(ch: string): Stroke | null {
  if (ch.length !== 1) return null
  if (/[a-z]/.test(ch)) return { key: ch, code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch, shift: false }
  if (/[A-Z]/.test(ch)) return { key: ch, code: `Key${ch}`, keyCode: ch.charCodeAt(0), text: ch, shift: true }
  if (/[0-9]/.test(ch)) return { key: ch, code: `Digit${ch}`, keyCode: ch.charCodeAt(0), text: ch, shift: false }
  if (ch === ' ') return { key: ' ', code: 'Space', keyCode: 32, text: ' ', shift: false }
  const digit = DIGIT_SHIFT.indexOf(ch)
  if (digit >= 0) return { key: ch, code: `Digit${digit}`, keyCode: 48 + digit, text: ch, shift: true }
  const p = PUNCT[ch]
  if (p) return { key: ch, code: p.code, keyCode: p.keyCode, text: ch, shift: false }
  for (const [base, q] of Object.entries(PUNCT)) if (q.shifted === ch) return { key: ch, code: q.code, keyCode: q.keyCode, text: ch, shift: true }
  return null
}

/** Past this many characters the rest goes in as text (typing 400 characters key by key takes a person a minute). */
export const KEYED_MAX = 80

export type TypingStep = { kind: 'key'; stroke: Stroke } | { kind: 'text'; text: string }

export function typingPlan(text: string, keyedMax = KEYED_MAX): TypingStep[] {
  const out: TypingStep[] = []
  let keyed = 0
  for (const ch of Array.from(text)) {
    const s = keyed < keyedMax ? strokeFor(ch) : null
    if (s) {
      out.push({ kind: 'key', stroke: s })
      keyed++
      continue
    }
    const last = out[out.length - 1]
    if (last?.kind === 'text') last.text += ch
    else out.push({ kind: 'text', text: ch })
  }
  return out
}

/** Type the text: a key down and up for each character with a person's pause between them. */
export async function typeText(send: Send, sleep: Sleep, r: Rand, text: string): Promise<void> {
  for (const step of typingPlan(text)) {
    if (step.kind === 'text') {
      await send('Input.insertText', { text: step.text })
      await sleep(between(r, 20, 60))
      continue
    }
    const s = step.stroke
    const mod = s.shift ? 8 : 0
    if (s.shift) await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, modifiers: 8 })
    const base = { key: s.key, code: s.code, windowsVirtualKeyCode: s.keyCode, nativeVirtualKeyCode: s.keyCode, modifiers: mod }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: s.text, unmodifiedText: s.shift ? s.text.toLowerCase() : s.text })
    await sleep(between(r, 8, 25))
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    if (s.shift) await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, modifiers: 0 })
    await sleep(between(r, 10, 35))
  }
}
