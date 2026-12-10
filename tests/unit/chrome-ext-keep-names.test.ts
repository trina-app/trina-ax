/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The extension's pages never break a line inside a product name (docs/AGENTS/plan/20261209-0249-chrome-text-keep-names.md):
// t() joins "Trina AX" (the product's name), "Claude Code" and the space before " · " with no-break spaces, in every
// language and both lookups (the browser's language through chrome.i18n, the team's through the tables). The built
// _locales (and so the store's name and description) keep plain spaces.
import { afterAll, describe, expect, test } from 'bun:test'
import { PRODUCT } from '../../shared/src/product'
import { fill, keepNames, plainSpaces, t, useLocale } from '../../chrome-extension/src/i18n'
import { chromeMessages, LOCALES, MESSAGES, type MessageKey } from '../../chrome-extension/src/messages'

const NBSP = '\u00a0'
const APP = PRODUCT.displayName
const teamLang = (l: (typeof LOCALES)[number]) => (l === 'zh_CN' ? 'zh' : l)
const keys = Object.keys(MESSAGES.en) as MessageKey[]
const torn = (s: string) => [APP, 'Claude Code'].some((n) => s.includes(n)) || / ·/.test(s)

afterAll(() => useLocale(null))

describe('t() keeps product names on one line', () => {
  test('the team language path, all 6 languages: no name with a plain space left, and the words otherwise the same', () => {
    for (const l of LOCALES) {
      useLocale(teamLang(l))
      let joined = 0
      for (const k of keys) {
        const s = t(k, ['x', 'y'])
        expect(torn(s)).toBe(false)
        if (s.includes(NBSP)) joined++
      }
      expect(joined).toBeGreaterThan(0)
    }
  })

  test('the names the welcome tab shows, as joined', () => {
    useLocale('ko')
    expect(t('welcomeTitle')).toContain(APP.replace(/ /g, NBSP))
    expect(t('localChoice')).toBe(`Claude${NBSP}Code${NBSP}· Codex와 쓰기`)
    expect(t('teamChoice')).toBe(`${APP.replace(/ /g, NBSP)} 팀과 연결`)
    useLocale('en')
    expect(t('localChoice')).toBe(`Use with Claude${NBSP}Code or Codex`)
    expect(t('welcomeTeamBody')).toContain(`The ${APP.replace(/ /g, NBSP)} app`)
  })

  test("the browser's language path (chrome.i18n) is joined the same way", () => {
    useLocale(null)
    const g = globalThis as unknown as { chrome: unknown }
    const before = g.chrome
    const ko = chromeMessages('ko', APP) as Record<string, { message: string }>
    g.chrome = { i18n: { getMessage: (k: string) => ko[k]?.message ?? '' } }
    try {
      expect(t('localChoice')).toBe(`Claude${NBSP}Code${NBSP}· Codex와 쓰기`)
      expect(torn(t('welcomeTeamBody'))).toBe(false)
    } finally { g.chrome = before }
  })

  test('only the spaces change: plainSpaces gives back the words as written', () => {
    for (const l of LOCALES) {
      useLocale(teamLang(l))
      for (const k of keys) expect(plainSpaces(t(k, ['x']))).toBe(fill(MESSAGES[l][k], ['x']))
    }
    expect(keepNames(`a ${APP} b · c`)).toBe(`a ${APP.replace(/ /g, NBSP)} b${NBSP}· c`)
  })

  test('the built _locales (also the store listing) keep plain spaces', () => {
    for (const l of LOCALES) {
      const m = chromeMessages(l, APP) as Record<string, { message: string }>
      for (const v of Object.values(m)) expect(v.message.includes(NBSP)).toBe(false)
    }
  })
})
