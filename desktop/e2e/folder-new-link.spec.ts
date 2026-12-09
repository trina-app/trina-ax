// A private chat with no folder yet (docs/decisions/20261206-chat-folder-first.md, 20261205-folder-sync-solo.md), the
// owner's case of 12-09: the AI names the chat during its first answer, then asks for a folder; "New folder" makes
// ~/Trina/<the chat's name as it is then> (the AI's title counts, the opening words of the first message never do).
// The next run's first-link question waits in the folder panel; Send there says at once that it is sending, also while
// the team server keeps the sync waiting (a private chat's folder waits behind the person's running commands there),
// and a sync that stops before it took the answer gives the question back. HOME is a temporary folder: nothing in this
// computer's home is touched.
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { ACME, bindWindow, call, close, launch, newUserData, result, run, signIn, stopLeftoverApps, teamPage, uuid7, view } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const TEAM = 'a1b2c3d4e5f6071a'
const TITLE = '트리숲 10초 소개영상 제작'
const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const panelView = (app: ElectronApplication) => view(app, (u) => u.endsWith('/folder-panel.html'))
const fake = (path: string, body?: unknown) => fetch(`http://127.0.0.1:19151${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())

test('New folder in a private chat takes the AI title; Send in the folder panel answers at once', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-home-')))
  const userData = newUserData()
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  // the first run before the team server answers the sync (it is not linked then: a sync that failed once)
  await fake('/test/sync-off', {})
  const app = await launch(userData, { HOME: home, MYCEL_DESKTOP_TEST_SHELL: '/bin/sh', MYCEL_DESKTOP_TEST_SYNC_STABLE_MS: '0', MYCEL_DESKTOP_TEST_NO_TRASH: '1' })
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    // the chat opens with its placeholder title (the first message's opening words: no name)
    const chat = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await card(app)
    const side = await panelView(app)
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { canLink: boolean }) => c.canLink))).toBe(true)
    // then the AI names it (title_source 'ai', sent as Chat.titleNamed) while the chat stays open
    await fake('/test/chat-title', { id: chat, title: TITLE, titleNamed: true })

    const first = await call(ACME, 'terminal_run', { command: 'printf data > clip.mp4' }, { chatId: chat })
    await expect(term.getByTestId('term-folder-new')).toBeVisible()
    await term.waitForTimeout(1100)
    await term.getByTestId('term-folder-new').click()
    await expect(term.getByTestId('term-ask-full')).toHaveText('printf data > clip.mp4')
    await term.waitForTimeout(1100)
    await term.getByTestId('term-ask-run-confirm').click()
    expect((await result(ACME, first.callId)).result.ok).toBe(true)
    // named after the chat as it is now, not "새 작업 폴더 1"
    expect(existsSync(join(home, 'Trina', TITLE, 'clip.mp4'))).toBe(true)
    expect(existsSync(join(home, 'Trina', '새 작업 폴더 1'))).toBe(false)

    // the next run: the team server answers now; the first link's question waits in the panel
    await fake('/test/sync-on', {})
    await fake('/test/sync-folder', { folder: `users/owner/동기화/${TITLE}` })
    const ls = await run(ACME, 'terminal_run', { command: 'ls' }, { chatId: chat })
    expect(ls.result.ok).toBe(true)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 20, y: 12, width: 120, height: 28 }))
    const ask = side.getByTestId('term-link-ask')
    await expect(ask).toHaveAttribute('data-kind', 'sync-first')
    await side.waitForTimeout(1100)

    // Send while the team server keeps the sync waiting, then the server goes away: it says it sends at once, the
    // buttons are off (a second press starts nothing), and the question comes back when the sync stopped
    await fake('/test/sync-hold', {})
    await side.getByTestId('term-link-yes').click()
    await expect(ask).toHaveAttribute('data-sending', 'true', { timeout: 1500 })
    await expect(side.getByTestId('term-link-yes')).toHaveText('올리는 중…')
    await expect(side.getByTestId('term-link-yes')).toBeDisabled()
    await expect(side.getByTestId('term-link-no')).toBeDisabled()
    await side.waitForTimeout(1500)
    await expect(side.getByTestId('term-link-yes')).toBeDisabled()
    await fake('/test/sync-off', {})
    await expect(ask).not.toHaveAttribute('data-sending', 'true', { timeout: 15_000 })
    await expect(side.getByTestId('term-link-yes')).toHaveText('올리기')
    await expect(side.getByTestId('term-link-yes')).toBeEnabled()

    // again, with the server back and slow: sending, then sent once it answers
    await fake('/test/sync-on', {})
    await fake('/test/sync-folder', { folder: `users/owner/동기화/${TITLE}` })
    await fake('/test/sync-hold', {})
    await side.getByTestId('term-link-yes').click()
    await expect(ask).toHaveAttribute('data-sending', 'true', { timeout: 1500 })
    await side.waitForTimeout(1000)
    expect((await fake('/test/sync-state')).files['clip.mp4']).toBeUndefined()
    await fake('/test/sync-release', {})
    await expect.poll(async () => (await fake('/test/sync-state')).files['clip.mp4'], { timeout: 15_000 }).toBe('data')
    await expect(ask).toHaveCount(0)
    expect((await fake('/test/sync-state')).sends).toHaveLength(1)
  } finally {
    await close(app)
    await fake('/test/sync-off', {})
    rmSync(home, { recursive: true, force: true })
  }
})
