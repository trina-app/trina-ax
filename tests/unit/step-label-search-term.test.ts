// A case-blind search spells each letter as a class ("*[Bb]ooth*"); the step line shows the word, not the class's
// letters side by side (QA TC-9641: Find files "Bb ooth" for "Booth"). docs/AGENTS/plan/20261202-0058-step-label-search-term.md
import { describe, expect, test } from 'bun:test'
import { stepLabel } from '../../shared/src'
import { globLabel, searchPatternWords } from '../../shared/src/step-labels'

const none = new Set<string>()

describe('search term with one-letter classes (QA TC-9641)', () => {
  test('glob: the reported step reads the word', () => {
    expect(stepLabel('glob', { pattern: '**/*[Bb]ooth*' }, 'en', none)).toBe('Find files "…Booth…"')
    expect(globLabel('Find files', '*[Bb][Oo][Oo][Tt][Hh]*', undefined)).toBe('Find files "…Booth…"')
    expect(globLabel('Find files', '[bB]ooth.pdf', 'shared')).toBe('Find files "booth.pdf" · shared')
    expect(globLabel('Find files', '*[Ää]rger*', undefined)).toBe('Find files "…Ärger…"')
    expect(globLabel('Find files', '*PD[Ff]*', undefined)).toBe('Find files "…PDF…"')
    expect(globLabel('Find files', '*[부][스]*', undefined)).toBe('Find files "…부스…"')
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
    expect(globLabel('Find files', '*report[0-9]*', undefined)).toBe('Find files "…report…"')
    expect(globLabel('Find files', '*[abc]ooth*', undefined)).toBe('Find files "…ooth…"')
    expect(globLabel('Find files', '*[!B]ooth*', undefined)).toBe('Find files "…ooth…"')
    expect(searchPatternWords('[^B]ooth')).toBe('…ooth')
    expect(searchPatternWords('A[0-9]+ 단가')).toBe('A 단가')
    // (a repeated class is no single letter)
    expect(searchPatternWords('[Bb]+ooth')).toBe('…ooth')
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
    expect(globLabel('Find files', '*배너*', undefined)).toBe('Find files "…배너…"')
  })
})

// demo.trina.app 12-06: the AI looked for the salary file with "**/*alary*" (no first letter, so "Salary" and "salary"
// both match) and the step read 'Find files "alary"', a typo to anyone who opened the steps. A wildcard that is part of
// a name now shows as "…"; one between a name and a kind of file or a separator is still a space.
// docs/AGENTS/plan/20261205-2115-find-files-step-pattern.md
describe('a wildcard inside a name shows as "…"', () => {
  const g = (p: string, folder?: string) => globLabel('Find files', p, folder)
  test('glob: the demo step and other wildcard shapes', () => {
    expect(stepLabel('glob', { pattern: '**/*alary*' }, 'en', none)).toBe('Find files "…alary…"')
    expect(stepLabel('glob', { pattern: '**/*alary*', path: 'shared/Leadership' }, 'en', none)).toBe('Find files "…alary…" · shared/Leadership')
    expect(stepLabel('glob', { pattern: '**/*연봉*' }, 'ko', none)).toBe('파일 찾기 "…연봉…"')
    expect(g('*salary*')).toBe('Find files "…salary…"')
    expect(g('Salary*')).toBe('Find files "Salary…"')
    expect(g('*bands')).toBe('Find files "…bands"')
    expect(g('Sal*ry')).toBe('Find files "Sal…ry"')
    expect(g('**/*?alary*')).toBe('Find files "…alary…"')
    expect(g('**/*[Ss]alary*')).toBe('Find files "…Salary…"')
    expect(g('**/*[!x]alary*')).toBe('Find files "…alary…"')
    expect(g('**/*[a-z]alary*')).toBe('Find files "…alary…"')
    // a folder named so: the name is the last segment with letters
    expect(g('**/*[Ss]alary*/**')).toBe('Find files "…Salary…"')
  })

  test('glob: kinds of file, lists and separators read as before', () => {
    expect(g('*[Ss]alary*.xlsx')).toBe('Find files "…Salary .xlsx"')
    expect(g('**/*.xlsx', 'shared')).toBe('Find files .xlsx · shared')
    expect(g('report-*.pdf')).toBe('Find files "report- .pdf"')
    expect(g('**/*{salary,Salary}*')).toBe('Find files')
    expect(g('**/*', 'shared')).toBe('Find files · shared')
    expect(g('Salary bands.xlsx')).toBe('Find files "Salary bands.xlsx"')
  })

  test('glob: a regular expression flag is no part of the name', () => {
    expect(g('(?i)salary')).toBe('Find files "salary"')
    expect(g('(?i)*salary*')).toBe('Find files "…salary…"')
  })

  test('grep: a wildcard against a name is "…", flags and anchors are left out', () => {
    expect(searchPatternWords('.*alary')).toBe('…alary')
    expect(searchPatternWords('[^x]alary')).toBe('…alary')
    expect(searchPatternWords('\\walary')).toBe('…alary')
    expect(searchPatternWords('salary\\d+')).toBe('salary…')
    expect(searchPatternWords('(?i)salary')).toBe('salary')
    expect(searchPatternWords('\\bsalary\\b')).toBe('salary')
    expect(searchPatternWords('[sS]alary.*\\.xlsx')).toBe('salary .xlsx')
    expect(stepLabel('grep', { pattern: '(?i)[Ss]alary' }, 'en', none)).toBe('Search "Salary"')
    // anchors, flags and a group's ends are looked past: the wildcard still stands against the name
    expect(searchPatternWords('(?i).*alary')).toBe('…alary')
    expect(searchPatternWords('^.*alary.*$')).toBe('…alary…')
    expect(searchPatternWords('^\\walary$')).toBe('…alary')
    expect(searchPatternWords('\\b\\w*alary\\b')).toBe('…alary')
    expect(searchPatternWords('(.*alary)')).toBe('(…alary)')
    expect(searchPatternWords('(?:.*alary|.*bonus)')).toBe('(…alary, …bonus)')
    expect(stepLabel('grep', { pattern: '(?i)^.*alary' }, 'en', none)).toBe('Search "…alary"')
    // the marks used inside never come out of a pattern that holds them
    expect(searchPatternWords('a\u0001b.*c')).toBe('a b…c')
    // a plain word is shown as the AI wrote it
    expect(searchPatternWords('alary')).toBe('alary')
  })
})
