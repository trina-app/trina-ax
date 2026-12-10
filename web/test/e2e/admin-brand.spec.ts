// Admin › Brand (pages/admin/Brand.tsx; docs/decisions/20261209-artifacts-brand-kit.md): before the first save the kit is
// filled from the company profile and says so; colours are checked as typed, a light colour warns and the preview follows
// every change (the same tokens the outputs use); a logo upload becomes the kit's logo; Save keeps it, members draw with
// it (GET /api/brand), and a form opened before another admin's save is refused, not overwritten. With BRAND_SHOTS=<dir>
// it also saves the page at 1440 × 900 in light and dark for the owner's review.
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { makePng } from '../../../tests/lib/images'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const CSRF = { 'x-mycel-csrf': '1' }
const PROFILE = { website: '', name: '한빛정밀', oneLine: '', products: '', audience: '', tone: [], avoid: 'x', sources: [], colors: ['#c8102e', '#1e4620'] }

test('brand kit: prefill, live checks and preview, logo, save, members read it, a stale form is refused', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  expect((await page.request.put('/api/onboarding/profile', { headers: CSRF, data: PROFILE })).ok()).toBe(true)

  await page.goto('/admin/brand')
  await expect(page.getByRole('heading', { name: '브랜드' })).toBeVisible()
  // the menu has it in the Team group
  await expect(page.getByRole('link', { name: '브랜드' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('brand-prefilled')).toHaveText('회사 소개와 팀 로고에서 가져왔어요. 확인하고 저장하세요.')
  await expect(page.getByTestId('brand-primary')).toHaveValue('#c8102e')
  await expect(page.getByTestId('brand-secondary')).toHaveValue('#1e4620')
  await expect(page.getByTestId('brand-name')).toHaveValue('한빛정밀')
  await expect(page.getByTestId('brand-footer')).toHaveValue('한빛정밀')
  await expect(page.getByTestId('brand-font')).toHaveValue('pretendard')
  await expect(page.getByTestId('brand-save')).toBeEnabled()
  const cover = page.getByTestId('brand-preview-cover')
  await expect(cover).toHaveCSS('background-color', 'rgb(200, 16, 46)')

  if (process.env.BRAND_SHOTS) {
    const dir = process.env.BRAND_SHOTS
    fs.mkdirSync(dir, { recursive: true })
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.waitForTimeout(250)
      await page.screenshot({ path: path.join(dir, `admin-brand-${scheme}-1440.png`) })
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1360, height: 860 })
  }

  // a colour is taken once it is whole; a half-typed one says how to write it and changes nothing
  const primary = page.getByTestId('brand-primary')
  await primary.fill('#ffd4')
  await expect(primary).toHaveAttribute('aria-invalid', 'true')
  await expect(cover).toHaveCSS('background-color', 'rgb(200, 16, 46)')
  await primary.fill('#ffd400')
  await expect(primary).not.toHaveAttribute('aria-invalid')
  await page.getByTestId('brand-theme').selectOption('paper')
  // too light for text: the warning names the colour text uses instead; the contrast line warns too
  await expect(page.getByTestId('brand-warn-primary')).toContainText('글자로 쓰기엔 밝아요')
  await expect(page.getByTestId('brand-contrast')).toContainText('대비')
  await primary.fill('#0b3d91')
  await expect(page.getByTestId('brand-warn-primary')).toHaveCount(0)
  // the font from the allow-list reaches the preview's --font
  await page.getByTestId('brand-font').selectOption('noto-serif-kr')
  await expect(page.getByTestId('brand-preview-frames')).toHaveAttribute('style', /--font:\s*"Noto Serif KR"/)
  await page.getByTestId('brand-font').selectOption('malgun-gothic')
  await expect(page.getByTestId('brand-warn-font')).toBeVisible()
  await page.getByTestId('brand-font').selectOption('pretendard')
  // the footer: the confidential mark and page numbers in the preview
  await page.getByTestId('brand-footer').fill('한빛정밀 · 2026')
  await page.locator('label:has([data-testid="brand-confidential"])').click()
  await expect(page.getByTestId('brand-preview-kpi')).toContainText('대외비')
  await expect(page.getByTestId('brand-preview-kpi')).toContainText('한빛정밀 · 2026')

  // a logo upload becomes the kit's logo, shown in the row and the preview
  await page.getByTestId('brand-logo-input').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(makePng(120, 60)) })
  await expect(page.getByTestId('brand-logo-source')).toHaveValue('upload')
  // shown from the pending upload: members see nothing until Save
  await expect(page.getByTestId('brand-logo-thumb').locator('img')).toHaveAttribute('src', /\/api\/brand\/logo\?source=pending&v=[0-9a-f]{16}/)
  expect((await (await page.request.get('/api/admin/brand')).json()).logos).toMatchObject({ upload: null, pending: expect.stringMatching(/^[0-9a-f]{16}$/) })
  await expect(page.getByTestId('brand-preview-logo').first()).toBeVisible()

  await page.getByTestId('brand-save').click()
  await expect(page.getByTestId('brand-prefilled')).toHaveCount(0)
  await expect(page.getByTestId('brand-save')).toBeDisabled()

  // kept: the page again, and what members draw with
  await page.reload()
  await expect(page.getByTestId('brand-primary')).toHaveValue('#0b3d91')
  await expect(page.getByTestId('brand-theme')).toHaveValue('paper')
  await expect(page.getByTestId('brand-confidential')).toBeChecked()
  if (process.env.BRAND_SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.waitForTimeout(250)
      await page.screenshot({ path: path.join(process.env.BRAND_SHOTS, `admin-brand-${scheme}-1440-saved.png`) })
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1360, height: 860 })
  }
  const member = await (await page.request.get('/api/brand')).json()
  expect(member.kit).toMatchObject({ primary: '#0b3d91', theme: 'paper', confidential: true, logo: 'upload', version: 1 })
  expect(member.tokens.css['--brand']).toBe('#0b3d91')
  expect(member.kit.logoUrl).toMatch(/^\/api\/brand\/logo\?v=[0-9a-f]{16}$/)
  const savedLogo = member.kit.logoUrl as string

  // another upload, then Cancel: the pending one is discarded and the saved logo stays
  await page.getByTestId('brand-logo-input').setInputFiles({ name: 'other.png', mimeType: 'image/png', buffer: Buffer.from(makePng(200, 50)) })
  await expect(page.getByTestId('brand-logo-thumb').locator('img')).toHaveAttribute('src', /source=pending/)
  await expect(page.getByTestId('brand-save')).toBeEnabled()
  await page.getByTestId('brand-cancel').click()
  await expect(page.getByTestId('brand-logo-thumb').locator('img')).toHaveAttribute('src', /source=upload/)
  expect((await (await page.request.get('/api/admin/brand')).json()).logos.pending).toBeNull()
  expect((await (await page.request.get('/api/brand')).json()).kit.logoUrl).toBe(savedLogo)

  // another admin saved meanwhile: this form's save is refused in words, nothing is overwritten
  const fresh = await (await page.request.get('/api/admin/brand')).json()
  expect((await page.request.put('/api/admin/brand', { headers: CSRF, data: { ...fresh.kit, primary: '#123456', version: 1, updatedAt: undefined, logoUrl: undefined } })).ok()).toBe(true)
  await primary.fill('#654321')
  await page.getByTestId('brand-save').click()
  await expect(page.getByTestId('brand-error')).toContainText('다른 관리자가 브랜드를 먼저 저장했어요')
  expect((await (await page.request.get('/api/brand')).json()).kit.primary).toBe('#123456')

  // the refused save's 409 is the browser's own log line of the answer above
  expect(realErrors(errors).filter((e) => !/status of 409/.test(e))).toEqual([])
})
