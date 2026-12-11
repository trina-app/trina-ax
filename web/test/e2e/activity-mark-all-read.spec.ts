// 알림's "Mark all as read" (QA TC-457; docs/decisions/20261209-simple-member-ui-2.md). At 390 wide, the page
// (web/src/pages/Activity.tsx): a quiet button at the end of the tools row while the open tab has something unread. At
// 1440, 알림's list beside the rail (panels/ActivityPanel.tsx): the button in its header under the filter picked; one click reads that tab (POST /api/notifications/read)
// and only that tab, its dot goes, the button goes; the row of tools never scrolls the page sideways. With SHOTS=1 it
// saves each step, light and dark, into $SHOTS_DIR (default test-results/activity-mark-all-read).
import { expect, test, type Page } from '@playwright/test'
import { navRail, reset, signIn } from './helpers'

const id = (n: number) => `019a5f00-0000-7000-8000-${String(n).padStart(12, '0')}`
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
type Item = Record<string, unknown> & { readAt: string | null; code: string; room?: Record<string, unknown> }
const base = (n: number, code: string, minutes: number) => ({ id: id(n), eventType: code, sourceId: id(n + 1000), code, createdAt: ago(minutes), readAt: null, chatId: null, link: 'room', outcome: null })
function inbox(): Item[] {
  return [
    { ...base(1, 'room.mention', 3), room: { id: id(390), from: '민준', fromId: 'minjun', kind: 'team', name: '디자인 리뷰', reason: 'mention', message: id(590), preview: '@Olga 시안 확인 부탁해요', count: 2, people: 1, at: ago(3) } },
    { ...base(2, 'room.dm', 20), room: { id: id(391), from: '서연', fromId: 'seoyeon', kind: 'dm', name: null, reason: 'reply', thread: id(700), message: id(591), preview: '회의 자료 올렸어요', count: 1, people: 1, at: ago(20) } },
    { ...base(3, 'room.mention', 60), room: { id: id(392), from: '지호', fromId: 'jiho', kind: 'team', name: '마케팅', reason: 'everyone', message: id(592), preview: '@전체 내일 오전 회의', count: 1, people: 1, at: ago(60) } },
    // the app's own notice: under 전체 only
    { ...base(4, 'connection.reconnect', 90), link: 'connections' },
  ]
}
const ANSWERS = ['schedule.success', 'schedule.failure', 'dev_env.job', 'dev_env.box']
/** the same tab rule as shared activityTabHas */
const inTab = (x: Item, tab: string) => {
  if (tab === 'all') return true
  if (tab === 'calls' && ANSWERS.includes(x.code)) return true
  const r = x.room
  if (!r) return false
  const mention = x.code === 'room.mention' || r.reason === 'mention' || r.reason === 'everyone'
  const dm = r.kind === 'dm' || r.kind === 'group'
  if (tab === 'mentions') return mention
  // 나를 부른 것: the mentions and the DMs' rows, and Trina's answers to my asks (ANSWER_CODES)
  if (tab === 'calls') return mention || dm
  return !!r.thread
}
async function routeInbox(page: Page, start: Item[] = inbox()) {
  let items = start
  const sent: unknown[] = []
  await page.route('**/api/notifications?*', (route) => route.fulfill({ json: { items, nextCursor: null, unreadCount: items.filter((x) => !x.readAt).length, callsUnreadCount: items.filter((x) => !x.readAt && inTab(x, 'calls')).length, roomUnreadCount: items.filter((x) => !x.readAt).length } }))
  await page.route('**/api/notifications/read', async (route) => {
    const body = route.request().postDataJSON() as { tab: string }
    sent.push(body)
    let read = 0
    items = items.map((x) => (x.readAt || !inTab(x, body.tab) ? x : (read++, { ...x, readAt: new Date().toISOString() })))
    await route.fulfill({ json: { read } })
  })
  return sent
}

// the page with its tabs is a phone's (a computer has 활동's list beside the rail: the test after this loop)
const SIZES = [['390', { width: 390, height: 844 }, true]] as const
const dir = process.env.SHOTS_DIR ?? 'test-results/activity-mark-all-read'

for (const [name, viewport, mobile] of SIZES) {
  test(`${name} wide: "Mark all as read" reads the open tab only`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport, locale: 'ko-KR', ...(mobile ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) })
    const page = await ctx.newPage()
    await reset(page)
    await signIn(page)
    const sent = await routeInbox(page)
    await page.goto('/activity?tab=calls')
    const button = page.getByTestId('activity-mark-all-read')
    await expect(button).toBeVisible()
    await expect(button).toHaveText('모두 읽음 표시')
    // in the tools row, on one line, inside the page; at least 44px tall on a phone
    const box = (await button.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
    if (mobile) expect(box.height).toBeGreaterThanOrEqual(44)
    const tools = (await page.getByTestId('activity-tools').boundingBox())!
    expect(box.y).toBeLessThan(tools.y + tools.height)
    if (process.env.SHOTS) for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      // the tabs' colours move with a transition: let it end before the picture
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${dir}/mark-all-${name}-${scheme}-before.png` })
    }
    await page.emulateMedia({ colorScheme: 'light' })
    // the bottom tab's number reads the same count as the rows (QA 12-11): the three rows of 나를 부른 것
    await expect(page.getByTestId('tab-activity-unread')).toContainText('3')
    await button.click()
    await expect(page.getByTestId('activity-tab-calls-unread')).toHaveCount(0)
    await expect(button).toHaveCount(0)
    expect(sent).toEqual([{ tab: 'calls' }])
    // the number goes with them; the app's notice left makes a dot that says so, never a number or "새 답"
    await expect(page.getByTestId('tab-activity-unread')).toHaveCount(0)
    await expect(page.getByTestId('tab-activity-dot')).toHaveText('읽지 않은 알림이 있어요')
    // 전체 keeps the rest: the app's notice, and its button
    await page.getByTestId('activity-tab-all').click()
    await expect(button).toBeVisible()
    await expect(page.locator('[data-testid="notification-room-row"][data-unread]')).toHaveCount(0)
    await expect(page.locator('[data-testid="activity"] [data-unread]')).toHaveCount(1)
    if (process.env.SHOTS) for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      // the tabs' colours move with a transition: let it end before the picture
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${dir}/mark-all-${name}-${scheme}-all.png` })
    }
    await button.click()
    await expect(page.locator('[data-testid="activity"] [data-unread]')).toHaveCount(0)
    await expect(button).toHaveCount(0)
    expect(sent).toEqual([{ tab: 'calls' }, { tab: 'all' }])
    if (process.env.SHOTS) for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      // the tabs' colours move with a transition: let it end before the picture
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${dir}/mark-all-${name}-${scheme}-after.png` })
    }
    // the page itself never scrolls sideways
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await ctx.close()
  })
}

test('1440 wide, 알림\'s list: "Mark all as read" reads 나를 부른 것 only, then 전체 the rest; light and dark', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' })
  const page = await ctx.newPage()
  await reset(page)
  await navRail(page)
  await signIn(page)
  const sent = await routeInbox(page)
  await page.goto('/activity?tab=calls')
  const panel = page.getByTestId('activity-panel')
  const button = panel.getByTestId('activity-panel-mark-all')
  await expect(panel.getByTestId('activity-chip-calls')).toHaveAttribute('aria-pressed', 'true')
  // the two mentions and the DM's reply
  await expect(panel.getByTestId('activity-panel-row')).toHaveCount(3)
  await expect(button).toBeVisible()
  if (process.env.SHOTS) for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${dir}/mark-all-panel-1440-${scheme}-before.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
  // the rail's number and the 나를 부른 것 chip's dot read the same count as the rows (QA 12-11)
  const mark = page.getByTestId('rail-activity-mark')
  await expect(mark).toHaveAttribute('data-mark', 'count')
  await expect(mark).toHaveText('3')
  await expect(page.getByTestId('rail-activity-mark-words')).toContainText('나를 부른 알림 3개')
  await expect(panel.getByTestId('activity-chip-calls-dot')).toHaveCount(1)
  await button.click()
  await expect(button).toHaveCount(0)
  expect(sent).toEqual([{ tab: 'calls' }])
  // mark-all on 나를 부른 것 empties the number and the chip's dot; the app's notice left is a dot, in words "unread
  // notifications", never a number
  await expect(mark).toHaveAttribute('data-mark', 'dot')
  await expect(page.getByTestId('rail-activity-mark-words')).toHaveText(', 읽지 않은 알림이 있어요')
  await expect(page.getByTestId('rail-activity-mark-words')).not.toContainText('개')
  await expect(panel.getByTestId('activity-chip-calls-dot')).toHaveCount(0)
  // no row of 나를 부른 것 left bold: one unread look, the read rows all alike
  await expect(panel.locator('[data-testid="activity-panel-row"][data-unread]')).toHaveCount(0)
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${dir}/rail-after-calls-1440.png` })
  await panel.getByTestId('activity-chip-all').click()
  // the app's notice is left
  await expect(panel.locator('[data-testid="activity-panel-row"][data-unread]')).toHaveCount(1)
  await button.click()
  await expect(panel.locator('[data-testid="activity-panel-row"][data-unread]')).toHaveCount(0)
  expect(sent).toEqual([{ tab: 'calls' }, { tab: 'all' }])
  if (process.env.SHOTS) for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${dir}/mark-all-panel-1440-${scheme}-after.png` })
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await ctx.close()
})

// QA 12-11: the rail said 6 over 4 dots, one of them a fold of the same notice that day ("3회"). The number is the
// server's count of unread notices; a fold's mark says how many it holds unread, so the rows' marks add up to it.
for (const [name, viewport] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  test(`${name} wide: 나를 부른 것's marks add up to 알림's number; a fold of three unread says 3`, async ({ browser }) => {
    const phone = name === '390'
    const ctx = await browser.newContext({ viewport, locale: 'ko-KR', ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) })
    const page = await ctx.newPage()
    await reset(page)
    if (!phone) await navRail(page)
    await signIn(page)
    // three mentions, and Trina's answer to my ask three times the same day (one moment: one day, one fold)
    const at = ago(40)
    // (its chat to open: one chat, so the three are one row)
    const done = (n: number): Item => ({ ...base(n, 'dev_env.job', 40), createdAt: at, link: 'chat', chatId: id(800) })
    // (one new message in each room: a phone's room row says its room's unread messages)
    await routeInbox(page, [...inbox().slice(0, 3).map((x) => ({ ...x, room: { ...x.room, count: 1 } })), done(10), done(11), done(12)])
    await page.goto('/activity?tab=calls')
    const marks = phone ? page.locator('[data-testid="activity"]').locator('[data-testid="notification-unread"], [data-testid="notification-room-count"]') : page.getByTestId('activity-panel').getByTestId('activity-panel-dot')
    await expect(marks).toHaveCount(4)
    await expect(page.getByTestId(phone ? 'notification-times' : 'activity-panel-times')).toContainText('3회')
    const counts = await marks.evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-count') ?? (e.getAttribute('data-testid') === 'notification-room-count' ? e.querySelector('[aria-hidden]')?.textContent : 1))))
    expect(counts.sort()).toEqual([1, 1, 1, 3])
    // the number on the rail (a phone: its tab) is their sum
    if (phone) await expect(page.getByTestId('tab-activity-unread')).toContainText('6')
    else await expect(page.getByTestId('rail-activity-mark')).toHaveText('6')
    if (process.env.SHOTS_DIR) for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/activity-fold-count-${name}-${scheme}.png` })
    }
    await ctx.close()
  })
}
