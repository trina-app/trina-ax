// The desktop app's own card screens (welcome.html: the team list, ①, the create flow) follow the web app's design
// system (docs/DESIGN-SYSTEM.md; docs/AGENTS/plan/20261213-0222-desktop-create-team-ds.md). The owner's screenshot of
// "Name your team" had an empty error line holding a gap, a browser-blue checkbox, and the terms links touching the
// buttons. These read the one stylesheet and the name form's markup so the same look cannot come back.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '../..')
const css = readFileSync(join(root, 'desktop/src/ui/ui.css'), 'utf8')
const create = readFileSync(join(root, 'desktop/src/ui/create.ts'), 'utf8')
/** every rule as [its selector list on one line, its body]; a media block's rules are listed too */
const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].replace(/\s+/g, ' ').trim(), m[2]] as const)
/** the bodies of the rules whose selector list is exactly `sel` (newlines in it count as spaces), joined */
const rule = (sel: string) => rules.filter(([s]) => s === sel.replace(/\s+/g, ' ')).map(([, b]) => b).join('\n')
const px = (body: string, prop: string) => Number(body.match(new RegExp(`(?:^|\\s|;)${prop}: (\\d+)px`))?.[1] ?? NaN)

describe('desktop card screens: the web app design system', () => {
  test('an empty error line takes no space; a full one has no reserved height', () => {
    expect(rule('.error:empty')).toContain('display: none')
    expect(rule('.error')).not.toContain('min-height')
  })

  test('button rows keep 8px between buttons and stand apart from what is above them', () => {
    expect(px(rule('.confirm .row,\n.actions'), 'gap')).toBe(8)
    expect(rule('.confirm .row,\n.actions')).toContain('flex-wrap: wrap')
    expect(px(rule('.actions'), 'margin-top')).toBeGreaterThanOrEqual(16)
  })

  test("the card's buttons and fields are the web Button and inputCls: 36px, 44px on touch, 8px radius", () => {
    const btn = rule('.card :is(.actions, .field, .row, .choices) > button,\n.card form > button,\n.waking-cancel')
    expect(px(btn, 'min-height')).toBe(36)
    expect(px(rule('button'), 'border-radius')).toBe(8)
    const field = rule(".field input,\n.create input[type='text'],\n.lc-field input")
    expect(px(field, 'min-height')).toBe(36)
    expect(px(field, 'border-radius')).toBe(8)
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.card :is\(\.actions, \.field, \.row, \.choices\) > button,[^}]*min-height: 44px;/)
    expect(px(rule('.card'), 'border-radius')).toBe(16)
  })

  test('checkboxes and radios use the accent, and a focused field shows the accent edge', () => {
    expect(rule("input[type='checkbox'],\ninput[type='radio']")).toContain('accent-color: var(--accent)')
    expect(rule(".field input:focus-visible,\n.create input[type='text']:focus-visible,\n.lc-field input:focus-visible")).toContain('border-color: var(--accent)')
  })

  test('the name form is a stack of groups with one even step; the agree box and its links come before the buttons', () => {
    expect(px(rule('.create .stack'), 'gap')).toBeGreaterThanOrEqual(16)
    expect(rule('.create .stack > *')).toContain('margin-block: 0')
    const form = create.slice(create.indexOf('function nameTeam('), create.indexOf('function starting('))
    expect(form).toContain("class: 'stack'")
    const order = ["'data-group': 'name'", "'data-group': 'plan'", "'data-group': 'consent'", "h('div', { class: 'actions' }, submit, back())"].map((s) => form.indexOf(s))
    expect(order.every((i) => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // the terms links sit inside the consent group, so the stack's step keeps them off the buttons
    const consent = form.slice(order[2], order[3])
    expect(consent).toContain("class: 'legal'")
  })
})
