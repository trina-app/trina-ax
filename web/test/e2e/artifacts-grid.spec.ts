// Artifacts in Files' grid (docs/decisions/20261209-artifacts-drive-grid.md): a folder with artifacts, pictures and
// documents shows the sections 폴더 / 아티팩트 / 사진 / 문서 in that order; an artifact's card shows the server's first-page
// thumbnail (GET /api/files/thumb), its kind badge, its title without the extension and its version; a document or
// dashboard without a renderer shows the kind's placeholder; a card opens the viewer /a/<id>, and so does its row in the
// list (with the kind's icon). Screenshots for the owner's review go to $ARTIFACT_SHOTS when it is set.
import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const ROOT = path.join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'exif')
const THUMBS = path.join(import.meta.dirname, 'fixtures', 'artifacts')
const b64 = (file: string) => fs.readFileSync(file).toString('base64')
const post = (page: Page, url: string, data: unknown = {}) => page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })
const card = (page: Page, name: string) => page.getByTestId('file-card').filter({ hasText: name })
const D = 'marketing/주간 자료'

async function seed(page: Page): Promise<Record<string, string>> {
  const ids: Record<string, string> = {}
  const doc = async (name: string, kind: string, thumb: string | null, versions = 1) => {
    const r = await post(page, '/__test/artifact-doc', { path: `${D}/${name}`, kind, versions, ...(thumb ? { thumb: b64(path.join(THUMBS, thumb)) } : {}) })
    expect(r.ok()).toBeTruthy()
    ids[name] = (await r.json()).id
  }
  await doc('주간 영업 보고.tslides', 'slides', 'slides-weekly.png', 3)
  await doc('2026 4분기 지역별 매출.tslides', 'slides', 'slides-q4.png', 2)
  await doc('Trina AX 2.0 출시 계획.tslides', 'slides', 'slides-launch.png')
  await doc('12월 2주차 회의록.tdoc', 'document', null)
  await doc('KPI 한눈에.tboard', 'dashboard', null, 4)
  for (const [name, file] of [['현장 사진 1.jpg', 'photo-gps.jpg'], ['메뉴판 스캔.png', 'photo-text.png']] as const)
    expect((await post(page, '/__test/file', { path: `${D}/${name}`, base64: b64(path.join(ROOT, file)) })).ok()).toBeTruthy()
  for (const [name, text] of [['견적서.pdf', '%PDF-1.4\n'], ['매출 정리.xlsx', 'PK'], ['원본/readme.md', '# 원본\n'], ['Artifacts/readme.md', '# a\n']] as const)
    expect((await post(page, '/__test/file', { path: `${D}/${name}`, text })).ok()).toBeTruthy()
  return ids
}

async function gridReady(page: Page) {
  for (const name of ['주간 영업 보고', '2026 4분기', 'Trina AX 2.0']) {
    const img = card(page, name).getByTestId('file-card-thumb')
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
  }
}

test('artifacts get their own section in the grid; a card and a list row open the viewer', async ({ page }) => {
  const thumbs: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/files/thumb')) thumbs.push(decodeURIComponent(new URL(r.url()).searchParams.get('path') ?? '')) })
  await reset(page)
  // a thumbnail is asked for only where one can be drawn (slides); nothing answers it with an error
  const failed: string[] = []
  page.on('response', (r) => { if (r.url().includes('/api/files/thumb') && r.status() >= 400) failed.push(`${r.status()} ${r.url()}`) })
  await signIn(page)
  const ids = await seed(page)
  await page.goto(`/files?path=${encodeURIComponent(D)}`)
  await page.getByTestId('files-layout-grid').click()
  await expect(page.getByTestId('file-grid')).toBeVisible()

  // the sections in order: folders, artifacts, pictures, documents
  expect(await page.getByTestId('file-grid').locator('section').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))).toEqual(['file-grid-folders', 'file-grid-artifacts', 'file-grid-pictures', 'file-grid-docs'])
  const arts = page.getByTestId('file-grid-artifacts')
  await expect(arts.locator('h2')).toHaveText('아티팩트')
  await expect(arts.getByTestId('file-card')).toHaveCount(5)
  await gridReady(page)

  // a slides card: the thumbnail, the kind badge, the title without the extension, the version and time
  const weekly = card(page, '주간 영업 보고')
  await expect(weekly).toHaveAttribute('data-kind', 'artifact')
  await expect(weekly.getByTestId('artifact-kind')).toHaveText('슬라이드')
  await expect(weekly.getByTestId('file-card-name')).toHaveText('주간 영업 보고')
  await expect(weekly.getByTestId('file-card-meta')).toContainText(/^v3 · /)
  // the preview is 16:9
  const box = (await weekly.getByTestId('file-card-preview').boundingBox())!
  expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.05)
  // a document and a dashboard: the kind's placeholder (no renderer yet), the badge, the version
  const minutes = card(page, '회의록')
  await expect(minutes.getByTestId('file-card-preview')).toHaveAttribute('data-preview', 'placeholder')
  await expect(minutes.getByTestId('artifact-kind')).toHaveText('문서')
  const board = card(page, 'KPI 한눈에')
  await expect(board.getByTestId('artifact-kind')).toHaveText('대시보드')
  await expect(board.getByTestId('file-card-meta')).toContainText(/^v4 · /)
  // pictures and documents keep their own sections
  await expect(page.getByTestId('file-grid-pictures').getByTestId('file-card')).toHaveCount(2)
  await expect(page.getByTestId('file-grid-docs').getByTestId('file-card')).toHaveCount(2)
  expect(thumbs.filter((p) => p.endsWith('.tslides')).length).toBeGreaterThanOrEqual(3)

  await page.mouse.move(0, 0)
  await page.emulateMedia({ colorScheme: 'light' })
  await gridReady(page)
  await shot(page, 'grid-1440-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await gridReady(page)
  await shot(page, 'grid-1440-dark')
  await page.setViewportSize({ width: 390, height: 844 })
  await arts.scrollIntoViewIfNeeded()
  await gridReady(page)
  await shot(page, 'grid-390-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await gridReady(page)
  await shot(page, 'grid-390-light')
  await page.setViewportSize({ width: 1440, height: 900 })

  // a card opens the viewer, not the file panel
  await weekly.locator('[data-card-focus]').click()
  await expect(page).toHaveURL(new RegExp(`/a/${ids['주간 영업 보고.tslides']}$`))
  await expect(page.getByTestId('artifact-view-title')).toHaveText('주간 영업 보고')

  // in the list, an artifact row has the kind's icon and opens the viewer too
  await page.goto(`/files?path=${encodeURIComponent(D)}`)
  await page.getByTestId('files-layout-list').click()
  const row = page.getByTestId('file-table').locator('tr').filter({ hasText: '2026 4분기 지역별 매출.tslides' })
  await expect(row).toBeVisible()
  await row.getByText('2026 4분기 지역별 매출.tslides').click()
  await expect(page).toHaveURL(new RegExp(`/a/${ids['2026 4분기 지역별 매출.tslides']}$`))
  expect(failed).toEqual([])
  expect(thumbs.some((p) => p.endsWith('.tdoc') || p.endsWith('.tboard'))).toBe(false)
})
