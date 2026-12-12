// Artifacts follow-ups (docs/decisions/20261211-artifacts-followups.md): an artifact inside a folder someone shared opens
// from the folder's page (/f/<id>) in the artifact viewer, read only; an artifact made in a confidential chat is not in
// the reader's listing and its link answers as missing; a dashboard's static page shows its narrow page on a phone.
// The pages are the mock's unless $ARTIFACT_PAGES names a JSON of real ones ({b1, b2}: the server's renderer, for the
// owner's screenshots); screenshots go to $ARTIFACT_SHOTS when it is set, with $ARTIFACT_SHOT_TAG in their names.
import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const SHOTS = process.env.ARTIFACT_SHOTS
const TAG = process.env.ARTIFACT_SHOT_TAG ?? ''
const PAGES: Record<string, string> | null = process.env.ARTIFACT_PAGES ? JSON.parse(fs.readFileSync(process.env.ARTIFACT_PAGES, 'utf8')) : null
const BOB = { username: 'bob', password: 'bob password 1' }
const DANA = { username: 'dana', password: 'dana password 1' }
const post = (page: Page, url: string, data: unknown = {}) => page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}${TAG}.png`, fullPage: true }) }
/** the frame's page has drawn (the static board, or the mock's slide) */
const framed = (page: Page) => expect(page.frameLocator('[data-testid="artifact-page-frame"] iframe').locator('body')).toBeVisible()

const SIZES = [{ w: 1440, h: 900, name: 'desktop' }, { w: 390, h: 844, name: 'phone' }] as const
const SCHEMES = ['light', 'dark'] as const

async function world(page: Page): Promise<{ link: string; board: string; secret: string }> {
  await reset(page, { teamLocale: 'ko', usersFollowTeam: true, withAdmin: true })
  const pages = PAGES?.b2 ? { pages: [PAGES.b2] } : {}
  const board = (await (await post(page, '/__test/artifact-doc', { path: 'users/bob/Work/웹 리뉴얼 현황.tboard', kind: 'dashboard', title: '웹 리뉴얼 진행 현황', username: 'bob', ...pages })).json()).id as string
  const secret = (await (await post(page, '/__test/artifact-doc', { path: 'users/bob/Work/인수 검토.tboard', kind: 'dashboard', title: '인수 검토', username: 'bob', confidential: true })).json()).id as string
  const r = await post(page, '/__test/folder-shares', { world: true, grants: [{ path: 'users/bob/Work', to: { subjectType: 'user', subjectId: 'dana' }, by: 'bob' }] })
  expect(r.ok()).toBeTruthy()
  const link = ((await r.json()) as { links: Record<string, string> }).links['users/bob/Work']!
  return { link, board, secret }
}

for (const size of SIZES) {
  for (const scheme of SCHEMES) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: { width: size.w, height: size.h }, colorScheme: scheme })

      test('a folder-share reader opens an artifact from the folder in its viewer, read only; a confidential one is not there', async ({ page }) => {
        const { link, board, secret } = await world(page)
        await signIn(page, DANA)
        await page.goto(`/f/${link}`)
        const items = page.getByTestId('file-link-items')
        await expect(items).toContainText('웹 리뉴얼 현황.tboard')
        await expect(items).toContainText('Plan.md')
        // the confidential artifact is not listed for her
        await expect(items).not.toContainText('인수 검토')
        await shot(page, `folder-share-list-${size.name}-${scheme}`)
        await page.getByTestId('file-link-file-row').filter({ hasText: '웹 리뉴얼 현황.tboard' }).click()
        await expect(page).toHaveURL(new RegExp(`/a/${board}$`))
        await expect(page.getByTestId('artifact-view-title')).toHaveText('웹 리뉴얼 진행 현황')
        await framed(page)
        // read only: no request box, no restore
        await expect(page.getByTestId('artifact-edit-open')).toHaveCount(0)
        await page.waitForTimeout(600)
        await shot(page, `folder-share-viewer-${size.name}-${scheme}`)
        // the confidential artifact's link: the 404 of a missing one
        await page.goto(`/a/${secret}`)
        await expect(page.getByTestId('artifact-view-missing')).toBeVisible()
        await expect(page.getByText('인수 검토')).toHaveCount(0)
        await shot(page, `confidential-refused-${size.name}-${scheme}`)
        // its owner still sees it in the folder
        await page.context().clearCookies()
        await signIn(page, BOB)
        await page.goto(`/a/${secret}`)
        await expect(page.getByTestId('artifact-view-title')).toHaveText('인수 검토')
      })

      test('a dashboard in the viewer: the board on a computer, its narrow page on a phone', async ({ page }) => {
        test.skip(!PAGES, 'needs the server-rendered pages ($ARTIFACT_PAGES)')
        await reset(page, { teamLocale: 'ko', usersFollowTeam: true, withAdmin: true })
        for (const name of ['b1', 'b2'] as const) {
          const id = (await (await post(page, '/__test/artifact-doc', { path: `users/olga/Artifacts/${name}.tboard`, kind: 'dashboard', title: name === 'b1' ? '11월 영업 현황' : '웹 리뉴얼 진행 현황', username: 'olga', pages: [PAGES![name]] })).json()).id as string
          if (name === 'b1') await signIn(page)
          await page.goto(`/a/${id}`)
          await framed(page)
          const frame = page.frameLocator('[data-testid="artifact-page-frame"] iframe')
          // the narrow page is the one shown on a phone (only when the page has one: the shots of the board before)
          if ((await frame.locator('.one.n').count()) > 0) {
            await expect(frame.locator(size.w < 760 ? '.one.n' : '.one.w')).toBeVisible()
            await expect(frame.locator(size.w < 760 ? '.one.w' : '.one.n')).toBeHidden()
          }
          await page.waitForTimeout(600)
          await shot(page, `${name}-${size.name}-${scheme}`)
        }
      })
    })
  }
}
