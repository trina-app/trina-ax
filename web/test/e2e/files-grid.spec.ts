// Files' grid view (docs/decisions/20261209-files-grid-view.md): the list stays the default; the switch in the header
// shows the folder as cards and is kept per person and place; a picture's card shows the server's thumbnail
// (GET /api/files/thumb), a document or PDF its type tile, a folder its folder tile; a card opens, selects (its checkbox,
// Space) and has the row's ⋯ menu; the arrow keys move between cards. 최근 파일 and Shared with me have the switch too.
import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { DICTS } from '../../src/i18n'

const t = DICTS.ko
const FIX = path.join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'exif')
const b64 = (name: string) => fs.readFileSync(path.join(FIX, name)).toString('base64')
const post = (page: Page, url: string, data: unknown = {}) => page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })
const card = (page: Page, name: string) => page.getByTestId('file-card').filter({ hasText: name })

async function seed(page: Page) {
  const D = 'marketing/사진'
  for (const [name, file] of [['현장 사진 1.jpg', 'photo-gps.jpg'], ['메뉴판 스캔.png', 'photo-text.png'], ['로고 시안.webp', 'photo-meta.webp']] as const)
    expect((await post(page, '/__test/file', { path: `${D}/${name}`, base64: b64(file) })).ok()).toBeTruthy()
  for (const [name, text] of [['2026년 하반기 마케팅 예산 계획서 최종본.pdf', '%PDF-1.4\n'], ['견적서.docx', 'PK'], ['매출 정리.xlsx', 'PK'], ['발표.pptx', 'PK'], ['공문.hwp', 'HWP'], ['원본/readme.md', '# 원본\n']] as const)
    expect((await post(page, '/__test/file', { path: `${D}/${name}`, text })).ok()).toBeTruthy()
  expect((await post(page, '/__test/download-only', { path: `${D}/생성된 그림.png` })).ok()).toBeTruthy()
}

test('the grid: the switch, the cards and their previews, kept per place', async ({ page }) => {
  const thumbs: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/files/thumb')) thumbs.push(decodeURIComponent(new URL(r.url()).searchParams.get('path') ?? '')) })
  await reset(page)
  await signIn(page)
  await seed(page)
  await page.goto('/files?path=marketing%2F%EC%82%AC%EC%A7%84')
  // the list until the person picks the grid
  await expect(page.getByTestId('file-table')).toBeVisible()
  await expect(page.getByTestId('files-layout-list')).toHaveAttribute('aria-pressed', 'true')
  expect(thumbs).toEqual([])
  await page.getByTestId('files-layout-grid').click()
  await expect(page.getByTestId('file-grid')).toBeVisible()
  await expect(page.getByTestId('file-table')).toHaveCount(0)
  await expect(page.getByTestId('file-card')).toHaveCount(10)
  // pictures: the server's thumbnail, drawn
  for (const name of ['현장 사진 1.jpg', '메뉴판 스캔.png', '로고 시안.webp']) {
    const img = card(page, name).getByTestId('file-card-thumb')
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
  }
  // documents and PDFs: the type tile with the extension; a folder: the folder tile; a download-only picture: its tile,
  // and no thumbnail is asked for
  await expect(card(page, '2026년 하반기').getByTestId('file-card-preview')).toHaveAttribute('data-preview', 'tile')
  await expect(card(page, '2026년 하반기').getByTestId('file-card-tag')).toHaveText('PDF')
  await expect(card(page, '매출 정리.xlsx').getByTestId('file-card-tag')).toHaveText('XLSX')
  await expect(card(page, '원본').getByTestId('file-card-preview')).toHaveAttribute('data-preview', 'folder')
  await expect(card(page, '생성된 그림.png').getByTestId('file-card-preview')).toHaveAttribute('data-preview', 'tile')
  await expect(card(page, '생성된 그림.png').getByTestId('file-download-only')).toBeVisible()
  expect(thumbs.some((p) => p.endsWith('생성된 그림.png'))).toBe(false)
  expect(thumbs.some((p) => p.endsWith('.pdf') || p.endsWith('.docx'))).toBe(false)
  // the sections in order, folders, pictures, documents, each its own grid; a folder is a one-line pill, a document a
  // short card with its tile beside the name, a picture a tall card
  expect(await page.getByTestId('file-grid').locator('section').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))).toEqual(['file-grid-folders', 'file-grid-pictures', 'file-grid-docs'])
  await expect(page.getByTestId('file-grid-folders').getByTestId('file-card')).toHaveCount(1)
  await expect(page.getByTestId('file-grid-pictures').getByTestId('file-card')).toHaveCount(3)
  await expect(page.getByTestId('file-grid-docs').getByTestId('file-card')).toHaveCount(6)
  const height = async (name: string) => (await card(page, name).boundingBox())!.height
  expect(Math.round(await height('원본'))).toBeGreaterThanOrEqual(46)
  expect(Math.round(await height('원본'))).toBeLessThanOrEqual(52)
  expect(await height('견적서.docx')).toBeGreaterThanOrEqual(70)
  // (its meta line, the list's date and time and the size, may take a second line rather than be cut: QA 12-11)
  expect(await height('견적서.docx')).toBeLessThanOrEqual(112)
  expect(await height('현장 사진 1.jpg')).toBeGreaterThan(150)
  const tile = (await card(page, '견적서.docx').getByTestId('file-card-preview').boundingBox())!
  expect(Math.round(tile.width)).toBe(40)
  // the name on at most two lines; a meta line under it
  const name = card(page, '2026년 하반기').getByTestId('file-card-name')
  const lines = await name.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
  expect(lines).toBeLessThanOrEqual(2)
  await expect(card(page, '현장 사진 1.jpg').getByTestId('file-card-meta')).not.toBeEmpty()

  // kept over a reload, for this place only: 내 파일 and 최근 파일 are still lists
  await page.reload()
  await expect(page.getByTestId('file-grid')).toBeVisible()
  await page.getByTestId('files-panel-mine').click()
  await expect(page).toHaveURL(/path=users%2F/)
  await expect(page.getByTestId('files-layout-list')).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/files?view=recent')
  await expect(page.getByTestId('files-layout-list')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('files-layout-grid').click()
  await expect(page.getByTestId('recent-card').first()).toBeVisible()
  await page.goto('/files?path=marketing%2F%EC%82%AC%EC%A7%84')
  await page.getByTestId('files-layout-list').click()
  await expect(page.getByTestId('file-table')).toBeVisible()
  await page.goto('/files?view=recent')
  await expect(page.getByTestId('recent-grid')).toBeVisible()
})

test('a card works like its row: open, ⋯ menu, checkbox and the keyboard', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await seed(page)
  await page.goto('/files?path=marketing%2F%EC%82%AC%EC%A7%84')
  await page.getByTestId('files-layout-grid').click()
  // the ⋯ menu: the row's items
  await card(page, '견적서.docx').hover()
  await card(page, '견적서.docx').getByTestId('file-menu').click()
  await expect(page.getByRole('menuitem', { name: t['common.download'] })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: t['files.moveToTrash'] })).toBeVisible()
  await page.keyboard.press('Escape')
  // the checkbox selects, and the selection bar comes as in the list
  await card(page, '견적서.docx').hover()
  await card(page, '견적서.docx').getByTestId('file-check').check()
  await expect(page.getByTestId('bulk-count')).toBeVisible()
  await card(page, '견적서.docx').getByTestId('file-check').uncheck()
  await expect(page.getByTestId('bulk-bar')).toHaveCount(0)
  // the keyboard: arrows move between cards and across the sections in reading order, Space selects, Enter opens
  const buttons = page.getByTestId('file-grid').locator('[data-card-focus]')
  const focusedKind = () => page.evaluate(() => document.activeElement?.closest('li')?.getAttribute('data-kind'))
  await buttons.first().focus()
  expect(await focusedKind()).toBe('folder')
  await page.keyboard.press('ArrowRight')
  await expect(buttons.nth(1)).toBeFocused()
  expect(await focusedKind()).toBe('picture')
  await page.keyboard.press('ArrowUp')
  expect(await focusedKind()).toBe('folder')
  await page.keyboard.press('ArrowDown')
  expect(await focusedKind()).toBe('picture')
  await page.keyboard.press('ArrowDown')
  expect(await focusedKind()).toBe('doc')
  await page.keyboard.press('End')
  await expect(buttons.last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(buttons.first()).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Space')
  await expect(page.getByTestId('file-card').nth(1)).toHaveAttribute('data-checked', 'true')
  await expect(page.getByTestId('bulk-count')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByTestId('bulk-bar')).toHaveCount(0)
  // the first card is the folder's pill: Enter opens it
  await expect(page.getByTestId('file-card').first()).toContainText('원본')
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/path=marketing%2F%EC%82%AC%EC%A7%84%2F%EC%9B%90%EB%B3%B8/)
  // a file opens in the preview beside the list, as a row's click does
  await page.goBack()
  await card(page, '현장 사진 1.jpg').getByTestId('file-card-name').click()
  await expect(page.getByTestId('file-card').filter({ hasText: '현장 사진 1.jpg' })).toHaveAttribute('data-open', 'true')
})

test('the thumbnail route: another site\'s request is refused, a download-only file gets none', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await seed(page)
  const own = await page.request.get('/api/files/thumb?path=' + encodeURIComponent('marketing/사진/현장 사진 1.jpg'))
  expect(own.status()).toBe(200)
  const cross = await page.request.get('/api/files/thumb?path=' + encodeURIComponent('marketing/사진/현장 사진 1.jpg'), { headers: { 'sec-fetch-site': 'cross-site' } })
  expect(cross.status()).toBe(403)
  const held = await page.request.get('/api/files/thumb?path=' + encodeURIComponent('marketing/사진/생성된 그림.png'))
  expect(held.status()).toBe(503)
})

test('Shared with me as cards: type tiles, never a thumbnail', async ({ page }) => {
  const thumbs: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/files/thumb')) thumbs.push(r.url()) })
  await reset(page)
  await signIn(page)
  await page.goto('/files?view=shared')
  await page.getByTestId('files-layout-grid').click()
  const cards = page.getByTestId('shared-card')
  if (await cards.count()) await expect(cards.first().getByTestId('file-card-preview')).not.toHaveAttribute('data-preview', 'thumb')
  expect(thumbs).toEqual([])
})

// QA 12-11 (the broad walk): with room to spare a folder's name was cut ("instagram…") and a document's date and size
// too ("11월 17일 오전 10:27 · 1…."), and the grid said "11월 22일" where the list says "2026. 11. 24.". A folder's name
// now takes two lines up to its ⋯; a document's meta line is the list's date and time and the size, each part whole.
for (const [label, viewport] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  test(`${label}: names and the meta line are not cut with room to spare; the list's date format`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport, locale: 'ko-KR', ...(label === '390' ? { hasTouch: true, isMobile: true } : {}) })
    const page = await ctx.newPage()
    await reset(page)
    await signIn(page)
    const D = 'marketing/그리드'
    for (const name of ['instagram_posts_2026', 'Presentations', 'SyncQA Solo Edit']) expect((await post(page, '/__test/file', { path: `${D}/${name}/readme.md`, text: '# x\n' })).ok()).toBeTruthy()
    expect((await post(page, '/__test/file', { path: `${D}/alpha-beta (merged).pdf`, text: '%PDF-1.4\n' + 'x'.repeat(1500) })).ok()).toBeTruthy()
    await page.goto(`/files?path=${encodeURIComponent(D)}`)
    const listTime = label === '1440' ? (await page.getByTestId('file-row').filter({ hasText: 'alpha-beta' }).getByTestId('file-row-time').textContent())!.trim() : null
    await page.getByTestId('files-layout-grid').click()
    await expect(page.getByTestId('file-grid')).toBeVisible()
    const whole = async (loc: ReturnType<Page['locator']>) => loc.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)
    for (const name of ['instagram_posts_2026', 'Presentations']) {
      const n = card(page, name).getByTestId('file-card-name')
      await expect(n).toHaveText(name)
      expect(await whole(n)).toBe(true)
    }
    // a name of several words breaks at its spaces, never under the ⋯ (phone review 12-11: "SyncQA Sol|o", the end of
    // "Solo" under the 44 px ⋯ of a touch screen), and a long single word that fits the line keeps it whole
    // ("Presentatio|ns": overflow-wrap anywhere broke it with room for it; it breaks only when wider than the line):
    // each word on one line, inside the name's box and, on a touch screen, clear of the ⋯. Where a pointer hovers the
    // ⋯ is hidden until hovered and then shows over the name's end on purpose (FileGrid.tsx cardFocusClass), so at
    // 1440 the name only keeps inside its own box (CI's Linux fonts set "Edit" under the hidden ⋯, the Mac's did not)
    const wordsOf = async (name: string) => {
      const menuLeft = label === '390' ? (await card(page, name).getByTestId('file-menu').boundingBox())!.x : Number.POSITIVE_INFINITY
      return card(page, name).getByTestId('file-card-name').evaluate((el, menu) => {
        const text = el.firstChild as Text
        const box = el.getBoundingClientRect()
        const end = Math.min(box.right, menu)
        const out: { word: string; lines: number; inside: boolean }[] = []
        for (const m of text.data.matchAll(/\S+/g)) {
          const r = document.createRange()
          r.setStart(text, m.index!)
          r.setEnd(text, m.index! + m[0].length)
          const rects = [...r.getClientRects()].filter((x) => x.width > 0)
          out.push({ word: m[0], lines: new Set(rects.map((x) => Math.round(x.top))).size, inside: rects.every((x) => x.right <= end + 0.5) })
        }
        return out
      }, menuLeft)
    }
    expect(await wordsOf('SyncQA Solo Edit')).toEqual(['SyncQA', 'Solo', 'Edit'].map((word) => ({ word, lines: 1, inside: true })))
    expect(await wordsOf('Presentations')).toEqual([{ word: 'Presentations', lines: 1, inside: true }])
    const meta = card(page, 'alpha-beta').getByTestId('file-card-meta')
    expect(await whole(meta)).toBe(true)
    // the list's own date and time (one format for one thing), then the size
    if (listTime) await expect(meta).toContainText(listTime)
    await expect(meta).toContainText(/\d{4}\. \d{1,2}\. \d{1,2}\./)
    await expect(meta).toContainText(/KB|바이트|B/)
    await page.screenshot({ path: `${process.env.SHOTS_DIR ?? 'test-results'}/drive-grid-${label}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await ctx.close()
  })
}
