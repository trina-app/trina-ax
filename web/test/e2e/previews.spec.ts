import { expect, test, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const open = async (page: Page, name: string) => {
  await page.getByTestId('file-row').filter({ hasText: name }).getByRole('button').first().click()
  return page.getByTestId('file-panel')
}

test.describe('media previews', () => {
  let dir: string
  const fixtures = [
    { name: 'video.webm', video: true, codecs: ['-c:v', 'libvpx-vp9', '-c:a', 'libopus'] },
    { name: 'audio.webm', video: false, codecs: ['-c:a', 'libopus'] },
    { name: 'video.mp4', video: true, codecs: ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'] },
    { name: 'audio.m4a', video: false, codecs: ['-c:a', 'aac'] },
  ]

  test.beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'mycel-preview-media-'))
    // Synthetic, four-second red frames and a tone; requires ffmpeg with VP9/Opus and H.264/AAC encoders.
    for (const fixture of fixtures) {
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
        ...(fixture.video ? ['-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10'] : []),
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '4', ...fixture.codecs, path.join(dir, fixture.name)], { timeout: 20_000 })
    }
  })
  test.afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  for (const fixture of fixtures) {
    test(`${fixture.name} decodes, plays, seeks and changes volume after opening and reopening`, async ({ page }) => {
      await reset(page, { teamLocale: 'en', usersFollowTeam: true })
      const errors = watchConsole(page)
      await signIn(page)
      await page.goto('/files?path=marketing')
      await page.getByTestId('files-input').setInputFiles(path.join(dir, fixture.name))
      for (let attempt = 0; attempt < 2; attempt++) {
        const panel = await open(page, fixture.name)
        // A video element also plays audio-only WebM without discarding video tracks in other WebMs.
        const tag = fixture.name.endsWith('.m4a') ? 'audio' : 'video'
        const media = panel.locator(tag)
        await expect(media).toBeVisible()
        await expect(panel.locator(tag === 'audio' ? 'video' : 'audio')).toHaveCount(0)
        await expect(media).toHaveJSProperty('controls', true)
        await expect.poll(() => media.evaluate((m: HTMLMediaElement) => m.readyState)).toBeGreaterThanOrEqual(2)
        await expect.poll(() => media.evaluate((m: HTMLMediaElement) => m.duration)).toBeGreaterThan(3)
        await media.evaluate((m: HTMLMediaElement) => m.play())
        await expect.poll(() => media.evaluate((m: HTMLMediaElement) => m.currentTime)).toBeGreaterThan(0.2)
        await media.evaluate((m: HTMLMediaElement) => { m.pause(); m.currentTime = 2; m.volume = 0.25 })
        await expect.poll(() => media.evaluate((m: HTMLMediaElement) => !m.seeking && m.currentTime >= 2)).toBe(true)
        await expect(media).toHaveJSProperty('volume', 0.25)
        await media.evaluate((m: HTMLMediaElement) => m.play())
        await expect.poll(() => media.evaluate((m: HTMLMediaElement) => m.currentTime)).toBeGreaterThan(2.2)
        if (fixture.video) {
          await expect(media).toHaveJSProperty('videoWidth', 160)
          await expect(media).toHaveJSProperty('videoHeight', 90)
          // Decoded frame pixels must be red, not a blank/black video rectangle or just an audio track.
          const pixel = await media.evaluate((m: HTMLVideoElement) => {
            const canvas = document.createElement('canvas')
            canvas.width = m.videoWidth
            canvas.height = m.videoHeight
            const ctx = canvas.getContext('2d')!
            ctx.drawImage(m, 0, 0)
            return Array.from(ctx.getImageData(80, 45, 1, 1).data)
          })
          expect(pixel[0]).toBeGreaterThan(180)
          expect(pixel[1]).toBeLessThan(70)
          expect(pixel[2]).toBeLessThan(70)
        } else if (tag === 'video') {
          await expect(media).toHaveJSProperty('videoWidth', 0)
          await expect(media).toHaveJSProperty('videoHeight', 0)
        }
        await expect(media).toHaveJSProperty('error', null)
        await panel.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(panel).toHaveCount(0)
      }
      expect(realErrors(errors)).toEqual([])
    })
  }

  // since cdb19e9d1c (docs/decisions/20261118-audit2-web-limits.md) a player gets the file's address and asks for parts,
  // so there is no size limit: a WebM above the old 60 MB limit plays, never read whole into the window (no blob)
  test('WebM above 60 MB plays from its address, never read whole', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await page.goto('/files?path=marketing')
    await page.getByTestId('files-input').setInputFiles(path.join(dir, 'video.webm'))
    // Simulate an oversized Content-Length without transferring a 60 MB test file.
    await page.route('**/api/files/download?**', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, headers: { ...response.headers(), 'content-length': String(60 * 1024 * 1024 + 1) } })
    })
    const panel = await open(page, 'video.webm')
    const video = panel.getByTestId('preview-video')
    await expect(video).toBeVisible()
    await expect(video).toHaveAttribute('src', /^\/api\/files\/download\?/)
    await expect(panel).not.toContainText('This file is too large to preview')
    await expect.poll(() => video.evaluate((m: HTMLMediaElement) => m.readyState)).toBeGreaterThanOrEqual(1)
  })
})

// Office and PDF previews are drawn in the page under the app's CSP (no eval): any violation would show up as a
// console error here.
test('PDF, Excel, Word and PowerPoint previews render under the app CSP', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await page.goto('/files?path=docs')
  let panel = await open(page, 'handbook.pdf')
  await expect(panel.locator('.react-pdf__Page canvas').first()).toBeVisible({ timeout: 15_000 })
  await expect(panel.locator('.textLayer')).toContainText('Company Handbook 2026')
  panel = await open(page, 'spend.xlsx')
  await expect(panel.locator('table')).toContainText('August')
  if (await page.getByTestId('file-row').filter({ hasText: 'brand.docx' }).count()) {
    panel = await open(page, 'brand.docx')
    await expect(panel.locator('.docx-wrapper')).toContainText('Primary color: mint.', { timeout: 15_000 })
    panel = await open(page, 'kickoff.pptx')
    await expect(panel).toContainText('Q4 kickoff', { timeout: 15_000 })
  }
  expect(realErrors(errors)).toEqual([])
})

// A seal floats in a box of width 0 in docx-preview's page: the base style's img max-width made it 0 wide, so the panel
// showed a stamped form with no seal while the file had it (QA TC-8342). Files stamped by the real editor.
test.describe('a stamped Word form in the file panel', () => {
  let dir: string
  test.beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'mycel-stamped-docx-'))
    execFileSync('bun', [path.join(import.meta.dirname, '../../../tests/lib/stamped-docx.ts'), dir], { timeout: 20_000 })
  })
  test.afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  test('a floating picture placed from its paragraph is left where the renderer puts it', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await page.goto('/files?path=marketing')
    await page.getByTestId('files-input').setInputFiles(path.join(dir, 'stamp-from-paragraph.docx'))
    const panel = await open(page, 'stamp-from-paragraph.docx')
    const seal = panel.locator('.docx-wrapper img')
    await expect(seal).toHaveCount(1, { timeout: 15_000 })
    expect(await seal.evaluate((i) => (i.parentElement as HTMLElement).style.verticalAlign)).toBe('')
  })

  for (const place of ['over', 'after', 'next_to']) {
    test(`shows the seal placed ${place}`, async ({ page }) => {
      await reset(page, { teamLocale: 'en', usersFollowTeam: true })
      await signIn(page)
      await page.goto('/files?path=marketing')
      const name = `stamp-${place}.docx`
      await page.getByTestId('files-input').setInputFiles(path.join(dir, name))
      const panel = await open(page, name)
      await expect(panel.locator('.docx-wrapper')).toContainText('김가나테스트', { timeout: 15_000 })
      const seal = panel.locator('.docx-wrapper img')
      await expect(seal).toHaveCount(1)
      await expect.poll(() => seal.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0)
      if (process.env.STAMP_SHOTS) await panel.screenshot({ path: path.join(process.env.STAMP_SHOTS, `${place}.png`) })
      const box = (await seal.boundingBox())!
      expect(box.width).toBeGreaterThan(20)
      expect(box.height).toBeGreaterThan(20)
      // a seal over the mark is centred on its line, not below it (QA TC-8358; 1 mm is about 3.8 px at this zoom or less)
      if (place === 'over') {
        const line = (await panel.locator('.docx-wrapper p').filter({ hasText: '김가나테스트' }).boundingBox())!
        expect(Math.abs(box.y + box.height / 2 - (line.y + line.height / 2))).toBeLessThan(4)
      }
    })
  }
})

// The sheet preview draws the pictures anchored in a sheet (its drawing part) over their cells, not only the cells
// (QA TC-8833). A quote sheet stamped by the real editor: a seal at D6.
test.describe('a stamped spreadsheet in the file panel', () => {
  let dir: string
  test.beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'mycel-stamped-xlsx-'))
    execFileSync('bun', [path.join(import.meta.dirname, '../../../tests/lib/stamped-xlsx.ts'), dir], { timeout: 20_000 })
  })
  test.afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  test('shows the seal over the cell it is anchored to', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await page.goto('/files?path=marketing')
    await page.getByTestId('files-input').setInputFiles(path.join(dir, 'stamp.xlsx'))
    const panel = await open(page, 'stamp.xlsx')
    await expect(panel.locator('table')).toContainText('가나다테스트 주식회사')
    const seal = panel.getByTestId('sheet-picture')
    await expect(seal).toHaveCount(1)
    await expect.poll(() => seal.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0)
    if (process.env.STAMP_SHOTS) await panel.screenshot({ path: path.join(process.env.STAMP_SHOTS, 'xlsx.png') })
    const box = (await seal.boundingBox())!, cell = (await panel.locator('#sjs-D6').boundingBox())!
    // 15 mm wide (about 57 px), its top left corner at the cell's
    expect(box.width).toBeGreaterThan(40)
    expect(Math.abs(box.x - cell.x)).toBeLessThan(3)
    expect(Math.abs(box.y - cell.y)).toBeLessThan(3)
  })
})

// pdf.js 6 draws scanned images (CCITT fax and JBIG2, JPEG 2000) with WebAssembly decoders and text in fonts a PDF
// does not embed with CMap files, all from /assets/pdfjs-<version>/ (web/src/lib/pdfjs-assets.ts). Without them pdf.js
// only logs a warning and the page stays blank or loses its text, so this looks at the drawn pixels, the text layer
// and pdf.js's warnings about its data files, not only at console errors.
test('PDF preview draws scanned pages and Korean text in a font the file does not embed', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  const warnings: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'warning' && /wasmUrl|cMapUrl|standardFontDataUrl|iccUrl|failed to initialize|Unable to (decode|load)|font loading|getJsModule|instantiateWasm|ICC/i.test(m.text())) warnings.push(m.text())
  })
  const failed: string[] = []
  page.on('response', (r) => {
    if (new URL(r.url()).pathname.startsWith('/assets/') && r.status() >= 400) failed.push(`${r.status()} ${r.url()}`)
  })
  await signIn(page)
  await page.goto('/files?path=docs')
  const firstPage = (panel: Locator) => panel.locator('.react-pdf__Page canvas').first()
  // pixels clearly darker than the paper
  const ink = (panel: Locator) =>
    firstPage(panel).evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i]! + d[i + 1]! + d[i + 2]! < 450) n++
      return n
    })

  let panel = await open(page, 'quote-form.pdf')
  await expect(firstPage(panel)).toBeVisible({ timeout: 15_000 })
  await expect(panel.locator('.textLayer')).toContainText('견적서 2026')
  await expect(panel.locator('.textLayer')).toContainText('공급가액 합계 1,500,000원')
  for (const name of ['scan-fax.pdf', 'scan-jpeg2000.pdf']) {
    panel = await open(page, name)
    await expect(firstPage(panel)).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => ink(panel), { message: `${name}: the scanned image is drawn`, timeout: 10_000 }).toBeGreaterThan(2000)
  }
  expect(warnings).toEqual([])
  expect(failed).toEqual([])
  expect(realErrors(errors)).toEqual([])
})

test('links inside Word and Excel previews: javascript: is not a link, web links open a new tab without an opener, altChunk HTML is not drawn', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  const popups: string[] = []
  page.on('popup', (p) => popups.push(p.url()))
  await signIn(page)
  await page.goto('/files?path=docs')
  await expect(page.getByTestId('file-row').filter({ hasText: 'handbook.pdf' })).toBeVisible()
  test.skip(!(await page.getByTestId('file-row').filter({ hasText: 'links.docx' }).count()), 'needs pandoc, unzip and zip')
  const title = await page.title()
  let panel = await open(page, 'links.docx')
  await expect(panel.locator('.docx-wrapper')).toContainText('evil link', { timeout: 15_000 })
  // the altChunk (an HTML part) would be an unsandboxed same-origin iframe: not drawn at all
  await expect(panel.locator('iframe')).toHaveCount(0)
  const evil = panel.locator('a', { hasText: 'evil link' })
  await expect(evil).not.toHaveAttribute('href', /.*/)
  await evil.click()
  const appLink = panel.locator('a', { hasText: 'app link' })
  await expect(appLink).not.toHaveAttribute('href', /.*/)
  const web = panel.locator('a', { hasText: 'web link' })
  await expect(web).toHaveAttribute('href', 'https://example.com/doc')
  await expect(web).toHaveAttribute('rel', 'noopener noreferrer nofollow')
  // a web link opens a new tab without an opener, with no question first (bd612601c5,
  // docs/decisions/20261123-ask-registry-findings.md): the call is recorded here instead of opening example.com
  const asked: string[] = []
  page.on('dialog', (d) => {
    asked.push(d.message())
    void d.dismiss()
  })
  await page.evaluate(() => {
    const w = window as unknown as { __opened: unknown[][]; open: (...a: unknown[]) => null }
    w.__opened = []
    w.open = (...a: unknown[]) => { w.__opened.push(a); return null }
  })
  await web.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: unknown[][] }).__opened)).toEqual([['https://example.com/doc', '_blank', 'noopener,noreferrer']])
  expect(asked).toEqual([])

  panel = await open(page, 'links.xlsx')
  await expect(panel.locator('table')).toContainText('evil cell')
  // the sheet is drawn as the app's own escaped table since a0c61a982f / cb48fb968c: the javascript: cell is plain text,
  // not even a link without an address; a click on it does nothing
  await expect(panel.locator('a', { hasText: 'evil cell' })).toHaveCount(0)
  await panel.getByRole('cell', { name: 'evil cell', exact: true }).click()
  await expect(panel.locator('a', { hasText: 'web cell' })).toHaveAttribute('href', 'https://example.com/sheet')

  await page.waitForTimeout(300)
  expect(await page.title()).toBe(title)
  expect(popups).toEqual([])
  expect(realErrors(errors).filter((e) => !e.includes('Content Security Policy'))).toEqual([])
})

// B-W2-2 / B-W8-2 / R2-HWP-01: a format without a viewer opens the panel with a notice and a download button; a click
// on the file never starts a download by itself. R2-FMT-06 / R2-FMT-07: hidden sheets show with a badge, and a sheet
// cut at the preview row limit shows a notice.
test.describe('unsupported formats and spreadsheet limits', () => {
  let dir: string
  test.beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'mycel-preview-limits-'))
    writeFileSync(path.join(dir, 'notice.hwpx'), 'PK\u0003\u0004 not a real HWPX file')
    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['no', 'amount'], ...Array.from({ length: 5000 }, (_, i) => [i + 1, i])]), 'Rows')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['marker'], ['QA-HIDDEN']]), 'Secret')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['total'], [1]]), 'Total')
    XLSX.utils.book_set_sheet_visibility(wb, 'Secret', 1)
    writeFileSync(path.join(dir, 'rows.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer)
    // The first sheet is hidden: the preview must open on the first visible sheet, not on index 0.
    const first = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(first, XLSX.utils.aoa_to_sheet([['marker'], ['QA-HIDDEN-FIRST']]), 'Secret')
    XLSX.utils.book_append_sheet(first, XLSX.utils.aoa_to_sheet([['region'], ['QA-VISIBLE-FIRST']]), 'Summary')
    XLSX.utils.book_set_sheet_visibility(first, 'Secret', 1)
    writeFileSync(path.join(dir, 'hidden-first.xlsx'), XLSX.write(first, { type: 'buffer', bookType: 'xlsx' }) as Buffer)
  })
  test.afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  test('Damaged HWPX opens the panel with the notice and a download button, not a download', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await page.goto('/files?path=marketing')
    await page.getByTestId('files-input').setInputFiles(path.join(dir, 'notice.hwpx'))
    const downloads: string[] = []
    page.on('download', (d) => downloads.push(d.suggestedFilename()))
    for (let attempt = 0; attempt < 2; attempt++) {
      const panel = await open(page, 'notice.hwpx')
      await expect(panel.getByTestId('preview-unsupported')).toContainText("This document appears damaged or incomplete. Download the original.")
      await page.waitForTimeout(300)
      expect(downloads).toEqual([])
      await panel.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(panel).toHaveCount(0)
    }
    const panel = await open(page, 'notice.hwpx')
    const [download] = await Promise.all([page.waitForEvent('download'), panel.getByTestId('preview-unsupported-download').click()])
    expect(download.suggestedFilename()).toBe('notice.hwpx')
  })

  test('hidden sheet has a badge and a cut sheet shows the row limit notice', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await page.goto('/files?path=marketing')
    await page.getByTestId('files-input').setInputFiles(path.join(dir, 'rows.xlsx'))
    const panel = await open(page, 'rows.xlsx')
    await expect(panel.getByTestId('sheet-rows-cut')).toContainText('Only the first 5,000 rows of this sheet are shown.')
    await expect(panel.locator('table')).toContainText('4999')
    await expect(panel.locator('table')).not.toContainText('5000')
    const tabs = panel.getByRole('tab')
    await expect(tabs).toHaveCount(3)
    await expect(tabs.nth(1)).toContainText('Secret')
    await expect(tabs.nth(1).getByTestId('sheet-hidden-badge')).toHaveText('Hidden')
    await expect(panel.getByTestId('sheet-hidden-badge')).toHaveCount(1)
    await tabs.nth(1).click()
    await expect(panel.locator('table')).toContainText('QA-HIDDEN')
    await expect(panel.getByTestId('sheet-rows-cut')).toHaveCount(0)
  })

  test('a workbook whose first sheet is hidden opens on the first visible sheet', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await page.goto('/files?path=marketing')
    await page.getByTestId('files-input').setInputFiles(path.join(dir, 'hidden-first.xlsx'))
    const panel = await open(page, 'hidden-first.xlsx')
    const tabs = panel.getByRole('tab')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.nth(0)).toContainText('Secret')
    await expect(tabs.nth(0).getByTestId('sheet-hidden-badge')).toHaveText('Hidden')
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'false')
    await expect(panel.locator('table')).toContainText('QA-VISIBLE-FIRST')
    await expect(panel.locator('table')).not.toContainText('QA-HIDDEN-FIRST')
  })
})
