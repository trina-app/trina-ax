// ask_user's description (server/src/chat/tools.ts): asked "그 견적서 다시 보내줘", the AI asked which quote but guessed
// where it goes (AI scenario CHT-02, 2026-11-17): what is unclear is asked in one question, not guessed.
import { expect, test } from 'bun:test'
import { B_TOOL_DESCRIPTIONS } from '../../server/src/chat/tools'

// (since 2026-12-02 on one card, each its own item in questions: docs/decisions/20261202-ask-several-questions.md)
test('ask_user: more than one unclear thing on one card, not guessed', () => {
  expect(B_TOOL_DESCRIPTIONS.ask_user).toContain('When more than one thing is unclear (which file, and to whom or where), ask about all of them on this one card')
  expect(B_TOOL_DESCRIPTIONS.ask_user).toContain('rather than guessing the rest')
})
