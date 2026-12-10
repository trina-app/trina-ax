// A step's row says how it ended by its last try (docs/decisions/20261130-browser-qa-9606.md, QA TC-9609): a sign-in
// whose first "Browser steps" call failed and whose second went through showed "Didn't work" beside the first while the
// second still ran. A failed call that a later call of the same kind followed shows no words (its quiet mark's tooltip
// still says it did not work); red only when the last try failed (or the answer failed on it); a run of calls counts
// only last tries; what the person did (declined) is still said.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Locale, Step } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import Steps, { showsFailures, stepMark, stepsGotPast, stepsTriedAgain } from '../../src/components/chat/Steps'

const at = '2026-11-30T19:17:30.000Z'
const step = (o: Partial<Step> & Pick<Step, 'id'>): Step => ({ kind: 'browser', tool: 'browser_batch', label: "Browser steps · profile 'Personal'", status: 'ok', startedAt: at, endedAt: at, ...o })
const open = step({ id: 'n1', tool: 'navigate', label: "Open page · https://acme.test · profile 'Personal'" })
const first = step({ id: 'b1', status: 'error' })
const second = step({ id: 'b2', status: 'running', endedAt: null })
/** the words beside each line, as React wrote them back to text */
const outcome = (html: string) => [...html.matchAll(/data-testid="step-outcome">([^<]*)</g)].map((m) => m[1]!.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
const setLocale = (l: Locale) => Object.assign(useLocaleStore.getInitialState(), { locale: l })

describe('which failed steps were tried again (stepsTriedAgain)', () => {
  test('a later call of the same kind, whatever it came back with; thinking and notes are no try', () => {
    expect([...stepsTriedAgain([open, first, second])]).toEqual(['b1'])
    expect([...stepsTriedAgain([open, first, { ...second, status: 'error' }])]).toEqual(['b1'])
    expect(stepsTriedAgain([open, first]).size).toBe(0)
    expect(stepsTriedAgain([first, step({ id: 't', kind: 'thinking', tool: undefined, label: 'Thinking' })]).size).toBe(0)
    // a failed save followed by a read is not tried again (another kind)
    const save = step({ id: 's1', kind: 'tool', tool: 'write', label: 'Save · a.md', status: 'error' })
    expect(stepsTriedAgain([save, step({ id: 'r1', kind: 'tool', tool: 'read', label: 'Read · a.md' })]).size).toBe(0)
    // a save of another file is not a retry of this one; the same save again is
    expect(stepsTriedAgain([save, step({ id: 's2', kind: 'tool', tool: 'write', label: 'Save · b.md', status: 'error' })]).size).toBe(0)
    expect([...stepsTriedAgain([save, step({ id: 's2', kind: 'tool', tool: 'write', label: 'Save · a.md' })])]).toEqual(['s1'])
  })

  test('marks: the earlier try is quiet; the last try decides red, also when the answer failed', () => {
    const list = [open, first, { ...second, status: 'error' as const }]
    const o = { live: false, answerFailed: true, gotPast: stepsGotPast(list), triedAgain: stepsTriedAgain(list) }
    expect(stepMark(first, o)).toBe('retried')
    expect(stepMark(list[2]!, o)).toBe('failed')
    expect(showsFailures(list, true)).toBe(true)
    expect(showsFailures([open, first, { ...second, status: 'ok' }], false)).toBe(false)
  })
})

describe('on screen', () => {
  const before = useLocaleStore.getInitialState().locale
  test('while the second try runs: no "Didn\'t work" beside the first (QA TC-9609), in every app language', () => {
    for (const l of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
      setLocale(l)
      const live = renderToStaticMarkup(<Steps steps={[open, first, second]} streaming />)
      expect(outcome(live)).toEqual([])
      expect(live).toContain('data-testid="step-retried"')
      expect(live).not.toContain('text-danger')
      // the last try failed and nothing came after it: it says so
      const last = renderToStaticMarkup(<Steps steps={[open, first]} streaming />)
      expect(outcome(last)).toEqual([translate(l, 'steps.retriedShort')])
    }
    setLocale(before)
  })

  test('done: the sign-in went through on the second try, so no row says it did not work', () => {
    setLocale('en')
    const done = renderToStaticMarkup(<Steps steps={[open, first, { ...second, status: 'ok', endedAt: at }]} streaming />)
    expect(outcome(done)).toEqual([])
    expect(done).not.toContain('text-danger')
    // the person's own answer is still said on an earlier try
    const declined = renderToStaticMarkup(<Steps steps={[open, { ...first, outcome: { end: 'declined' } }, { ...second, status: 'ok', endedAt: at }]} streaming />)
    expect(outcome(declined)).toEqual([translate('en', 'steps.endDeclined')])
    setLocale(before)
  })

  test('a run of calls of one tool: a failed call a later call followed says nothing; the last failed one says so', () => {
    setLocale('en')
    const run = Array.from({ length: 4 }, (_, i) => step({ id: `c${i}`, kind: 'tool', tool: 'my_bright__search_engine', label: `Bright Data · Search Engine · "q${i}"`, ...(i === 1 ? { status: 'error' as const } : {}) }))
    expect(outcome(renderToStaticMarkup(<Steps steps={run} streaming />))).toEqual([])
    const lastFailed = run.map((s, i) => (i === 3 ? { ...s, status: 'error' as const } : s))
    expect(outcome(renderToStaticMarkup(<Steps steps={lastFailed} streaming />))).toEqual([translate('en', 'steps.retriedShort')])
    setLocale(before)
  })
})
