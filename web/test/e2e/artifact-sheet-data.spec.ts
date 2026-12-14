// A dashboard bound to a sheet in Drive (docs/decisions/20261214-artifacts-sheet-dashboards.md): the viewer's line above
// the page says where the numbers come from ("… 매출 2026.xlsx에서 업데이트") with 새로고침, which asks the pages again with
// refresh=1; someone who cannot open the sheet sees a quiet note with the saved date, never the file's name, and no
// Refresh. The pages are the mock's unless $ARTIFACT_PAGES names a JSON of real ones ({ fresh, saved }: the server's
// renderer, for the owner's screenshots); screenshots go to $ARTIFACT_SHOTS when it is set.
import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const SHOTS = process.env.ARTIFACT_SHOTS
const PAGES: Record<string, string> | null = process.env.ARTIFACT_PAGES ? JSON.parse(fs.readFileSync(process.env.ARTIFACT_PAGES, 'utf8')) : null
const post = (page: Page, url: string, data: unknown = {}) => page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const framed = (page: Page) => expect(page.frameLocator('[data-testid="artifact-page-frame"] iframe').locator('body')).toBeVisible()
const FILE = '매출 2026.xlsx'

for (const size of [{ w: 1280, h: 860, name: 'desktop' }, { w: 390, h: 844, name: 'phone' }] as const) {
  test.describe(`${size.name}`, () => {
    test.use({ viewport: { width: size.w, height: size.h } })

    test('fresh from the sheet: where it came from, and Refresh reads again', async ({ page }) => {
      await reset(page, { teamLocale: 'ko', usersFollowTeam: true })
      const readAt = new Date(Date.now() - 3 * 3600_000).toISOString()
      const id = (await (await post(page, '/__test/artifact-doc', {
        path: 'users/olga/Artifacts/월별 매출 현황.tboard', kind: 'dashboard', title: '월별 매출 현황', username: 'olga',
        ...(PAGES ? { pages: [PAGES.fresh] } : {}),
        sheetData: { fresh: 3, saved: 0, readAt, files: [FILE], failed: [] },
      })).json()).id as string
      await signIn(page)
      await page.goto(`/a/${id}`)
      await framed(page)
      const line = page.getByTestId('artifact-sheet-updated')
      await expect(line).toContainText(FILE)
      await expect(page.getByTestId('artifact-sheet-note')).toHaveCount(0)
      const before = await line.textContent()
      await page.waitForTimeout(400)
      await shot(page, `sheet-fresh-${size.name}`)
      const asked = page.waitForRequest((r) => r.url().includes('/pages') && r.url().includes('refresh=1'))
      await page.getByTestId('artifact-sheet-refresh').click()
      await asked
      // the time read again is now: the line changes
      await expect(line).not.toHaveText(before ?? '')
      await expect(line).toContainText(FILE)
    })

    test('a sheet the viewer cannot open: the saved values, a quiet note, no file name, no Refresh', async ({ page }) => {
      await reset(page, { teamLocale: 'ko', usersFollowTeam: true })
      const id = (await (await post(page, '/__test/artifact-doc', {
        path: 'users/olga/Artifacts/월별 매출 현황.tboard', kind: 'dashboard', title: '월별 매출 현황', username: 'olga',
        ...(PAGES ? { pages: [PAGES.saved] } : {}),
        sheetData: { fresh: 0, saved: 3, readAt: null, files: [], failed: [], savedAt: '2026-12-11T05:00:00.000Z' },
      })).json()).id as string
      await signIn(page)
      await page.goto(`/a/${id}`)
      await framed(page)
      const note = page.getByTestId('artifact-sheet-note')
      await expect(note).toContainText('열 수 없는 파일')
      await expect(note).toContainText('12월 11일')
      await expect(page.getByTestId('artifact-sheet-data')).not.toContainText('.xlsx')
      await expect(page.getByTestId('artifact-sheet-refresh')).toHaveCount(0)
      await page.waitForTimeout(400)
      await shot(page, `sheet-no-access-${size.name}`)
    })
  })
}
