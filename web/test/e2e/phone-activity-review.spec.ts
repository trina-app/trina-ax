// 알림 on a phone (phone review 12-11, 390 with touch):
// - a mention in a shared chat shows the message's own @name once ("@ @QA Member" before: the row's own @ mark and
//   the message's); no row has an orange "@" in front, "멘션" is read out; Korean stays whole, so "@트리나" never
//   breaks after its "@";
// - the settings gear sits at the end of the tabs' row, not on a row of its own; with nothing unread and no search open
//   there is no empty tools row above the list.
import { expect, test, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const SHOTS = process.env.SHOTS_DIR ?? 'test-results'
const id = (n: number) => `019a5f00-0000-7000-8000-${String(n).padStart(12, '0')}`
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const mention = (n: number, preview: string, read: boolean) => ({
  id: id(n), eventType: 'chat.message', sourceId: id(n + 100), code: 'chat.message', createdAt: ago(n), readAt: read ? ago(0) : null, outcome: null,
  chatId: id(500 + n), link: 'chat', chatMessage: { messageId: id(n + 100), mention: true, name: 'QA Member Two', byId: 'qa-two', title: 'QA1211 회의록', preview },
})

async function routeInbox(page: Page, read: boolean) {
  const items = [mention(1, '@Olga 점심 메뉴 한 줄 요약해 줘 @트리나', read), mention(2, '회의록 확인 부탁해요 @Olga', read)]
  await page.route('**/api/notifications?*', (route) => route.fulfill({ json: { items, nextCursor: null, unreadCount: read ? 0 : items.length } }))
}

test('a chat mention row shows its @name once; the gear is in the tabs row and no empty row sits above the list', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await routeInbox(page, true)
  await page.goto('/activity')
  const rows = page.getByTestId('notification-chat-thread-row')
  await expect(rows).toHaveCount(2)
  // starts with the @name: no mark of its own; the words of the mention for a screen reader all the same
  const first = rows.nth(0).getByTestId('notification-text')
  await expect(first).toHaveText(/^멘션: @Olga 점심/)
  await expect(rows.nth(0).getByTestId('notification-chat-at')).toHaveCount(0)
  await expect(first).toHaveClass(/break-keep/)
  // the @name further on: no orange "@" in front either (the follow-up review), "멘션" read out all the same
  await expect(rows.nth(1).getByTestId('notification-text')).toHaveText(/^멘션: 회의록 확인/)
  await expect(page.getByTestId('activity').locator('.text-accent-text', { hasText: /^@$/ })).toHaveCount(0)

  // the gear: 44 px, on the tabs' row, inside the screen
  const gear = (await page.getByTestId('activity-settings-phone').boundingBox())!
  const tabs = (await page.getByTestId('activity-tabs').boundingBox())!
  expect(gear.height).toBeGreaterThanOrEqual(44)
  expect(gear.x + gear.width).toBeLessThanOrEqual(390)
  expect(Math.abs(gear.y + gear.height / 2 - (tabs.y + tabs.height / 2))).toBeLessThanOrEqual(2)
  expect(gear.x).toBeGreaterThanOrEqual(tabs.x + tabs.width - 1)
  // nothing unread, no search: no tools row; the list starts right under the tabs
  await expect(page.getByTestId('activity-tools')).toBeHidden()
  expect((await page.getByTestId('notification-item').first().boundingBox())!.y - (tabs.y + tabs.height)).toBeLessThan(80)
  await page.screenshot({ path: `${SHOTS}/activity-gear-390.png` })
  await page.getByTestId('activity-settings-phone').click()
  await expect(page).toHaveURL(/\/settings\/notifications/)
})

test('with something unread the tools row shows "mark all read" and the gear stays in the tabs row', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await routeInbox(page, false)
  await page.goto('/activity')
  await expect(page.getByTestId('activity-mark-all-read')).toBeVisible()
  await expect(page.getByTestId('activity-settings-phone')).toHaveCount(1)
  const gear = (await page.getByTestId('activity-settings-phone').boundingBox())!
  const tools = (await page.getByTestId('activity-tools').boundingBox())!
  expect(gear.y + gear.height).toBeLessThanOrEqual(tools.y + 1)
  await page.screenshot({ path: `${SHOTS}/activity-gear-unread-390.png` })
})
