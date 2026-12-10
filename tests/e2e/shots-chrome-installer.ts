// UI shots of the installer flow (docs/decisions/20261202-chrome-local-installer.md) for the pull request: the popup's
// first screen and the guide page per system (the system chrome.runtime.getPlatformInfo reports, replaced in the page and
// the worker), and the guide once the program is set up and once an AI session joined (a real helper: the Mac program in
// setup mode into a throwaway HOME). English and Korean, light and dark, 1440 wide. Never the real HOME or profiles.
// Run: bun chrome-extension/build.ts && bun chrome-extension/local/build.ts --only=darwin-arm64,darwin-x64 &&
//      bun tests/e2e/shots-chrome-installer.ts <out folder>
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'

const OUT = process.argv[2] ?? path.join(os.tmpdir(), 'chrome-installer-shots')
const ROOT = path.join(import.meta.dir, '..', '..')
const EXT = path.join(ROOT, 'chrome-extension', 'dist')
const LOCAL = path.join(ROOT, 'chrome-extension', 'local', 'dist')
const DEV = CHROME_EXTENSION_IDS.dev
fs.mkdirSync(OUT, { recursive: true })

const fakeOs = (os: string) => `(() => { const real = chrome.runtime.getPlatformInfo.bind(chrome.runtime); chrome.runtime.getPlatformInfo = async () => ({ ...(await real()), os: ${JSON.stringify(os)}, arch: 'x86-64' }) })()`

async function run(lang: 'en' | 'ko') {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tsh-')))
  const ud = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tsh-ud-')))
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
  fs.mkdirSync(path.join(home, '.trina-chrome'), { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(home, '.trina-chrome', 'dev'), 'x')
  const fake = path.join(home, 'fakebin')
  fs.mkdirSync(fake)
  for (const n of ['claude', 'codex']) fs.writeFileSync(path.join(fake, n), '#!/bin/sh\n', { mode: 0o755 })
  const env = { HOME: home, PATH: `${fake}:/usr/bin:/bin`, MYCEL_CHROME_DATA_DIRS: `chrome=${ud}`, MYCEL_CHROME_BINARIES: `chrome=${chromium.executablePath()}`, TRINA_CHROME_NO_DIALOG: '1' }
  const ctx: BrowserContext = await chromium.launchPersistentContext(ud, {
    headless: false, viewport: { width: 1440, height: 900 }, locale: lang === 'ko' ? 'ko-KR' : 'en-US',
    args: [`--lang=${lang === 'ko' ? 'ko' : 'en-US'}`, '--host-resolver-rules=MAP trina.app 0.0.0.0', `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`, '--window-position=-3000,-3000'],
    env: { ...process.env, MYCEL_CHROME_DATA_DIRS: env.MYCEL_CHROME_DATA_DIRS, MYCEL_CHROME_BINARIES: env.MYCEL_CHROME_BINARIES },
  })
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker')
  // the extension's own language choice (Chrome's UI language on a Mac follows the system, not --lang)
  await sw.evaluate((l) => chrome.storage.local.set({ uiLocale: l }), lang)
  const shot = async (p: Page, name: string, sel = 'main') => {
    for (const scheme of ['light', 'dark'] as const) {
      await p.emulateMedia({ colorScheme: scheme })
      await p.waitForTimeout(300)
      await p.locator(sel).screenshot({ path: path.join(OUT, `${name}-${lang}-${scheme}.png`) })
    }
  }
  for (const os of ['mac', 'win', 'linux']) {
    await sw.evaluate(fakeOs(os))
    const popup = await ctx.newPage()
    await popup.goto(`chrome-extension://${DEV}/popup.html`)
    await popup.waitForSelector('[data-testid=local-download]')
    await shot(popup, `popup-first-${os}`)
    await popup.close()
    const guide = await ctx.newPage()
    await guide.addInitScript(fakeOs(os))
    await guide.goto(`chrome-extension://${DEV}/setup.html`)
    await guide.waitForSelector('.state')
    await shot(guide, `guide-waiting-${os}`)
    await guide.close()
  }
  // the real thing on this Mac: the installer in setup mode, the guide notices, then an AI session joins
  await sw.evaluate(fakeOs('mac'))
  const guide = await ctx.newPage()
  await guide.goto(`chrome-extension://${DEV}/setup.html`)
  const program = path.join(LOCAL, `trina-chrome-darwin-${process.arch === 'arm64' ? 'arm64' : 'x64'}`)
  spawnSync(program, ['setup'], { env, timeout: 120_000 })
  await guide.waitForSelector('.state.ok', { timeout: 60_000 })
  await shot(guide, 'guide-almost-mac')
  const mcp = spawn(path.join(home, '.trina-chrome', 'bin', 'trina-chrome'), ['mcp'], { env, stdio: ['pipe', 'pipe', 'ignore'] })
  mcp.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } } })}\n`)
  mcp.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_browser_profiles', arguments: {} } })}\n`)
  await guide.waitForFunction(() => document.querySelector('.state.ok')?.textContent?.replace(/\u00a0/g, ' ').includes('Claude Code') && !!document.querySelector('button.primary'), undefined, { timeout: 30_000 })
  await shot(guide, 'guide-in-use')
  const popup = await ctx.newPage()
  await popup.goto(`chrome-extension://${DEV}/popup.html`)
  await popup.waitForTimeout(1500)
  await shot(popup, 'popup-ready')
  mcp.stdin!.end()
  await ctx.close()
  for (const d of [home, ud]) fs.rmSync(d, { recursive: true, force: true })
}

await run('en')
await run('ko')
console.log(`shots in ${OUT}`)
