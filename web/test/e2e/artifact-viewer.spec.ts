// The artifact viewer /a/<id> (docs/decisions/20261209-artifacts-viewer.md): "/tdeck …" makes a deck from a template
// on the mock like the artifact_doc tool does; the answer's card opens it full screen; the pages run in the sandbox
// frame (the receiver /sandbox/frame), page with the buttons and the arrow keys; the version switcher shows an older
// version; Restore from the history brings it back as the newest, with Undo in the toast. Screenshots for the owner's
// review go to $ARTIFACT_SHOTS when it is set.
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}

const frameText = (page: Page) => page.frameLocator('[data-testid="artifact-page-frame"] iframe').locator('h1')

test('a deck from a template: the chat card opens /a/<id>, pages turn, versions switch, an old version is restored', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, '/tdeck 주간 영업 보고')
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
  const card = page.getByTestId('artifact-doc-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText('주간 영업 보고')
  await expect(card).toContainText('v1')
  // a second request in the same chat: version 2 of the same deck
  await ask(page, '/tdeck 주간 영업 보고')
  await expect(page.getByTestId('artifact-doc-card').last()).toContainText('v2')
  await page.getByTestId('artifact-doc-card').last().scrollIntoViewIfNeeded()
  await shot(page, 'chat-card')

  await page.getByTestId('artifact-doc-card').last().click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
  await expect(page.getByTestId('artifact-view-title')).toHaveText('주간 영업 보고')
  await expect(page.getByTestId('artifact-view-kind')).toContainText('슬라이드')
  await expect(page.getByTestId('artifact-version')).toHaveText('v2 / 2')
  // the page runs in the sandbox frame: the fixed receiver, allow-scripts only
  const frame = page.getByTestId('artifact-page-frame').locator('iframe')
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  expect(await frame.getAttribute('src')).toMatch(/^\/sandbox\/frame\?v=/)
  await expect(frameText(page)).toHaveText('주간 영업 보고')
  await expect(page.getByTestId('artifact-page')).toHaveText('1 / 3')
  // Share comes with sharing; Download offers what the server can build (artifact-export below)
  await expect(page.getByTestId('artifact-download')).toBeEnabled()

  // paging: the buttons and the keys
  await page.getByTestId('artifact-page-next').click()
  await expect(page.getByTestId('artifact-page')).toHaveText('2 / 3')
  await expect(frameText(page)).toHaveText('이번 주 요약 (v2)')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('artifact-page')).toHaveText('3 / 3')
  await page.keyboard.press('Home')
  await expect(page.getByTestId('artifact-page')).toHaveText('1 / 3')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('artifact-page')).toHaveText('2 / 3')
  await shot(page, 'viewer-1440-light')

  // the history: newest first, who asked what
  const history = page.getByTestId('artifact-history')
  await expect(history).toBeVisible()
  const rows = history.getByTestId('artifact-history-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('요약 제목 고쳐 줘')

  // the version switcher: v1, the page stays where it was
  await page.getByTestId('artifact-version-prev').click()
  await expect(page.getByTestId('artifact-version')).toHaveText('v1 / 2')
  await expect(frameText(page)).toHaveText('이번 주 요약')
  await expect(rows.nth(1)).toHaveAttribute('data-current', 'true')
  await expect(history.getByTestId('artifact-restore')).toBeVisible()
  await shot(page, 'history-panel')

  // restore v1: a new version 3 with its content; Undo in the toast
  await history.getByTestId('artifact-restore').click()
  // (first: a toast goes after 4.5 s)
  await expect(page.getByTestId('toast').filter({ hasText: '새 버전으로 되돌렸어요' })).toBeVisible()
  await expect(page.getByTestId('toast-link')).toHaveText('실행 취소')
  await expect(page.getByTestId('artifact-version')).toHaveText('v3 / 3')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('v1')
  await expect(frameText(page)).toHaveText('이번 주 요약')

  expect(realErrors(errors)).toEqual([])
})

test('the viewer in dark mode and on a phone', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, '/tdeck 4분기 영업 보고')
  await page.getByTestId('artifact-doc-card').click()
  await expect(page.getByTestId('artifact-page')).toHaveText('1 / 3')
  // the look follows the system (lib/theme.ts); a moment for the 150ms colour transitions
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  await expect(frameText(page)).toHaveText('4분기 영업 보고')
  await page.waitForTimeout(400)
  await shot(page, 'viewer-1440-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)

  // a phone: no side column; the history is a bottom sheet
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByTestId('artifact-history')).toHaveCount(0)
  await expect(page.getByTestId('artifact-pager')).toBeVisible()
  await shot(page, 'phone-390')
  await page.getByTestId('artifact-history-toggle').click()
  await expect(page.getByTestId('artifact-history-sheet')).toBeVisible()
  await page.waitForTimeout(400)
  await shot(page, 'phone-390-history')
  // a dialog: the focus is inside it, Escape closes it, and the focus goes back to the History button
  await expect(page.getByTestId('artifact-history-sheet').locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('artifact-history-sheet')).toHaveCount(0)
  await expect(page.getByTestId('artifact-history-toggle')).toBeFocused()
})

test('an unknown id gets the plain "not found" card', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/a/AAAAAAAAAAAAAAAAAAAAAA')
  await expect(page.getByTestId('artifact-view-missing')).toBeVisible()
})

// Download ▾ (docs/decisions/20261209-artifacts-export.md): the formats the server offers, one menu line each; a line
// downloads the shown version under the server's name; a failure is a toast; the arrow keys move in the menu. The menu in
// dark and light goes to $ARTIFACT_SHOTS for the owner's review.
test('Download ▾: PowerPoint and PDF of the shown version, and a toast when the server cannot make it', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, '/tdeck 주간 영업 보고')
  await expect(page.getByTestId('artifact-doc-card')).toContainText('v1')
  await ask(page, '/tdeck 주간 영업 보고')
  await expect(page.getByTestId('artifact-doc-card').last()).toContainText('v2')
  await page.getByTestId('artifact-doc-card').last().click()
  await expect(page.getByTestId('artifact-version')).toHaveText('v2 / 2')

  const button = page.getByTestId('artifact-download')
  await button.click()
  const menu = page.getByTestId('artifact-download-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem')).toHaveCount(2)
  await expect(page.getByTestId('artifact-download-pptx')).toBeFocused()
  await expect(page.getByTestId('artifact-download-pptx')).toContainText('PowerPoint')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('artifact-download-pdf')).toBeFocused()
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    // the menu's pop-in and the theme's colour change finish first
    if (SHOTS) await page.waitForTimeout(600)
    await shot(page, `download-menu-${scheme}`)
  }
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(button).toBeFocused()

  // PowerPoint of the newest
  await button.click()
  let got = page.waitForEvent('download')
  await page.getByTestId('artifact-download-pptx').click()
  expect((await got).suggestedFilename()).toBe('주간 영업 보고 v2.pptx')
  // the focus is back on Download, and the "preparing" words went through the status line, not the button's name
  await expect(button).toBeFocused()
  await expect(button).toHaveAttribute('aria-label', '받기')
  await expect(page.getByTestId('artifact-download-status')).toHaveText('')
  // PDF of the older version shown
  await page.getByTestId('artifact-version-prev').click()
  await expect(page.getByTestId('artifact-version')).toHaveText('v1 / 2')
  await button.click()
  got = page.waitForEvent('download')
  await page.getByTestId('artifact-download-pdf').click()
  expect((await got).suggestedFilename()).toBe('주간 영업 보고 v1.pdf')

  // the server is busy: a toast says so, and the button is back
  await page.route('**/api/artifact-docs/*/export/*', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'busy', params: { reason: 'busy' } } }) }))
  await button.click()
  await page.getByTestId('artifact-download-pdf').click()
  await expect(page.getByText('서버가 다른 파일을 만드는 중이에요')).toBeVisible()
  await expect(button).not.toHaveAttribute('aria-disabled', 'true')
  // a version no longer kept says so
  await page.unroute('**/api/artifact-docs/*/export/*')
  await page.route('**/api/artifact-docs/*/export/*', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_found', message: 'gone', params: { reason: 'version_gone' } } }) }))
  await button.click()
  await page.getByTestId('artifact-download-pptx').click()
  await expect(page.getByText('이 버전은 더 이상 보관되지 않아요').or(page.getByText('This version is no longer kept'))).toBeVisible()
  expect(realErrors(errors).filter((e) => !/503|404/.test(e))).toEqual([])
})
