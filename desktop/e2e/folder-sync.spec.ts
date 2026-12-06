// The folder sync in the desktop app (docs/decisions/20261202-folder-sync.md, "Desktop app"; main/sync/, main/terminal.ts),
// against the fake team server's small sync (fake-team-server.ts syncRoute): the app tells the page it syncs (pane
// version 4); the first run of a linked project folder asks before the folder's files go to the team; the run's result
// carries the counts for the step; a team change is written into the folder and the next run asks with no Always, the
// line on the bar; after that answer the read-only set runs with no question again; the turn-start call syncs; the pane
// shows the sync line.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, bindWindow, call, close, launch, newUserData, result, run, signIn, stopLeftoverApps, teamPage, text, uuid7, view } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const dock = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const settled = (p: Page) => p.waitForTimeout(1100)
const fake = (path: string, body?: unknown) => fetch(`http://127.0.0.1:19151${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())

test('first send asked; team changes received; pulled code asks with no Always; turn-start sync', async () => {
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
    expect(await page.evaluate(() => (window as any).mycelDesktop.browser.version)).toBe(4)
    const chat = uuid7()
    await fake('/test/project-chat', { id: chat })
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await dock(app)
    await expect(term.getByTestId('term-folder')).toBeEnabled()

    // the turn-start call before anything is linked: no question, not synced
    const early = await run(ACME, 'folder_sync', {}, { chatId: chat })
    expect(early.result.ok).toBe(false)
    await expect(term.getByTestId('term-ask')).toBeHidden()

    // the first run: the sync asks before the folder's files go to the team, then the run's own question
    const first = await call(ACME, 'terminal_run', { command: 'printf one' }, { chatId: chat })
    await expect(term.getByTestId('term-ask')).toContainText('1')
    // the team folder in words, never its path; no editor line on this question (it is on the received-code card)
    await expect(term.getByTestId('term-ask')).not.toContainText('projects/')
    await expect(term.getByTestId('term-ask-sync-note')).toBeHidden()
    await expect(term.getByTestId('term-ask-alt')).toBeHidden()
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    await expect(term.getByTestId('term-ask-line')).toHaveText('printf one')
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    const r1 = await result(ACME, first.callId)
    expect(r1.result.ok).toBe(true)
    expect((r1.result as { terminal?: { sync?: { got: number; sent: number } } }).terminal?.sync).toEqual({ got: 0, sent: 1 })
    expect((await fake('/test/sync-state')).files['index.html']).toBe('<h1>Demo</h1>\n')
    await expect(term.getByTestId('term-sync')).toBeVisible()

    // the read-only set runs with no question while nothing came from the team
    const ls = await run(ACME, 'terminal_run', { command: 'ls' }, { chatId: chat })
    expect(ls.result.ok).toBe(true)
    expect(text(ls)).toContain('without a question')

    // a team change: written into the folder, and the next run asks once, with the line and no Always
    await fake('/test/sync-put', { path: 'src/scene2.js', text: 'export const b = 2\n' })
    const pulled = await call(ACME, 'terminal_run', { command: 'ls' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-pulled')).toContainText('src/scene2.js')
    await expect(term.getByTestId('term-ask-always')).toBeHidden()
    // ls ran with no click before: asked once, and no word about Always allow (it never had one)
    // (the app's language follows the computer's: English or Korean here)
    await expect(term.getByTestId('term-ask-why')).toBeVisible()
    await expect(term.getByTestId('term-ask-why')).not.toContainText(/Always allow|항상 허용/)
    // the editor line is on this card only
    await expect(term.getByTestId('term-ask-sync-note')).toBeVisible()
    expect(readFileSync(join(folder, 'src', 'scene2.js'), 'utf8')).toBe('export const b = 2\n')
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect((await result(ACME, pulled.callId)).result.ok).toBe(true)
    // answered: the read-only set holds again
    const ls2 = await run(ACME, 'terminal_run', { command: 'ls' }, { chatId: chat })
    expect(text(ls2)).toContain('without a question')

    // the line about Always allow only where the command is normally offered one (Windows QA 12-06 N1)
    await fake('/test/sync-put', { path: 'src/scene3.js', text: 'export const c = 3\n' })
    // asked every time anyway (an install): the received-code line alone, no Always sentence
    const brew = await call(ACME, 'terminal_run', { command: 'brew install x' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-pulled')).toContainText('src/scene3.js')
    await expect(term.getByTestId('term-ask-why')).toBeHidden()
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    expect((await result(ACME, brew.callId)).result.ok).toBe(false)
    // normally offered Always allow: it says Always can't be used this time
    const node = await call(ACME, 'terminal_run', { command: 'node -v' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-pulled')).toContainText('src/scene3.js')
    await expect(term.getByTestId('term-ask-always')).toBeHidden()
    await expect(term.getByTestId('term-ask-why')).toContainText(/'Always allow' can't be used this time|'항상 허용'을 쓸 수 없어요/)
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect((await result(ACME, node.callId)).result.ok).toBe(true)

    // the turn-start call, now linked: synced; a team delete goes to the app's trash folder, not a hard delete
    await fake('/test/sync-put', { path: 'src/scene2.js', delete: true })
    const turn = await run(ACME, 'folder_sync', {}, { chatId: chat })
    expect(turn.result.ok).toBe(true)
    await expect.poll(() => { try { readFileSync(join(folder, 'src', 'scene2.js')); return true } catch { return false } }).toBe(false)
    await expect(term.getByTestId('term-ask')).toBeHidden()
  } finally {
    await close(app)
    await fake('/test/sync-off', {})
    if (folder.startsWith(realpathSync(tmpdir()))) rmSync(folder, { recursive: true, force: true })
  }
})
