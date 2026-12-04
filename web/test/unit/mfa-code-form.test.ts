// The code of two-step sign-in, checked before it is sent (components/MfaCodeForm.tsx, re-QA 12-03 NEW-C-1: a 5-digit
// code got the server's English "Too small: expected string to have >=6 characters").
import { expect, test } from 'bun:test'
import { codeProblem, typedCode } from '../../src/components/MfaCodeForm'
import { DICTS } from '../../src/i18n'

test('adding the app: six digits only, spaces between the groups are fine', () => {
  expect(codeProblem('12345', false)).toBe('mfa.codeSix')
  expect(codeProblem('1234567', false)).toBe('mfa.codeSix')
  expect(codeProblem('abcde-fghjk', false)).toBe('mfa.codeSix')
  expect(codeProblem('123456', false)).toBeNull()
  expect(codeProblem(' 123 456 ', false)).toBeNull()
  expect(typedCode(' 123 456 ')).toBe('123456')
})

test('signing in: six digits or a recovery code (10 letters and digits, with or without its dash)', () => {
  expect(codeProblem('12345', true)).toBe('mfa.codeSixOrRecovery')
  expect(codeProblem('abcd', true)).toBe('mfa.codeSixOrRecovery')
  expect(codeProblem('654321', true)).toBeNull()
  expect(codeProblem('abcde-fghjk', true)).toBeNull()
  expect(codeProblem('abcdefghjk', true)).toBeNull()
  expect(typedCode('abcde-fghjk')).toBe('abcde-fghjk')
})

test('the lines are in every language and say the number of digits', () => {
  for (const d of Object.values(DICTS)) {
    if (!d) continue
    expect(d['mfa.codeSix']).toContain('6')
    expect(d['mfa.codeSixOrRecovery']).toContain('6')
  }
})
