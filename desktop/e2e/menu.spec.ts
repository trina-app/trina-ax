// The app menu (src/main/main.ts buildMenu, audit 2026-12-02 #45): Settings… (Cmd/Ctrl+,) opens the open team's
// Settings through its router, Help › Report a problem… opens Settings › About with the report sheet, Help has the docs,
// and "Check for updates…" checks now and says what it found every time it is chosen (updater.ts checkNow), not only
// once per version as the timer's check does.
import { expect, test, type ElectronApplication } from '@playwright/test'
import { ACME, addTeam, close, launch, newUserData, teamPage, stopLeftoverApps } from './helpers'

stopLeftoverApps()

const item = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, x) => {
    const i = Menu.getApplicationMenu()?.getMenuItemById(x)
    return i ? { label: i.label, accelerator: i.accelerator ?? null, visible: i.visible } : null
  }, id)
const click = (app: ElectronApplication, id: string) => app.evaluate(({ Menu }, x) => { Menu.getApplicationMenu()?.getMenuItemById(x)?.click() }, id)
const topLabels = (app: ElectronApplication) => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((i) => i.label) ?? [])

test('Settings…, Help (report a problem, docs) and Check for updates… are in the menu and do what they say', async () => {
  test.setTimeout(120_000)
  // the updater on, its own timer far away: only the menu checks here
  const app = await launch(newUserData('ko'), { MYCEL_DESKTOP_UPDATE_TEST: 'notice', MYCEL_DESKTOP_UPDATE_FIRST_MS: '600000' })
  try {
    // the menu is built once the first window is (createWindow)
    await expect.poll(() => item(app, 'settings')).toEqual({ label: '설정…', accelerator: 'CmdOrCtrl+,', visible: true })
    expect(await item(app, 'report-problem')).toMatchObject({ label: '문제 신고…' })
    expect(await item(app, 'docs')).toMatchObject({ label: 'Trina AX 도움말' })
    expect(await item(app, 'check-updates')).toMatchObject({ label: '업데이트 확인…' })
    expect(await topLabels(app)).toContain('도움말')

    const page = await addTeam(app, 'acme.localhost:19151', ACME)
    await page.evaluate(() => fetch('/test/login'))
    // Settings: the team page's router gets the path (as a notification's click), no reload
    await page.evaluate(() => {
      ;(window as any).__opened = []
      ;(window as any).mycelDesktop.onOpen((p: string) => (window as any).__opened.push(p))
    })
    await click(app, 'settings')
    await expect.poll(() => page.evaluate(() => (window as any).__opened)).toEqual(['/settings'])

    // Check for updates: the Mac notice of the fake server's 99.0.0, every time it is chosen (Later here)
    if (process.platform === 'darwin') {
      await app.evaluate(({ dialog }) => {
        ;(globalThis as any).__boxes = []
        dialog.showMessageBox = (async (...a: any[]) => { (globalThis as any).__boxes.push(a.length > 1 ? a[1] : a[0]); return { response: 1, checkboxChecked: false } }) as any
      })
      await click(app, 'check-updates')
      await expect.poll(() => app.evaluate(() => (globalThis as any).__boxes.length), { timeout: 20_000 }).toBe(1)
      await click(app, 'check-updates')
      await expect.poll(() => app.evaluate(() => (globalThis as any).__boxes.length), { timeout: 20_000 }).toBe(2)
      const boxes = await app.evaluate(() => (globalThis as any).__boxes as { title: string; message: string }[])
      for (const b of boxes) { expect(b.title).toBe('맥 앱 업데이트'); expect(b.message).toContain('99.0.0') }
    }

    // Report a problem: Settings › About with the sheet asked for
    await click(app, 'report-problem')
    await expect.poll(async () => (await teamPage(app, ACME)).url()).toBe(`${ACME}/settings/about?report=1`)
  } finally {
    await close(app)
  }
})
