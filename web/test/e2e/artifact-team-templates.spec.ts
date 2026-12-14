// Team templates (artifacts phase 2, "템플릿으로 저장"; docs/decisions/20261214-artifacts-team-templates.md): a member
// saves their deck as a template from the viewer (a proposal: the dialog says an admin publishes it); the owner sees it
// waiting in Admin › Brand › Templates and publishes it; the chat's template picker then shows it first, under "우리 팀",
// and picking it makes the deck. Screenshots for the owner's review go to $TEAM_TEMPLATE_SHOTS when it is set.
import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.TEAM_TEMPLATE_SHOTS
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
const shot = async (page: Page, name: string, testId?: string) => {
  if (!SHOTS) return
  await page.waitForTimeout(250)
  if (testId) await page.getByTestId(testId).screenshot({ path: `${SHOTS}/${name}.png` })
  else await page.screenshot({ path: `${SHOTS}/${name}.png` })
}
const BOB = { username: 'bob', password: 'bob password 1' }

async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}

test('a member proposes, the owner publishes in Admin › Brand › Templates, the picker shows it under 우리 팀', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await page.emulateMedia({ colorScheme: 'light' })

  // bob (a member) makes a deck and saves it as a template from the viewer
  await signIn(page, BOB)
  await ask(page, '/tdeck 월요일 영업 보고')
  await page.getByTestId('artifact-doc-card').click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
  await page.getByTestId('artifact-save-template').click()
  const dialog = page.getByTestId('save-template-dialog')
  await expect(dialog).toBeVisible()
  await expect(page.getByTestId('save-template-name')).toHaveValue('월요일 영업 보고')
  await expect(page.getByTestId('save-template-note')).toContainText('소유자나 관리자가 게시해야 팀이 쓸 수 있어요.')
  await expect(page.getByTestId('save-template-replace')).toHaveCount(0)
  await page.getByTestId('save-template-name').fill('우리 주간 영업 보고')
  await page.getByTestId('save-template-description').fill('월요일 임원 회의용 영업 보고')
  await expect(page.getByTestId('save-template-submit')).toHaveText('제안하기')
  await shot(page, 'save-dialog-member')
  await page.getByTestId('save-template-submit').click()
  await expect(page.getByText('팀 템플릿으로 제안했어요.', { exact: false })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  // (bob's side bar asks for a team folder he cannot read: a 404 of the files list, not of this page)
  expect(realErrors(errors).filter((e) => !/status of 404/.test(e))).toEqual([])
  errors.length = 0

  // the owner: the proposal waits in Admin › Brand › Templates
  await page.context().clearCookies()
  await signIn(page)
  await page.goto('/admin/brand')
  await page.getByRole('tab', { name: '템플릿' }).click()
  await expect(page).toHaveURL(/tab=templates/)
  const row = page.getByTestId('brand-template-row')
  await expect(row).toHaveCount(1)
  await expect(row).toHaveAttribute('data-status', 'draft')
  await expect(row).toContainText('우리 주간 영업 보고')
  await expect(row).toContainText('제안됨')
  await expect(row).toContainText('Bob 님이 저장')
  await expect(page.getByTestId('brand-templates-drafts')).toContainText('게시를 기다리는 제안: 1개')
  await shot(page, 'admin-templates-draft')
  // the preview before Publish (review of #1487): the sample drawn by its template; bob's artifact is not the owner's
  await page.getByTestId('brand-template-preview').click()
  const preview = page.getByTestId('template-preview')
  await expect(preview).toBeVisible()
  await expect(preview.getByTestId('template-preview-pager')).toContainText('1 / 3')
  await expect(page.frameLocator('[data-testid="template-preview"] iframe').locator('h1')).toBeVisible()
  await expect(page.getByTestId('template-preview-source')).toHaveCount(0)
  // the pager is in sight without scrolling, at 1440 × 900 and 1280 × 720
  for (const size of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size)
    const pager = (await preview.getByTestId('template-preview-pager').boundingBox())!
    const dialog = (await page.getByRole('dialog').boundingBox())!
    expect(pager.y + pager.height).toBeLessThanOrEqual(Math.min(size.height, dialog.y + dialog.height))
    // no scrolling anywhere in the dialog: its body holds the page, the note and the pager whole
    expect(await page.getByRole('dialog').evaluate((d) => [...d.querySelectorAll('*')].some((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== 'visible' && e.contains(document.querySelector('[data-testid="template-preview-pager"]'))))).toBe(false)
    if (size.width === 1280) await shot(page, 'admin-preview-1280')
  }
  await shot(page, 'admin-preview')
  await page.getByTestId('template-preview-publish').click()
  await expect(preview).toHaveCount(0)
  await expect(row).toHaveAttribute('data-status', 'published')
  await expect(page.getByTestId('brand-template-hide')).toBeVisible()
  await shot(page, 'admin-templates')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'admin-templates-dark')
  await page.emulateMedia({ colorScheme: 'light' })

  // the picker: the team's template first, under 우리 팀
  await page.goto('/')
  await ask(page, '/tpick 이번 주 영업 보고')
  const card = page.getByTestId('ask-card')
  await expect(card).toHaveAttribute('data-kind', 'templates')
  const group = card.getByTestId('template-group-team')
  await expect(group).toContainText('우리 팀')
  await expect(group.getByTestId('template-option')).toHaveCount(1)
  await expect(group.getByTestId('template-option')).toContainText('우리 주간 영업 보고')
  await expect(card.getByTestId('template-option')).toHaveCount(3)
  await shot(page, 'picker-team', 'ask-card')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'picker-team-dark', 'ask-card')
  await page.emulateMedia({ colorScheme: 'light' })
  await group.getByTestId('template-option').click()
  await expect(page.getByTestId('artifact-doc-card')).toBeVisible()

  // the owner's own save: published at once, or a new version of the team's template
  await page.getByTestId('artifact-doc-card').click()
  await page.getByTestId('artifact-save-template').click()
  await expect(page.getByTestId('save-template-replace')).toBeVisible()
  await expect(page.getByTestId('save-template-submit')).toHaveText('저장하고 게시')
  await page.getByTestId('save-template-replace').selectOption({ label: '"우리 주간 영업 보고" 바꾸기 (지금 v1)' })
  await expect(page.getByTestId('save-template-submit')).toHaveText('새 버전으로 저장')
  await expect(page.getByTestId('save-template-name')).toHaveValue('우리 주간 영업 보고')
  await shot(page, 'save-dialog-owner')
  await page.getByTestId('save-template-submit').click()
  await expect(page.getByText('새 버전으로 저장했어요 (v2).', { exact: false })).toBeVisible()
  expect(realErrors(errors)).toEqual([])
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the viewer\'s ⋯ has 템플릿으로 저장; the dialog fits the phone', async ({ page }) => {
    await reset(page)
    await signIn(page)
    await ask(page, '/tdeck 주간 영업 보고')
    await page.getByTestId('artifact-doc-card').click()
    await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
    await page.getByTestId('artifact-more').click()
    await page.getByTestId('artifact-save-template').click()
    await expect(page.getByTestId('save-template-dialog')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await shot(page, 'save-dialog-phone')
  })
})
