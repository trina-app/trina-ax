// The AI's tabs say whose they are in their title, "[Trina|Work] Inbox" (chrome-extension/src/title-mark.ts; plan
// docs/AGENTS/plan/20261209-0806-chrome-trina-title-prefix.md): the name and its fallbacks, one mark only, and the AI
// never reads it (tool results, history search).
import { describe, expect, test } from 'bun:test'
import { PRODUCT } from '@mycel/shared'
import { MARK_BRAND, markName, oneProfile, markNameClean, markPrefix, markedTitle, stripMark } from '../../chrome-extension/src/title-mark'
import { shownTitle } from '../../chrome-extension/src/history-filter'
import { toResult } from '../../chrome-extension/src/calls'

const B = MARK_BRAND

describe('the brand word', () => {
  test('the first word of the product short name, never a literal', () => {
    expect(B).toBe(PRODUCT.shortName.split(' ')[0]!)
    expect(B.length).toBeGreaterThan(0)
  })
})

describe('markName: the profile name, first that has one', () => {
  const profile = { name: 'treesoop', email: 'ann@acme.com' }
  test('the team link label when linked', () => {
    expect(markName({ linkLabel: 'Work mail', localLabel: 'Local', localProfile: profile, email: 'x@y.z' })).toBe('Work mail')
  })
  test('else the standalone name the person gave it', () => {
    expect(markName({ localLabel: 'Research', localProfile: profile, email: 'x@y.z' })).toBe('Research')
  })
  test('else the profile own name, not one the browser made up', () => {
    expect(markName({ localLabel: '', localProfile: profile })).toBe('treesoop')
    expect(markName({ localProfile: { name: 'Person 1', email: 'ann@acme.com' } })).toBe('ann@acme.com')
    expect(markName({ localProfile: { name: 'Your Chrome' }, email: 'bo@acme.com' })).toBe('bo@acme.com')
  })
  test('else the Google account', () => {
    expect(markName({ email: 'bo@acme.com' })).toBe('bo@acme.com')
  })
  test('else nothing: the mark has no name', () => {
    expect(markName({})).toBe('')
    expect(markName({ linkLabel: '  ', localProfile: null, email: null })).toBe('')
    expect(markPrefix('')).toBe(`[${B}] `)
  })
  test('brackets and bars cannot end the mark; long names are cut; one line', () => {
    expect(markNameClean('a]b|c[d')).toBe('a)b/c(d')
    expect(markNameClean('two\nlines here')).toBe('two lines here')
    const long = markNameClean('x'.repeat(80))
    expect(Array.from(long).length).toBe(30)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe('the only profile: just the brand, no name', () => {
  test('one profile on this computer', () => {
    expect(oneProfile({ teamLinked: true, profiles: { total: 1, live: 1 } })).toBe(true)
    expect(oneProfile({ teamLinked: false, profiles: { total: 1, live: 0 } })).toBe(true)
  })
  test('not linked to a team and no other profile connected to the AI apps', () => {
    expect(oneProfile({ teamLinked: false, profiles: { total: 3, live: 1 } })).toBe(true)
    expect(oneProfile({ teamLinked: false, profiles: { total: 3, live: 2 } })).toBe(false)
  })
  test('the team\'s list is not known here: a team-linked profile among several keeps its name', () => {
    expect(oneProfile({ teamLinked: true, profiles: { total: 3, live: 1 } })).toBe(false)
  })
  test('not known (no helper, not asked yet): the name stays', () => {
    expect(oneProfile({ teamLinked: false, profiles: null })).toBe(false)
    expect(oneProfile({ teamLinked: true, profiles: undefined })).toBe(false)
  })
  test('the only profile gets "[brand] "', () => {
    expect(markPrefix(markName({ only: true, linkLabel: 'Work', email: 'a@b.c' }))).toBe(`[${B}] `)
    expect(markPrefix(markName({ only: false, linkLabel: 'Work' }))).toBe(`[${B}|Work] `)
  })
})

describe('markedTitle and stripMark', () => {
  const P = markPrefix('treesoop')
  test('the owner format', () => {
    expect(markedTitle(P, '나무숲 회신 | Notion')).toBe(`[${B}|treesoop] 나무숲 회신 | Notion`)
  })
  test('never stacked: a marked title is marked once', () => {
    const once = markedTitle(P, 'Inbox')
    expect(markedTitle(P, once)).toBe(once)
    expect(markedTitle(P, markedTitle(P, once))).toBe(once)
  })
  test('a site that rebuilds its title around the mark, or an older name, still gets one mark in front', () => {
    expect(markedTitle(P, `(1) ${P}Inbox`)).toBe(`${P}(1) Inbox`)
    expect(markedTitle(P, `${markPrefix('old name')}Inbox`)).toBe(`${P}Inbox`)
    expect(markedTitle(P, `[${B}] Inbox`)).toBe(`${P}Inbox`)
  })
  test('a page without a title shows its host after the mark', () => {
    expect(markedTitle(P, '', 'example.com')).toBe(`${P}example.com`)
    expect(markedTitle(P, '')).toBe(P.trimEnd())
  })
  test('strip gives the real title back; other brackets stay', () => {
    expect(stripMark(`${P}Inbox - Gmail`)).toBe('Inbox - Gmail')
    expect(stripMark(`[${B}] Inbox`)).toBe('Inbox')
    expect(stripMark('[WIP] Plan | Notion')).toBe('[WIP] Plan | Notion')
  })
})

describe('the AI never reads the mark', () => {
  const P = markPrefix('Work')
  test('a tool result (a script read document.title, a page line) is stripped', () => {
    const r = toResult('c1', { content: [{ type: 'text', text: `"${P}Inbox - Gmail"` }, { type: 'text', text: `Navigated tab 1 to https://x.example — ${P}X` }], isError: false })
    const text = JSON.stringify(r)
    expect(text).not.toContain(`[${B}|`)
    expect(text).toContain('Inbox - Gmail')
  })
  test('history search and closed tabs show the real title', () => {
    expect(shownTitle(`${P}Inbox - Gmail`)).toBe('Inbox - Gmail')
  })
})
