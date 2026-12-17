// The pairs docs/DESIGN-SYSTEM.md "Contrast" promises, in all four looks (core and edition, light and dark), and the
// component classes that use them: text >= 4.5:1 (WCAG 2.2 AA 1.4.3), the edges and parts that mark a control >= 3:1
// (1.4.11). Each check names where the pair is used, so a token change that breaks one says which screen it hurts.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contrast, inkLevels, LOOKS, over, SRC } from './tokens'

const src = (file: string) => readFileSync(join(SRC, file), 'utf8')
const GROUNDS = ['canvas', 'surface', 'subtle'] as const

describe('contrast in every look', () => {
  for (const [name, t] of Object.entries(LOOKS)) {
    test(`${name}: accent text on its tint (info banners, the office update banner, the accent badge) >= 4.5:1`, () => {
      expect(contrast(t['accent-text']!, t['accent-soft']!)).toBeGreaterThanOrEqual(4.5)
      for (const bg of GROUNDS) expect(contrast(t['accent-text']!, t[bg]!), `accent-text on ${bg} (links)`).toBeGreaterThanOrEqual(4.5)
    })

    test(`${name}: a bordered (secondary) button's edge >= 3:1 where buttons sit (also "Try again" on an error note, "Restore" on the warn-tinted trash notice)`, () => {
      for (const bg of [...GROUNDS, 'danger-soft', 'warn-soft'])
        expect(contrast(t['field-border']!, t[bg]!), `field-border on ${bg}`).toBeGreaterThanOrEqual(3)
    })

    test(`${name}: switch off track and both knobs >= 3:1`, () => {
      for (const bg of GROUNDS) {
        expect(contrast(t['field-border']!, t[bg]!), `off track on ${bg}`).toBeGreaterThanOrEqual(3)
        expect(contrast(t.accent!, t[bg]!), `on track on ${bg}`).toBeGreaterThanOrEqual(3)
      }
      expect(contrast('#ffffff', t['field-border']!), 'white knob on the off track').toBeGreaterThanOrEqual(3)
      // on: a white knob in light (as in Claude's apps), the accent-ink knob in dark (white would be 2.85:1 there)
      const onKnob = name.endsWith('dark') ? t['accent-ink']! : '#ffffff'
      expect(contrast(onKnob, t.accent!), 'the knob on the on track').toBeGreaterThanOrEqual(3)
    })

    test(`${name}: danger button border (danger at 70 %) >= 3:1 and its label >= 4.5:1`, () => {
      for (const bg of GROUNDS) {
        expect(contrast(over(t.danger!, 0.7, t[bg]!), t[bg]!), `danger/70 on ${bg}`).toBeGreaterThanOrEqual(3)
        expect(contrast(t.danger!, t[bg]!), `danger text on ${bg} (ghost-danger, menu Delete)`).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrast(t.danger!, t['danger-soft']!), 'danger on its hover tint').toBeGreaterThanOrEqual(4.5)
    })
  }
})

describe('text greys from the ink (docs/decisions/20261211-ui-polish-composer.md)', () => {
  const levels = inkLevels()
  test('muted is the ink at 72 %, faint at 64 %, decor 55 %, the message box\'s hint 45 %', () => {
    expect(levels).toMatchObject({ muted: 0.72, faint: 0.64, decor: 0.55, placeholder: 0.45 })
    // one definition for every look: no look sets a grey of its own
    for (const file of ['index.css', 'theme.edition.css']) expect(src(file)).not.toMatch(/--c-(muted|faint):\s*#/)
  })
  for (const [name, t] of Object.entries(LOOKS)) {
    test(`${name}: muted and faint >= 4.5:1 on every ground text sits on`, () => {
      // the ✦ side panel's fill: c-accent-soft with 2 % of c-accent in light, c-accent-soft in dark (index.css --c-aside)
      const aside = name.endsWith('light') ? over(t.accent!, 0.02, t['accent-soft']!) : t['accent-soft']!
      const grounds: Record<string, string> = { canvas: t.canvas!, surface: t.surface!, subtle: t.subtle!, hover: t.hover!, bubble: t.bubble ?? t.subtle!, aside }
      for (const grey of ['muted', 'faint'] as const)
        for (const [g, bg] of Object.entries(grounds))
          expect(contrast(over(t.ink!, levels[grey]!, bg), bg), `${grey} on ${g}`).toBeGreaterThanOrEqual(4.5)
    })
  }
  test('decor and placeholder fall under 4.5:1 in light, so no words a person must read use them', () => {
    const t = LOOKS['edition light']!
    expect(contrast(over(t.ink!, levels.decor!, t.canvas!), t.canvas!)).toBeLessThan(4.5)
    const files = new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })
    for (const f of files) {
      const s = src(f)
      expect(s.match(/\btext-decor\b/g), `${f}: text-decor (dots and marks only: bg-decor)`).toBeNull()
      if (!['components/composer/ComposerField.tsx', 'components/composer/ComposerShell.tsx'].includes(f))
        expect(s.match(/\btext-placeholder\b/g), `${f}: text-placeholder is the message box's hint only`).toBeNull()
    }
  }, 60_000)
})

describe('components use the pairs', () => {
  const ui = src('components/ui.tsx')
  const variant = (v: string) => ui.match(new RegExp(`variant === '${v}' && '([^']*)'`))?.[1] ?? ''

  test('info banners and the office update banner put accent TEXT (not the fill colour) on the tint', () => {
    expect(src('components/OfficeUpdateBanner.tsx')).toMatch(/bg-accent-soft[^"]*\btext-accent-text\b/)
    expect(src('components/ManagedNoticesBanner.tsx')).toContain("info: 'bg-accent-soft text-accent-text'")
    // nowhere is the fill colour used as text (3.3–3.7:1 in the edition's light look)
    for (const file of ['components/OfficeUpdateBanner.tsx', 'components/ManagedNoticesBanner.tsx', 'pages/admin/Engines.tsx', 'pages/admin/System.tsx', 'pages/admin/Credentials.tsx', 'pages/admin/TeamSettings.tsx'])
      expect(src(file).match(/\btext-accent(?![-\w])/g), file).toBeNull()
  })

  test('Button: secondary edge is --c-field-border, danger border 70 %, ghost-danger only for destructive actions', () => {
    expect(variant('secondary')).toContain('border-field-border')
    expect(variant('secondary')).not.toMatch(/\bborder-line\b/)
    expect(variant('danger')).toContain('border-danger/70')
    expect(variant('ghost-danger')).toContain('text-danger')
    expect(variant('ghost-danger')).not.toContain('text-muted')
    // quiet destructive actions (Delete a project, turn off a skill-manager grant) use the variant, not
    // className="text-danger" over ghost (.text-muted is emitted after .text-danger, so the override rendered grey)
    for (const file of ['pages/admin/SkillManagers.tsx']) {
      const lines = src(file).split('\n')
      expect(lines.some((l) => l.includes('variant="ghost-danger"')), file).toBe(true)
    }
    // Delete of a project or a chat is an item of the menu on its name (TitleMenu): red through its own class, with no
    // grey class over it
    const projectItem = src('components/TitleMenu.tsx').split('\n').find((l) => l.includes("it.danger && 'text-danger'"))
    expect(projectItem).toBeDefined()
    expect(projectItem).not.toContain('text-muted')
    // a plain "no" is neutral, like Claude Code's "No": Deny on the site card, Reject of a skill suggestion. The site
    // card's three choices go through ChoiceRow, whose last choice (the "no") is the ghost button
    const ask = src('components/chat/AskCard.tsx').split('\n')
    // (four choices, a connector card's two "always": the "no" still last and ghost; two, no Always offered: ghost too)
    expect(ask.some((l) => l.includes("CHOICE_LOOKS = { 2: ['primary', 'ghost'], 3: ['primary', 'secondary', 'ghost'], 4: ['primary', 'secondary', 'secondary', 'ghost'] }"))).toBe(true)
    // the one-question card first (once, everything, deny: three buttons, the no last; docs/decisions/20261217-chrome-ext-one-prompt.md),
    // then the card for a server or client without it (once, always, deny, all, and all_profiles)
    expect(ask.filter((l) => l.includes("kind: 'browser_site', decision:")).map((l) => /decision: '(\w+)'/.exec(l)?.[1])).toEqual(['once', 'everything', 'deny', 'once', 'always', 'deny', 'all', 'all_profiles'])
    // ("all_profiles" is the text link under the buttons, "모든 프로필에 적용": not a fifth button; docs/decisions/20261130-browser-all-profiles.md)
    // ("all sites in this profile" is put before the no by withAll: the no stays last)
    expect(ask.some((l) => l.includes('const withAll = (choices: Choice[], all: Choice | null): Choice[] => (all ? [...choices.slice(0, -1), all, choices.at(-1)!] : choices)'))).toBe(true)
    expect(ask.some((l) => l.includes('ghost-danger'))).toBe(false)
    expect(src('pages/Skills.tsx').split('\n').find((l) => l.includes('data-testid="review-reject"'))).toContain('variant="ghost"')
    for (const file of ['components/chat/AskCard.tsx', 'pages/Skills.tsx', 'pages/admin/SkillManagers.tsx', 'pages/Projects.tsx'])
      expect(src(file).split('\n').filter((l) => /variant="ghost"/.test(l) && /text-danger/.test(l)), file).toEqual([])
  })

  test('Switch: --c-field-border off track, knob when on white in light and --c-accent-ink in dark, focus ring outside', () => {
    const sw = ui.slice(ui.indexOf('export function Switch'))
    expect(sw).toContain('bg-field-border')
    expect(sw).not.toMatch(/bg-line-strong\/\d+/)
    expect(sw).toContain('after:bg-white')
    expect(sw).toContain('dark:peer-checked:after:bg-accent-ink')
    expect(sw).not.toMatch(/(?<!dark:)peer-checked:after:bg-accent-ink/)
    expect(sw).toContain('peer-focus-visible:outline-offset-2')
  })

  test('only tokens and the documented layers', () => {
    expect(src('components/chat/Messages.tsx').includes('text-muted-foreground')).toBe(false)
    expect(src('pages/admin/Credentials.tsx').match(/\bz-10\b/g)).toBeNull()
  })

  test('the browser bar colour follows the look in use (no core colours in theme.ts or index.html)', () => {
    const theme = src('lib/theme.ts')
    expect(theme).not.toMatch(/#faf9f6|#1b1a18/i)
    expect(theme).toContain("getPropertyValue('--c-canvas')")
    const html = readFileSync(join(SRC, '../index.html'), 'utf8')
    const edition = LOOKS['edition light']!
    expect(html).toContain(`<meta name="theme-color" content="${edition.canvas}" media="(prefers-color-scheme: light)" />`)
    expect(html).toContain(`<meta name="theme-color" content="${LOOKS['edition dark']!.canvas}" media="(prefers-color-scheme: dark)" />`)
  })

  test('the font stack names only faces that are there: the system face (no web font is shipped)', () => {
    expect(src('index.css')).toMatch(/--font-sans: -apple-system,/)
    expect(src('index.css')).not.toContain('Pretendard')
    expect(src('lib/artifacts.ts')).not.toContain('Pretendard')
  })
})
