// The template picker in chat (docs/decisions/20261209-artifacts-template-picker.md): "/tpick …" on the mock asks like
// ask_user with template ids (the server adds the template cards); the card shows S1 and S3 with their previews and
// "템플릿 없이"; picking S1 makes the S1 deck and its artifact card. Screenshots for the owner's review go to
// $ARTIFACT_SHOTS when it is set (dark, light, phone).
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.getByTestId('ask-card').screenshot({ path: `${SHOTS}/${name}.png` }) }
const full = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}

async function openPicker(page: Page) {
  await ask(page, '/tpick 주간 영업 보고')
  const card = page.getByTestId('ask-card')
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('data-kind', 'templates')
  await expect(card.getByTestId('template-option')).toHaveCount(2)
  // both previews load (the static files in web/public/artifact-templates)
  for (const img of await card.getByTestId('template-preview').all()) await expect.poll(() => img.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  return card
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 860 } })

  test('ask for slides: the picker shows S1, S3 and free-form; picking S1 gives the S1 artifact card', async ({ page }) => {
    await reset(page)
    const errors = watchConsole(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await signIn(page)
    const card = await openPicker(page)
    await expect(card).toContainText('어떤 템플릿으로 만들까요?')
    await expect(card.getByTestId('template-option').first()).toContainText('보고·발표')
    await expect(card.getByTestId('template-option').first()).toContainText('슬라이드 · 표지 · 목차')
    await expect(card.getByTestId('template-free')).toContainText('템플릿 없이')
    await shot(page, 'picker-light')
    await full(page, 'picker-light-chat')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(150)
    await shot(page, 'picker-dark')
    await full(page, 'picker-dark-chat')
    await page.emulateMedia({ colorScheme: 'light' })

    await card.locator('[data-testid="template-option"][data-value="S1"]').click()
    await expect(page.getByTestId('ask-card')).toHaveCount(0)
    const doc = page.getByTestId('artifact-doc-card')
    await expect(doc).toBeVisible()
    await expect(doc).toContainText('주간 영업 보고')
    await expect(doc).toContainText('v1')
    expect(realErrors(errors)).toEqual([])
  })

  test('"템플릿 없이" answers free-form: no artifact card', async ({ page }) => {
    await reset(page)
    await signIn(page)
    const card = await openPicker(page)
    await card.getByTestId('template-free').click()
    await expect(page.getByTestId('ask-card')).toHaveCount(0)
    await expect(page.getByText('템플릿 없이 자유 형식으로 만들게요.')).toBeVisible()
    await expect(page.getByTestId('artifact-doc-card')).toHaveCount(0)
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the picker at 390: two cards a row, nothing wider than the screen', async ({ page }) => {
    await reset(page)
    await signIn(page)
    const card = await openPicker(page)
    const box = (await card.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    const [a, b] = await card.getByTestId('template-option').all()
    expect(Math.round((await a!.boundingBox())!.y)).toBe(Math.round((await b!.boundingBox())!.y))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await shot(page, 'picker-phone')
    await full(page, 'picker-phone-chat')
  })
})
