// The AI picker like T3 Code's (docs/decisions/20261208-engine-picker-t3-style.md), against the mock team: the rail of
// engines (favourites, then the team's engines) › a model › a reasoning level, and the chat's request carries them; then a phone
// gets the same parts as a sheet. SHOTS_DIR=<folder>: the open picker (wide and phone, dark).
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { OWNER, reset, signIn } from './helpers'

test.use({ serviceWorkers: 'block' })

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS_DIR) return
  fs.mkdirSync(process.env.SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: path.join(process.env.SHOTS_DIR, name) })
}

const engineRequests = async (page: Page) => (await (await page.request.post('/__test/engine-requests')).json()) as { name: string; engine?: string; model?: string; effort?: string }[]

test('the rail › Claude › a model › High: the chat\'s request carries them; a phone gets a sheet', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await reset(page)
  await signIn(page, OWNER)
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Checkout' } })
  const id = ((await r.json()) as { id: string }).id
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-input')).toBeVisible()

  const picker = page.getByTestId('engine-picker')
  await picker.click()
  const panel = page.getByTestId('engine-list')
  await expect(panel).toHaveAttribute('data-layout', 'panel')
  // the rail: favourites, then the team's engines, each saying where it runs (no engine on this computer)
  await expect(page.getByTestId('rail-fav')).toBeVisible()
  await expect(page.getByTestId('rail-claude-code')).toHaveAttribute('aria-label', /팀 서버에서 실행돼요/)
  await expect(page.getByTestId('rail-codex')).toBeVisible()
  await expect(page.getByTestId('engine-rail').getByRole('tab')).toHaveCount(3)
  await expect(page.locator('[data-testid="local-mark"]')).toHaveCount(0)
  await page.getByTestId('rail-claude-code').click()
  const list = page.getByTestId('model-list')
  await expect(list.getByTestId('model-option')).toHaveCount(2)
  await page.getByTestId('model-search').fill('opus')
  await expect(list.getByTestId('model-option')).toHaveCount(1)
  await shot(page, 'picker-wide-dark.png')
  await list.getByTestId('model-option').filter({ hasText: 'Opus' }).click()
  await expect(picker).toHaveAttribute('data-engine', 'claude-code')

  // the level: Low, Medium, High (no Extra high, no Max)
  await picker.click()
  const levels = page.getByTestId('effort-row')
  await expect(levels.getByRole('option')).toHaveCount(3)
  await expect(levels.getByTestId('effort-max')).toHaveCount(0)
  await levels.getByTestId('effort-thorough').click()
  await expect(levels.getByTestId('effort-thorough')).toHaveAttribute('aria-selected', 'true')
  // no Ask / Auto-edit / Full access control anywhere
  await expect(page.getByTestId('dev-mode-picker')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // the chat's own choice went to the server: the engine, the model and the level
  await expect.poll(async () => (await engineRequests(page)).some((x) => x.engine === 'claude-code' && x.model === 'claude-opus')).toBe(true)
  await expect.poll(async () => (await engineRequests(page)).some((x) => x.effort === 'thorough')).toBe(true)

  // a phone: the same parts as a sheet
  await page.setViewportSize({ width: 390, height: 844 })
  await picker.click()
  await expect(page.getByTestId('engine-list')).toHaveAttribute('data-layout', 'sheet')
  await expect(page.getByTestId('engine-rail')).toBeVisible()
  await expect(page.getByTestId('effort-row')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await shot(page, 'picker-phone-dark.png')
})
