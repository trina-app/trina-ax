// A card that asks several things at once (components/chat/AskCard.tsx AskForm, docs/decisions/20261202-ask-several-
// questions.md; audit 2026-12-02 A#2: a card with six questions in its text could be answered with one chip). Each
// question shows with its own options and box; one [답하기] sends one text naming every question with its answer, a
// blank one marked; the message box answers the whole card with what is picked on it (lib/askAnswer.ts).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { TurnRequest } from '@mycel/shared/api'
import AskCard from '../../src/components/chat/AskCard'
import { composerAnswer, forgetForm, formOf, rememberForm } from '../../src/lib/askAnswer'
import { installDom, mount, removeDom } from './dom-host'

beforeAll(() => installDom())
afterAll(() => removeDom())

type Ask = Extract<TurnRequest, { kind: 'ask_user' }>
const questions: NonNullable<Ask['questions']> = [
  { question: 'Which day works best?', options: [{ label: 'Tuesday', value: 'tue' }, { label: 'Friday', value: 'fri' }] },
  { question: 'Any dietary needs?', options: [{ label: 'Vegetarian', value: 'veg' }, { label: 'Halal', value: 'halal' }], multiple: true },
  { question: 'Budget per person?' },
]
const form = (o: Partial<Ask> = {}): Ask => ({ kind: 'ask_user', requestId: 'f1', question: '1. Which day works best?\n2. Any dietary needs?\n3. Budget per person?', allowText: true, questions, intro: 'A few things for the team lunch', ...o })

test('every question shows with its own options; one send names each question with its answer', async () => {
  const answers: unknown[] = []
  const m = await mount(<AskCard req={{ request: form() }} onAnswer={async (_id, body) => void answers.push(body)} />)
  try {
    expect(m.container.querySelectorAll('[data-testid="ask-question"]').length).toBe(3)
    expect(m.html()).toContain('The AI has 3 questions')
    expect(m.html()).toContain('A few things for the team lunch')
    const chips = m.container.querySelectorAll('[data-testid="ask-chip"]')
    expect(chips.length).toBe(4)
    // nothing picked yet: nothing to send
    expect(m.find('ask-send')?.hasAttribute('disabled')).toBe(true)
    // a pick sends nothing by itself (the old one-question card answered on the first press)
    await m.click(chips[1]!)
    expect(answers).toEqual([])
    await m.click(chips[2]!)
    await m.click(chips[3]!)
    await m.type(m.container.querySelectorAll('[data-testid="ask-question-text"]')[0]!, '20 dollars')
    await m.click('ask-send')
    expect(answers).toEqual([{ kind: 'ask_user', answer: '1. Which day works best?\nFriday\n\n2. Any dietary needs?\nVegetarian, Halal\n\n3. Budget per person?\n20 dollars' }])
  } finally {
    await m.unmount()
  }
})

test('a question left blank says so; Skip sends no answer', async () => {
  const answers: unknown[] = []
  const m = await mount(<AskCard req={{ request: form() }} onAnswer={async (_id, body) => void answers.push(body)} />)
  try {
    await m.click(m.container.querySelectorAll('[data-testid="ask-chip"]')[0]!)
    await m.click('ask-send')
    expect(answers).toEqual([{ kind: 'ask_user', answer: '1. Which day works best?\nTuesday\n\n2. Any dietary needs?\n(no answer)\n\n3. Budget per person?\n(no answer)' }])
  } finally {
    await m.unmount()
  }
  const skipped: unknown[] = []
  const s = await mount(<AskCard req={{ request: form() }} onAnswer={async (_id, body) => void skipped.push(body)} />)
  try {
    const skip = [...s.container.querySelectorAll('button')].find((b) => b.textContent === 'Skip')!
    await s.click(skip)
    expect(skipped).toEqual([{ kind: 'ask_user', answer: null }])
  } finally {
    await s.unmount()
  }
})

test('the message box answers the whole card, with what is picked on it', () => {
  const r = form({ requestId: 'f2' })
  // nothing picked: the typed text alone
  expect(composerAnswer(r, [], 'Tuesday, 8 people, no limits', '(no answer)')).toBe('Tuesday, 8 people, no limits')
  rememberForm('f2', ['fri', null, null])
  expect(formOf('f2')).toEqual(['fri', null, null])
  expect(composerAnswer(r, [], 'around 20 each', '(no answer)')).toBe('1. Which day works best?\nFriday\n\n2. Any dietary needs?\n(no answer)\n\n3. Budget per person?\n(no answer)\n\naround 20 each')
  forgetForm('f2')
  // a one-question card is answered as before
  expect(composerAnswer({ kind: 'ask_user', requestId: 'one', question: 'Which?' }, [], ' mine ')).toBe('mine')
})
