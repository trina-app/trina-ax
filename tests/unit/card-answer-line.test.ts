// QA 12-04 NEW-A-1: an answered card left nothing in view of what was chosen (the step said only "Question: …"; the
// answer sat in its folded detail, and a server check's card raised inside another tool's call left nothing at all).
// Every card a call waits on now puts "question → choice" on its call's step (Step.answer), by option label, never typed
// text, and a shared chat's other people never see it (like the detail).
import { describe, expect, test } from 'bun:test'
import type { TurnRequest } from '../../shared/src/api'
import { cardAnswerLine } from '../../server/src/chat/ask-record'

const MARK = "(Answered the AI's question)"
const ask = (o: Partial<Extract<TurnRequest, { kind: 'ask_user' }>>): TurnRequest => ({ kind: 'ask_user', requestId: 'r1', question: 'Which file?', ...o } as TurnRequest)

describe('cardAnswerLine: every kind of card', () => {
  test("the AI's question: the picked option by its label", () => {
    const r = ask({ options: [{ label: 'report.xlsx', value: 'a' }, { label: 'notes.docx', value: 'b' }] })
    expect(cardAnswerLine(r, 'a', 'en')).toBe('Which file? → report.xlsx')
    expect(cardAnswerLine(r, ['a', 'b'], 'en')).toBe('Which file? → report.xlsx, notes.docx')
  })
  test('typed text is never kept: the marker', () => {
    expect(cardAnswerLine(ask({}), 'my password is hunter2', 'en')).toBe(`Which file? → ${MARK}`)
  })
  test("a server's check raised in another tool's call (Open / Always allow / Don't open)", () => {
    const r = ask({ origin: 'server', question: 'Open example.com?', options: [{ label: 'Open', value: 'once' }, { label: "Don't open", value: 'deny' }] } as never)
    expect(cardAnswerLine(r, 'deny', 'ko')).toBe("Open example.com? → Don't open")
  })
  test('a site card: its decision in words, in the language of the answer', () => {
    const r = { kind: 'browser_site', requestId: 'r2', url: 'https://example.com/a', host: 'example.com' } as TurnRequest
    expect(cardAnswerLine(r, 'once', 'en')).toBe('example.com → Allowed this time')
    expect(cardAnswerLine(r, 'always', 'ko')).toBe('example.com → 이 사이트 항상 허용')
    expect(cardAnswerLine(r, 'all_profiles', 'en')).toBe('example.com → Allowed all websites')
    expect(cardAnswerLine(r, 'deny', 'en')).toBe("example.com → Didn't open")
  })
  test('no answer (skipped): nothing; a long question is cut', () => {
    expect(cardAnswerLine(ask({ options: [{ label: 'x', value: 'x' }] }), null, 'en')).toBeNull()
    const long = cardAnswerLine(ask({ question: 'q'.repeat(400), options: [{ label: 'x', value: 'x' }] }), 'x', 'en')!
    expect(long.length).toBeLessThan(220)
    expect(long.endsWith('… → x')).toBe(true)
  })
})
