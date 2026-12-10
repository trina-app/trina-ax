// Free-form artifacts as Drive artifacts (artifacts PR 13; docs/decisions/20261209-artifacts-freeform.md): the AI makes
// a page with no template (the mock's "/tpage", like artifact_doc template "page"); its chat card opens /a/<id>, where
// the page runs in the sandbox frame (the receiver /sandbox/frame, opaque origin: it cannot reach the app) with the
// brand's base colour; Olga shares it with Bob as Can view and Bob opens the link. An old chat-panel page offers
// 드라이브에 저장 and becomes a Drive artifact. The Drive grid shows the free-form card with its kind badge and no
// thumbnail request. Screenshots for the owner's review go to $ARTIFACT_SHOTS when it is set.
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const BOB = { username: 'bob', password: 'bob password 1' }
const ask = async (page: Page, text: string) => {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}

test('the AI makes a free-form artifact; it runs sandboxed at /a/<id>; shared as view, Bob opens it', async ({ page, browser }) => {
  await reset(page, { withAdmin: true })
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, '/tpage 대출 이자 계산기')
  const card = page.getByTestId('artifact-doc-card').last()
  await expect(card).toContainText('대출 이자 계산기')
  await card.click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
  const link = new URL(page.url()).pathname
  await expect(page.getByTestId('artifact-view-kind')).toContainText('자유 형식')

  // the page runs in the sandbox frame, not in the app: its button works, and the frame cannot reach the app
  const frameEl = page.locator('[data-testid="artifact-free"] iframe')
  await expect(frameEl).toHaveAttribute('sandbox', 'allow-scripts')
  await expect(frameEl).toHaveAttribute('src', /\/sandbox\/frame/)
  const f = page.frameLocator('[data-testid="artifact-free"] iframe')
  await expect(f.getByTestId('free-result')).toHaveText('33.3만 원 / 월')
  await f.getByRole('button', { name: '+' }).click()
  await expect(f.getByTestId('free-result')).toHaveText('25.0만 원 / 월')
  const inside = await f.locator('body').evaluate(() => {
    let parentDoc = 'blocked'
    try { parentDoc = String(!!window.parent.document) } catch { parentDoc = 'blocked' }
    return { origin: window.origin, parentDoc, brand: getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() }
  })
  expect(inside).toEqual({ origin: 'null', parentDoc: 'blocked', brand: '#1f6feb' })
  // nothing of the page is in the app's own document
  await expect(page.getByTestId('free-result')).toHaveCount(0)
  await shot(page, 'viewer-freeform-light')
  // the app in dark: loaded dark from the start (no colour transition caught mid-way); the page keeps its own look
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  await expect(f.getByTestId('free-result')).toHaveText('33.3만 원 / 월')
  await expect(page.getByTestId('artifact-history-what')).toContainText('Olga')
  await page.waitForTimeout(300)
  await shot(page, 'viewer-freeform-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()
  await expect(f.getByTestId('free-result')).toBeVisible()

  // Download: one HTML file of the version shown
  const download = page.waitForEvent('download')
  await page.getByTestId('artifact-download').click()
  expect((await download).suggestedFilename()).toBe('대출 이자 계산기 v1.html')

  // Share → Bob, Can view
  await page.getByTestId('artifact-share').click()
  await expect(page.getByTestId('file-share-dialog')).toBeVisible()
  await page.getByTestId('file-share-picker-search').fill('Bob')
  await page.getByTestId('participant-add-user-bob').click()
  await expect(page.getByTestId('file-share-pick-level')).toHaveValue('view')
  await page.getByTestId('file-share-save').click()
  await expect(page.getByTestId('file-share-row-user-bob')).toHaveAttribute('data-level', 'view')
  await page.getByTestId('file-share-done').click()

  // Bob opens the link: the page runs for him in the same sandbox; no Share, no Restore
  const bobCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const bob = await bobCtx.newPage()
  await signIn(bob, BOB)
  await bob.goto(link)
  await expect(bob.getByTestId('artifact-view-title')).toHaveText('대출 이자 계산기')
  await expect(bob.frameLocator('[data-testid="artifact-free"] iframe').getByTestId('free-result')).toHaveText('33.3만 원 / 월')
  await expect(bob.getByTestId('artifact-share')).toHaveCount(0)
  await expect(bob.getByTestId('artifact-copy-link')).toBeVisible()
  await bobCtx.close()
  expect(realErrors(errors)).toEqual([])
})

test('an old chat page offers 드라이브에 저장; the grid shows the free-form card without a thumbnail', async ({ page }) => {
  const thumbs: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/files/thumb')) thumbs.push(decodeURIComponent(new URL(r.url()).searchParams.get('path') ?? '')) })
  await reset(page)
  await signIn(page)
  await ask(page, 'make a react counter')
  const panel = page.getByTestId('artifact-panel')
  await expect(panel).toBeVisible()
  const offer = page.getByTestId('artifact-drive-offer')
  await expect(offer).toContainText('드라이브에 저장하면')
  await expect(page.frameLocator('[data-testid="artifact-panel"] iframe').getByRole('button')).toContainText('count 0')
  await shot(page, 'chat-drive-offer')
  await page.getByTestId('artifact-drive-save').click()
  await expect(page.getByTestId('artifact-drive-open')).toBeVisible()
  await page.getByTestId('artifact-drive-open').click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
  await expect(page.getByTestId('artifact-version')).toHaveText('v1 / 1')
  await expect(page.locator('[data-testid="artifact-free"] iframe')).toHaveAttribute('sandbox', 'allow-scripts')

  // a second page made by the AI, then the grid of My files › Artifacts
  await page.goto('/')
  await ask(page, '/tpage 대출 이자 계산기')
  await expect(page.getByTestId('artifact-doc-card').last()).toContainText('대출 이자 계산기')
  await page.goto(`/files?path=${encodeURIComponent('users/olga/Artifacts')}`)
  await page.getByTestId('files-layout-grid').click()
  const c = page.getByTestId('file-card').filter({ hasText: '대출 이자 계산기' })
  await expect(c).toBeVisible()
  await expect(c.getByTestId('artifact-kind')).toHaveAttribute('data-kind', 'page')
  await expect(c.getByTestId('file-card-preview')).toHaveAttribute('data-preview', 'placeholder')
  await shot(page, 'grid-freeform-card')
  expect(thumbs.filter((p) => p.endsWith('.tpage'))).toEqual([])
  await c.click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
})
