/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The extension on Windows and Linux (QA TC-9634, TC-9637..9640, 2026-12-01; plan
// docs/AGENTS/plan/20261201-1104-extension-winlinux-qa.md): the side panel's key is one Chrome leaves free on each
// system; a site card's every choice reads as words in the person's message (never "all_profiles"); the panel's own
// engines say plainly that they are Mac-only on Windows and Linux; the popup offers the desktop app's linking only where
// the app can do it.
import { beforeAll, describe, expect, test } from 'bun:test'
import { TurnAnswerBody } from '@mycel/shared/api'
import { answersToSave, answerWords, decisionWords } from '../../server/src/chat/open-questions'
import { manifest } from '../../chrome-extension/build'
import { appLinksOn, PANEL_COMMAND, PANEL_SHORTCUT, shortcutText } from '../../chrome-extension/src/platform'
import { LOCALES, MESSAGES } from '../../chrome-extension/src/messages'
import type { LocalDeps } from '../../chrome-extension/src/panel-local'

const g = globalThis as unknown as { chrome?: Record<string, any> }
g.chrome ??= {}
g.chrome.i18n ??= { getUILanguage: () => 'en-US', getMessage: () => '' }
g.chrome.runtime ??= { getManifest: () => ({ version: '0.0.0' }) }
g.chrome.action ??= { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} }
let local: typeof import('../../chrome-extension/src/panel-local')
beforeAll(async () => { local = await import('../../chrome-extension/src/panel-local') })

describe('the side panel key (TC-9634)', () => {
  test('Windows and Linux get a key Chrome does not keep for itself; a Mac keeps Alt+Shift+T', () => {
    const m = manifest('1.0.0') as { commands: Record<string, { suggested_key: Record<string, string> }> }
    const keys = m.commands[PANEL_COMMAND]!.suggested_key
    expect(keys).toEqual({ ...PANEL_SHORTCUT })
    // Alt+Shift+T is Chrome's "focus the toolbar" on Windows and Linux: Chrome drops it there
    expect(keys.default).not.toBe('Alt+Shift+T')
    expect(keys.default).toBe('Ctrl+Shift+Y')
    expect(keys.mac).toBe('Alt+Shift+T')
  })
  test('the popup shows the key Chrome assigned, or where to pick one, in every language', () => {
    expect(shortcutText('Ctrl+Shift+Y')).toBe('Ctrl+Shift+Y')
    expect(shortcutText('')).toBeNull()
    expect(shortcutText(undefined)).toBeNull()
    for (const l of LOCALES) {
      expect(MESSAGES[l].shortcutKey).toContain('$1')
      expect(MESSAGES[l].shortcutNone).toContain('chrome://extensions/shortcuts')
    }
  })
})

describe('a site card choice in the person\'s message (TC-9637)', () => {
  const site = { kind: 'browser_site' as const, requestId: 'r1', url: 'https://x.example', host: 'x.example' }
  test('"Apply to all profiles" reads as words in the person\'s language, never all_profiles, and is a card choice', () => {
    expect(answerWords([{ question: 'Site?', answer: 'all_profiles' }], [site], 'en')).toBe('Allow all sites in every profile')
    expect(answerWords([{ question: 'Site?', answer: 'all_profiles' }], [site], 'ko')).toBe('모든 프로필에서 모든 사이트 허용')
    const saved = answersToSave([{ question: 'Site?', answer: 'all_profiles' }], [site], 'en')
    expect(saved[0]).toMatchObject({ shown: 'Allow all sites in every profile' })
    expect(saved[0]).not.toHaveProperty('typed')
  })
  test('every choice a site card can send has words in every language (a new one cannot show raw again)', () => {
    const body = TurnAnswerBody.options.find((o) => o.shape.kind.value === 'browser_site')!
    const choices = (body.shape as unknown as { decision: { options: string[] } }).decision.options
    for (const L of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
      const words = decisionWords(L) as Record<string, string>
      for (const c of choices) {
        expect(words[c]).toBeTruthy()
        expect(words[c]).not.toBe(c)
      }
    }
  })
})

describe('the panel\'s Claude Code and Codex on Windows and Linux (TC-9638)', () => {
  const deps = (os: string): Partial<LocalDeps> => ({
    sendNative: async () => { throw new Error('Specified native messaging host not found.') },
    link: async () => ({ origin: 'https://acme.trina.test', label: 'Work', locale: 'en' }),
    platform: async () => os,
  })
  test('Windows and Linux: the same install/open steps as a Mac, no system named (docs/decisions/20261203-local-engines-winlinux.md)', async () => {
    for (const os of ['win', 'linux']) {
      const e = new local.LocalEngine('claude-code', deps(os))
      await e.start()
      expect(e.state()).toEqual({ ready: false, title: 'Open the Trina AX desktop app', body: 'Claude Code runs on this computer, under your own Claude Code sign-in, through the Trina AX desktop app.', steps: ['Install the Trina AX desktop app and open it.', 'Keep it open, then press Retry.'], retry: true })
      expect(JSON.stringify(e.state())).not.toContain('Mac')
      expect(e.availability()).toEqual({ disabled: 'Needs the Trina AX desktop app' })
    }
  })
  test('ChromeOS: no desktop app there, said so; cannot be picked', async () => {
    const e = new local.LocalEngine('codex', deps('cros'))
    await e.start()
    expect(e.state()).toMatchObject({ ready: false, title: 'Not on this computer yet' })
    expect(e.availability().disabled).toBeTruthy()
  })
  test('the app answers on Windows: its status decides (here: signed out), as on a Mac', async () => {
    const e = new local.LocalEngine('claude-code', { ...deps('win'), sendNative: async () => ({ type: 'engine.status', engine: 'claude-code', ready: false, block: 'signed_out' }) })
    await e.start()
    expect(e.state()).toMatchObject({ ready: false, title: 'Sign in to Claude Code', retry: true })
    expect(e.availability()).toEqual({ hint: 'Sign in to Claude Code' })
  })
  test('a batch file that is not npm\'s: the app\'s words, then the install steps', async () => {
    const detail = 'claude.cmd in C:\\Tools is a batch file that npm did not make, so Trina AX does not start it.'
    const e = new local.LocalEngine('claude-code', { ...deps('win'), sendNative: async () => ({ type: 'engine.status', engine: 'claude-code', ready: false, block: 'not_installed', detail }) })
    await e.start()
    expect(e.state()).toEqual({ ready: false, title: 'Install Claude Code on this computer', body: detail, steps: ['Install Claude Code: https://claude.com/product/claude-code', 'Press Retry.'], retry: true })
  })
  test('a Mac: open or install the app, with Retry', async () => {
    const e = new local.LocalEngine('codex', deps('mac'))
    await e.start()
    expect(e.state()).toMatchObject({ ready: false, title: 'Open the Trina AX desktop app', retry: true })
  })
  test('the engine line names this computer, not a Mac', () => {
    expect(new local.LocalEngine('claude-code', deps('win')).describe()).toBe('Your own Claude login on this computer')
  })
})

describe('the desktop app\'s linking hint (TC-9639)', () => {
  test('where the desktop app registers its helper: a Mac, Windows and Linux (not ChromeOS)', () => {
    expect(appLinksOn('mac')).toBe(true)
    expect(appLinksOn('linux')).toBe(true)
    expect(appLinksOn('win')).toBe(true)
    expect(appLinksOn('cros')).toBe(false)
    expect(appLinksOn(undefined)).toBe(false)
  })
})
