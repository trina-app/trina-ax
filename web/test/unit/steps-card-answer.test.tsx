// QA 12-04 NEW-A-1: what the person chose on a card stays in view under its step ("question → choice"), also while the
// answer's step list is folded; the folded detail does not say it again.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Step } from '@mycel/shared/api'
import Steps from '../../src/components/chat/Steps'

const step = (o: Partial<Step>): Step => ({ id: 's1', kind: 'ask_user', tool: 'ask_user', label: 'Question: A few details for the team dinner:', status: 'ok', startedAt: '2026-12-04T01:00:00.000Z', endedAt: '2026-12-04T01:00:09.000Z', ...o })

describe('an answered card in the steps', () => {
  test('folded list: the answer lines are in view', () => {
    const answer = 'When should the dinner be? → Next week (Dec 7–11)\nWhat kind of place? → Korean BBQ'
    const html = renderToStaticMarkup(<Steps streaming={false} steps={[step({ answer, detail: answer }), step({ id: 's2', kind: 'thinking', tool: undefined, label: 'Thinking' })]} />)
    expect(html).toContain('data-testid="step-answer"')
    expect(html).toContain('What kind of place? → Korean BBQ')
    // said once (the detail is not a second copy)
    expect(html.split('Korean BBQ').length - 1).toBe(1)
  })
  test('a step without an answer shows no answer line', () => {
    const html = renderToStaticMarkup(<Steps streaming={false} steps={[step({ id: 's3' })]} />)
    expect(html).not.toContain('data-testid="step-answer"')
  })
})
