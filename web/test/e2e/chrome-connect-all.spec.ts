// Settings › AI browser in the desktop app: Connect all with a profile that has no extension yet (the walk of
// 2026-12-04, docs/decisions/20261204-chrome-profile-auto-on.md). Before: Connect all skipped it without a word, and
// after the person added the extension they had to press Connect again. Now: its store page opens with the others, the
// row says it connects by itself, and it does as soon as the extension is in (the app reads the profiles every 3 s).
// A stand-in desktop bridge; the app's own side (opening profiles) is desktop/src/main/chrome-profiles.ts.
// With SHOTS_DIR set, each state is saved in ko/en × light/dark.
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const SHOTS = process.env.SHOTS_DIR

async function bridge(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, any>
    const noop = () => {}
    const calls: unknown[] = []
    const profiles = [
      { browser: 'chrome', dir: 'Default', name: 'Work', email: 'owner@work.example', installed: true },
      { browser: 'chrome', dir: 'Profile 1', name: 'Home', email: 'owner@home.example', installed: true },
      { browser: 'chrome', dir: 'Profile 2', name: 'Person 2', installed: false },
    ]
    w.__chromeCalls = calls
    w.__install = (dir: string) => { profiles.find((p) => p.dir === dir)!.installed = true }
    w.mycelDesktop = {
      bridgeVersion: 1, appVersion: '0.21.0', platform: 'darwin',
      browser: { run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [], error: 'no pane' }), cancel: noop },
      pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
      connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: location.origin, fingerprintMismatch: false }), onChange: () => noop },
      notify: noop,
      chromeProfiles: {
        list: async () => profiles.map((p) => ({ ...p })),
        connect: async (p: { dir: string }) => { calls.push(p.dir); return profiles.find((x) => x.dir === p.dir)!.installed ? 'pair' : 'store' },
        onPairRequest: () => noop,
        onLinked: () => noop,
      },
    }
  })
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(300)
    await page.getByTestId('chrome-link').screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

for (const lang of ['ko', 'en'] as const) {
  test(`Connect all with a profile without the extension: store page, then it connects by itself (${lang})`, async ({ page }) => {
    await reset(page, { teamLocale: lang, usersFollowTeam: true })
    const errors = watchConsole(page)
    await bridge(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto('/settings/browser')
    const list = page.getByTestId('chrome-profiles')
    await expect(list.getByTestId('chrome-profile-row')).toHaveCount(3)
    // the row without the extension says why, and its button says what it does
    const missing = list.getByTestId('chrome-profile-row').filter({ hasText: 'Person 2' })
    await expect(missing.getByTestId('chrome-profile-why')).toHaveText(lang === 'ko' ? '확장이 없어서 아직 연결 못 했어요' : 'No extension yet, so not connected')
    await expect(missing.getByTestId('chrome-profile-connect')).toHaveText(lang === 'ko' ? 'Chrome에 확장 추가하기' : 'Add to Chrome')
    await shots(page, `F1-settings-before-connect-all-${lang}`)
    // one click: every profile, the one without the extension on its store page
    await list.getByTestId('chrome-profiles-all').click()
    const calls = () => page.evaluate(() => (window as unknown as { __chromeCalls: string[] }).__chromeCalls)
    await expect.poll(calls, { timeout: 15_000 }).toEqual(['Default', 'Profile 1', 'Profile 2'])
    await expect(page.getByTestId('toast').filter({ hasText: lang === 'ko' ? '스토어 페이지' : 'store page' })).toBeVisible()
    await expect(missing.getByTestId('chrome-profile-why')).toHaveText(lang === 'ko' ? 'Chrome에 추가하면 바로 연결돼요' : 'Connects by itself once you add it in Chrome')
    await shots(page, `F2-settings-waiting-for-extension-${lang}`)
    // the person presses Add to Chrome in the store tab (two clicks there): no click back here
    await page.evaluate(() => (window as unknown as { __install(d: string): void }).__install('Profile 2'))
    await expect.poll(calls, { timeout: 10_000 }).toEqual(['Default', 'Profile 1', 'Profile 2', 'Profile 2'])
    expect(realErrors(errors)).toEqual([])
  })
}
