// A dashboard bound to a sheet in Drive (docs/decisions/20261214-artifacts-sheet-dashboards.md): the viewer's line above
// the page says where the numbers come from ("… 매출 2026.xlsx에서 업데이트") with 새로고침, which asks the pages again with
// refresh=1; someone who cannot open the sheet sees tiles with no values and a quiet note, never the file's name, and
// no Refresh. The pages are the mock's unless $ARTIFACT_PAGES names a JSON of real ones ({ fresh, saved }: the server's
// renderer, for the owner's screenshots); screenshots go to $ARTIFACT_SHOTS when it is set.
import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const SHOTS = process.env.ARTIFACT_SHOTS
const PAGES: Record<string, string> | null = process.env.ARTIFACT_PAGES ? JSON.parse(fs.readFileSync(process.env.ARTIFACT_PAGES, 'utf8')) : null
// without $ARTIFACT_PAGES the mock drew a dashboard as three 16:9 slides ('fit'), which the server never does: its
// renderer draws one static page that scrolls (layout 'scroll'). scrollsToEnd (3150538256) needs that page, so the
// mock gets one tall page of tiles, as the server's renderer sends it.
const TILES = Array.from({ length: 12 }, (_, i) => `<div style="height:160px;margin:16px;border:1px solid #ccc;border-radius:12px">타일 ${i + 1}</div>`).join('')
const DASHBOARD_PAGE = `<!doctype html><html><body style="margin:0;font-family:sans-serif"><h1>월별 매출 현황</h1>${TILES}</body></html>`
const pagesOf = (which: 'fresh' | 'saved') => ({ pages: [PAGES ? PAGES[which] : DASHBOARD_PAGE] })
const post = (page: Page, url: string, data: unknown = {}) => page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })
/** the screen as it opens, and the whole page: the viewport made as tall as the frame's page, so nothing is cut */
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
  const frame = page.frameLocator('[data-testid="artifact-page-frame"] iframe')
  const inner = await frame.locator('html').evaluate((el) => el.scrollHeight)
  const box = await page.getByTestId('artifact-page-frame').boundingBox()
  const vp = page.viewportSize()!
  if (box && inner > box.height) {
    await page.setViewportSize({ width: vp.width, height: Math.ceil(vp.height + inner - box.height) })
    await page.waitForTimeout(300)
  }
  await page.screenshot({ path: `${SHOTS}/${name}-full.png` })
  await page.setViewportSize(vp)
}
/** the frame's page scrolls to its end: its last tile is on screen, above anything laid over the bottom */
async function scrollsToEnd(page: Page) {
  const frame = page.frameLocator('[data-testid="artifact-page-frame"] iframe')
  const html = frame.locator('html')
  await html.evaluate((el) => { el.scrollTop = el.scrollHeight })
  const scrolled = await html.evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }))
  expect(scrolled.top).toBeGreaterThanOrEqual(scrolled.max - 1)
  const fb = (await page.getByTestId('artifact-page-frame').boundingBox())!
  // the frame's bottom edge is on screen (no bar or panel covers the page's end)
  const covered = await page.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return !!el && el.tagName !== 'IFRAME' }, { x: fb.x + fb.width / 2, y: fb.y + fb.height - 4 })
  expect(covered).toBe(false)
  await html.evaluate((el) => { el.scrollTop = 0 })
}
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
        ...pagesOf('fresh'),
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
      await scrollsToEnd(page)
      await shot(page, `sheet-fresh-${size.name}`)
      const asked = page.waitForRequest((r) => r.url().includes('/pages') && r.url().includes('refresh=1'))
      await page.getByTestId('artifact-sheet-refresh').click()
      await asked
      // the time read again is now: the line changes
      await expect(line).not.toHaveText(before ?? '')
      await expect(line).toContainText(FILE)
    })

    test('a sheet the viewer cannot open: no values, a quiet note, no file name, no Refresh', async ({ page }) => {
      await reset(page, { teamLocale: 'ko', usersFollowTeam: true })
      const id = (await (await post(page, '/__test/artifact-doc', {
        path: 'users/olga/Artifacts/월별 매출 현황.tboard', kind: 'dashboard', title: '월별 매출 현황', username: 'olga',
        ...pagesOf('saved'),
        sheetData: { fresh: 0, saved: 3, hidden: 3, readAt: null, files: [], failed: [], savedAt: '2026-12-11T05:00:00.000Z' },
      })).json()).id as string
      await signIn(page)
      await page.goto(`/a/${id}`)
      await framed(page)
      const note = page.getByTestId('artifact-sheet-note')
      await expect(note).toContainText('열 수 없는 파일의 데이터는 여기에 보여 드리지 않아요')
      await expect(page.getByTestId('artifact-sheet-data')).not.toContainText('.xlsx')
      await expect(page.getByTestId('artifact-sheet-refresh')).toHaveCount(0)
      await page.waitForTimeout(400)
      await scrollsToEnd(page)
      await shot(page, `sheet-no-access-${size.name}`)
    })
  })
}
