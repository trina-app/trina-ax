// A chat's folder button, a folder that holds another chat's linked folder (plan
// docs/AGENTS/plan/20261221-0158-desktop-folder-pick.md): the owner picked Desktop in a new chat while Desktop/Trina was
// another chat's folder, and nothing seemed to happen. The folder panel says which folder is in the way and opens that
// chat. HOME is a temporary folder: nothing in this computer's home is touched.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { ACME, bindWindow, close, launch, newUserData, signIn, stopLeftoverApps, teamPage, uuid7, view } from './helpers'

stopLeftoverApps()

const TEAM = 'a1b2c3d4e5f6071a'
const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const chipName = (page: Awaited<ReturnType<typeof teamPage>>) => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { name: string | null }) => c.name))

test('picking Desktop while Desktop/Trina is another chat\'s folder says so and opens that chat', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-home-')))
  const desktop = join(home, 'Desktop')
  const trina = join(desktop, 'Trina')
  mkdirSync(trina, { recursive: true })
  const userData = newUserData()
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  const app = await launch(userData, { HOME: home, USERPROFILE: home, MYCEL_DESKTOP_TEST_SHELL: '/bin/sh', MYCEL_DESKTOP_TEST_NO_TRASH: '1' })
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    const term = await card(app)
    const pick = async (folder: string) => {
      await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [d] })) as any }, folder)
      await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 20, y: 12, width: 120, height: 28 }))
      await term.waitForTimeout(1100)
      await term.getByTestId('term-folder-change').click()
    }
    // the first chat links Desktop/Trina
    const first = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), first)
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { canLink: boolean }) => c.canLink))).toBe(true)
    await pick(trina)
    await expect.poll(() => chipName(page)).toBe('Trina')
    await term.keyboard.press('Escape')

    // a new chat with no folder picks Desktop: nothing is linked, and the panel says which folder is in the way
    const second = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), second)
    await expect.poll(() => chipName(page)).toBeNull()
    await pick(desktop)
    await expect(term.getByTestId('term-sync-text')).toContainText(join('~', 'Desktop', 'Trina'))
    // the panel's own Link button picks again; no second picker button
    await expect(term.getByTestId('term-folder-change')).toBeVisible()
    await expect(term.getByTestId('term-sync-choose')).toHaveCount(0)
    expect(await chipName(page)).toBeNull()
    await term.screenshot({ path: join(import.meta.dirname, '.work', 'folder-overlap.png') })
    // "Open the chat" opens the chat that uses it, where it can be unlinked
    // (the fake team page follows bridge:open as the real one does)
    await page.evaluate(() => (window as any).mycelDesktop.onOpen((p: string) => history.pushState(null, '', p)))
    await term.getByTestId('term-sync-overlap-chat').click()
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe(`/c/${first}`)
  } finally {
    await close(app)
    rmSync(home, { recursive: true, force: true })
  }
})
