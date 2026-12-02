// The text Copy and Download give for the two-step recovery codes (src/lib/recoveryCodes.ts).
import { expect, test } from 'bun:test'
import { recoveryCodesFileName, recoveryCodesText } from '../../src/lib/recoveryCodes'

test('one code a line, with the team, the account, when, and what a code does', () => {
  const txt = recoveryCodesText({ title: 'Trina AX recovery codes', team: 'Acme', username: 'olga', codes: ['abcde-fghjk', 'mnpqr-stuvw'], made: 'Dec 2, 2026', note: 'Each code signs you in once.' })
  expect(txt.split('\n')).toEqual(['Trina AX recovery codes', 'Acme · olga', 'Dec 2, 2026', '', 'abcde-fghjk', 'mnpqr-stuvw', '', 'Each code signs you in once.', ''])
})

test('a file name that every system takes', () => {
  expect(recoveryCodesFileName('Acme Corp', 'olga')).toBe('Acme-Corp-olga-recovery-codes.txt')
  expect(recoveryCodesFileName('a/b:c*?', 'x')).toBe('abc-x-recovery-codes.txt')
  expect(recoveryCodesFileName('', '')).toBe('account-recovery-codes.txt')
  expect(recoveryCodesFileName('포텐랩', 'dion')).toBe('포텐랩-dion-recovery-codes.txt')
})
