// The installer people double-click (setup mode, docs/decisions/20261202-chrome-local-installer.md) and the extension's
// guide page that replaces the Terminal command: the result window's words, one copy at a time, the system's language,
// "set up again / remove" on a Mac, and where the guide says the person is.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { printDialogs, resultText, runSetup, takeLock, type SetupDeps } from '../../chrome-extension/local/src/setup'
import { SETUP_LOCALES, SETUP_TEXT, setupLocale } from '../../chrome-extension/local/src/setup-text'
import { pathsFor } from '../../chrome-extension/local/src/paths'
import { appList, guideOs, guideState, helperCanSetUp, releaseAsset, setupDownload, shouldSetUpApps } from '../../chrome-extension/src/setup-guide'
import { missingSetupFiles } from '../../chrome-extension/setup-files'
import { LOCAL_SETUP_FILES } from '../../shared/src/chrome-local'

describe('setup texts', () => {
  test('every language has every text; the system locale picks one', () => {
    for (const l of SETUP_LOCALES) expect(Object.keys(SETUP_TEXT[l]).sort()).toEqual(Object.keys(SETUP_TEXT.en).sort())
    expect(setupLocale('ko-KR')).toBe('ko')
    expect(setupLocale('zh_Hans_CN')).toBe('zh_CN')
    expect(setupLocale('es-419')).toBe('es')
    expect(setupLocale('fr-FR')).toBe('en')
    expect(setupLocale(undefined)).toBe('en')
  })
  test('the result window: apps set up and the one next step; no paths', () => {
    const ok = resultText('en', { ok: true, noBrowser: false, noExtension: false, apps: [{ app: 'claude', state: 'added', file: '/Users/kim/.claude.json' }, { app: 'codex', state: 'absent' }, { app: 'claude-desktop', state: 'added', file: '/x' }], skills: [] })
    expect(ok.ok).toBe(true)
    expect(ok.text).toContain('Claude Code and the Claude app')
    expect(ok.text).not.toContain('/Users/kim')
    expect(resultText('ko', { ok: true, noBrowser: false, noExtension: false, apps: [{ app: 'codex', state: 'absent' }], skills: [] })).toEqual({ ok: false, text: SETUP_TEXT.ko.noApp })
    expect(resultText('en', { ok: false, noBrowser: true, noExtension: false, apps: [], skills: [] }).text).toBe(SETUP_TEXT.en.noBrowser)
    expect(resultText('en', { ok: false, noBrowser: false, noExtension: false, apps: [{ app: 'claude', state: 'failed' }], skills: [] }).text).toBe(SETUP_TEXT.en.failed)
    // no skill written: the window does not mention one
    expect(ok.text).not.toContain('trina-chrome')
  })
  test('the result window names the skill and the apps that got it (docs/decisions/20261206-chrome-agent-skill.md)', () => {
    const apps = [{ app: 'claude' as const, state: 'added' as const }, { app: 'codex' as const, state: 'added' as const }]
    const both = resultText('en', { ok: true, noBrowser: false, noExtension: false, apps, skills: [{ app: 'claude', dir: '/h/.claude/skills/trina-chrome', state: 'added' }, { app: 'codex', dir: '/h/.agents/skills/trina-chrome', state: 'current' }] })
    expect(both.text).toContain('Also set up for Claude Code and Codex: a short guide')
    expect(both.text).toContain('"trina-chrome"')
    expect(both.text).not.toContain('/h/')
    // the person's own folder was left: only the app that got ours is named
    const one = resultText('ko', { ok: true, noBrowser: false, noExtension: false, apps, skills: [{ app: 'claude', dir: '/a', state: 'kept' }, { app: 'codex', dir: '/b', state: 'added' }] })
    expect(one.text).toContain('Codex에는')
    expect(one.text).not.toContain('Claude Code, Codex에는')
    for (const l of SETUP_LOCALES) expect(SETUP_TEXT[l].skill).toContain('$1')
  })
})

describe('setup mode', () => {
  let home: string
  let out: string[]
  beforeEach(() => { home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcs-'))); out = [] })
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }))
  const deps = (answers: number[] = []): SetupDeps => {
    fs.mkdirSync(path.join(home, 'bin'), { recursive: true })
    fs.mkdirSync(path.join(home, 'Library', 'Application Support', 'Google', 'Chrome'), { recursive: true })
    fs.writeFileSync(path.join(home, 'bin', 'claude'), '#!/bin/sh\n', { mode: 0o755 })
    fs.writeFileSync(path.join(home, 'self'), '#!/bin/sh\necho 0.11.0\n', { mode: 0o755 })
    return {
      paths: pathsFor(home), home, ids: [CHROME_EXTENSION_IDS.chromeStore], log: () => {}, self: path.join(home, 'self'),
      env: { platform: 'darwin', home, env: { PATH: path.join(home, 'bin') }, overrides: true },
      run: () => true, sys: 'darwin', version: '0.11.0', appName: 'x', dialogs: printDialogs((l) => out.push(l), answers), locale: 'en',
    }
  }
  test('one copy at a time; a lock whose owner is gone is taken over', () => {
    const release = takeLock(path.join(home, 'b'))!
    expect(takeLock(path.join(home, 'b'))).toBeNull()
    release()
    fs.mkdirSync(path.join(home, 'b', 'setup.lock'))
    fs.writeFileSync(path.join(home, 'b', 'setup.lock', 'pid'), '999999')
    expect(takeLock(path.join(home, 'b'))).not.toBeNull()
  })
  test('"Setting up…" at once, then the result with OK and Details; the log has the paths', async () => {
    const code = await runSetup(deps([1]))
    expect(code).toBe(0)
    expect(out[0]).toStartWith('[progress] Setting up')
    expect(out.find((l) => l.startsWith('[ask]'))).toContain('[OK | Details]')
    expect(out.at(-1)).toBe(`[show] ${pathsFor(home).log}`)
    expect(fs.readFileSync(pathsFor(home).log, 'utf8')).toContain(path.join(home, '.claude.json'))
  })
  test('opened again on a Mac: Cancel, Remove or Set up again', async () => {
    await runSetup(deps([0]))
    out = []
    expect(await runSetup(deps([1, 0]))).toBe(0)
    expect(out[0]).toContain('already set up')
    expect(out[0]).toContain('[Cancel | Remove | Set up again]')
    expect(fs.existsSync(pathsFor(home).base)).toBe(false)
  })
})

describe('the guide page', () => {
  const base = { state: 'ready' as const, clients: [], appsSetUp: true, appsBusy: false, apps: null }
  test('where the person is', () => {
    expect(guideState({ ...base, state: 'missing' })).toBe('waiting')
    expect(guideState({ ...base, state: 'blocked' })).toBe('blocked')
    expect(guideState({ ...base, state: 'mismatch', older: 'helper' })).toBe('update')
    expect(guideState({ ...base, state: 'mismatch', older: 'extension' })).toBe('extOld')
    expect(guideState({ ...base, appsSetUp: false })).toBe('apps')
    expect(guideState({ ...base, apps: [{ app: 'claude', state: 'absent' }, { app: 'codex', state: 'absent' }] })).toBe('noApp')
    expect(guideState({ ...base, apps: [{ app: 'codex', state: 'added' }] })).toBe('almost')
    expect(guideState({ ...base, clients: [{ id: 'a', name: 'Claude Code', since: 1 }] })).toBe('inUse')
  })
  test('the installer for this computer', () => {
    expect(guideOs('mac')).toBe('mac')
    expect(guideOs('cros')).toBe('other')
    // straight from the release (the trina.app redirect is the Terminal command's only)
    expect(setupDownload('0.11.0', 'mac', 'arm64')!.url).toBe('https://github.com/trina-app/trina-ax/releases/download/chrome-v0.11.0/Trina-AX-Chrome-Setup-0.11.0.dmg')
    expect(setupDownload('0.11.0', 'win', 'x86-64')!.file).toBe('Trina-AX-Chrome-Setup-0.11.0.exe')
    expect(setupDownload('0.11.0', 'linux', 'arm64')!.file).toBe('trina-chrome_0.11.0_arm64.deb')
    expect(setupDownload('0.11.0', 'linux', 'x86-64', true)!.file).toBe('trina-chrome-0.11.0-1.x86_64.rpm')
    expect(setupDownload('0.11.0', 'other', undefined)).toBeNull()
  })
  test('a connector whose person was never set up: the guide asks it once; an older connector is not asked', () => {
    expect(shouldSetUpApps({ state: 'ready', appsSetUp: false, appsBusy: false })).toBe(true)
    expect(shouldSetUpApps({ state: 'ready', appsSetUp: false, appsBusy: true })).toBe(false)
    expect(shouldSetUpApps({ state: 'missing', appsSetUp: false, appsBusy: false })).toBe(false)
    expect(shouldSetUpApps({ state: 'ready', appsSetUp: true, appsBusy: false })).toBe(false)
    expect(helperCanSetUp('0.11.0')).toBe(true)
    expect(helperCanSetUp('1.0.0')).toBe(true)
    expect(helperCanSetUp('0.10.7')).toBe(false)
    expect(helperCanSetUp(undefined)).toBe(false)
  })
  test('the apps set up, as a list', () => {
    const words = { claudeApp: 'the Claude app', and: ' and ' }
    expect(appList([{ app: 'claude', state: 'added' }, { app: 'codex', state: 'added' }, { app: 'claude-desktop', state: 'added' }], words)).toBe('Claude Code, Codex and the Claude app')
    expect(appList([{ app: 'codex', state: 'added' }, { app: 'claude', state: 'absent' }], words)).toBe('Codex')
    expect(appList(null, words)).toBe('')
  })
})

describe('the installer download (walk of 2026-12-04: a missing file left the guide waiting)', () => {
  const v = '0.13.0'
  const file = 'Trina-AX-Chrome-Setup-0.13.0.dmg'
  test('the file named in GitHub\'s answer about the release; none: null (the guide says so at once)', () => {
    expect(releaseAsset({ assets: [{ name: file, browser_download_url: `https://github.com/trina-app/trina-ax/releases/download/chrome-v${v}/${file}` }] }, v, file))
      .toBe(`https://github.com/trina-app/trina-ax/releases/download/chrome-v${v}/${file}`)
    expect(releaseAsset({ assets: [{ name: 'other.zip', browser_download_url: 'https://github.com/x' }] }, v, file)).toBeNull()
    expect(releaseAsset({ message: 'Not Found' }, v, file)).toBeNull()
    expect(releaseAsset(null, v, file)).toBeNull()
    // never another host from the answer
    expect(releaseAsset({ assets: [{ name: file, browser_download_url: 'https://evil.example/x.dmg' }] }, v, file)).toBe(`https://github.com/trina-app/trina-ax/releases/download/chrome-v${v}/${file}`)
  })
  test('the release check: every file the popup can offer, on every system', () => {
    const all = LOCAL_SETUP_FILES(v)
    for (const [os, arch, rpm] of [['mac', 'arm64', false], ['win', 'x86-64', false], ['linux', 'x86-64', false], ['linux', 'arm64', false], ['linux', 'x86-64', true], ['linux', 'arm64', true]] as const) {
      expect(all).toContain(setupDownload(v, os, arch, rpm)!.file)
    }
    expect(missingSetupFiles(v, all)).toEqual([])
    expect(missingSetupFiles(v, all.filter((f) => !f.endsWith('.exe')))).toEqual(['Trina-AX-Chrome-Setup-0.13.0.exe'])
    expect(missingSetupFiles(v, [])).toEqual(all)
  })
  test('the store job runs the check before it uploads', () => {
    const wf = fs.readFileSync(path.join(import.meta.dir, '..', '..', '.github', 'workflows', 'chrome-extension.yml'), 'utf8')
    const store = wf.slice(wf.indexOf('  chrome-store:'), wf.indexOf('  edge-store:'))
    expect(store.indexOf('bun chrome-extension/setup-files.ts')).toBeGreaterThan(0)
    expect(store.indexOf('bun chrome-extension/setup-files.ts')).toBeLessThan(store.indexOf('scripts/chrome-store/stores.ts'))
  })
  test('the double-click installer opens no profile window (each profile turns itself on)', () => {
    const src = fs.readFileSync(path.join(import.meta.dir, '..', '..', 'chrome-extension', 'local', 'src', 'setup.ts'), 'utf8')
    expect(src).toContain("profiles: 'check'")
    expect(src).not.toContain("profiles: 'installed'")
  })
})
