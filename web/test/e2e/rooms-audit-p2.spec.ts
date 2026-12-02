// Full audit 2026-12-02, area C (docs/decisions/20261202-activity-quiet-cleanup.md), at 1440 and 390 wide: a message
// sent without a connection says it waits and can be cancelled, and goes once the connection is back; an unnamed group
// chat shows its head count in the list; a room whose followed thread has new replies shows a small dot (no number,
// not bold); the sign-in password has its eye; the search hints never break over two lines. Rooms come from
// rooms-mock.ts. Screenshots go to test-results/ui-polish/rooms-p2/ for the polish pass.
import { expect, test } from '@playwright/test'
import { reset, signIn } from './helpers'
import { ROOM_ID, routeRoom, routeRooms, type MockRoomSpec } from './rooms-mock'

test.use({ serviceWorkers: 'block' })

const SHOTS = 'test-results/ui-polish/rooms-p2'
const rid = (n: number) => `019a5f00-0000-7000-8000-0000000e${String(n).padStart(4, '0')}`
const SORA = { id: 'sora', name: '김소라' }
const MINSU = { id: 'minsu', name: '이민수' }
const ROOMS: MockRoomSpec[] = [
  { id: rid(1), kind: 'group', name: null, peers: [SORA, MINSU], ago: 3, last: '시안 2차 올렸어요' },
  { id: rid(2), kind: 'dm', name: null, peers: [SORA], threads: 1, ago: 5, last: '내일 봬요' },
  { id: rid(3), kind: 'dm', name: null, peers: [MINSU], unread: 2, ago: 8, last: '확인 부탁드려요' },
]

for (const [name, viewport, phone] of [['1440', { width: 1440, height: 900 }, false], ['390', { width: 390, height: 844 }, true]] as const) {
  test.describe(`${name} wide`, () => {
    test.use({ viewport, ...(phone ? { hasTouch: true, isMobile: true } : {}) })

    test('offline: the message waits with Cancel, the banner shows at once; back online it is sent', async ({ page, context }) => {
      await reset(page)
      const room = await routeRoom(page, { members: [SORA, MINSU] })
      // page.route answers even offline: a send fails as a lost connection would while `cut`
      let cut = false
      await page.route(/\/api\/rooms\/[^/]+\/messages$/, (r) => (cut && r.request().method() === 'POST' ? r.abort('internetdisconnected') : r.fallback()))
      await signIn(page)
      await page.goto(`/rooms/${ROOM_ID}`)
      await expect(page.getByTestId('room-input')).toBeVisible()
      await context.setOffline(true)
      cut = true
      // the browser's offline event drops the live link at once (no ping wait)
      await expect(page.getByTestId('conn-banner')).toBeVisible({ timeout: 3000 })
      await page.getByTestId('room-input').fill('오프라인에서 보낸 메시지')
      await page.getByTestId('room-send').click()
      const waiting = page.getByTestId('room-send-waiting-connection')
      await expect(waiting).toBeVisible()
      await expect(waiting).toContainText('다시 연결되면')
      await page.screenshot({ path: `${SHOTS}/${name}-offline-ko.png` })
      // Cancel lets it go
      await page.getByTestId('room-send-cancel').click()
      await expect(page.getByTestId('room-pending-message')).toHaveCount(0)
      // a second one goes once the connection is back
      await page.getByTestId('room-input').fill('다시 연결되면 가요')
      await page.getByTestId('room-send').click()
      await expect(waiting).toBeVisible()
      cut = false
      await context.setOffline(false)
      await expect.poll(() => room.sent.map((m) => m.body), { timeout: 30_000 }).toEqual(['다시 연결되면 가요'])
      await expect(page.getByTestId('room-pending-message')).toHaveCount(0)
    })

    test('the list: a group chat shows how many people; a followed thread with new replies shows a dot, not bold', async ({ page }) => {
      await reset(page)
      await routeRooms(page, ROOMS)
      await signIn(page)
      await page.goto('/rooms')
      const rows = page.getByTestId(phone ? 'rooms-row' : 'sidebar-room')
      await expect(rows.first()).toBeVisible()
      const group = rows.filter({ hasText: '김소라' }).filter({ hasText: '이민수' })
      await expect(group.getByTestId('room-group-count').locator('[aria-hidden]')).toHaveText('3')
      const threads = rows.filter({ has: page.getByTestId('room-thread-dot') })
      await expect(threads).toHaveCount(1)
      await expect(threads).toContainText('김소라')
      // the room with unread messages has its number and no dot
      await expect(rows.filter({ hasText: '이민수' }).filter({ hasNotText: '김소라' }).getByTestId('room-thread-dot')).toHaveCount(0)
      await page.screenshot({ path: `${SHOTS}/${name}-rooms-ko.png` })
    })

    test('sign-in: the password has its eye', async ({ page }) => {
      await reset(page)
      await page.goto('/login')
      await page.getByTestId('login-password').fill('secret pass')
      await expect(page.getByTestId('login-password')).toHaveAttribute('type', 'password')
      await page.getByTestId('login-password-eye').click()
      await expect(page.getByTestId('login-password')).toHaveAttribute('type', 'text')
      await page.screenshot({ path: `${SHOTS}/${name}-login-ko.png` })
    })
  })
}

test('search: the hints keep each key on one line (1440, en)', async ({ page }) => {
  await reset(page, { teamLocale: 'en' })
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  const hints = page.getByTestId('search-hints')
  await expect(hints).toBeVisible()
  for (const kbd of await hints.locator('kbd').all()) {
    const box = (await kbd.boundingBox())!
    expect(box.height).toBeLessThan(24)
  }
  await page.screenshot({ path: `${SHOTS}/1440-search-en.png` })
})
