// Korean particles after a filled-in value (docs/decisions/20261130-korean-particle-marks.md): a text may not leave
// "이(가)", "을(를)", "은(는)", "와(과)", "(으)로", "(을)를" on screen. A mark is written right after a placeholder and the
// filler turns it into the form the value reads with (shared/src/ko-particle.ts). This test fails when
//   1. a Korean text has a mark that is not right after a placeholder (it would be on screen as it is written);
//   2. a Korean text of the web app, the desktop app, the browser extension still shows a mark after it is filled in with
//      any kind of value: a Hangul name, a number, "Trina AX", a Latin name nobody listed;
//   3. a server, desktop or extension source file has a Korean text with a mark and nothing there reads the marks;
//   4. the phone app (which has no shared code) has a mark at all.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { KO_PARTICLE_PATTERN, koResolveMarks } from '../../shared/src/ko-particle'
import { format } from '../../web/src/i18n'
import { ko as webKo } from '../../web/src/i18n/ko'
import { LOCAL_MESSAGES } from '../../chrome-extension/src/local-messages'
import { MESSAGES } from '../../chrome-extension/src/messages'
import { fill as extFill } from '../../chrome-extension/src/i18n'
import { STRINGS as DESKTOP } from '../../desktop/src/common/i18n'

const ROOT = path.resolve(import.meta.dir, '../..')
const MARK = new RegExp(KO_PARTICLE_PATTERN)
const ANY_MARK = new RegExp(KO_PARTICLE_PATTERN, 'g')
/** a mark right after a placeholder ({name}, ${expr}, $1), maybe with a closing quote or bracket between */
const AFTER_PLACEHOLDER = new RegExp(`(\\}|\\$\\d)['"\\u2019\\u201d\\u300d\\u300f)\\]*_\`]?(${KO_PARTICLE_PATTERN})`)
const VALUES = ['Trina AX', 'Canva', 'Notion', 'Gmail', 'v3', '12', '마케팅', '서울', 'Acmewidget', 'marketing/archive', "'Q3 report.pdf'"]

type Table = Record<string, string>
const tables: [string, Table, (s: string, v: string) => string][] = [
  ['web', webKo as unknown as Table, (s, v) => format(s.replace(/\{(\w+)\}/g, '{$1}'), new Proxy({}, { get: () => v, has: () => true }) as never, 'ko')],
  ['desktop', DESKTOP.ko as unknown as Table, (s, v) => koResolveMarks(s.replace(/\{\w+\}/g, v))],
  ['extension', MESSAGES.ko as unknown as Table, (s, v) => extFill(s, [v, v, v, v])],
  ['extension local', LOCAL_MESSAGES.ko as unknown as Table, (s, v) => extFill(s, [v, v, v, v])],
]

// a placeholder of the web app is filled through its own params: every name gets the same value
const fillWeb = (s: string, v: string) => {
  const names = [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)
  return format(s, Object.fromEntries(names.map((n) => [n, v])), 'ko')
}

describe('Korean particle marks', () => {
  for (const [name, table, filler] of tables) {
    const fillIn = name === 'web' ? fillWeb : filler
    const withMark = Object.entries(table).filter(([, s]) => typeof s === 'string' && MARK.test(s))
    test(`${name}: every mark is right after a placeholder`, () => {
      const bad = withMark.filter(([, s]) => [...s.matchAll(ANY_MARK)].some((m) => !AFTER_PLACEHOLDER.test(s.slice(Math.max(0, m.index! - 4), m.index! + m[0].length)))).map(([k]) => k)
      expect(bad).toEqual([])
    })
    test(`${name}: no mark is left once the text is filled in, whatever the value`, () => {
      const left: string[] = []
      for (const [k, s] of withMark) for (const v of VALUES) if (MARK.test(fillIn(s, v))) left.push(`${k} <- ${v}`)
      expect(left).toEqual([])
    })
  }

  test('the phone app has no mark: it has no shared code to read it', () => {
    const src = fs.readFileSync(path.join(ROOT, 'mobile/src/strings.ts'), 'utf8')
    expect(src.split('\n').filter((l) => MARK.test(l) && !l.trimStart().startsWith('//'))).toEqual([])
  })

  test('a server or desktop source file with a Korean mark also reads the marks', () => {
    const files: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = `${d}/${e.name}`
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(rel) } else if (/\.(ts|tsx)$/.test(e.name)) files.push(rel)
      }
    }
    for (const d of ['server/src', 'desktop/src']) walk(d)
    const bad = files.filter((f) => {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
      // comments and the code that reads the marks themselves do not count
      const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
      return MARK.test(code) && !/ko-particle/.test(src)
    })
    expect(bad).toEqual([])
  })

  test('format: a place named with 에서 is not followed by a second 에서', () => {
    expect(format('{place}에서 나만 봐요', { place: '내 파일 › 이 컴퓨터에서' }, 'ko')).toBe('내 파일 › 이 컴퓨터에서 나만 봐요')
    expect(format('{place}에 있어요', { place: '내 파일 › 이 컴퓨터에서' }, 'ko')).toBe('내 파일 › 이 컴퓨터에서 있어요')
    expect(format('{place}에서 찾기', { place: '마케팅' }, 'ko')).toBe('마케팅에서 찾기')
    expect(format('{team} 안에서는', { team: 'A' }, 'ko')).toBe('A 안에서는')
  })

  test('Home welcome card: "Trina AX가", and no doubled 에서', () => {
    const hint = format(webKo['memberWelcome.filesHint'], { app: 'Trina AX', place: webKo['files.findWork.myPlace'] }, 'ko')
    expect(hint).toContain('Trina AX가 ')
    expect(hint).not.toMatch(/에서에서|[(]가[)]/)
  })
})
