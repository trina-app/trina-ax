// Settings' tab names say what is inside without overlapping (QA 12-03 #47): "Browser" became "AI browser" (the browser the
// AI uses, your Chrome or the app's own, and the sites it may open) and "Apps" became "Get the apps" (the downloads).
// Each keeps its old word, so a pointer to "Settings › Browser" or "Settings › Apps" in an older app still finds it, and
// every text in this repo that points to them uses the new name.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DICTS, translate } from '../../src/i18n'

const OLD = { en: ['Browser', 'Apps'], ko: ['브라우저', '앱'], ja: ['ブラウザー', 'アプリ'], es: ['Navegador', 'Aplicaciones'], id: ['Browser', 'Aplikasi'], zh: ['浏览器', '应用'] } as const

describe('Settings tab names', () => {
  test('en and ko read as planned', () => {
    expect([translate('en', 'settings.browser'), translate('en', 'settings.apps')]).toEqual(['AI browser', 'Get the apps'])
    expect([translate('ko', 'settings.browser'), translate('ko', 'settings.apps')]).toEqual(['AI 브라우저', '앱 받기'])
  })

  test('every language keeps the old word inside the new name (old pointers still find the tab)', () => {
    for (const [lang, [browser, apps]] of Object.entries(OLD)) {
      expect(translate(lang as 'en', 'settings.browser').toLowerCase(), lang).toContain(browser.toLowerCase())
      expect(translate(lang as 'en', 'settings.apps').toLowerCase(), lang).toContain(apps.toLowerCase())
      expect(translate(lang as 'en', 'settings.browser'), lang).not.toBe(browser)
      expect(translate(lang as 'en', 'settings.apps'), lang).not.toBe(apps)
    }
  })

  test('no text in the web app points to the old names ("Settings › Browser"); the phone\'s own Settings › Apps stays', () => {
    for (const [lang, d] of Object.entries(DICTS)) {
      const title = (d as Record<string, string>)['settings.title']!
      const [browser] = OLD[lang as keyof typeof OLD]
      for (const [k, v] of Object.entries(d as Record<string, string>)) expect(v.includes(`${title} › ${browser}`) && !v.includes(`${title} › ${(d as Record<string, string>)['settings.browser']}`), `${lang} ${k}`).toBe(false)
    }
    // the Android system settings, not ours
    expect(translate('en', 'voice.deniedAndroid')).toContain('Settings › Apps › ')
    // the desktop app and the phone app say the new names too
    const desktop = readFileSync(join(import.meta.dir, '../../../desktop/src/common/i18n.ts'), 'utf8')
    expect(desktop).not.toMatch(/Settings [›>] (Browser|Apps)\b/)
    expect(desktop).not.toMatch(/설정 [›>] (브라우저|앱(?! 받기))/)
    const mobile = readFileSync(join(import.meta.dir, '../../../mobile/src/strings.ts'), 'utf8')
    expect(mobile).toContain('Settings › Get the apps')
  })
})
