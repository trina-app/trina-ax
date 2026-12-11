// A phone's sheets close on a swipe down, the dialogs' sheets (ui.tsx Modal, below 640 px) and the AI picker's
// (chat/ModelPicker.tsx) as the menus' (rooms/MenuButton.tsx; lib/sheetSwipe.ts): a swipe that starts on the sheet with
// what is under the finger at its top closes it; inside a list scrolled down it scrolls the list and the sheet stays.
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
const SHOTS = process.env.SHOTS_DIR ?? 'test-results'

/** a finger down at (x, y), moved `dy` down in six steps, then up */
async function swipe(page: Page, cdp: CDPSession, x: number, y: number, dy: number) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 6 }] })
  await page.waitForTimeout(150)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
const topOf = async (l: Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + 16 } }

test('the AI picker\'s sheet goes on a swipe down', async ({ page, context }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/new')
  await page.getByTestId('composer').getByTestId('engine-picker').click()
  const sheet = page.getByTestId('engine-list')
  await expect(sheet).toBeVisible()
  const cdp = await context.newCDPSession(page)
  const at = await topOf(sheet)
  await swipe(page, cdp, at.x, at.y, 30)
  await page.waitForTimeout(300)
  await expect(sheet).toBeVisible()
  await swipe(page, cdp, at.x, at.y, 220)
  await expect(sheet).toHaveCount(0)
})

test('a dialog\'s sheet: a swipe inside its scrolled body scrolls it and the sheet stays; from the top it closes', async ({ page, context }) => {
  await reset(page)
  await signIn(page)
  // short: the new-project dialog's body scrolls
  await page.setViewportSize({ width: 390, height: 300 })
  await page.goto('/projects?new=1')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const body = dialog.locator('.overflow-y-auto').first()
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await body.evaluate((el) => { el.scrollTop = el.scrollHeight })
  const before = await body.evaluate((el) => el.scrollTop)
  expect(before).toBeGreaterThan(0)
  const cdp = await context.newCDPSession(page)
  const b = (await body.boundingBox())!
  await swipe(page, cdp, b.x + b.width / 2, b.y + 8, 160)
  await page.waitForTimeout(400)
  await expect(dialog).toBeVisible()
  expect(await body.evaluate((el) => el.scrollTop)).toBeLessThan(before)
  await page.screenshot({ path: `${SHOTS}/sheet-swipe-scrolled-390.png` })
  // from its head (nothing scrolled under the finger): it goes
  const head = await topOf(dialog)
  await swipe(page, cdp, head.x, head.y, 220)
  await expect(dialog).toHaveCount(0)
})
