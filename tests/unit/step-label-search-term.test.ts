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
    // a list of names is the AI's keyword list: the verb and the place only (re-QA 12-03 #24)
    expect(globLabel('Find files', '*{[Bb]ooth,[Ss]tand}*', undefined)).toBe('Find files')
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

// re-QA 12-03 #24: the step showed the AI's own keyword list ('Search "(주소, address, office, 사무실, 서울, 강남, 성수, 판교)"'),
// two languages in one row of an English screen. A list of alternatives is not shown; one term still is.
describe('a search of several alternatives shows no keyword list', () => {
  test('grep: a list alone is the verb and the place; a list inside a term leaves the term', () => {
    expect(stepLabel('grep', { pattern: '(주소|address|office|사무실|서울|강남|성수|판교)', path: 'shared' }, 'en', none)).toBe('Search · shared')
    expect(stepLabel('grep', { pattern: 'invoice|청구서' }, 'en', none)).toBe('Search')
    expect(stepLabel('grep', { pattern: '[Bb][Oo][Oo][Tt][Hh]|[Ss]tand' }, 'ko', none)).toBe('내용 검색')
    expect(stepLabel('grep', { pattern: 'A형.{0,40}(원|단가|가격)' }, 'ko', none)).toBe('내용 검색 "A형"')
    // one term, with or without wildcards, reads as before
    expect(stepLabel('grep', { pattern: '견적서' }, 'ko', none)).toBe('내용 검색 "견적서"')
    expect(stepLabel('grep', { pattern: 'Q[34] report' }, 'en', none)).toBe('Search "Q report"')
    // a comma in one term is no list
    expect(stepLabel('grep', { pattern: '1,000원', path: 'shared' }, 'ko', none)).toBe('내용 검색 "1,000원" · shared')
    expect(stepLabel('grep', { pattern: 'Smith, John' }, 'en', none)).toBe('Search "Smith, John"')
  })

  test('glob: a list of names is the verb and the place; kinds of file still show', () => {
    expect(globLabel('Find files', '**/*{견적,단가}*', 'shared')).toBe('Find files · shared')
    expect(globLabel('Find files', '*.{png,jpg}', 'shared')).toBe('Find files .png, .jpg · shared')
    expect(globLabel('Find files', '*배너*', undefined)).toBe('Find files "배너"')
  })
})
