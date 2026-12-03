// The problem report sheet's preview (components/ProblemReportSheet.tsx, lib/problemReport.ts reportPreviewText): a
// file link in the answer reads as the file's name, never its "/files/view?path=users%2F…" address (QA after #651).
import { expect, test } from 'bun:test'
import { PRODUCT } from '@mycel/shared'
import { translate } from '../../src/i18n'
import { reportPreviewText, sentWithLine } from '../../src/lib/problemReport'

test('a Markdown file link keeps its words; one with none reads as the file name', () => {
  expect(reportPreviewText('See [weekly report](/files/view?path=users%2Fqa-admin%2Freports%2Fweekly.md).')).toBe('See weekly report.')
  expect(reportPreviewText('[](/files/view?path=shared%2F%EA%B2%AC%EC%A0%81%EC%84%9C.pdf&page=2)')).toBe('견적서.pdf')
})

test('a bare address, with the server\'s origin or a download route, reads as the file name; the sentence keeps its full stop', () => {
  expect(reportPreviewText('Saved at /files/view?path=users%2Fqa-admin%2F%EB%B3%B4%EA%B3%A0%EC%84%9C.md.')).toBe('Saved at 보고서.md.')
  expect(reportPreviewText('https://qa.trina.app/api/files/download?path=shared%2Fa%20b.xlsx, done')).toBe('a b.xlsx, done')
})

test('anything else stays as written', () => {
  for (const s of ['no links here', '[a site](https://example.com/files/x)', '/files/view?nopath=1', 'users/qa-admin/reports']) expect(reportPreviewText(s)).toBe(s)
})

// QA 12-02 #79: the sheet shows the versions and platform that go with a report, as they are sent
test('"Sent with it": the product and server version, the app kind (with its own version for an app) and the OS', () => {
  const ko = (k: Parameters<typeof translate>[1]) => translate('ko', k)
  const en = (k: Parameters<typeof translate>[1]) => translate('en', k)
  expect(sentWithLine({ kind: 'web', version: null, os: 'macos' }, '0.34.1', en)).toBe(`${PRODUCT.displayName} 0.34.1 · web · macOS`)
  expect(sentWithLine({ kind: 'desktop', version: '0.33.0', os: 'windows' }, '0.34.1', ko)).toBe(`${PRODUCT.displayName} 0.34.1 · 데스크톱 앱 0.33.0 · Windows`)
  expect(sentWithLine({ kind: 'phone', version: '1.0.9', os: 'other' }, '0.34.1', en)).toBe(`${PRODUCT.displayName} 0.34.1 · phone app 1.0.9`)
  expect(translate('ko', 'problemReport.sentWith', { line: 'X' })).toBe('X, 앱 언어와 화면 종류도 함께 보내요.')
})
