// Gentle guidance to set up <app> in Chrome (docs/decisions/20261130-chrome-extension-guide.md) against the mock server:
// Home's "My setup" row (a computer only) and its three-step sheet with every exit (Done, ✕, Escape, the store link in a
// new tab); the row done once a profile is linked; the chat's one line under an answer whose question named a website,
// kept under that answer after a reload, closed with ✕, not again within 14 days and never with a profile linked;
// Admin › Members' ask, which puts a draft in the Everyone room's box and sends nothing. Screenshots at 1440 and 390,
// light and dark, when CHROME_GUIDE_SHOTS names a folder.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, type MemberWelcome } from '@mycel/shared/api'
import { OWNER, realErrors, reset, signIn, watchConsole } from './helpers'

const H = { [CSRF_HEADER]: '1' }
const dir = process.env.CHROME_GUIDE_SHOTS
const EVERYONE = '01900000-0000-7000-8000-0000000000a1'
const STORE = 'https://chromewebstore.google.com/detail/pfalalpmbomdafcmobbjlgekhdfjepmc'

async function call(page: Page, method: 'POST' | 'PATCH', path: string, data: unknown = {}) {
  const r = await page.request.fetch(path, { method, headers: H, data })
  expect(r.ok(), `${method} ${path}: ${r.status()}`).toBeTruthy()
  return r.json().catch(() => null)
}
const card = (): MemberWelcome => ({
  kind: 'owner', team: 'Acme', inviter: null, people: 4, rooms: [{ id: EVERYONE, kind: 'all', name: null }], owner: { id: 'olga', name: 'Olga Berg' },
  steps: { rooms: true, hi: false, photo: false, asked: false, tools: false }, allSet: false,
})
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const EVERYONE_ROOM = { id: EVERYONE, kind: 'all', name: null, groupId: null, memberCount: 4, peers: [], canRename: false, managerId: null, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastSeq: 0, lastMessage: null, muted: false, createdAt: ago(600), activityAt: ago(5) }
const link = (page: Page) => call(page, 'POST', '/__test/chrome', { username: OWNER.username, links: [{ label: 'Work (olga@acme.example)', online: true }] })
async function shot(page: Page, name: string, width: number) {
  if (!dir) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.screenshot({ path: `${dir}/after-${width}-${scheme}-${name}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

for (const width of [1440, 390] as const) {
  test.describe(`${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-US' })

    test('My setup: the Chrome row on a computer, its three steps and every exit; done once a profile is linked', async ({ page }) => {
      await reset(page, { teamLocale: 'en', usersFollowTeam: true })
      const errors = watchConsole(page)
      await signIn(page)
      await call(page, 'POST', '/api/onboarding/welcome/team')
      await call(page, 'PATCH', '/api/onboarding/welcome', { finish: true })
      await call(page, 'POST', '/__test/member-welcome', { welcome: card() })
      await page.goto('/')
      await expect(page.getByTestId('member-welcome')).toBeVisible()
      const row = page.getByTestId('member-welcome-chrome')
      if (width === 390) {
        // a phone: never (the phone's browser never drives anyone's Chrome)
        await expect(page.getByTestId('member-welcome-photo')).toBeVisible()
        await expect(row).toHaveCount(0)
        await shot(page, 'home-card', width)
        expect(realErrors(errors)).toEqual([])
        return
      }
      await expect(row).toHaveAttribute('data-optional', 'true')
      await expect(row).toContainText('Let Trina use your Chrome')
      // optional: the required count stays the tools and ask rows
      await expect(page.getByTestId('member-welcome-progress')).toHaveText('Get started · 0 of 2 required')
      await shot(page, 'home-card', width)
      // Set up → three steps, the store link in a new tab; Done closes
      await row.getByTestId('member-welcome-chrome-button').click()
      const sheet = page.getByTestId('chrome-guide')
      await expect(sheet.getByTestId('chrome-guide-step')).toHaveCount(3)
      await expect(sheet.getByTestId('chrome-guide-store')).toHaveAttribute('href', STORE)
      await expect(sheet.getByTestId('chrome-guide-store')).toHaveAttribute('target', '_blank')
      await expect(sheet.getByTestId('chrome-guide-step').nth(1)).toContainText('127.0.0.1')
      await shot(page, 'home-sheet', width)
      await page.getByTestId('chrome-guide-done').click()
      await expect(sheet).toHaveCount(0)
      // ✕ and Escape close it too, back on the same card
      await row.getByTestId('member-welcome-chrome-button').click()
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
      await expect(sheet).toHaveCount(0)
      await row.getByTestId('member-welcome-chrome-button').click()
      await page.keyboard.press('Escape')
      await expect(sheet).toHaveCount(0)
      await expect(page.getByTestId('member-welcome')).toBeVisible()
      // linked in Chrome, back here: the row is done, with no button
      await link(page)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(row).toHaveAttribute('data-done', 'true')
      await expect(row.getByTestId('member-welcome-chrome-button')).toHaveCount(0)
      expect(realErrors(errors)).toEqual([])
    })

    test('the chat: one line under an answer whose question named a website; kept after a reload; ✕; not again soon', async ({ page }) => {
      await reset(page, { teamLocale: 'en', usersFollowTeam: true })
      const errors = watchConsole(page)
      await signIn(page)
      const input = page.getByTestId('composer-input')
      await input.fill('What is new on example.com this week?')
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/)
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
      const tip = page.getByTestId('chrome-tip')
      if (width === 390) {
        await expect(tip).toHaveCount(0)
        await shot(page, 'chat', width)
        expect(realErrors(errors)).toEqual([])
        return
      }
      await expect(tip).toHaveCount(1)
      await expect(tip).toContainText('Connect your own Chrome and Trina can work')
      await shot(page, 'chat-tip', width)
      // Set up opens the same three steps
      await tip.getByTestId('chrome-tip-open').click()
      await expect(page.getByTestId('chrome-guide-step')).toHaveCount(3)
      await page.getByTestId('chrome-guide-done').click()
      // kept under that answer (another device, a reload)
      await expect.poll(async () => (await (await page.request.get('/api/me')).json()).user.prefs.chromeTip?.msg).toBeTruthy()
      await page.reload()
      await expect(page.getByTestId('chrome-tip')).toHaveCount(1)
      // a new answer: the line stays where it was, no second one
      await input.fill('And on example.org?')
      await page.getByTestId('send').click()
      await expect(page.getByTestId('assistant-message')).toHaveCount(2)
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
      await expect(page.getByTestId('chrome-tip')).toHaveCount(1)
      // ✕: gone, and no new one within 14 days
      await page.getByTestId('chrome-tip-close').click()
      await expect(page.getByTestId('chrome-tip')).toHaveCount(0)
      await input.fill('Check naver.com for me')
      await page.getByTestId('send').click()
      await expect(page.getByTestId('assistant-message')).toHaveCount(3)
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
      await expect(page.getByTestId('chrome-tip')).toHaveCount(0)
      expect(realErrors(errors)).toEqual([])
    })

    test('the chat: no line once a profile is linked, and none for a question without a website', async ({ page }) => {
      await reset(page, { teamLocale: 'en', usersFollowTeam: true })
      await signIn(page)
      const input = page.getByTestId('composer-input')
      await input.fill('Write a short thank-you note')
      await page.getByTestId('send').click()
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
      await expect(page.getByTestId('chrome-tip')).toHaveCount(0)
      await link(page)
      // the count read again before the next question
      // (a computer: the count read again before the next question; a phone never reads it)
      const read = width === 1440 ? page.waitForResponse((r) => r.url().endsWith('/api/chrome/links')) : null
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await read
      await input.fill('What is new on example.com?')
      await page.getByTestId('send').click()
      await expect(page.getByTestId('assistant-message')).toHaveCount(2)
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
      await expect(page.getByTestId('chrome-tip')).toHaveCount(0)
      // never shown, never kept
      expect((await (await page.request.get('/api/me')).json()).user.prefs.chromeTip).toBeUndefined()
    })

    test('Admin › Members: ask everyone puts a draft in the Everyone room and sends nothing', async ({ page }) => {
      await reset(page, { teamLocale: 'en', usersFollowTeam: true })
      const errors = watchConsole(page)
      await signIn(page)
      // no Everyone room for this person yet: a plain notice, nothing opens
      if (width === 1440) {
        await page.goto('/admin/members')
        await page.getByTestId('members-ask-chrome').click()
        await expect(page.getByRole('status').filter({ hasText: 'There is no Everyone room' })).toBeVisible()
        await expect(page).toHaveURL(/\/admin\/members$/)
      }
      expect((await page.request.post('/__test/rooms', { data: { rooms: [EVERYONE_ROOM] } })).ok()).toBeTruthy()
      await page.goto('/admin/members')
      await expect(page.getByTestId('members-header')).toBeVisible()
      const before = (await (await page.request.get(`/api/rooms/${EVERYONE}/messages`)).json()) as { items: unknown[] }
      if (width === 390) {
        await page.getByTestId('invite-new-more').click()
        await shot(page, 'members-more', width)
      } else {
        await expect(page.getByTestId('members-ask-chrome-line')).toBeVisible()
        await page.getByTestId('members-ask-chrome').scrollIntoViewIfNeeded()
        await shot(page, 'members', width)
      }
      expect(realErrors(errors)).toEqual([])
      await page.getByTestId('members-ask-chrome').click()
      await expect(page).toHaveURL(new RegExp(`/rooms/${EVERYONE}`))
      const box = page.getByTestId('room-input')
      await expect(box).toHaveValue(/Please set up Trina AX in Chrome/)
      await expect(box).toHaveValue(new RegExp(STORE.replace(/[.]/g, '\\.')))
      await expect(page.getByRole('status').filter({ hasText: 'The how-to is in the' })).toBeVisible()
      await shot(page, 'everyone-draft', width)
      const after = (await (await page.request.get(`/api/rooms/${EVERYONE}/messages`)).json()) as { items: unknown[] }
      expect(after.items.length).toBe(before.items.length)
      // asked again while the draft is there: it stays as it is
      await page.goto('/admin/members')
      if (width === 390) await page.getByTestId('invite-new-more').click()
      await page.getByTestId('members-ask-chrome').click()
      await expect(page.getByRole('status').filter({ hasText: 'already has a message you started' })).toBeVisible()
      // (the room page itself asks the mock for a seeded room's apps, which it does not have: no console check there)
    })
  })
}
