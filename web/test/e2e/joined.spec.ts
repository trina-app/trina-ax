// /joined (pages/Joined.tsx; docs/decisions/20261231-after-join-page.md): right after a member joined in a browser, with an
// invite or the team link: "You're in {team}, {name}!", one main button to the app, and the browser one press away. A
// phone gets its store. Guests, and a team where no app is offered, go Home. SHOT_DIR=<folder> saves screenshots.
import path from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const shot = async (p: Page, name: string) => { if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, `${name}.png`) }) }
const post = async (page: Page, url: string, data: unknown) => {
  const r = await page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })
  expect(r.status(), url).toBe(201)
  return r.json()
}
async function visitor(browser: Browser, o: { phone?: boolean; colorScheme?: 'light' | 'dark'; loopback?: boolean } = {}) {
  const ctx = await browser.newContext({ locale: 'en-US', userAgent: o.phone ? IPHONE : MAC, colorScheme: o.colorScheme ?? 'light',
    viewport: o.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, ...(o.phone ? { hasTouch: true, isMobile: true } : {}), ...(o.loopback ? { storageState: { cookies: [], origins: [] } } : {}) })
  const p = await ctx.newPage()
  const tries: string[] = []
  p.on('requestfailed', (r) => { if (r.url().startsWith('trina-ax://')) tries.push(r.url()) })
  return { ctx, p, tries }
}
async function fillInvite(p: Page, username: string) {
  await p.getByTestId('invite-name').fill('Sam Lee')
  await p.getByTestId('invite-username').fill(username)
  await p.getByTestId('invite-password').fill('sample pass 123')
  await p.getByTestId('invite-submit').click()
}
const setup = async (page: Page) => { await reset(page, { teamLocale: 'en', usersFollowTeam: true }); await signIn(page) }
const invite = async (page: Page) => (await post(page, '/api/admin/invites', { role: 'member', groupIds: [] })).token as string

for (const colorScheme of ['light', 'dark'] as const) test(`a computer: one main button, Open app, and the browser · ${colorScheme}`, async ({ page, browser }) => {
  await setup(page)
  const { ctx, p, tries } = await visitor(browser, { colorScheme })
  await p.goto(`/invite/${await invite(page)}`)
  await fillInvite(p, 'sam')
  await expect(p).toHaveURL(/\/joined$/)
  await expect(p.getByRole('heading', { level: 1 })).toHaveText(/^You're in .+, Sam.*!$/)
  await expect(p.getByTestId('joined-download')).toHaveText('Download the app')
  await expect(p.getByTestId('joined-download')).toHaveAttribute('href', /^https:\/\/ax\.trina\.app\/download/)
  await expect(p.getByTestId('joined-download')).toHaveAttribute('target', '_blank')
  await expect(p.getByTestId('auth-frame').locator('.bg-accent')).toHaveCount(1)
  await shot(p, `joined-computer-${colorScheme}`)
  expect(tries).toEqual([])
  await p.getByTestId('joined-open-app').click()
  await expect.poll(() => tries.length).toBe(1)
  await expect(p.getByTestId('joined-after')).not.toBeEmpty()
  await p.getByTestId('joined-browser').click()
  await expect(p).toHaveURL(/\/$/)
  // Back does not return to the page
  await expect(p.getByTestId('joined-download')).toHaveCount(0)
  await ctx.close()
})

test('the team link leads there too', async ({ page, browser }) => {
  await setup(page)
  const url = new URL((await post(page, '/api/admin/team-link', {})).link.url)
  const { ctx, p } = await visitor(browser)
  await p.goto(url.pathname + url.hash)
  await fillInvite(p, 'sam')
  await expect(p).toHaveURL(/\/joined$/)
  await expect(p.getByTestId('joined-download')).toBeVisible()
  await ctx.close()
})

test('a phone: its store, the browser, and the address for the computer; no Open app', async ({ page, browser }) => {
  await setup(page)
  const { ctx, p } = await visitor(browser, { phone: true })
  await p.goto(`/invite/${await invite(page)}`)
  await p.getByTestId('get-app-web').click()
  await fillInvite(p, 'sam')
  await expect(p).toHaveURL(/\/joined$/)
  await expect(p.getByTestId('joined-download')).toHaveAttribute('href', /^https:\/\/apps\.apple\.com\//)
  await expect(p.getByTestId('joined-open-app')).toHaveCount(0)
  await expect(p.locator('body')).toContainText(`On your computer, open ${new URL(p.url()).host}`)
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await shot(p, 'joined-phone')
  await p.getByTestId('joined-browser').click()
  await expect(p).not.toHaveURL(/joined/)
  await ctx.close()
})

test('where the app cannot open this team (its own computer\'s address): Home at once', async ({ page, browser }) => {
  await setup(page)
  const { ctx, p } = await visitor(browser, { loopback: true })
  await p.goto(`/invite/${await invite(page)}`)
  await fillInvite(p, 'sam')
  await expect(p.getByTestId('invite-submit')).toHaveCount(0)
  await expect(p).toHaveURL(/\/$/)
  await ctx.close()
})
