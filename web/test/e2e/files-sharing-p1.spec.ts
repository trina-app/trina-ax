// Files and sharing, the 12-02 audit's P1 items (docs/decisions/20261202-files-sharing-p1.md), at 1440 and 390:
// - a project's Share dialog lists its guest links nobody has used yet to their maker (a member) and to an admin, with
//   Copy new link and Cancel; a member who did not make the project sees no such list;
// - deleting a group says its folder stays for admins only; renaming one says the folder keeps its name.
// SHOTS_DIR set: each screen in light and dark, en and ko.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { translate } from '../../src/i18n'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
const DANA = { username: 'dana', password: 'dana password 1' }
const OLGA = { username: 'olga', password: 'correct horse battery' }
type Who = typeof BOB

const VPS = [
  { name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 } } },
  { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
]

async function shoot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR
  if (!dir) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${dir}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}
async function person(browser: Browser, use: object, who: Who, locale: 'en' | 'ko') {
  const ctx = await browser.newContext({ ...use, locale: locale === 'en' ? 'en-US' : 'ko-KR', reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await ctx.newPage()
  await signIn(page, who)
  return page
}

for (const vp of VPS) {
  for (const locale of ['en', 'ko'] as const) {
    const tr = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate(locale, k, p)

    test(`guest links not used yet: the maker and an admin see, renew and cancel them (${vp.name}, ${locale})`, async ({ page, browser }) => {
      test.setTimeout(120_000)
      await reset(page, { teamLocale: locale, usersFollowTeam: true, withAdmin: true })
      const bob = await person(browser, vp.use, BOB, locale)
      const project = (await (await bob.request.post('/api/projects', { headers: H, data: { name: 'Quote prep', scope: 'team', participants: [{ subjectType: 'user', subjectId: 'olga' }] } })).json()) as { id: string }
      // no link yet: no list
      await bob.goto(`/projects/${project.id}`)
      await bob.getByTestId('project-share').click()
      await expect(bob.getByTestId('project-members-dialog')).toBeVisible()
      // a member invites no guests since Phase 1b (docs/decisions/20261209-simple-member-ui.md: the owner and admins do,
      // Admin › Guests), so no "Invite a guest" row; a link they made before keeps working and is listed below
      await expect(bob.getByTestId('project-guest')).toHaveCount(0)
      await expect(bob.getByTestId('invite-guest-row')).toHaveCount(0)
      await expect(bob.getByTestId('guest-links')).toHaveCount(0)
      await bob.keyboard.press('Escape')

      // two links Bob made before Phase 1b, one with a name (the test server still takes a member's; the real one answers
      // 403 staff_only now, tests/security/guest-invite-staff-only.test.ts)
      for (const data of [{ place: { kind: 'project', id: project.id }, name: 'Kim from Acme' }, { place: { kind: 'project', id: project.id } }]) {
        expect((await bob.request.post('/api/guest-invites', { headers: H, data })).ok()).toBeTruthy()
      }
      await bob.reload()
      await bob.getByTestId('project-share').click()
      const links = bob.getByTestId('guest-links')
      await expect(links).toContainText(tr('guest.links.title'))
      const rows = links.getByTestId('guest-link-row')
      await expect(rows).toHaveCount(2)
      await expect(rows.filter({ hasText: 'Kim from Acme' })).toHaveCount(1)
      await expect(rows.filter({ hasText: tr('guest.links.noName') })).toHaveCount(1)
      await shoot(bob, `guest-links-${vp.name}-${locale}`)

      // Copy new link: copied, said so, still one row for Kim (a new id)
      const before = await rows.filter({ hasText: 'Kim from Acme' }).getAttribute('data-id')
      await rows.filter({ hasText: 'Kim from Acme' }).getByTestId('guest-link-renew').click()
      await expect(bob.getByText(tr('guest.links.renewed'))).toBeVisible()
      await expect(rows.filter({ hasText: 'Kim from Acme' })).toHaveCount(1)
      await expect(rows.filter({ hasText: 'Kim from Acme' })).not.toHaveAttribute('data-id', before!)
      if (!vp.phone) expect(await bob.evaluate(() => navigator.clipboard.readText())).toMatch(/\/invite\/inv[0-9a-f]+$/)
      // Cancel: gone, its place free again
      await rows.filter({ hasText: tr('guest.links.noName') }).getByTestId('guest-link-cancel').click()
      await expect(bob.getByText(tr('guest.links.cancelled'))).toBeVisible()
      await expect(rows).toHaveCount(1)
      await bob.context().close()

      // Dana, an admin who is not in it: sees Bob's link with who made it
      const dana = await person(browser, vp.use, DANA, locale)
      await dana.goto(`/projects/${project.id}`)
      await dana.getByTestId('project-share').click()
      await expect(dana.getByTestId('guest-link-row')).toHaveCount(1)
      await expect(dana.getByTestId('guest-link-row')).toContainText('Bob')
      await dana.context().close()

      // Olga, the owner and one of its members: sees it too (a plain member who did not make it gets nothing: the server
      // answers 403, tests/unit/a-guest-links.test.ts)
      const olga = await person(browser, vp.use, OLGA, locale)
      await olga.goto(`/projects/${project.id}`)
      await olga.getByTestId('project-share').click()
      await expect(olga.getByTestId('guest-link-row')).toHaveCount(1)
      await olga.context().close()
    })

    test(`group delete and rename say what happens to its folder (${vp.name}, ${locale})`, async ({ page, browser }) => {
      test.setTimeout(90_000)
      await reset(page, { teamLocale: locale, usersFollowTeam: true, withAdmin: true })
      const dana = await person(browser, vp.use, DANA, locale)
      const g = (await (await dana.request.post('/api/admin/groups', { headers: H, data: { name: 'Sales', memberIds: ['bob'] } })).json()) as { id: string }
      await dana.goto(vp.phone ? `/admin/groups/${g.id}` : '/admin/groups')
      // rename: the hint shows once the name differs
      if (vp.phone) await dana.getByTestId('group-edit').click()
      else {
        const row = dana.getByTestId('group-list').locator('li').filter({ hasText: 'Sales' })
        await row.getByTestId('member-more').click()
        await dana.getByRole('menu').getByTestId('group-edit').click()
      }
      const hint = tr('groups.renameFolder', { folder: 'Sales' })
      await expect(dana.getByText(hint)).toHaveCount(0)
      await dana.getByTestId('group-name').fill('Sales Korea')
      await expect(dana.getByText(hint)).toBeVisible()
      await shoot(dana, `group-rename-${vp.name}-${locale}`)
      await dana.keyboard.press('Escape')
      // delete: the folder line in the confirm
      if (vp.phone) await dana.getByTestId('group-delete').click()
      else {
        const row = dana.getByTestId('group-list').locator('li').filter({ hasText: 'Sales' })
        await row.getByTestId('member-more').click()
        await dana.getByRole('menu').getByTestId('group-delete').click()
      }
      const line = dana.getByTestId('group-delete-folder')
      await expect(line).toBeVisible()
      await expect(line).toContainText('Sales')
      await shoot(dana, `group-delete-${vp.name}-${locale}`)
      await dana.getByTestId('dialog-confirm').click()
      await dana.context().close()
    })
  }
}
