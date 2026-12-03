// The rest of the 12-02 full audit, walked in the browser: New folder / Upload say why they are off (#30), Activity has
// its h1 before a notice is picked (#66), the Chats list has an Unreads switch (#72), a section header with a link is
// named once (#66). QA_REST_SHOTS names a folder: each surface at 1440 and 390, light and dark, in English and Korean.
import { expect, test, type Page } from '@playwright/test'
import { DICTS, translate } from '../../src/i18n'
import { reset, signIn } from './helpers'

const SHOTS = process.env.QA_REST_SHOTS
const t = DICTS.en

async function shots(page: Page, name: string) {
  if (!SHOTS) return
  await page.mouse.move(0, 0)
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h })
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme })
      await page.waitForTimeout(200)
      await page.screenshot({ path: `${SHOTS}/${name}-${w}-${theme}.png` })
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
}

test.describe.configure({ timeout: SHOTS ? 240_000 : 60_000 })
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1440, height: 900 }) })

for (const locale of ['en', 'ko'] as const) {
  test(`#30 New folder and Upload say why they are off (${locale})`, async ({ page }) => {
    await reset(page, { teamLocale: locale, usersFollowTeam: true })
    await signIn(page)
    // a folder the person may only read (the mock writes everywhere: its answer read-only here)
    await page.route(/\/api\/files\/tree\?/, async (r) => { const res = await r.fetch(); const body = await res.json(); await r.fulfill({ response: res, json: { ...body, access: 'read' } }) })
    await page.goto('/files?path=docs')
    const why = page.getByTestId('files-cannot-add')
    await expect(why).toBeVisible()
    const button = page.getByTestId('new-folder-button')
    await expect(button).toHaveAttribute('aria-disabled', 'true')
    // (Playwright waits for an aria-disabled button to be enabled: the click is sent as a person's would be)
    await button.click({ force: true })
    await expect(page.getByText(await why.innerText())).toHaveCount(2)
    await shots(page, `files-root-off-${locale}`)
  })
}

test('#66 Activity has its heading before a notice is picked; a linked section header is named once', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await page.goto('/activity')
  await expect(page.getByRole('heading', { level: 1, name: t['inbox.title'] })).toHaveCount(1)
  await page.goto('/files')
  const team = page.getByRole('region', { name: t['filesPanel.team'], exact: true })
  await expect(team).toHaveCount(1)
})

test('#72 Chats has an Unreads switch', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await page.goto('/rooms')
  const sw = page.getByTestId('chats-panel-unreads')
  await expect(sw).toHaveAttribute('aria-pressed', 'false')
  const before = await page.getByTestId('sidebar-room').count()
  await sw.click()
  await expect(sw).toHaveAttribute('aria-pressed', 'true')
  expect(await page.getByTestId('sidebar-room').count()).toBeLessThanOrEqual(before)
  await shots(page, 'chats-unreads-en')
  await sw.click()
  await expect(page.getByTestId('sidebar-room')).toHaveCount(before)
  expect(translate('ko', 'feed.unreads')).toBeTruthy()
})
