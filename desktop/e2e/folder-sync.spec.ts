// The folder sync in the desktop app (docs/decisions/20261202-folder-sync.md, "Desktop app"; main/sync/, main/terminal.ts),
// against the fake team server's small sync (fake-team-server.ts syncRoute): the app tells the page it syncs (pane
// version 4); the first run of a linked project folder does not stop for the first link's question: it waits in the
// folder panel (term-link-ask, a dot on the chip) and the run goes on; Send there sends the folder's files; a team change
// is written into the folder and the next run asks with no Always, the received files on the card; after that answer the
// read-only set runs with no question again; the turn-start call syncs; the panel shows the sync line.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, bindWindow, call, close, launch, newUserData, result, run, signIn, stopLeftoverApps, teamPage, text, uuid7, view } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const settled = (p: Page) => p.waitForTimeout(1100)
const fake = (path: string, body?: unknown) => fetch(`http://127.0.0.1:19151${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())

test('first send asked in the folder panel; team changes received; pulled code asks with no Always; turn-start sync', async () => {
  const TEAM = 'a1b2c3d4e5f60719'
  const PROJECT = '0193c0de-0000-7000-8000-00000000d3e0'
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-sync-')))
  writeFileSync(join(folder, 'index.html'), '<h1>Demo</h1>\n')
  const userData = newUserData()
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects: { [`${TEAM}/${PROJECT}`]: folder }, rules: {} }))
  await fake('/test/sync-on', {})
  const app = await launch(userData, { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh', MYCEL_DESKTOP_TEST_SYNC_STABLE_MS: '0', MYCEL_DESKTOP_TEST_NO_TRASH: '1' })
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    // the app keeps folders in step (pane version 4)
    expect(await page.evaluate(() => (window as any).mycelDesktop.browser.version)).toBe(6)
    const chat = uuid7()
    await fake('/test/project-chat', { id: chat })
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await card(app)
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { name: string | null }) => c.name))).toBe(folder.split('/').pop())

    // the turn-start call before anything is linked: no question, not synced
    const early = await run(ACME, 'folder_sync', {}, { chatId: chat })
    expect(early.result.ok).toBe(false)
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // the first run: the first link's question waits in the folder panel (a dot on the chip); the run asks only itself
    const first = await call(ACME, 'terminal_run', { command: 'printf one' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-full')).toHaveText('printf one')
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    const r1 = await result(ACME, first.callId)
    expect(r1.result.ok).toBe(true)
    expect((await fake('/test/sync-state')).files['index.html']).toBeUndefined()
    // (the dot is what shows the page's chip in a chat where nothing runs: docs/decisions/20261212-folder-chip-when-needed.md)
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { dot: boolean }) => c.dot))).toBe(true)
    // the panel under the chip: the question in words (the team folder in words, never its path)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 20, y: 12, width: 120, height: 28 }))
    await expect(term.getByTestId('term-link-ask')).toHaveAttribute('data-kind', 'sync-first')
    await expect(term.getByTestId('term-link-ask')).toContainText('1')
    await expect(term.getByTestId('term-link-ask')).not.toContainText('projects/')
    await expect(term.getByTestId('term-link-team')).toHaveCount(0)
    // the question alone says what comes next: no "syncs from the next run" line beside it (QA 12-15)
    await expect(term.getByTestId('term-sync')).toHaveCount(0)
    await term.getByTestId('term-link-yes').click()
    await expect.poll(async () => (await fake('/test/sync-state')).files['index.html']).toBe('<h1>Demo</h1>\n')
    await expect(term.getByTestId('term-link-ask')).toHaveCount(0)
    await expect(term.getByTestId('term-sync')).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { dot: boolean }) => c.dot))).toBe(false)
    // answered, nothing running, Trina's own sync (not GitHub): nothing left that shows the chip
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip())).toMatchObject({ dot: false, running: 0 })
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { github?: boolean }) => c.github))).toBeUndefined()
    await term.getByTestId('term-panel-close').click()
    await expect(term.getByTestId('term-panel')).toHaveCount(0)

    // the read-only set runs with no question while nothing came from the team
    const ls = await run(ACME, 'terminal_run', { command: 'ls' }, { chatId: chat })
    expect(ls.result.ok).toBe(true)
    expect(text(ls)).toContain('without a question')

    // a team change: written into the folder; a read still runs with no question (it runs none of the received files;
    // docs/decisions/20261210-free-reads-like-claude-code.md)
    await fake('/test/sync-put', { path: 'src/scene2.js', text: 'export const b = 2\n' })
    const read = await run(ACME, 'terminal_run', { command: 'ls src' }, { chatId: chat })
    expect(read.result.ok).toBe(true)
    expect(text(read)).toContain('without a question')
    expect(text(read)).toContain('scene2.js')
    await expect(term.getByTestId('term-ask')).toHaveCount(0)
    // a plain command that runs none of the folder's code: its usual card, with Always, and no word about team files
    // (asks audit #4)
    const plainRun = await call(ACME, 'terminal_run', { command: 'printf two' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-full')).toHaveText('printf two')
    await expect(term.getByTestId('term-ask-pulled')).toHaveCount(0)
    await expect(term.getByTestId('term-ask-always')).toHaveCount(1)
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect((await result(ACME, plainRun.callId)).result.ok).toBe(true)
    // a line that runs the folder's code asks once, with the team's files named, Always offered and the editor line
    const pulled = await call(ACME, 'terminal_run', { command: 'npm --version' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-pulled')).toContainText('src/scene2.js')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(1)
    await expect(term.getByTestId('term-ask-pulled')).not.toContainText(/'Always allow' can't be used this time|'항상 허용'을 쓸 수 없어요/)
    await expect(term.getByTestId('term-ask-pulled')).toContainText('편집기')
    await expect(term.getByTestId('term-ask-why')).toHaveCount(0)
    expect(readFileSync(join(folder, 'src', 'scene2.js'), 'utf8')).toBe('export const b = 2\n')
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect((await result(ACME, pulled.callId)).result.ok).toBe(true)
    // answered: the read-only set holds, as before
    const ls2 = await run(ACME, 'terminal_run', { command: 'ls' }, { chatId: chat })
    expect(text(ls2)).toContain('without a question')

    // an install of the folder's packages: the received-code line, no Always (installs never get one)
    await fake('/test/sync-put', { path: 'src/scene3.js', text: 'export const c = 3\n' })
    const install = await call(ACME, 'terminal_run', { command: 'npm install x' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-pulled')).toContainText('src/scene3.js')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
    await expect(term.getByTestId('term-ask-pulled')).not.toContainText(/Always allow|항상 허용|물어봐요/)
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    expect((await result(ACME, install.callId)).result.ok).toBe(false)
    // a runner: asked with the files named, and Always offered
    const node = await call(ACME, 'terminal_run', { command: 'node -v' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-pulled')).toContainText('src/scene3.js')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(1)
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect((await result(ACME, node.callId)).result.ok).toBe(true)

    // the turn-start call, now linked: synced; a team delete goes to the app's trash folder, not a hard delete
    await fake('/test/sync-put', { path: 'src/scene2.js', delete: true })
    const turn = await run(ACME, 'folder_sync', {}, { chatId: chat })
    expect(turn.result.ok).toBe(true)
    await expect.poll(() => { try { readFileSync(join(folder, 'src', 'scene2.js')); return true } catch { return false } }).toBe(false)
    await expect(term.getByTestId('term-ask')).toHaveCount(0)
  } finally {
    await close(app)
    await fake('/test/sync-off', {})
    if (folder.startsWith(realpathSync(tmpdir()))) rmSync(folder, { recursive: true, force: true })
  }
})
