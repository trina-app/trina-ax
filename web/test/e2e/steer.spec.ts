// A message typed during my own running answer goes into it (docs/decisions/20261207-steer-running-answer.md; the mock's
// POST /__test/steer turns it on, as a server whose engine takes it): it shows at once as my message before the answer,
// with one quiet line "답변에 전달했어요", and nothing waits. Checked at 1440 and 390, light and dark (SHOTS_DIR: the
// screenshots of each).
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const SLOW = 'slow answer please, slow slow slow slow slow slow slow slow slow slow'
const lastAnswer = (page: Page) => page.getByTestId('assistant-message').last()
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, name) })
}

for (const [w, h] of [[1440, 900], [390, 844]] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`a message sent into my running answer: one quiet line, nothing waits (${w}, ${theme})`, async ({ page }) => {
      await reset(page)
      const r = await page.request.post('/__test/steer', { data: { on: true } })
      expect(r.ok()).toBeTruthy()
      await page.setViewportSize({ width: w, height: h })
      await page.emulateMedia({ colorScheme: theme })
      const errors = watchConsole(page)
      await signIn(page)
      const input = page.getByTestId('composer-input')
      await input.fill(SLOW)
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/)
      await expect(lastAnswer(page)).toHaveAttribute('data-status', 'streaming')
      await input.fill('also add a short summary')
      await input.press('Enter')
      await expect(input).toHaveValue('')
      // my message, before the answer it went into, with its line; no waiting row
      const steered = page.getByTestId('user-message').filter({ hasText: 'also add a short summary' })
      await expect(steered).toBeVisible()
      await expect(steered.getByTestId('steered-line')).toHaveText('답변에 전달했어요')
      await expect(page.getByTestId('outbox')).toHaveCount(0)
      await expect(page.getByTestId('user-message')).toHaveCount(2)
      const order = await page.locator('[data-testid="user-message"], [data-testid="assistant-message"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
      expect(order).toEqual(['user-message', 'user-message', 'assistant-message'])
      await shot(page, `steer-${w}-${theme}-running.png`)
      await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
      // it stays, and it is not one to edit (the answer already read it)
      await expect(steered.getByTestId('steered-line')).toBeVisible()
      await expect(steered.getByTestId('edit-message')).toHaveCount(0)
      await expect(page.getByTestId('user-message')).toHaveCount(2)
      await steered.scrollIntoViewIfNeeded()
      await shot(page, `steer-${w}-${theme}-done.png`)
      expect(realErrors(errors)).toEqual([])
    })
  }
}
