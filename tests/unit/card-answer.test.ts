// What an answer to a card with options means (server/src/chat/card-answer.ts): an option's value, or what its button
// says, is that option on every card; anything else is typed text on the AI's own question and a refusal on a card
// decided by its buttons only. Gap QA 2026-12-02: a schedule card answered with its button's words waited forever.
import { describe, expect, test } from 'bun:test'
import type { TurnRequest } from '@mycel/shared/api'
import { cardAnswer, notOption, optionValue } from '../../server/src/chat/card-answer'

const options = [{ label: 'Create', value: 'create' }, { label: "Don't create", value: 'deny' }]
const server = { kind: 'ask_user', origin: 'server', requestId: 'r1', question: 'Create the task?', options, multiple: false, allowText: false } as TurnRequest
const ai = { kind: 'ask_user', requestId: 'r2', question: 'Which day?', options: [{ label: 'Monday', value: 'mon' }, { label: 'Tuesday', value: 'tue' }], multiple: true, allowText: true } as TurnRequest

describe('card answers', () => {
  test('a value or a label (ends trimmed, case ignored) is the option; the value goes on', () => {
    expect(optionValue(options, 'create')).toBe('create')
    expect(optionValue(options, 'Create')).toBe('create')
    expect(optionValue(options, "  don't CREATE ")).toBe('deny')
    expect(optionValue(options, 'CREATE')).toBe('create')
    expect(cardAnswer(server, 'Create')).toEqual({ ok: true, value: 'create' })
    expect(cardAnswer(server, ["Don't create"])).toEqual({ ok: true, value: ['deny'] })
  })
  test('a label two options share is no option (never guessed)', () => {
    expect(optionValue([{ label: 'Yes', value: 'a' }, { label: 'yes', value: 'b' }], 'Yes')).toBeNull()
  })
  test('a buttons-only card refuses anything else, naming its buttons; no answer (Skip) stays', () => {
    expect(cardAnswer(server, 'yes please')).toEqual({ ok: false, options: ['Create', "Don't create"] })
    expect(cardAnswer(server, ['create', 'deny'])).toMatchObject({ ok: false })
    expect(cardAnswer(server, 42)).toMatchObject({ ok: false })
    expect(cardAnswer(server, '')).toMatchObject({ ok: false })
    expect(cardAnswer(server, null)).toEqual({ ok: true, value: null })
    // a server check with no buttons takes nothing but Skip
    expect(cardAnswer({ ...server, options: [] } as TurnRequest, 'yes')).toEqual({ ok: false, options: [] })
    expect(notOption(['Create', "Don't create"], 'en')).toBe('This check takes only the buttons on its card: "Create", "Don\'t create"')
    expect(notOption([], 'en')).toBe('This check takes only the buttons on its card.')
  })
  test("the AI's own question: labels become values, typed text stays as typed", () => {
    expect(cardAnswer(ai, ['Monday', 'tue'])).toEqual({ ok: true, value: ['mon', 'tue'] })
    expect(cardAnswer(ai, 'Next Friday, after lunch')).toEqual({ ok: true, value: 'Next Friday, after lunch' })
  })
  test('other kinds of card are left as they are', () => {
    const site = { kind: 'browser_site', requestId: 'r3' } as unknown as TurnRequest
    expect(cardAnswer(site, 'once')).toEqual({ ok: true, value: 'once' })
  })
})
