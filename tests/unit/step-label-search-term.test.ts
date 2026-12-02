// A case-blind search spells each letter as a class ("*[Bb]ooth*"); the step line shows the word, not the class's
// letters side by side (QA TC-9641: Find files "Bb ooth" for "Booth"). docs/AGENTS/plan/20261202-0058-step-label-search-term.md
import { describe, expect, test } from 'bun:test'
import { stepLabel } from '../../shared/src'
import { globLabel, searchPatternWords } from '../../shared/src/step-labels'

const none = new Set<string>()

describe('search term with one-letter classes (QA TC-9641)', () => {
  test('glob: the reported step reads the word', () => {
    expect(stepLabel('glob', { pattern: '**/*[Bb]ooth*' }, 'en', none)).toBe('Find files "Booth"')
    expect(globLabel('Find files', '*[Bb][Oo][Oo][Tt][Hh]*', undefined)).toBe('Find files "Booth"')
    expect(globLabel('Find files', '[bB]ooth.pdf', 'shared')).toBe('Find files "booth.pdf" · shared')
    expect(globLabel('Find files', '*[Ää]rger*', undefined)).toBe('Find files "Ärger"')
    expect(globLabel('Find files', '*PD[Ff]*', undefined)).toBe('Find files "PDF"')
    expect(globLabel('Find files', '*[부][스]*', undefined)).toBe('Find files "부스"')
    expect(globLabel('Find files', '*{[Bb]ooth,[Ss]tand}*', undefined)).toBe('Find files "Booth, Stand"')
  })

  test('grep: the reported step reads the word', () => {
    expect(stepLabel('grep', { pattern: '[Bb]ooth' }, 'en', none)).toBe('Search "Booth"')
    expect(stepLabel('grep', { pattern: '[Bb]ooth', path: 'shared' }, 'ko', none)).toBe('내용 검색 "Booth" · shared')
    expect(searchPatternWords('[Bb]ooth')).toBe('Booth')
    expect(searchPatternWords('[Bb][Oo][Oo][Tt][Hh]|[Ss]tand')).toBe('Booth, Stand')
  })

  test('any other class is still a wildcard', () => {
    expect(globLabel('Find files', '*report[0-9]*', undefined)).toBe('Find files "report"')
    expect(globLabel('Find files', '*[abc]ooth*', undefined)).toBe('Find files "ooth"')
    expect(globLabel('Find files', '*[!B]ooth*', undefined)).toBe('Find files "ooth"')
    expect(searchPatternWords('[^B]ooth')).toBe('ooth')
    expect(searchPatternWords('A[0-9]+ 단가')).toBe('A 단가')
    // (a repeated class is no single letter)
    expect(searchPatternWords('[Bb]+ooth')).toBe('ooth')
    // (a pattern with no class reads as before)
    expect(searchPatternWords('A형.{0,40}(원|단가|가격)')).toBe('A형 (원, 단가, 가격)')
  })
})
