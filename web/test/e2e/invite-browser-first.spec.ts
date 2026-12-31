// A computer's join pages: joining in the browser first (docs/decisions/20261230-invite-browser-first.md). A member invite and
// the team link show the form at once with a quiet "Already have the app? Open in the app" under it, and nothing tries the
// app by itself. Once in, Home's card leads to the app: Download, and Open app (the app opens already signed in). A guest
// invite has neither. SHOT_DIR=<folder> saves light and dark screenshots at 1440 and 390.
import path from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { translate } from '../../src/i18n'
import { reset, signIn } from './helpers'

const ko = (k: Parameters<typeof translate>[1]) => translate('ko', k)
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const DOWNLOAD = 'https://ax.trina.app/download'

const post = async (page: Page, url: string, data: unknown) => {
  const r = await page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })
  expect(r.status(), url).toBe(201)
  return r.json()
}
const shot = async (p: Page, name: string) => {
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, `${name}.png`) })
}
/** a Mac's web browser; every try of the app's link is kept (Chromium fails the request: no app answers it) */
async function computer(browser: Browser, o: { width?: number; colorScheme?: 'light' | 'dark' } = {}) {
  const ctx = await browser.newContext({ locale: 'ko-KR', userAgent: MAC, viewport: { width: o.width ?? 1440, height: 900 }, colorScheme: o.colorScheme ?? 'light' })
  const p = await ctx.newPage()
  const tries: string[] = []
  p.on('requestfailed', (r) => { if (r.url().startsWith('trina-ax://')) tries.push(r.url()) })
  return { ctx, p, tries }
}

test('a member invite on a computer: the form at once, no try of the app by itself, the app a quiet link', async ({ page, browser }) => {
  await reset(page)
  await signIn(page)
  const { token } = await post(page, '/api/admin/invites', { role: 'member', groupIds: [] })
  const { ctx, p, tries } = await computer(browser)
  await p.goto(`/invite/${token}`)
  await expect(p.getByTestId('invite-name')).toBeVisible()
  const open = p.getByTestId('open-in-app')
  await expect(open.locator('..')).toHaveText(`${ko('auth.haveApp')} ${ko('auth.openInApp')}`)
  await expect(p.getByTestId('join-signin')).toBeVisible()
  await p.waitForTimeout(2500)
  expect(tries).toEqual([])
  // the press is the try, with this page's link
  await open.click()
  await expect.poll(() => tries).toEqual([`trina-ax://open?url=${encodeURIComponent(`${new URL(p.url()).origin}/invite/${token}`)}`])
  await expect(p.getByTestId('invite-name')).toBeVisible()
  await ctx.close()
})

test('the team link on a computer shows the form at once too', async ({ page, browser }) => {
  await reset(page)
  await signIn(page)
  const link = await post(page, '/api/admin/team-link', {})
  const url = new URL(link.link.url)
  const { ctx, p, tries } = await computer(browser)
  await p.goto(url.pathname + url.hash)
  await expect(p.getByTestId('join-form')).toBeVisible()
  await expect(p.getByTestId('open-in-app')).toBeVisible()
  // the page took the token out of the address bar as before
  expect(new URL(p.url()).hash).toBe('')
  expect(tries).toEqual([])
  await ctx.close()
})

test('a guest invite on a computer shows the form with no app offer', async ({ page, browser }) => {
  await reset(page)
  const GROUP = uuidv7()
  const at = new Date(Date.now() - 3600_000).toISOString()
  const room = { canRename: true, managerId: 'olga', unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastSeq: 0, lastMessage: null, muted: false, id: GROUP, kind: 'group', name: '견적 준비', groupId: null, memberCount: 2, peers: [{ id: 'bob', name: 'Bob' }], createdAt: at, activityAt: at }
  expect((await page.request.post('/__test/rooms', { data: { rooms: [room] } })).ok()).toBeTruthy()
  await signIn(page)
  const invite = await post(page, '/api/guest-invites', { place: { kind: 'room', id: GROUP }, name: 'Gina' })
  const token = invite.token as string
  const { ctx, p } = await computer(browser)
  await p.goto(`/invite/${token}`)
  await expect(p.getByTestId('invite-name')).toBeVisible()
  await expect(p.getByTestId('open-in-app')).toHaveCount(0)
  await ctx.close()
})

const card = (kind: 'member' | 'owner') => ({
  kind, team: 'Acme', inviter: kind === 'member' ? { id: 'olga', name: 'Olga Berg' } : null, people: 4,
  rooms: [{ id: uuidv7(), kind: 'all', name: null }], owner: { id: 'olga', name: 'Olga Berg' },
  steps: { rooms: true, hi: false, photo: false, asked: false, tools: false }, allSet: false,
})

test('the join page and the card after joining at 1440 and 390, light and dark: the card leads to the app on a computer', async ({ page, browser }) => {
  await reset(page)
  await signIn(page)
  expect((await page.request.post('/__test/member-welcome', { data: { welcome: card('member') } })).ok()).toBeTruthy()
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const width of [1440, 390]) {
      const { token } = await post(page, '/api/admin/invites', { role: 'member', groupIds: [] })
      const { ctx, p, tries } = await computer(browser, { width, colorScheme })
      const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      await p.goto(`/invite/${token}`)
      await expect(p.getByTestId('open-in-app')).toBeVisible()
      // nothing runs out of the page sideways
      expect(await fits()).toBe(true)
      await shot(p, `join-${width}-${colorScheme}`)
      await signIn(p, { username: 'bob', password: 'bob password 1' })
      await p.goto('/')
      await expect(p.getByTestId('member-welcome')).toBeVisible()
      const line = p.getByTestId('member-welcome-app')
      if (width === 390) await expect(line).toHaveCount(0)
      else {
        await expect(line).toContainText(ko('memberWelcome.getApp'))
        await expect(p.getByTestId('member-welcome-download')).toHaveAttribute('href', DOWNLOAD)
        await expect(p.getByTestId('member-welcome-files')).toHaveCount(0)
      }
      expect(await fits()).toBe(true)
      await shot(p, `card-${width}-${colorScheme}`)
      if (width === 1440) {
        // a code that cannot be made: said in the line, the app not tried
        await p.route('**/api/auth/app-signin', (r) => r.abort())
        await p.getByTestId('member-welcome-open-app').click()
        await expect(p.getByTestId('member-welcome-app-error')).toBeVisible()
        expect(tries).toEqual([])
        await p.unroute('**/api/auth/app-signin')
        // one press opens the app's sign-in link; the page stays and says what to do if nothing opened
        await p.getByTestId('member-welcome-open-app').click()
        await expect.poll(() => tries.length).toBe(1)
        expect(decodeURIComponent(tries[0]!)).toMatch(/^trina-ax:\/\/open\?url=http:\/\/127\.0\.0\.1:\d+\/app-signin#c=[A-Za-z0-9_-]{43}$/)
        await expect(p.getByTestId('member-welcome-app-hint')).toHaveText(ko('openApp.notOpened'))
        await expect(p.getByTestId('member-welcome-app-error')).toHaveCount(0)
        await expect(p).toHaveURL(/\/$/)
        await shot(p, `card-pressed-${width}-${colorScheme}`)
      }
      await ctx.close()
    }
  }
})
