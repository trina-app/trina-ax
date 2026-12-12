// Korean says 다운로드 / 다운로드하다, never the older word (docs/decisions/20261212-ko-download-word.md): every tracked text
// file, the HTML guides and docs included, except the history that keeps old words (the changelog, the decision archive
// and records, plans, third-party notices).
import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
export const HISTORY = ['CHANGELOG.md', 'docs/DECISIONS.md', 'docs/decisions/', 'docs/AGENTS/plan/', 'docs/THIRD-PARTY-NOTICES.md']
const TEXT = /\.(ts|tsx|js|cjs|mjs|json|md|html|txt|sh|ps1|yml|yaml|css)$/
const OLD = ['내', '려', '받'].join('')

const tracked = () => execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => TEXT.test(f))
export const skipped = (f: string) => HISTORY.some((h) => (h.endsWith('/') ? f.startsWith(h) : f === h))

test('the history files are skipped, everything else is scanned (the HTML guides too)', () => {
  const files = tracked()
  for (const f of ['docs/guide/guide.html', 'docs/office/guide.html', 'docs/office/windows-guide.html', 'docs/install/guide.html', 'web/src/i18n/ko.ts', 'desktop/src/common/i18n.ts']) {
    expect(files).toContain(f)
    expect(skipped(f)).toBe(false)
  }
  expect(skipped('CHANGELOG.md')).toBe(true)
  expect(skipped('docs/decisions/20261212-ux-cuts-places.md')).toBe(true)
  expect(skipped('docs/AGENTS/plan/20261212-0030-download-progress.md')).toBe(true)
  expect(skipped('docs/THIRD-PARTY-NOTICES.md')).toBe(true)
  expect(skipped('docs/DECISIONS.md')).toBe(true)
})

test('no Korean text outside the history says the older word', () => {
  const found = tracked().filter((f) => !skipped(f) && readFileSync(join(ROOT, f), 'utf8').includes(OLD))
  expect(found).toEqual([])
})
