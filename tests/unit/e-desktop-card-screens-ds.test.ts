// The desktop app's own card screens (welcome.html: the team list, ①, the create flow) follow the web app's design
// system (docs/DESIGN-SYSTEM.md; docs/AGENTS/plan/20261213-0222-desktop-create-team-ds.md). The owner's screenshot of
// "Name your team" had an empty error line holding a gap, a browser-blue checkbox, and the terms links touching the
// buttons. These read what the one stylesheet does for an element (the declarations of every rule whose selector
// reaches it, last one wins) rather than its exact selector text, so a rewritten rule passes as long as it still works.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '../..')
const css = readFileSync(join(root, 'desktop/src/ui/ui.css'), 'utf8')
const create = readFileSync(join(root, 'desktop/src/ui/create.ts'), 'utf8')

/** a selector list split at its top-level commas (not the ones inside :is() or :not()) */
function splitList(list: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of list) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.replace(/\s+/g, ' ').trim())
}
interface Rule { selectors: string[]; decls: Map<string, string>; media: string }
/** every rule in source order: its selectors (one per comma), its declarations and the @media it sits in ('' = none) */
const rules: Rule[] = (() => {
  const out: Rule[] = []
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let media = ''
  let depth = 0
  const re = /([^{}]*)([{}])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const head = m[1].trim()
    if (m[2] === '}') {
      depth--
      if (depth === 0) media = ''
      continue
    }
    if (head.startsWith('@')) {
      media = head
      depth++
      continue
    }
    const end = src.indexOf('}', re.lastIndex)
    const body = src.slice(re.lastIndex, end)
    re.lastIndex = end + 1
    const decls = new Map<string, string>()
    for (const d of body.split(';')) {
      const i = d.indexOf(':')
      if (i > 0) decls.set(d.slice(0, i).trim(), d.slice(i + 1).trim())
    }
    out.push({ selectors: splitList(head), decls, media })
  }
  return out
})()

/**
 * The value a property ends with for an element that a selector `reaches`: the last rule (outside @media unless one
 * is named) with such a selector. `reaches` sees one selector at a time, so it can ask "does this aim at a button in a
 * card's button row" without spelling the selector out.
 */
function value(reaches: (sel: string) => boolean, prop: string, media = ''): string | undefined {
  let v: string | undefined
  for (const r of rules) if (r.media.includes(media) && (media || !r.media) && r.selectors.some(reaches) && r.decls.has(prop)) v = r.decls.get(prop)
  return v
}
const px = (v: string | undefined) => Number(/^(\d+)px/.exec(v ?? '')?.[1] ?? NaN)
/** a selector whose last compound is `cls` (with any pseudo-classes) */
const endsWith = (cls: string) => (s: string) => new RegExp(`(^|[\\s>])${cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(:[^\\s>]+)?$`).test(s)
const plain = (s: string) => !s.includes(':hover') && !s.includes(':focus') && !s.includes(':disabled') && !s.includes(':empty')
/** a selector for the plain (secondary or primary) buttons of a card's button row */
const rowButton = (s: string) => s.startsWith('.card') && /\.actions/.test(s) && /> button/.test(s) && plain(s) && !s.includes('.primary')

describe('desktop card screens: the web app design system', () => {
  test('an empty error line takes no space; a full one has no reserved height', () => {
    expect(value((s) => endsWith('.error')(s) && s.includes(':empty'), 'display')).toBe('none')
    expect(value((s) => endsWith('.error')(s) && plain(s), 'min-height')).toBeUndefined()
  })

  test('button rows keep 8px between buttons and wrap; on a card they stand 16px+ from what is above them', () => {
    const row = (s: string) => endsWith('.actions')(s) && plain(s)
    expect(px(value(row, 'gap'))).toBe(8)
    expect(value(row, 'flex-wrap')).toBe('wrap')
    expect(px(value((s) => row(s) && s.startsWith('.card'), 'margin-top'))).toBeGreaterThanOrEqual(16)
    // the browser's site question (pane.ts, no card) keeps its small step
    expect(px(value((s) => s === '.actions', 'margin-top'))).toBeLessThan(16)
  })

  test("the card's buttons and fields are the web Button and inputCls: 36px, 44px on touch, 8px radius", () => {
    expect(px(value(rowButton, 'min-height'))).toBe(36)
    expect(px(value(rowButton, 'min-height', 'pointer: coarse'))).toBe(44)
    // the main button keeps its 600: its rule weighs at least as much as the plain row-button rule (and comes later)
    const primary = (sel: string) => sel.startsWith('.card') && /\.actions/.test(sel) && /> button\.primary/.test(sel) && plain(sel)
    expect(value(primary, 'font-weight')).toBe('600')
    const weight = (sel: string) => (sel.match(/[.:[]/g) ?? []).length
    const plainMax = Math.max(...rules.flatMap((r) => r.selectors.filter((x) => rowButton(x) && r.decls.has('font-weight')).map(weight)))
    const primaryMin = Math.min(...rules.flatMap((r) => r.selectors.filter((x) => primary(x) && r.decls.has('font-weight')).map(weight)))
    expect(primaryMin).toBeGreaterThan(plainMax)
    expect(px(value((s) => s === 'button', 'border-radius'))).toBe(8)
    // ghost and inline buttons keep their own look: the row-button rule leaves them out
    for (const r of rules) for (const s of r.selectors) if (rowButton(s)) expect(s).toMatch(/:not\(\.ghost\):not\(\.inline\)/)
    const field = (s: string) => /\.field input$/.test(s) && plain(s)
    expect(px(value(field, 'min-height'))).toBe(36)
    expect(px(value(field, 'border-radius'))).toBe(8)
    expect(px(value((s) => s === '.card', 'border-radius'))).toBe(16)
  })

  test('checkboxes and radios use the accent, and a focused field shows the accent edge', () => {
    expect(value((s) => s.includes("input[type='checkbox']"), 'accent-color')).toBe('var(--accent)')
    expect(value((s) => s.includes("input[type='radio']"), 'accent-color')).toBe('var(--accent)')
    expect(value((s) => /\.field input:focus-visible$/.test(s), 'border-color')).toBe('var(--accent)')
  })

  test('one rule per text field: no later rule undoes the shared field look', () => {
    for (const f of ['.field input', '.lc-field input']) {
      expect(px(value((s) => s.endsWith(f), 'min-height'))).toBe(36)
      expect(value((s) => s.endsWith(f), 'background')).toBe('var(--panel)')
    }
  })

  test('the name form is a gapped stack of groups; the agree box and its links come before the buttons', () => {
    expect(px(value(endsWith('.stack'), 'gap'))).toBeGreaterThanOrEqual(16)
    expect(value((s) => /\.stack > \*$/.test(s), 'margin-block')).toBe('0')
    const form = create.slice(create.indexOf('function nameTeam('), create.indexOf('function starting('))
    expect(form).toMatch(/class: 'stack'/)
    const at = (re: RegExp) => form.search(re)
    const order = [at(/'data-group': 'name'/), at(/'data-group': 'plan'/), at(/'data-group': 'consent'/), at(/class: 'actions'/)]
    expect(order.every((i) => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // the terms links sit inside the consent group, so the stack's step keeps them off the buttons
    expect(form.slice(order[2], order[3])).toMatch(/class: 'legal'/)
  })
})
