// Three cosmetic fixes from the 0.51.0 UI walk (docs/AGENTS/plan/20261213-1707-polish-0510-walk.md), at 1440 and 390:
// a catalog tile whose reason line sits under a two-line name drops the line (components/catalog/CatalogPicker.tsx);
// an empty catalog search says "no results" once, with no "0 apps"; the Share dialog's "who opens the link" line takes
// at most two lines on a phone (components/ShareCopyLink.tsx). SHOT_DIR keeps screenshots, light and dark.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { ROOM_ID, routeRoom } from './rooms-mock'
import { routeRoomApps } from './room-apps-mock'

const H = { [CSRF_HEADER]: '1' }
const SHOTS = process.env.SHOT_DIR

async function shots(page: Page, name: string) {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

for (const width of [1440, 390]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: width < 768 ? 844 : 900 } })

    test('catalog: a reason line never sits under a two-line name', async ({ page }) => {
      await reset(page)
      await signIn(page)
      await page.goto('/connectors')
      await page.getByTestId('connector-show-all').click()
      const tiles = page.getByTestId('connector-list').getByTestId('connector-open')
      await expect(tiles.first()).toBeVisible()
      // Chrome DevTools: a two-line name and a reason (desktop app only) in four columns
      const devtools = page.locator('[data-testid="connector-card"][data-id="chrome-devtools"]')
      await devtools.scrollIntoViewIfNeeded()
      await shots(page, `catalog-tiles-${width}`)
      // every tile: its text block is at most three short lines (a one-line name and a two-line reason) or a two-line
      // name alone; a visible line never starts below the name's second line
      const bad = await tiles.evaluateAll((els) => els.flatMap((el) => {
        const name = el.querySelector('.font-medium') as HTMLElement | null
        const line = el.querySelector('.text-faint') as HTMLElement | null
        if (!name || !line) return []
        const box = (line.closest('[data-tile-text]') ?? line.parentElement!) as HTMLElement
        const nameLines = Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight))
        const lb = line.getBoundingClientRect(), bb = box.getBoundingClientRect()
        const shown = lb.height > 0 && lb.top < bb.bottom - 1 && lb.left < bb.right - 1
        return nameLines >= 2 && shown ? [el.textContent] : []
      }))
      expect(bad).toEqual([])
    })

    test('catalog: an empty search says no results, no "0 apps"', async ({ page }) => {
      await reset(page)
      if (width >= 768) {
        // Admin › Add (a computer's button): its count is said to a screen reader
        await signIn(page)
        await page.goto('/admin/connectors')
        await page.getByTestId('integration-add').click()
        await page.getByTestId('integration-pick-search').fill('zzqqxx')
        await expect(page.getByTestId('integration-pick-none')).toBeVisible()
        await shots(page, `catalog-empty-${width}`)
        await expect(page.getByTestId('integration-pick-none')).toHaveText('“zzqqxx” 검색 결과가 없어요')
        await expect(page.getByTestId('integration-pick-count')).toHaveText('')
        await page.getByTestId('integration-pick-search').fill('notion')
        await expect(page.getByTestId('integration-pick-count')).toHaveText('앱 1개')
        return
      }
      // a phone: a room's Add an app (the same picker; its catch-all "other app" closes the grid, the way out)
      await routeRoom(page, { kind: 'team', members: [{ id: 'mina', name: 'Mina' }], messages: [], room: { name: 'dev' } })
      await routeRoomApps(page, { apps: [] })
      await signIn(page)
      await page.goto(`/rooms/${ROOM_ID}`)
      await page.getByTestId('room-menu').first().click()
      await page.getByTestId('room-menu-apps').click()
      await page.getByTestId('apps-picker-search').fill('zzqqxx')
      await expect(page.getByTestId('apps-picker-none')).toBeVisible()
      await shots(page, `catalog-empty-${width}`)
      await expect(page.getByTestId('apps-picker-none')).toHaveText('“zzqqxx” 검색 결과가 없어요')
    })

    test('share: the link line is at most two lines', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
      expect((await page.request.patch(`/api/chats/${chat.id}`, { headers: H, data: { title: 'Edit line in PDF' } })).ok()).toBeTruthy()
      await page.goto(`/c/${chat.id}`)
      await page.getByTestId('chat-share').click()
      const who = page.getByRole('dialog').getByTestId('chat-share-copy-link-who')
      await expect(who).toBeVisible()
      await shots(page, `share-${width}`)
      const lines = await who.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
      expect(lines).toBeLessThanOrEqual(2)
    })
  })
}
