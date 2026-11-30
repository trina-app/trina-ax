// Edits and versions of a team skill (docs/decisions/20261130-team-skill-edit-suggestions.md): a member suggests an
// edit from the skill row's menu (one line why), sees it before → after in 내 제안; the owner reviews it in 검토 대기
// with the diff and applies it (a new version that credits the member) or declines it with a reason; Versions lists
// v1, v2, … and Restore makes a new version. Both widths (1440 and 390), light and dark shots on request (SKILL_SHOTS).
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { OWNER, realErrors, reset, signIn, watchConsole } from './helpers'

const BOB = { username: 'bob', password: 'bob password 1' }
const SHOTS = process.env.SKILL_SHOTS
const SKILL = 'skills/quote/SKILL.md'

async function shot(page: Page, name: string) {
  if (!SHOTS) return
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false })
}

async function second(browser: Browser, page: Page, width: number) {
  const ctx = await browser.newContext({ baseURL: page.url().replace(/^(https?:\/\/[^/]+).*$/, '$1'), locale: 'ko-KR', viewport: { width, height: width < 500 ? 844 : 900 } })
  return ctx.newPage()
}

/** The skill row's "…" menu item (a computer's dropdown, a phone's sheet). */
async function rowMenu(page: Page, item: string) {
  const row = page.locator(`[data-testid="skill-row"][data-path="${SKILL}"]`)
  await row.getByTestId('skill-more').click()
  await page.getByTestId(item).click()
}

for (const width of [1440, 390]) {
  test(`suggest an edit, see it in 내 제안, the owner applies it, versions and restore (${width})`, async ({ page, browser }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 })
    await reset(page)
    const errors = watchConsole(page)
    const H = { [CSRF_HEADER]: '1' }
    expect((await page.request.post('/__test/skills', { headers: H, data: { files: [{ path: SKILL, name: 'quote', description: 'Writes a quote for a customer', title: '견적서 쓰기' }] } })).ok()).toBeTruthy()

    // Bob (a member) suggests an edit from the row's menu; a team skill's menu has no Move for him (QA TC-9544)
    await signIn(page, BOB)
    await page.goto('/skills')
    await page.locator(`[data-testid="skill-row"][data-path="${SKILL}"]`).getByTestId('skill-more').click()
    await expect(page.getByTestId('skill-move-open')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await rowMenu(page, 'skill-edit-open')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('skill-edit')).toHaveAttribute('data-mode', 'suggest')
    await expect(dialog.getByTestId('skill-edit-send')).toBeDisabled()
    const box = dialog.getByTestId('skill-edit-text')
    await box.fill((await box.inputValue()) + '- 유효 기간을 꼭 적어요\n')
    // a suggestion needs its one line why
    await expect(dialog.getByTestId('skill-edit-send')).toBeDisabled()
    await dialog.getByTestId('skill-edit-line').fill('견적서에 유효 기간이 빠져 있어요')
    await shot(page, `edit-suggest-${width}`)
    await dialog.getByTestId('skill-edit-send').click()
    await expect(page.getByText('수정을 제안했어요. 검토되면 알려 드려요.')).toBeVisible()

    // 내 제안: the edit, waiting, its changes before → after
    await page.getByRole('tab', { name: '내 제안' }).click()
    const mine = page.getByTestId('mine-list').getByTestId('suggestion').first()
    await expect(mine).toHaveAttribute('data-kind', 'edit')
    await expect(mine).toContainText('견적서 쓰기 수정')
    await mine.getByTestId('suggestion-view').click()
    const view = page.getByRole('dialog')
    await expect(view.getByTestId('skill-file-change')).toContainText('유효 기간을 꼭 적어요')
    await expect(view.getByTestId('review-approve')).toHaveCount(0)
    await shot(page, `edit-mine-${width}`)
    await view.getByRole('button', { name: '닫기' }).last().click()

    // the owner reviews it with the diff and applies it
    const owner = await second(browser, page, width)
    const ownerErrors = watchConsole(owner)
    await signIn(owner, OWNER)
    await owner.goto('/skills')
    await owner.getByRole('tab', { name: /검토/ }).click()
    await owner.getByTestId('review-list').getByTestId('review-open').first().click()
    const review = owner.getByRole('dialog')
    await expect(review.getByTestId('review-edit-reason')).toHaveText('이유: 견적서에 유효 기간이 빠져 있어요')
    // a Markdown list line keeps its own "-": the "+" is in its own column
    const added = review.locator('[data-op="add"]').filter({ hasText: '유효 기간' })
    await expect(added.getByTestId('skill-diff-mark')).toHaveText('+')
    await expect(added.getByTestId('skill-diff-text')).toHaveText('- 유효 기간을 꼭 적어요')
    await shot(owner, `edit-review-${width}`)
    await review.getByTestId('review-approve').click()
    await expect(owner.getByText('반영했어요: 견적서 쓰기')).toBeVisible()
    // its Activity line opened later: already handled, who applied it, nothing to press (QA TC-9543)
    const handledId = await mine.getAttribute('data-id')
    if (handledId) {
      await owner.goto(`/skills?review=${handledId}`)
      const handled = owner.getByTestId('review-handled')
      await expect(handled).toContainText('이미 처리된 제안이에요 (반영됨 · Olga 님)')
      await expect(owner.getByTestId('review-approve')).toHaveCount(0)
      await owner.keyboard.press('Escape')
      await owner.goto('/skills')
    }

    // Versions: v2 from Bob's suggestion, v1 before; restore v1 is v3
    await owner.getByRole('tab', { name: /사용할 수 있는 스킬|스킬/ }).first().click()
    await rowMenu(owner, 'skill-versions-open')
    const versions = owner.getByRole('dialog')
    const rows = versions.getByTestId('skill-version')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toHaveAttribute('data-source', 'suggestion')
    await expect(rows.first()).toContainText('견적서에 유효 기간이 빠져 있어요')
    await expect(rows.first()).toContainText('Bob 님 제안')
    await rows.first().getByTestId('skill-version-changes').click()
    await expect(rows.first().getByTestId('skill-file-change')).toContainText('유효 기간을 꼭 적어요')
    await shot(owner, `versions-${width}`)
    await rows.nth(1).getByTestId('skill-version-restore').click()
    // the toast says which version came back and the new number (QA TC-9540)
    await expect(owner.getByText(/v1\S* 되돌렸어요 \(새 버전 v3\)/)).toBeVisible()
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toContainText(/v1\S* 되돌림/)
    expect(realErrors(errors)).toEqual([])
    expect(realErrors(ownerErrors)).toEqual([])
    await owner.context().close()
  })
}

test('declined: the reason goes back to the member in 내 제안', async ({ page, browser }) => {
  await reset(page)
  const H = { [CSRF_HEADER]: '1' }
  expect((await page.request.post('/__test/skills', { headers: H, data: { files: [{ path: SKILL, name: 'quote', description: 'Writes a quote' }] } })).ok()).toBeTruthy()
  await signIn(page, BOB)
  await page.goto('/skills')
  await rowMenu(page, 'skill-edit-open')
  const dialog = page.getByRole('dialog')
  const box = dialog.getByTestId('skill-edit-text')
  await box.fill((await box.inputValue()) + '할인은 10%까지\n')
  await dialog.getByTestId('skill-edit-line').fill('할인 한도를 적어요')
  await dialog.getByTestId('skill-edit-send').click()
  const owner = await second(browser, page, 1440)
  await signIn(owner, OWNER)
  await owner.goto('/skills')
  await owner.getByRole('tab', { name: /검토/ }).click()
  await owner.getByTestId('review-list').getByTestId('review-open').first().click()
  await owner.getByRole('dialog').getByTestId('review-reject').click()
  const ask = owner.getByRole('dialog', { name: '거절' })
  await ask.getByRole('textbox').fill('한도는 팀장님이 정해요')
  await ask.getByRole('button', { name: '거절' }).click()
  await expect(owner.getByText('제안을 거절했어요.').or(owner.getByText(/거절/)).first()).toBeVisible()
  await page.reload()
  await page.getByRole('tab', { name: '내 제안' }).click()
  const mine = page.getByTestId('mine-list').getByTestId('suggestion').first()
  await expect(mine).toHaveAttribute('data-status', 'rejected')
  await expect(mine.getByTestId('review-note')).toContainText('한도는 팀장님이 정해요')
  await owner.context().close()
})

// Shots only (SKILL_SHOTS): English and dark, both widths, the edit dialog, the review and the versions
for (const [width, scheme] of [[1440, 'dark'], [390, 'dark'], [1440, 'light'], [390, 'light']] as const) {
  test(`shots: English, ${scheme}, ${width}`, async ({ page, browser }) => {
    test.skip(!SHOTS, 'shots only')
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 })
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    const H = { [CSRF_HEADER]: '1' }
    expect((await page.request.post('/__test/skills', { headers: H, data: { files: [{ path: SKILL, name: 'quote', description: 'Writes a quote for a customer', title: 'Write a quote' }] } })).ok()).toBeTruthy()
    await signIn(page, BOB)
    await page.goto('/skills')
    await rowMenu(page, 'skill-edit-open')
    const box = page.getByRole('dialog').getByTestId('skill-edit-text')
    await box.fill((await box.inputValue()) + 'Always say when the quote expires.\n')
    await page.getByRole('dialog').getByTestId('skill-edit-line').fill('Quotes should say when they expire')
    await shot(page, `en-${scheme}-edit-${width}`)
    await page.getByRole('dialog').getByTestId('skill-edit-send').click()
    const owner = await second(browser, page, width)
    await owner.emulateMedia({ colorScheme: scheme })
    await signIn(owner, OWNER)
    await owner.goto('/skills')
    await owner.getByRole('tab', { name: /review/i }).click()
    await owner.getByTestId('review-list').getByTestId('review-open').first().click()
    await expect(owner.getByRole('dialog').getByTestId('skill-file-change')).toBeVisible()
    await shot(owner, `en-${scheme}-review-${width}`)
    await owner.getByRole('dialog').getByTestId('review-approve').click()
    await owner.getByRole('tab').first().click()
    await rowMenu(owner, 'skill-versions-open')
    await owner.getByRole('dialog').getByTestId('skill-version-changes').first().click()
    await expect(owner.getByRole('dialog').getByTestId('skill-file-change')).toBeVisible()
    await shot(owner, `en-${scheme}-versions-${width}`)
    await owner.context().close()
  })
}
