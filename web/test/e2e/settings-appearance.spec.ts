// Settings › 화면 (docs/decisions/20261211-settings-groups-appearance.md): the theme as three picture cards in one radio
// group (one tab stop, the arrows pick), the text size and the chat width (기본 46rem / 넓게 64rem) as rows of one group
// card, each saved to the account at once; the chat column follows the width.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { ko } from '../../src/i18n/ko'
import { reset, signIn } from './helpers'

const savedPrefs = (page: Page, part: string) => page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/me') && (r.request().postData() ?? '').includes(part))
const axe = async (page: Page, sel: string) => (await new AxeBuilder({ page }).include(sel).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => v.id)

test.use({ reducedMotion: 'reduce' })

for (const scheme of ['light', 'dark'] as const) {
  test(`화면: the theme cards pick with the keyboard and save; the rows sit in one group card (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    await page.goto('/settings/appearance')
    const cards = page.getByRole('radiogroup', { name: ko['settings.theme'] })
    await expect(cards.getByRole('radio')).toHaveCount(3)
    const system = page.getByTestId('theme-system')
    await expect(system).toHaveAttribute('aria-checked', 'true')
    await expect(system).toHaveAttribute('tabindex', '0')
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('tabindex', '-1')
    // one tab stop; the arrows move and pick
    await system.focus()
    const dark = savedPrefs(page, '"theme":"dark"')
    await page.keyboard.press('End')
    await expect(page.getByTestId('theme-dark')).toBeFocused()
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).toHaveClass(/dark/)
    expect((await dark).ok()).toBe(true)
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByTestId('theme-light')).toBeFocused()
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await page.keyboard.press('Home')
    await expect(system).toHaveAttribute('aria-checked', 'true')
    // the selected card's ring is the accent, 2px
    expect(await system.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/0px 0px 0px 2px/)
    // the text size and the chat width: rows of one group card, each control on the right of its name
    const group = page.getByTestId('appearance-rows')
    await expect(group).toHaveAttribute('data-settings-group', '')
    expect(await group.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('12px')
    const name = await page.getByTestId('chat-width-row').locator('[data-setting-name]').boundingBox()
    const control = await page.getByTestId('chat-width').boundingBox()
    expect(control!.x).toBeGreaterThan(name!.x + name!.width)
    expect(Math.abs(control!.y + control!.height / 2 - (name!.y + name!.height))).toBeLessThan(24)
    expect(await axe(page, '[data-testid="appearance"]')).toEqual([])
  })
}

test('채팅 너비: 넓게 widens the chat column at once, stays after a reload and in the account, 기본 brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await reset(page)
  await signIn(page)
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: '너비' } })
  const id = ((await r.json()) as { id: string }).id
  const column = () => page.locator('[data-bottom-bar]').evaluate((el) => el.getBoundingClientRect().width)
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  // 46rem and its 1rem padding on each side
  expect(Math.round(await column())).toBe(768)

  await page.goto('/settings/appearance')
  const widths = page.getByRole('radiogroup', { name: ko['settings.chatWidth'] })
  await expect(widths.getByRole('radio', { name: ko['settings.chatWidth.default'] })).toHaveAttribute('aria-checked', 'true')
  const wide = savedPrefs(page, '"chatWidth":"wide"')
  await widths.getByRole('radio', { name: ko['settings.chatWidth.default'] }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(widths.getByRole('radio', { name: ko['settings.chatWidth.wide'] })).toHaveAttribute('aria-checked', 'true')
  await expect(widths.getByRole('radio', { name: ko['settings.chatWidth.wide'] })).toBeFocused()
  await expect(page.locator('html')).toHaveAttribute('data-chat-width', 'wide')
  expect((await wide).ok()).toBe(true)

  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  expect(Math.round(await column())).toBe(1056)
  await page.reload()
  await expect(page.getByTestId('composer-input')).toBeVisible()
  expect(Math.round(await column())).toBe(1056)
  const me = (await (await page.request.get('/api/me')).json()) as { user: { prefs: { chatWidth?: string } } }
  expect(me.user.prefs.chatWidth).toBe('wide')

  await page.goto('/settings/appearance')
  const back = savedPrefs(page, '"chatWidth":"default"')
  await widths.getByRole('radio', { name: ko['settings.chatWidth.default'] }).click()
  expect((await back).ok()).toBe(true)
  await expect(page.locator('html')).not.toHaveAttribute('data-chat-width', /./)
})

test('a phone: the theme cards fit at 390px and the chat width row is not there (a phone\'s chat is narrower than either)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'ko-KR', reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  await reset(page)
  await signIn(page)
  await page.goto('/settings/appearance')
  await expect(page.getByTestId('theme-cards')).toBeVisible()
  await expect(page.getByTestId('text-size')).toBeVisible()
  await expect(page.getByTestId('chat-width-row')).toHaveCount(0)
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  expect(sideways).toBe(false)
  for (const x of ['system', 'light', 'dark']) {
    const b = (await page.getByTestId(`theme-${x}`).boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width).toBeLessThanOrEqual(390)
    expect(b.height).toBeGreaterThanOrEqual(44)
  }
  // Korean stays at 12px or more on the cards
  const smallest = await page.getByTestId('theme-cards').evaluate((el) => Math.min(...[...el.querySelectorAll('span')].filter((s) => s.textContent?.trim()).map((s) => parseFloat(getComputedStyle(s).fontSize))))
  expect(smallest).toBeGreaterThanOrEqual(12)
  await ctx.close()
})
