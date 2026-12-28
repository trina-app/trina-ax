/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The side panel's look and its AI picker (chrome-extension/src/theme.css, panel.css, popup.css, panel-local.ts):
// the extension's colours are the web app's tokens (one sheet, kept equal to web/src/theme.edition.css in light and
// dark), no colour of its own in the panel and popup (the old Google-style green is gone), and the picker's lines:
// each AI's one-line description, and an AI that cannot run here greyed out with the reason.
import { beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PAGES } from '../../chrome-extension/build'
import { LOCALES, MESSAGES } from '../../chrome-extension/src/messages'
import { LOCAL_MESSAGES } from '../../chrome-extension/src/local-messages'
import type { LocalDeps } from '../../chrome-extension/src/panel-local'

const ROOT = join(import.meta.dir, '..', '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

/** --c-* tokens of a CSS block */
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--c-[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
const block = (css: string, start: RegExp) => {
  const i = css.search(start)
  if (i < 0) throw new Error(`no ${start}`)
  let depth = 0
  for (let j = css.indexOf('{', i); j < css.length; j++) {
    if (css[j] === '{') depth++
    else if (css[j] === '}' && --depth === 0) return css.slice(i, j + 1)
  }
  throw new Error('unclosed')
}

describe('colours: the web app\'s tokens', () => {
  const web = read('web/src/theme.edition.css')
  const ext = read('chrome-extension/src/theme.css')
  test('light and dark equal web/src/theme.edition.css, every token', () => {
    const webLight = tokens(block(web, /:root\s*\{/))
    const webDark = tokens(block(web, /\.dark\s*\{/))
    const extDark = tokens(block(ext, /@media \(prefers-color-scheme: dark\)/))
    const extLight = tokens(block(ext, /:root\s*\{/))
    expect(Object.keys(webLight).length).toBeGreaterThan(20)
    expect(extLight).toEqual(webLight)
    expect(extDark).toEqual(webDark)
  })
  test('the panel and the popup use only the tokens: no colour of their own, no green', () => {
    for (const f of ['chrome-extension/src/panel.css', 'chrome-extension/src/popup.css']) {
      const css = read(f).replace(/\/\*[\s\S]*?\*\//g, '')
      expect({ f, hex: css.match(/#[0-9a-f]{3,8}\b/gi) ?? [] }).toEqual({ f, hex: [] })
      expect({ f, rgb: css.match(/\brgba?\(/g) ?? [] }).toEqual({ f, rgb: [] })
    }
    expect(read('chrome-extension/src/popup.css')).toContain("@import url('theme.css')")
    expect(read('chrome-extension/src/panel.html')).toMatch(/href="theme\.css"[\s\S]*href="panel\.css"/)
    expect(PAGES).toContain('theme.css')
  })
  test('the brand orange is the accent', () => {
    expect(tokens(block(read('chrome-extension/src/theme.css'), /:root\s*\{/))['--c-accent']).toBe('#e8521a')
  })
})

describe('words', () => {
  const keys = ['panelEngineButton', 'panelEngineTrinaDesc', 'panelStepsOne', 'panelStepsMany', 'panelAttach', 'panelAttachFile', 'panelStarter1', 'panelStarter2', 'panelStarter3'] as const
  test('the panel\'s new words in every language, with their value', () => {
    for (const l of LOCALES) for (const k of keys) expect({ l, k, ok: (MESSAGES[l][k] ?? '').length > 0 }).toEqual({ l, k, ok: true })
    for (const l of LOCALES) {
      expect(MESSAGES[l].panelEngineButton).toContain('$1')
      expect(MESSAGES[l].panelStepsMany).toContain('$1')
      for (const k of ['localDescClaude', 'localDescCodex', 'localNeedsApp'] as const) expect((LOCAL_MESSAGES[l][k] ?? '').length).toBeGreaterThan(0)
    }
    expect(MESSAGES.ko.panelEngineButton).toBe('답하는 AI: $1')
    expect(MESSAGES.en.panelEngineTrina).toBe('{app}')
    // the box's placeholder names the team's AI as the web app does, per language (web i18n rooms.aiName)
    const web: Record<string, string> = { en: 'en', ko: 'ko', ja: 'ja', zh_CN: 'zh', es: 'es', id: 'id' }
    for (const l of LOCALES) expect({ l, name: MESSAGES[l].panelAiName }).toEqual({ l, name: read(`web/src/i18n/${web[l]}.ts`).match(/"rooms\.aiName": "([^"]+)"/)![1]! })
  })
})

describe('the AI picker\'s lines for the local engines', () => {
  const g = globalThis as unknown as { chrome?: Record<string, any> }
  g.chrome ??= {}
  g.chrome.i18n ??= { getUILanguage: () => 'en-US', getMessage: () => '' }
  g.chrome.runtime ??= { getManifest: () => ({ version: '0.0.0' }) }
  g.chrome.action ??= { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} }
  let mod: typeof import('../../chrome-extension/src/panel-local')
  beforeAll(async () => { mod = await import('../../chrome-extension/src/panel-local') })
  const deps = (status: unknown): Partial<LocalDeps> => ({
    sendNative: async () => { if (status instanceof Error) throw status; return status },
    store: { get: async () => ({}), set: async () => {} },
    link: async () => ({ origin: 'https://acme.trina.test', label: 'Work', locale: 'en' }),
  })
  test('ready, or not asked yet: its description, nothing greyed', async () => {
    const e = new mod.LocalEngine('claude-code', deps({ type: 'engine.status', engine: 'claude-code', ready: true }))
    expect(e.availability()).toEqual({})
    expect(e.describe()).toBe('Your own Claude login on this computer')
    expect(e.takesFiles).toBe(false)
    await e.start()
    expect(e.availability()).toEqual({})
  })
  test('no desktop app, or an app that runs no engines here: greyed with the reason', async () => {
    const none = new mod.LocalEngine('codex', deps(new Error('Specified native messaging host not found.')))
    await none.start()
    expect(none.availability()).toEqual({ disabled: 'Needs the Trina AX desktop app' })
    const win = new mod.LocalEngine('codex', deps({ type: 'engine.status', engine: 'codex', ready: false, block: 'unsupported' }))
    await win.start()
    expect(win.availability().disabled).toBe('Needs the Trina AX desktop app')
  })
  test('an older app, no CLI, signed out: can be picked, with what it needs first', async () => {
    const so = new mod.LocalEngine('claude-code', deps({ type: 'engine.status', engine: 'claude-code', ready: false, block: 'signed_out' }))
    await so.start()
    expect(so.availability()).toEqual({ hint: 'Sign in to Claude Code' })
    const missing = new mod.LocalEngine('codex', deps({ type: 'engine.status', engine: 'codex', ready: false, block: 'not_installed' }))
    await missing.start()
    expect(missing.availability()).toEqual({ hint: 'Install Codex on this computer' })
    const old = new mod.LocalEngine('codex', deps({ type: 'error', reason: 'refused' }))
    await old.start()
    expect(old.availability()).toEqual({ hint: 'Update the Trina AX desktop app' })
  })
})
