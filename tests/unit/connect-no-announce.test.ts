// A card is never alone (the owner 2026-12-01: "왜 설명도 안 해 주고 카드만 띄우냐"): the old rule "call it before you write
// anything about connecting; never announce a connect card" (AI scenario CON-02, 2026-11-16) left turns that showed only
// the card. Now one plain line before a card says what happened and what it is for, and the AI reports only what the
// result says (docs/decisions/20261201-ai-moves-web-key.md).
import { describe, expect, test } from 'bun:test'
import { CONNECT_RULE } from '../../server/src/chat/prompt'
import { B_TOOL_DESCRIPTIONS } from '../../server/src/chat/tools'

describe('a connect card comes with a plain line, never alone', () => {
  test('the rule: one sentence before a card, never an answer with only a card; no "do not announce"', () => {
    expect(CONNECT_RULE).toContain('write one short plain sentence before it saying what happened and what the card is for')
    expect(CONNECT_RULE).toContain('Never end your answer with only a card')
    expect(CONNECT_RULE).not.toMatch(/never announce|before you write anything about connecting/i)
    expect(CONNECT_RULE).not.toMatch(/offer the card|finish on the card/)
  })
  // audit 2026-12-02 #6: the AI promised "a card where you paste your key" and the card was a sign-in. The card is the
  // app's choice, made in the call: the AI never names it before, and describes it from the result's card
  test('the card is never named before the call; the result says which card the person saw', () => {
    expect(CONNECT_RULE).toContain('never which card it will be (a sign-in or a place to paste a key)')
    expect(CONNECT_RULE).toContain("the result's card says which one the person saw; describe it only from there")
    expect(B_TOOL_DESCRIPTIONS.connect_service).toContain('Every result after a card has "card"')
    expect(B_TOOL_DESCRIPTIONS.connect_service).toContain('pass method "key"')
  })
  test('outcomes are reported as the result says them', () => {
    for (const w of ['Report only what the result says happened', 'never say a key was rejected, or that you connected it, when the result does not say so']) expect(CONNECT_RULE).toContain(w)
    expect(B_TOOL_DESCRIPTIONS.connect_service).toContain('Say exactly what it returned.')
  })
  test('said in one place: the rule, not again in the tool description', () => {
    expect(B_TOOL_DESCRIPTIONS.connect_service.startsWith('Connect a service for the user')).toBe(true)
    expect(B_TOOL_DESCRIPTIONS.connect_service).not.toMatch(/announce|card will show|before writing/i)
  })
})
