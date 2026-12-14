// Comments on artifacts (decision docs/decisions/20261214-artifacts-comments.md): Olga makes a deck and shares it with
// Bob as Can edit. She comments on slide 2, first mentioning Dana (who cannot open it: refused, with Share) and then Bob.
// Bob gets the Activity row, opens it at that comment, comments too, and applies Olga's comment with the AI: the new
// version appears and the comment says it was applied. The slide shows a marker with the open comments' count; a phone
// at 390 gets the comments in a sheet. Screenshots for the owner's review go to $ARTIFACT_SHOTS when it is set.
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const BOB = { username: 'bob', password: 'bob password 1' }

async function mention(page: Page, who: string) {
  const box = page.getByTestId('artifact-comment-input')
  await box.pressSequentially(`@${who.slice(0, 2)}`)
  await page.getByTestId('mention-option').filter({ hasText: who }).first().click()
}

test('two people comment, one mentions the other, and an editor applies a comment with the AI', async ({ page, browser }) => {
  await reset(page, { withAdmin: true })
  const errors = watchConsole(page)
  await signIn(page)
  await page.getByTestId('composer-input').fill('/tdeck 4분기 영업 보고')
  await page.getByTestId('send').click()
  await page.getByTestId('artifact-doc-card').last().click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
  const link = new URL(page.url()).pathname
  // Bob: Can edit
  await page.getByTestId('artifact-share').click()
  await page.getByTestId('file-share-picker-search').fill('Bob')
  await page.getByTestId('participant-add-user-bob').click()
  await page.getByTestId('file-share-save').click()
  await page.getByTestId('file-share-level-user-bob').selectOption('edit')
  await expect(page.getByTestId('file-share-row-user-bob')).toHaveAttribute('data-level', 'edit')
  await page.getByTestId('file-share-done').click()

  // Olga opens the comments on slide 2 and anchors to its title
  await page.getByTestId('artifact-page-next').click()
  await expect(page.getByTestId('artifact-page')).toHaveText(/^2 \//)
  await page.getByTestId('artifact-comments-toggle').click()
  await expect(page.getByTestId('artifact-comments')).toBeVisible()
  await expect(page.getByTestId('artifact-comments-empty')).toBeVisible()
  await expect(page.getByTestId('artifact-comment-anchor')).toContainText('2')
  await page.getByTestId('artifact-comment-block').selectOption({ index: 1 })
  // the block's own words, never its field name (QA 12-14: "title · …")
  const blockWords = (await page.getByTestId('artifact-comment-block').locator('option').nth(1).textContent())!.trim()
  expect(blockWords.length).toBeGreaterThan(0)
  expect(blockWords).not.toMatch(/^title\b/)

  // the mention list: Dana (it is not shared with her) comes after Bob, dimmed, "아직 공유 안 됨"
  await page.getByTestId('artifact-comment-input').pressSequentially('@')
  const options = page.getByTestId('mention-option')
  await expect(options.filter({ hasText: 'Dana' })).toHaveAttribute('data-muted', '')
  await expect(options.filter({ hasText: 'Dana' }).getByTestId('mention-option-muted')).toHaveText('아직 공유 안 됨')
  await expect(options.filter({ hasText: 'Bob' })).not.toHaveAttribute('data-muted', '')
  const names = (await options.allTextContents()).map((x) => (x.includes('Dana') ? 'Dana' : x.includes('Bob') ? 'Bob' : 'other'))
  expect(names.indexOf('Bob')).toBeLessThan(names.indexOf('Dana'))
  await shot(page, 'comments-mention-not-shared')
  await page.getByTestId('artifact-comment-input').fill('')

  // Dana cannot open it: refused, nothing saved, with Share
  await mention(page, 'Dana')
  await page.getByTestId('artifact-comment-input').pressSequentially('확인해 주세요')
  await page.getByTestId('artifact-comment-send').click()
  await expect(page.getByTestId('artifact-comment-no-access')).toContainText('Dana')
  await expect(page.getByTestId('artifact-comment-share')).toBeVisible()
  await expect(page.getByTestId('artifact-comment')).toHaveCount(0)

  // Bob can: sent, and the slide gets its marker
  await page.getByTestId('artifact-comment-input').fill('')
  await mention(page, 'Bob')
  await page.getByTestId('artifact-comment-input').pressSequentially('표지 제목을 "4분기 실적 요약"으로 바꿔 주세요')
  await page.getByTestId('artifact-comment-send').click()
  await expect(page.getByTestId('artifact-comment')).toHaveCount(1)
  await expect(page.getByTestId('artifact-comment-no-access')).toHaveCount(0)
  await expect(page.getByTestId('artifact-comment-where').first()).toContainText(blockWords)
  await expect(page.getByTestId('artifact-comment-where').first()).not.toContainText('title ·')
  await expect(page.getByTestId('artifact-comment-marker')).toHaveText('1')
  await expect(page.getByTestId('artifact-comments-count')).toHaveText('1')
  await shot(page, 'comments-computer')
  if (SHOTS) await page.locator('main').screenshot({ path: `${SHOTS}/comments-marker.png` })

  // Bob: the Activity row names Olga and the deck, and opens the viewer at that comment
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const bob = await ctx.newPage()
  await signIn(bob, BOB)
  const n = await bob.request.get('/api/notifications')
  const row = (await n.json()).items.find((x: { code: string }) => x.code === 'artifact.comment_mention')
  expect(row.artifactComment).toMatchObject({ by: 'Olga', title: '4분기 영업 보고' })
  await bob.goto(`${link}?comment=${row.artifactComment.commentId}`)
  await expect(bob.getByTestId('artifact-comments')).toBeVisible()
  await expect(bob.getByTestId('artifact-page')).toHaveText(/^2 \//)
  const theirs = bob.locator(`[data-comment-id="${row.artifactComment.commentId}"]`)
  await expect(theirs.getByTestId('artifact-comment-body')).toContainText('@Bob')
  // Bob comments too
  await bob.getByTestId('artifact-comment-input').pressSequentially('좋아요, AI에게 맡길게요')
  await bob.getByTestId('artifact-comment-send').click()
  await expect(bob.getByTestId('artifact-comment')).toHaveCount(2)
  // and applies Olga's with the AI: it runs, then v2 has her words
  await theirs.getByTestId('artifact-comment-apply').click()
  await expect(theirs.getByTestId('artifact-comment-applied')).toBeVisible()
  await expect(bob.getByTestId('artifact-version')).toHaveText('v2 / 2', { timeout: 15_000 })
  await bob.getByTestId('artifact-side-comments').click()
  await expect(theirs.getByTestId('artifact-comment-applied')).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
  await shot(bob, 'comments-applied')
  // applied once: "AI에게 반영 요청" is gone from it (the server refuses a second one too)
  await expect(theirs.getByTestId('artifact-comment-apply')).toHaveCount(0)
  // made on v1: the comment says so now
  await expect(theirs.getByTestId('artifact-comment-older')).toContainText('v1')
  // Bob resolves it
  await theirs.getByTestId('artifact-comment-resolve').click()
  await expect(bob.getByTestId('artifact-comments-resolved-toggle')).toBeVisible()


  // a phone (390): the comments in a sheet
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const phone = await phoneCtx.newPage()
  await signIn(phone, BOB)
  await phone.goto(link)
  await expect(phone.getByTestId('artifact-view-title')).toHaveText('4분기 영업 보고')
  await phone.getByTestId('artifact-comments-toggle').click()
  await expect(phone.getByTestId('artifact-comments-sheet')).toBeVisible()
  await expect(phone.getByTestId('artifact-comment')).toHaveCount(1)
  await phone.getByTestId('artifact-comment-input').pressSequentially('폰에서도 남겨요')
  await phone.getByTestId('artifact-comment-send').click()
  await expect(phone.getByTestId('artifact-comment')).toHaveCount(2)
  await phone.waitForTimeout(300)
  await shot(phone, 'comments-phone')
  const sw = await phone.evaluate(() => document.documentElement.scrollWidth)
  expect(sw).toBeLessThanOrEqual(390)

  await ctx.close()
  await phoneCtx.close()
  expect(realErrors(errors)).toEqual([])
})
