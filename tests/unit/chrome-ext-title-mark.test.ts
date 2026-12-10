// The AI's tabs say so in their title, "[Trina] Inbox" (chrome-extension/src/title-mark.ts; plan
// docs/AGENTS/plan/20261209-0806-chrome-trina-title-prefix.md, no profile name since
// docs/decisions/20261210-chrome-title-mark-plain.md): one mark only, and the AI never reads it (tool results, history
// search), the "[Trina|<name>] " form 0.15.0–0.16.8 put on included.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import { MARK_BRAND, TITLE_MARK, markedTitle, stripMark } from '../../chrome-extension/src/title-mark'
import { shownTitle } from '../../chrome-extension/src/history-filter'
import { toResult } from '../../chrome-extension/src/calls'

const B = MARK_BRAND
const P = TITLE_MARK
/** the form 0.15.0–0.16.8 put on: still in open tabs and Chrome's history */
const OLD = (name: string) => `[${B}|${name}] `

describe('the mark', () => {
  test('the first word of the product short name, never a literal', () => {
    expect(B).toBe(PRODUCT.shortName.split(' ')[0]!)
    expect(B.length).toBeGreaterThan(0)
  })
  test('always "[brand] ", never a profile name (owner, 2026-12-10)', () => {
    expect(P).toBe(`[${B}] `)
    expect(P).not.toContain('|')
  })
  test('the extension has no name for the mark any more', () => {
    const src = fs.readFileSync(path.join(import.meta.dir, '../../chrome-extension/src/title-mark.ts'), 'utf8')
    expect(src).not.toMatch(/markName|oneProfile|setMarkNameSource|currentMark/)
    const worker = fs.readFileSync(path.join(import.meta.dir, '../../chrome-extension/src/worker.ts'), 'utf8')
    expect(worker).not.toContain('titleMark')
  })
})

describe('markedTitle and stripMark', () => {
  test('the owner format', () => {
    expect(markedTitle('나무숲 회신 | Notion')).toBe(`[${B}] 나무숲 회신 | Notion`)
  })
  test('never stacked: a marked title is marked once', () => {
    const once = markedTitle('Inbox')
    expect(markedTitle(once)).toBe(once)
    expect(markedTitle(markedTitle(once))).toBe(once)
  })
  test('a site that rebuilds its title around the mark, or an older mark with a name, still gets one mark in front', () => {
    expect(markedTitle(`(1) ${P}Inbox`)).toBe(`${P}(1) Inbox`)
    expect(markedTitle(`${OLD('old name')}Inbox`)).toBe(`${P}Inbox`)
    expect(markedTitle(`(2) ${OLD('Work')}Inbox`)).toBe(`${P}(2) Inbox`)
  })
  test('a page without a title shows its host after the mark', () => {
    expect(markedTitle('', 'example.com')).toBe(`${P}example.com`)
    expect(markedTitle('')).toBe(P.trimEnd())
  })
  test('strip gives the real title back; other brackets stay', () => {
    expect(stripMark(`${P}Inbox - Gmail`)).toBe('Inbox - Gmail')
    expect(stripMark('[WIP] Plan | Notion')).toBe('[WIP] Plan | Notion')
  })
  test('the older form "[brand|name] " is stripped too, a name up to 31 characters', () => {
    expect(stripMark(`${OLD('Work')}Inbox - Gmail`)).toBe('Inbox - Gmail')
    expect(stripMark(`${OLD('ann@acme.com')}Inbox`)).toBe('Inbox')
    expect(stripMark(`${OLD(`${'x'.repeat(29)}…`)}Inbox`)).toBe('Inbox')
    expect(stripMark(`${OLD('나무숲 업무')}회신`)).toBe('회신')
  })
})

describe('the AI never reads the mark', () => {
  for (const [label, mark] of [['the mark', P], ['an older mark', OLD('Work')]] as const) {
    test(`a tool result (a script read document.title, a page line) is stripped: ${label}`, () => {
      const r = toResult('c1', { content: [{ type: 'text', text: `"${mark}Inbox - Gmail"` }, { type: 'text', text: `Navigated tab 1 to https://x.example — ${mark}X` }], isError: false })
      const text = JSON.stringify(r)
      expect(text).not.toContain(`[${B}`)
      expect(text).toContain('Inbox - Gmail')
    })
    test(`history search and closed tabs show the real title: ${label}`, () => {
      expect(shownTitle(`${mark}Inbox - Gmail`)).toBe('Inbox - Gmail')
    })
  }
})
