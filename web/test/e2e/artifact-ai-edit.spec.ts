// Editing an artifact through the AI (decision docs/decisions/20261209-artifacts-ai-edit.md): Olga makes a deck and
// shares it with Bob as Can edit and with Dana as Can view. Bob asks the viewer's 수정 요청 box for a change, sees
// "running", and the new version appears with his name in the history. Olga asks too while his runs and sees
// "queued". Dana sees no box at all. A phone at 390 gets the 수정 요청 button and sheet. Screenshots for the owner's
// review go to $ARTIFACT_SHOTS when it is set.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const BOB = { username: 'bob', password: 'bob password 1' }
const DANA = { username: 'dana', password: 'dana password 1' }

async function shareAs(page: Page, who: 'Bob' | 'Dana', level: 'view' | 'edit') {
  await page.getByTestId('artifact-share').click()
  await expect(page.getByTestId('file-share-dialog')).toBeVisible()
  await page.getByTestId('file-share-picker-search').fill(who)
  await page.getByTestId(`participant-add-user-${who.toLowerCase()}`).click()
  await page.getByTestId('file-share-save').click()
  const row = page.getByTestId(`file-share-row-user-${who.toLowerCase()}`)
  await expect(row).toHaveAttribute('data-level', 'view')
  if (level === 'edit') {
    await page.getByTestId(`file-share-level-user-${who.toLowerCase()}`).selectOption('edit')
    await expect(row).toHaveAttribute('data-level', 'edit')
  }
  await page.getByTestId('file-share-done').click()
}
async function person(browser: Browser, who: { username: string; password: string }, link: string, o: { width?: number; height?: number; dark?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1440, height: o.height ?? 900 }, colorScheme: o.dark ? 'dark' : 'light' })
  const p = await ctx.newPage()
  await signIn(p, who)
  await p.goto(link)
  await expect(p.getByTestId('artifact-view-title')).toHaveText('4분기 영업 보고')
  return { ctx, p }
}

test('a grant editor asks for a change, sees it run, and the new version appears; a viewer gets no box', async ({ page, browser }) => {
  await reset(page, { withAdmin: true })
  const errors = watchConsole(page)
  await signIn(page)
  await page.getByTestId('composer-input').fill('/tdeck 4분기 영업 보고')
  await page.getByTestId('send').click()
  await page.getByTestId('artifact-doc-card').last().click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
  const link = new URL(page.url()).pathname
  await shareAs(page, 'Bob', 'edit')
  await shareAs(page, 'Dana', 'view')
  // the owner's box (light)
  await expect(page.getByTestId('artifact-edit')).toBeVisible()
  await shot(page, 'edit-box-light')
  expect((await page.request.post('/__test/artifact-edit-pace', { data: { ms: 4000 } })).ok()).toBeTruthy()

  // Bob (dark): the box, then "running"
  const bob = await person(browser, BOB, link, { dark: true })
  await expect(bob.p.getByTestId('artifact-edit')).toBeVisible()
  await bob.p.getByTestId('artifact-edit-input').fill('표지 제목을 "4분기 실적 요약"으로 바꿔 줘')
  await shot(bob.p, 'edit-box-dark')
  await bob.p.getByTestId('artifact-edit-send').click()
  await expect(bob.p.getByTestId('artifact-edit-running')).toBeVisible()
  await expect(bob.p.getByTestId('artifact-edit-running')).toContainText('v2')
  await expect(bob.p.getByTestId('artifact-edit-input')).toHaveValue('')

  // Olga asks too while it runs: queued behind Bob's
  await page.reload()
  await expect(page.getByTestId('artifact-edit-running')).toContainText('Bob')
  await page.getByTestId('artifact-edit-input').fill('마지막 장에 연락처를 넣어 줘')
  await page.getByTestId('artifact-edit-send').click()
  await expect(page.getByTestId('artifact-edit-queued')).toBeVisible()
  await expect(page.getByTestId('artifact-edit-queued')).toHaveAttribute('data-mine', 'true')
  await shot(page, 'edit-queued')
  await shot(bob.p, 'edit-running')

  // Bob's version appears: v2, named after him, with his words
  await expect(bob.p.getByTestId('artifact-version')).toHaveText('v2 / 2', { timeout: 15_000 })
  await expect(bob.p.getByTestId('artifact-edit-outcome')).toHaveAttribute('data-status', 'done')
  const newest = bob.p.getByTestId('artifact-history-row').first()
  await expect(newest).toHaveAttribute('data-version', '2')
  await expect(newest.getByTestId('artifact-history-what')).toContainText('Bob')
  await expect(newest.getByTestId('artifact-history-what')).toContainText('4분기 실적 요약')
  await shot(bob.p, 'edit-new-version')
  // Olga's ends as v3
  await expect(page.getByTestId('artifact-version')).toHaveText('v3 / 3', { timeout: 15_000 })

  // Dana (view): the history, no box
  const dana = await person(browser, DANA, link)
  await expect(dana.p.getByTestId('artifact-history')).toBeVisible()
  await expect(dana.p.getByTestId('artifact-edit')).toHaveCount(0)

  // Bob on a phone (390): the 수정 요청 button opens the sheet; "running" shows on the strip once the sheet is closed
  const phone = await person(browser, BOB, link, { width: 390, height: 844 })
  await expect(phone.p.getByTestId('artifact-edit')).toHaveCount(0)
  await phone.p.getByTestId('artifact-edit-open').click()
  await expect(phone.p.getByTestId('artifact-edit-sheet')).toBeVisible()
  await phone.p.getByTestId('artifact-edit-input').fill('2페이지 글머리를 세 줄로 줄여 줘')
  await phone.p.waitForTimeout(400)
  await shot(phone.p, 'phone-390-edit-sheet')
  await phone.p.getByTestId('artifact-edit-send').click()
  await expect(phone.p.getByTestId('artifact-edit-running')).toBeVisible()
  await phone.p.getByTestId('artifact-edit-sheet-close').click()
  await expect(phone.p.getByTestId('artifact-edit-strip')).toBeVisible()
  await shot(phone.p, 'phone-390-running')
  await expect(phone.p.getByTestId('artifact-version')).toHaveText('v4 / 4', { timeout: 15_000 })
  const sw = await phone.p.evaluate(() => document.documentElement.scrollWidth)
  expect(sw).toBeLessThanOrEqual(390)

  for (const x of [bob, dana, phone]) await x.ctx.close()
  expect(realErrors(errors)).toEqual([])
})
