// Review pictures of the run card and the folder panel (docs/decisions/20261206-terminal-pane-removed.md), for the owner:
// every state in Korean and English, dark and light, at 1440x900 and at the window's minimum width. Not a check: it runs
// only with MYCEL_E2E_SHOTS=1 (CI never sets it) and writes PNGs to MYCEL_E2E_SHOTS_DIR (default .work/shots).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, bindWindow, call, close, launch, newUserData, result, signIn, stopLeftoverApps, teamPage, uuid7, view, windowShot } from './helpers'

stopLeftoverApps()
test.skip(process.env.MYCEL_E2E_SHOTS !== '1', 'review pictures: MYCEL_E2E_SHOTS=1 only')
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const OUT = process.env.MYCEL_E2E_SHOTS_DIR || join(import.meta.dirname, '.work', 'shots')
const TEAM = 'a1b2c3d4e5f60719'
const PROJECT = '0193c0de-0000-7000-8000-00000000d3e0'
/** the window's minimum width (main/app-window.ts minWidth) */
const SIZES = { wide: [1440, 900], narrow: [900, 900] } as const
const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const fake = (path: string, body?: unknown) => fetch(`http://127.0.0.1:19151${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())

async function setSize(app: ElectronApplication, page: Page, [w, h]: readonly [number, number]) {
  // the page's composer: 720 wide, centred, at the bottom (as the team page says it; the card goes just above it)
  const cw = Math.min(720, w - 64)
  await page.evaluate((b) => (window as any).mycelDesktop.terminalChat.composerBox(b), { x: Math.round((w - cw) / 2), y: h - 120, width: cw, height: 96 })
  await app.evaluate(({ BaseWindow }, [ww, hh]) => {
    const win = BaseWindow.getAllWindows().find((x) => x.contentView.children.length > 0)!
    win.setSize(ww, hh)
  }, [w, h] as [number, number])
}

/** every theme and size of one state */
async function shots(app: ElectronApplication, page: Page, state: string, locale: string) {
  for (const theme of ['dark', 'light'] as const) {
    await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t }, theme)
    // Playwright pins every page it drives to light unless told otherwise; the fake team page has no dark look of its
    // own: the web app's dark canvas for the pictures
    for (const p of app.windows()) if (p.url().startsWith('mycel-ui:')) await p.emulateMedia({ colorScheme: theme })
    await page.evaluate((d) => {
      document.documentElement.style.background = d ? '#0e0c0b' : ''
      document.documentElement.style.color = d ? '#f6f2ea' : ''
    }, theme === 'dark')
    for (const [name, size] of Object.entries(SIZES)) {
      await setSize(app, page, size)
      await page.waitForTimeout(700)
      await windowShot(app, join(OUT, `${state}-${locale}-${theme}-${name}.png`))
    }
  }
  await setSize(app, page, SIZES.wide)
}

for (const locale of ['ko', 'en'] as const) {
  test(`run card and folder panel pictures (${locale})`, async () => {
    test.setTimeout(300_000)
    mkdirSync(OUT, { recursive: true })
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-shots-')))
    const site = join(base, 'Site')
    const promo = join(base, 'Spring promo')
    mkdirSync(site)
    mkdirSync(promo)
    writeFileSync(join(site, 'clip.mov'), 'x')
    writeFileSync(join(promo, 'index.html'), '<h1>Spring promo</h1>\n')
    const chat = uuid7()
    const userData = newUserData(locale)
    writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
    writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects: { [`${TEAM}/${PROJECT}`]: promo, [`${TEAM}/chat-${chat}`]: site }, rules: {} }))
    const app = await launch(userData, { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh', MYCEL_DESKTOP_TEST_SYNC_STABLE_MS: '0', MYCEL_DESKTOP_TEST_NO_TRASH: '1' })
    try {
      const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
      await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
      const term = await card(app)
      await setSize(app, page, SIZES.wide)
      const ask = async (tool: string, args: Record<string, unknown>, chatId = chat) => {
        const c = await call(ACME, tool, args, { chatId })
        await expect(term.getByTestId('term-ask')).toBeVisible()
        return c
      }
      const deny = async (c: { callId: string }) => {
        await term.waitForTimeout(1100)
        await term.getByTestId('term-ask-deny').click()
        await result(ACME, c.callId)
        await expect(term.getByTestId('term-ask')).toHaveCount(0)
      }

      // nothing waits: nothing at the bottom of the page
      await shots(app, page, 'empty', locale)

      let c = await ask('terminal_run', { command: 'ffmpeg -i clip.mov -vf scale=1280:-2 small.mp4', description: locale === 'ko' ? '영상을 작게 줄이기' : 'Make the video smaller' })
      await expect(term.getByTestId('term-ask-always')).toBeVisible()
      await shots(app, page, 'run-always', locale)
      await deny(c)

      c = await ask('terminal_run', { command: 'rm -rf ./build/*' })
      await expect(term.getByTestId('term-ask-risk')).toHaveAttribute('data-risk', 'deletes')
      await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
      await shots(app, page, 'run-deletes', locale)
      await deny(c)

      c = await ask('terminal_run', { command: "find ~ -name '*.mov'" })
      await expect(term.getByTestId('term-ask-risk')).toHaveAttribute('data-risk', 'home')
      await shots(app, page, 'home-walk', locale)
      await deny(c)

      // a chat with no folder: the folders linked before are offered
      const loose = uuid7()
      await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), loose)
      // (a read would run with no folder: docs/decisions/20261210-free-reads-like-claude-code.md)
      c = await ask('terminal_run', { command: 'printf hi' }, loose)
      await expect(term.getByTestId('term-folder-choice')).toHaveCount(2)
      await shots(app, page, 'folder-question', locale)
      await deny(c)
      await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)

      const ticket = (await (await fetch('http://127.0.0.1:19151/test/upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'logo.png', base64: Buffer.from('png').toString('base64') }) })).json())
      c = await ask('terminal_files', { in: [ticket] })
      await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'in')
      await shots(app, page, 'files-in', locale)
      await deny(c)

      // a program left running: the folder panel under the chip
      c = await ask('terminal_run', { command: 'sleep 900' })
      await term.waitForTimeout(1100)
      await term.getByTestId('term-ask-run-confirm').click()
      await result(ACME, c.callId)
      await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 24, y: 10, width: 140, height: 30 }))
      await expect(term.getByTestId('term-running')).toHaveCount(1)
      await shots(app, page, 'panel-running', locale)
      await term.getByTestId('term-running-stop').click()
      await term.getByTestId('term-panel-close').click()
      await expect(term.getByTestId('term-panel')).toHaveCount(0)

      // the first link's question of a project folder, in the panel
      await fake('/test/sync-on', {})
      const proj = uuid7()
      await fake('/test/project-chat', { id: proj })
      await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), proj)
      c = await ask('terminal_run', { command: 'printf one' }, proj)
      await term.waitForTimeout(1100)
      await term.getByTestId('term-ask-run-confirm').click()
      await result(ACME, c.callId)
      await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 24, y: 10, width: 140, height: 30 }))
      await expect(term.getByTestId('term-link-ask')).toBeVisible()
      await shots(app, page, 'panel-link', locale)
    } finally {
      await close(app)
      await fake('/test/sync-off', {})
      if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true })
    }
  })
}
