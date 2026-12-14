// Direct text editing of a document (decision docs/decisions/20261214-artifacts-direct-edit.md): Olga opens her D1
// report, presses 직접 수정, Tabs from field to field, types, and saves with Ctrl+S: v2 appears in the history as "직접
// 수정 · Olga", and Restore brings v1 back as v3. A heading too long for its place on the page is refused under that
// field; a Save after someone else saved meanwhile is refused as changed, with Copy my text. Cancel or Back with typed
// text leave at once, with Undo. A phone at 390 edits in the same form. Screenshots for the owner's review go to $ARTIFACT_SHOTS when set.
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const report = async (page: Page) => (await (await page.request.post('/__test/artifact-doc', { data: { path: 'users/olga/Artifacts/4분기 영업 보고서.tdoc', kind: 'document', title: '4분기 영업 보고서', username: 'olga', text: true } })).json()).id as string
const field = (page: Page, path: string) => page.locator(`[data-testid="doc-text-field"][data-path="${path}"]`)

test('edit a D1 report directly: Tab, type, Ctrl+S makes v2 "직접 수정", then restore v1', async ({ page }) => {
  await reset(page, { withAdmin: true })
  const errors = watchConsole(page)
  await signIn(page)
  const id = await report(page)
  await page.goto(`/a/${id}`)
  await expect(page.getByTestId('artifact-view-title')).toHaveText('4분기 영업 보고서')
  await expect(page.getByTestId('artifact-version')).toHaveText('v1 / 1')
  await shot(page, 'view-mode')

  await page.getByTestId('artifact-direct-edit').click()
  await expect(page.getByTestId('doc-text-editor')).toBeVisible()
  await expect(page.getByTestId('artifact-direct-editing')).toContainText('v1')
  // structure stays "ask the AI": the chart is a quiet line in its place
  await expect(page.locator('[data-testid="doc-text-ask-ai"][data-block="chart"]')).toBeVisible()
  // Tab moves from the heading to the paragraph, then to the first bullet
  await field(page, 'blocks[0].text').click()
  await page.keyboard.press('Tab')
  await expect(field(page, 'blocks[1].text')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(field(page, 'blocks[2].items[0]')).toBeFocused()
  // a one-line field takes no line break
  await page.keyboard.press('End')
  await page.keyboard.type(' (확정)')
  await page.keyboard.press('Enter')
  await expect(field(page, 'blocks[2].items[0]')).toHaveValue('신규 계약 41건 (확정)')
  await field(page, 'blocks[1].text').fill('4분기 매출은 91억 원으로 목표의 113%를 달성했습니다.')
  await field(page, 'blocks[4].rows[0][1]').fill('43.1')
  await shot(page, 'edit-mode')

  await page.keyboard.press('Control+s')
  await expect(page.getByTestId('doc-text-editor')).toBeHidden()
  await expect(page.getByTestId('artifact-version')).toHaveText('v2 / 2')
  const newest = page.getByTestId('artifact-history-row').first()
  await expect(newest).toHaveAttribute('data-version', '2')
  await expect(newest.getByTestId('artifact-history-what')).toHaveText('직접 수정 · Olga')
  // the page shows the typed text
  await expect(page.frameLocator('[data-testid="artifact-page-frame"] iframe').locator('body')).toContainText('91억 원')

  // restore v1: it comes back as v3
  await page.locator('[data-testid="artifact-history-row"][data-version="1"] button').first().click()
  await page.getByTestId('artifact-restore').click()
  await expect(page.getByTestId('artifact-version')).toHaveText('v3 / 3')
  await expect(page.getByTestId('artifact-history-row').first().getByTestId('artifact-history-what')).toContainText('v1')
  expect(realErrors(errors)).toEqual([])
})

test('problems show under their field; a stale Save is refused with Copy my text; Cancel and Back leave with Undo', async ({ page }) => {
  await reset(page, { withAdmin: true })
  await signIn(page)
  const id = await report(page)
  await page.goto(`/a/${id}`)
  await page.getByTestId('artifact-direct-edit').click()
  // too long for its place on the page
  await field(page, 'blocks[0].text').fill('4분기 영업 실적과 지역별 매출, 재계약률, 신규 고객 유입 경로와 다음 분기 계획 요약')
  await page.getByTestId('artifact-direct-save').click()
  const problem = page.locator('[data-testid="doc-text-problem"][data-path="blocks[0].text"]')
  await expect(problem).toContainText('페이지의 칸에 다 들어가지 않아요')
  await expect(field(page, 'blocks[0].text')).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'blocks[0].text')).toBeFocused()
  await shot(page, 'inline-problem')
  // typing clears it
  await field(page, 'blocks[0].text').fill('요약 (수정)')
  await expect(problem).toBeHidden()

  // Bob saves a version meanwhile: Save is refused as changed, the typed text stays and can be copied
  expect((await page.request.post('/__test/artifact-doc-bump', { data: { id } })).ok()).toBeTruthy()
  await page.getByTestId('artifact-direct-save').click()
  await expect(page.getByTestId('artifact-direct-stale')).toContainText('v2')
  await expect(field(page, 'blocks[0].text')).toHaveValue('요약 (수정)')
  await expect(page.getByTestId('artifact-direct-save')).toBeDisabled()
  await page.getByTestId('artifact-direct-copy').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('요약 (수정)')
  await shot(page, 'stale-refusal')
  await page.getByTestId('artifact-direct-reload').click()
  await expect(page.getByTestId('artifact-direct-editing')).toContainText('v2')
  await expect(field(page, 'blocks[0].text')).toHaveValue('요약')

  // Cancel with typed text leaves at once; Undo in the toast brings the edit mode back with the text
  await field(page, 'blocks[1].text').fill('바뀐 문단')
  await page.getByTestId('artifact-direct-cancel').click()
  await expect(page.getByTestId('doc-text-editor')).toBeHidden()
  await expect(page.getByTestId('artifact-version')).toHaveText('v2 / 2')
  await page.getByRole('button', { name: '실행 취소' }).click()
  await expect(page.getByTestId('doc-text-editor')).toBeVisible()
  await expect(field(page, 'blocks[1].text')).toHaveValue('바뀐 문단')
  // Back with typed text: leaves the page, and Undo opens it again in the edit mode with the text
  await field(page, 'blocks[1].text').fill('다시 바뀐 문단')
  await page.getByTestId('artifact-view-back').click()
  await expect(page).not.toHaveURL(new RegExp(`/a/${id}$`))
  await page.getByRole('button', { name: '실행 취소' }).click()
  await expect(page).toHaveURL(new RegExp(`/a/${id}$`))
  await expect(field(page, 'blocks[1].text')).toHaveValue('다시 바뀐 문단')
})

test('a Save that works takes the place of the last Save\'s "couldn\'t save" toast (QA 12-14)', async ({ page }) => {
  await reset(page, { withAdmin: true })
  await signIn(page)
  const id = await report(page)
  await page.goto(`/a/${id}`)
  await page.getByTestId('artifact-direct-edit').click()
  await field(page, 'blocks[0].text').fill('4분기 영업 실적과 지역별 매출, 재계약률, 신규 고객 유입 경로와 다음 분기 계획 요약')
  await page.getByTestId('artifact-direct-save').click()
  const toasts = page.getByTestId('toast')
  await expect(toasts.filter({ hasText: '저장하지 못했어요' })).toHaveCount(1)
  await field(page, 'blocks[0].text').fill('요약 (수정)')
  await page.getByTestId('artifact-direct-save').click()
  await expect(page.getByTestId('artifact-version')).toHaveText('v2 / 2')
  await expect(toasts.filter({ hasText: 'v2로 저장했어요' })).toHaveCount(1)
  await expect(toasts.filter({ hasText: '저장하지 못했어요' })).toHaveCount(0)
})

test('the browser\'s Back with typed text leaves, and Undo brings the edit mode back; a hold that ran out says so', async ({ page }) => {
  await reset(page, { withAdmin: true })
  await signIn(page)
  const id = await report(page)
  await page.goto('/files')
  // into the artifact inside the app (a history entry of the app, so Back stays in it)
  await page.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')) }, `/a/${id}`)
  await expect(page.getByTestId('artifact-view-title')).toHaveText('4분기 영업 보고서')
  await page.getByTestId('artifact-direct-edit').click()
  await field(page, 'blocks[1].text').fill('브라우저 뒤로 전에 쓴 글')
  await page.goBack()
  await expect(page).not.toHaveURL(new RegExp(`/a/${id}$`))
  await page.getByRole('button', { name: '실행 취소' }).click()
  await expect(page).toHaveURL(new RegExp(`/a/${id}$`))
  await expect(field(page, 'blocks[1].text')).toHaveValue('브라우저 뒤로 전에 쓴 글')
  await page.getByTestId('artifact-direct-cancel').click()

  // the artifact's holds have had their 15 minutes: the edit mode says so, keeps the text, offers Copy, and Save works
  expect((await page.request.post('/__test/artifact-doc-hold-over', { data: { id } })).ok()).toBeTruthy()
  await page.getByTestId('artifact-direct-edit').click()
  await expect(page.getByTestId('artifact-direct-hold-ended')).toContainText('편집 시간이 끝났어요')
  await field(page, 'blocks[1].text').fill('시간이 끝난 뒤 쓴 글')
  await page.getByTestId('artifact-direct-hold-copy').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('시간이 끝난 뒤 쓴 글')
  await shot(page, 'hold-ended')
  await page.getByTestId('artifact-direct-save').click()
  await expect(page.getByTestId('artifact-version')).toHaveText('v2 / 2')
})

test('a phone edits in the same form, with Cancel and Save at the bottom', async ({ browser, page }) => {
  await reset(page, { withAdmin: true })
  await signIn(page)
  const id = await report(page)
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', storageState: await page.context().storageState() })
  const phone = await ctx.newPage()
  await phone.goto(`/a/${id}`)
  await phone.getByTestId('artifact-more').click()
  await phone.getByTestId('artifact-direct-edit').click()
  await expect(phone.getByTestId('doc-text-editor')).toBeVisible()
  await expect(phone.getByTestId('artifact-direct-bar')).toBeVisible()
  await field(phone, 'blocks[5].text').fill('결정 필요: 담당자 3명 충원')
  await shot(phone, 'edit-mode-phone')
  await phone.getByTestId('artifact-direct-save').click()
  await expect(phone.getByTestId('doc-text-editor')).toBeHidden()
  await expect(phone.getByTestId('artifact-version')).toHaveText('v2 / 2')
  await ctx.close()
})
