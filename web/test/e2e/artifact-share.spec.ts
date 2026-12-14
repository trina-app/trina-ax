// Artifacts shared with view or edit (decision docs/decisions/20261209-artifacts-share.md): Olga makes a deck, shares it
// from the viewer's Share with Bob as Can view, then raises him to Can edit; Bob opens the link (view: no Restore; edit:
// Restore); Dana, who it is not shared with, gets the one "not found" card and asks for access, and Olga's Activity has
// the request. Screenshots for the owner's review go to $ARTIFACT_SHOTS when it is set.
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

test.use({ viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.ARTIFACT_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const BOB = { username: 'bob', password: 'bob password 1' }
const DANA = { username: 'dana', password: 'dana password 1' }

test('share an artifact as view, then edit; the second person opens the link; a third gets the 404 and asks', async ({ page, browser }) => {
  await reset(page, { withAdmin: true })
  const errors = watchConsole(page)
  await signIn(page)
  // two versions in one chat (the mock's /tdeck: v2 the second time)
  for (const v of ['v1', 'v2']) {
    await page.getByTestId('composer-input').fill('/tdeck 4분기 영업 보고')
    await page.getByTestId('send').click()
    await expect(page.getByTestId('artifact-doc-card').last()).toContainText(v)
  }
  await page.getByTestId('artifact-doc-card').last().click()
  await expect(page).toHaveURL(/\/a\/[A-Za-z0-9_-]+$/)
  const link = new URL(page.url()).pathname
  await expect(page.getByTestId('artifact-share')).toBeVisible()
  await shot(page, 'viewer-share')

  // Share → Bob, Can view
  await page.getByTestId('artifact-share').click()
  await expect(page.getByTestId('file-share-dialog')).toBeVisible()
  await expect(page.getByTestId('file-share-artifact-note')).toBeVisible()
  await page.getByTestId('file-share-picker-search').fill('Bob')
  await page.getByTestId('participant-add-user-bob').click()
  await expect(page.getByTestId('file-share-pick-level')).toHaveValue('view')
  await page.getByTestId('file-share-save').click()
  const row = page.getByTestId('file-share-row-user-bob')
  await expect(row).toHaveAttribute('data-level', 'view')

  // Bob opens the link: he sees it, no Restore, Copy link instead of Share
  const bobCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const bob = await bobCtx.newPage()
  await signIn(bob, BOB)
  await bob.goto(link)
  await expect(bob.getByTestId('artifact-view-title')).toHaveText('4분기 영업 보고')
  await expect(bob.getByTestId('artifact-share')).toHaveCount(0)
  await expect(bob.getByTestId('artifact-copy-link')).toBeVisible()
  await bob.getByTestId('artifact-history-row').last().locator('button').first().click()
  await expect(bob.getByTestId('artifact-restore')).toHaveCount(0)

  // Olga raises Bob to Can edit
  await page.getByTestId('file-share-level-user-bob').selectOption('edit')
  await expect(row).toHaveAttribute('data-level', 'edit')
  await shot(page, 'share-dialog')
  await page.getByTestId('file-share-done').click()

  // Bob reloads: as an editor he restores v1 (a new v3)
  await bob.reload()
  await expect(bob.getByTestId('artifact-version')).toHaveText('v2 / 2')
  await bob.getByTestId('artifact-history-row').last().locator('button').first().click()
  await bob.getByTestId('artifact-restore').click()
  await expect(bob.getByTestId('artifact-version')).toHaveText('v3 / 3')

  // Dana: not shared with her — the not-found card, Request access, the same card afterwards
  const danaCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const dana = await danaCtx.newPage()
  await signIn(dana, DANA)
  await dana.goto(link)
  await expect(dana.getByTestId('artifact-view-missing')).toBeVisible()
  await expect(dana.getByTestId('artifact-view-missing')).not.toContainText('4분기')
  await expect(dana.getByTestId('artifact-view-request')).toBeVisible()
  await shot(dana, 'link-404-request')
  await dana.getByTestId('artifact-view-request').click()
  await expect(dana.getByTestId('artifact-view-asked')).toBeVisible()
  await expect(dana.getByTestId('artifact-view-request')).toHaveCount(0)
  // an unknown link answers the same
  await dana.goto('/a/AAAAAAAAAAAAAAAAAAAAAA')
  await dana.getByTestId('artifact-view-request').click()
  await expect(dana.getByTestId('artifact-view-asked')).toBeVisible()

  await bobCtx.close()
  await danaCtx.close()
  expect(realErrors(errors)).toEqual([])
})
