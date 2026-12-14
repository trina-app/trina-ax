// 알림 beside the rail (활동 before; docs/decisions/20261209-simple-member-ui-2.md), with the server's `navRail` switch
// on: every notice on the left (GET /api/notifications, no only=), under its day (오늘, 어제, a date), newest first; two
// filters 전체 · 나를 부른 것 (no "⋯", no 안 읽음 switch); the rail's number counts the unread rows of 나를 부른 것
// (mentions of me, Trina's answers to my asks), a dot for any other unread row; a notice opens on the right while 알림
// stays lit; one with no page of its own opens as itself; a mention opens its room with 알림 lit; an old ?tab= link
// picks the nearest filter.
import { expect, test, type Page } from '@playwright/test'
import { activityTabHas, CSRF_HEADER } from '@mycel/shared/api'
import { navRail, openRail, reset, signIn } from './helpers'
import { DICTS } from '../../src/i18n'

const t = DICTS.ko
const MEMBER = { username: 'bob', password: 'bob password 1' }
const id = (n: number) => `019a5f00-0000-7000-8000-${String(n).padStart(12, '0')}`
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

type Item = Record<string, unknown>
const notice = (n: number, code: string, minutes: number, o: Item = {}): Item => ({ id: id(n), eventType: code, sourceId: id(n + 1000), code, createdAt: ago(minutes), readAt: null, chatId: null, link: null, outcome: null, ...o })

/** an owner's week: two scheduled runs (one opens its chat), a connection to sign in to again, a skill to review, someone
 * who joined, and one already read; `chatId`: the chat the first run made */
function week(chatId: string): Item[] {
  return [
    notice(1, 'schedule.success', 5, { chatId, link: 'chat', outcome: 'succeeded', schedule: { title: '주간 보고' } }),
    notice(2, 'connection.reconnect', 30, { link: 'connections' }),
    notice(3, 'team.joined', 50, { joined: { name: '민준' } }),
    notice(4, 'schedule.failure', 70, { outcome: 'failed', schedule: { title: '아침 요약' } }),
    notice(5, 'schedule.success', 600, { readAt: ago(500), outcome: 'succeeded', schedule: { title: '월말 정리' } }),
  ]
}

/** GET /api/notifications answered with `items`, POST …/read marks one */
async function routeNotices(page: Page, items: Item[]) {
  const asked: string[] = []
  await page.route('**/api/notifications?*', (route) => {
    const url = new URL(route.request().url())
    asked.push(url.searchParams.get('only') ?? '')
    const unread = items.filter((x) => !x.readAt).length
    // 나를 부른 것: a mention of me, or Trina's answer to my ask (shared activityTabHas)
    const calls = items.filter((x) => !x.readAt && activityTabHas(x as never, 'calls')).length
    return route.fulfill({ json: { items: url.searchParams.get('only') === 'rooms' ? [] : items, nextCursor: null, unreadCount: unread, callsUnreadCount: calls, roomUnreadCount: 0, noticeUnreadCount: unread } })
  })
  await page.route(/\/api\/notifications\/[^/]+\/read$/, (route) => {
    const item = items.find((x) => route.request().url().includes(String(x.id)))!
    item.readAt ??= new Date().toISOString()
    return route.fulfill({ json: item })
  })
  await page.route(/\/api\/notifications\/[^/?]+$/, (route) => {
    const item = items.find((x) => route.request().url().endsWith(String(x.id)))
    return item ? route.fulfill({ json: item }) : route.fulfill({ status: 404, json: { error: { code: 'not_found', message: '' } } })
  })
  return asked
}

async function start(page: Page, who?: typeof MEMBER) {
  await page.setViewportSize({ width: 1440, height: 860 })
  await reset(page)
  await navRail(page)
  await signIn(page, who)
  const chat = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: '주간 보고 결과' } })
  return ((await chat.json()) as { id: string }).id
}

/** where the two-notices test saves its 1440 and 390 shots (none unless set) */
const SHOTS = process.env.SHOTS_DIR
const rows = (page: Page) => page.getByTestId('activity-panel').getByTestId('activity-panel-row')
/** the filters on the line, by their test ids */
const line = (page: Page) => page.getByTestId('activity-panel-chips').locator('button[data-testid^="activity-chip-"]').evaluateAll((els) => els.map((e) => String(e.getAttribute('data-testid')).replace('activity-chip-', '')))

test('owner: the notices on the left, newest first; 전체 · 나를 부른 것; the rail\'s number counts what calls me', async ({ page }) => {
  const chatId = await start(page)
  const asked = await routeNotices(page, week(chatId))
  await page.reload()
  await page.getByTestId('rail-activity').click()
  await expect(page.getByTestId('activity-panel')).toBeVisible()
  await expect(page.getByTestId('rail-activity')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('rail-activity')).toContainText(t['inbox.title'])
  await expect(page.getByTestId('panel-title')).toHaveText(t['inbox.title'])
  // the list asks for every notice (store/chatMentions.ts reads its conversation rows with only=rooms on its own)
  expect(asked).toContain('')
  expect(asked).not.toContain('notices')
  // newest first, read and unread together (no 읽음 section)
  await expect(rows(page)).toHaveCount(5)
  expect(await rows(page).evaluateAll((els) => els.map((e) => e.hasAttribute('data-unread')))).toEqual([true, true, true, true, false])
  await expect(page.getByTestId('activity-panel-read')).toHaveCount(0)
  // no gear in the panel: the empty right side has the settings link
  await expect(page.getByTestId('activity-panel-settings')).toHaveCount(0)
  await expect(page.getByTestId('activity-pick-settings')).toHaveAttribute('href', '/settings/notifications')
  // four unread rows; the rail says 2: the two scheduled runs (Trina's answers); a sign-in again and a join only dot
  await expect(page.getByTestId('activity-panel-dot')).toHaveCount(4)
  await expect(page.getByTestId('rail-activity-mark')).toHaveAttribute('data-n', '2')
  // two filters, no "⋯", no 안 읽음 switch
  await expect.poll(() => line(page)).toEqual(['all', 'calls'])
  await expect(page.getByTestId('activity-chip-calls')).toHaveText(new RegExp(`^${t['feed.tab.calls']}`))
  await expect(page.getByTestId('activity-chip-more')).toHaveCount(0)
  await expect(page.getByTestId('activity-panel-unreads')).toHaveCount(0)
  await expect(page.getByTestId('activity-chip-calls-dot')).toHaveCount(1)
  await expect(page.getByTestId('activity-panel-mark-all')).toBeVisible()
  await page.getByTestId('activity-chip-calls').click()
  await expect(page.getByTestId('activity-chip-calls')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(3)
  expect(await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-chip')))).toEqual(['trina', 'trina', 'trina'])
  await expect(page.getByTestId('activity-panel-mark-all')).toBeVisible()
  // nothing picked: the right side says where to look
  await expect(page.getByTestId('activity-pick')).toContainText(t['activity.pick'])
})

test('a mention of me counts; with nothing that calls me, the rail shows a dot; the rows sit under 오늘, 어제 and a date', async ({ page }) => {
  await start(page)
  const now = new Date()
  const noon = (back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12).toISOString()
  const items: Item[] = [
    notice(1, 'room.mention', 1, { link: 'room', room: { id: id(501), kind: 'team', name: '마케팅', from: '김민지', fromId: 'minji', message: id(601), count: 1, people: 1, at: ago(1), reason: 'mention', preview: '@다현 확인 부탁드려요' } }),
    notice(2, 'team.joined', 0, { createdAt: noon(1), joined: { name: '민준' } }),
    notice(3, 'team.joined', 0, { createdAt: noon(4), readAt: noon(4), joined: { name: '지아' } }),
  ]
  await routeNotices(page, items)
  await page.reload()
  await page.getByTestId('rail-activity').click()
  await expect(rows(page)).toHaveCount(3)
  await expect(page.getByTestId('rail-activity-mark')).toHaveAttribute('data-n', '1')
  const days = page.getByTestId('activity-panel-day-label')
  await expect(days).toHaveCount(3)
  await expect(days.nth(0)).toHaveText(t['feed.today'])
  await expect(days.nth(1)).toHaveText(t['sidebar.yesterday'])
  await expect(page.getByTestId('activity-panel-day').nth(2).getByTestId('activity-panel-row')).toHaveCount(1)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/notifications-panel-1440.png` })
  // the mention read: nothing calls me, one join unread: a dot, no number
  await rows(page).first().click()
  await expect(page.getByTestId('rail-activity-mark')).toHaveAttribute('data-mark', 'dot')
})

test('a notice opens on the right while 알림 stays lit; it is read; Back and the rail keep 알림', async ({ page }) => {
  const chatId = await start(page)
  await routeNotices(page, week(chatId))
  await page.reload()
  await page.getByTestId('rail-activity').click()
  const first = rows(page).first()
  await first.click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
  await expect(page.getByTestId('rail-activity')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('rail-ai')).not.toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('activity-panel')).toBeVisible()
  await expect(first).toHaveAttribute('aria-current', 'page')
  await expect(first).not.toHaveAttribute('data-unread', '')
  // the run read: one thing still calls me (the other run)
  await expect(page.getByTestId('rail-activity-mark')).toHaveAttribute('data-n', '1')
  // another place and back: 활동 opens that chat again, still lit
  await page.getByTestId('rail-files').click()
  await expect(page.getByTestId('files-panel')).toBeVisible()
  await page.getByTestId('rail-activity').click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
  await expect(page.getByTestId('rail-activity')).toHaveAttribute('aria-current', 'page')
  // a notice with no page of its own opens as itself (newest first: the failed run is the fourth)
  await rows(page).nth(3).click()
  await expect(page).toHaveURL(/\/activity\?n=/)
  await expect(page.getByTestId('activity-opened').getByTestId('notification-text')).toContainText('아침 요약')
})

test('a job\'s notice opens the chat 트리나 showed last: every rail place still answers, 트리나 first (owner, 11-22)', async ({ page }) => {
  const chatId = await start(page)
  // "'…'에서 부탁한 작업을 트리나가 마쳤어요": a job the AI ran in the chat on screen, so 트리나's last chat is the notice's
  const job = notice(9, 'dev_env.job', 1, { chatId, link: 'chat', devEnv: { projectId: '', projectName: '', job: { name: 'ffmpeg', exitCode: 0, chatTitle: '주간 보고 결과' } } })
  await routeNotices(page, [job, ...week(chatId).slice(1)])
  // 트리나 shows the chat first, so it is what 트리나 reopens: the same address as the notice's
  await page.goto(`/c/${chatId}`)
  await expect(page.getByTestId('rail-ai')).toHaveAttribute('aria-current', 'page')
  await page.getByTestId('rail-activity').click()
  await expect(rows(page).first()).toContainText('부탁한 작업을 트리나가 마쳤어요')
  await rows(page).first().click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
  await expect(page.getByTestId('rail-activity')).toHaveAttribute('aria-current', 'page')
  // 트리나: its list and its light, on the same chat
  await page.getByTestId('rail-ai').click()
  await expect(page.getByTestId('rail-ai')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('rail-activity')).not.toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('activity-panel')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
  // each other place, from that notice's chat again
  for (const item of ['chats', 'projects', 'files', 'ai', 'activity'] as const) {
    await page.getByTestId('rail-activity').click()
    await expect(page.getByTestId('rail-activity')).toHaveAttribute('aria-current', 'page')
    await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
    await openRail(page, item)
  }
})

test('member: the same two filters', async ({ page }) => {
  const chatId = await start(page, MEMBER)
  await routeNotices(page, week(chatId))
  await page.reload()
  await page.getByTestId('rail-activity').click()
  await expect.poll(() => line(page)).toEqual(['all', 'calls'])
})

// QA TC-1088: with no notification the right side said both "No notifications yet." and "Pick a notification on the
// left"; with only read ones it said "No notifications yet."
test('the right side: no pick hint while the list is empty; with notices, the hint and never "No notifications yet."', async ({ page }) => {
  const chatId = await start(page, MEMBER)
  const items: Item[] = []
  await routeNotices(page, items)
  await page.reload()
  await page.getByTestId('rail-activity').click()
  await expect(page.getByTestId('activity-panel-empty')).toHaveText(t['notifications.empty'])
  await expect(page.getByTestId('activity-pick')).toContainText(t['notifications.empty'])
  await expect(page.getByTestId('activity-pick-hint')).toHaveCount(0)
  // only notices already read: the hint, no "nothing yet"
  items.push(...week(chatId).map((x) => ({ ...x, readAt: ago(1) })))
  await page.reload()
  await expect(rows(page)).toHaveCount(5)
  await expect(page.getByTestId('activity-pick-hint')).toHaveText(t['activity.pick'])
  await expect(page.getByTestId('activity-pick')).not.toContainText(t['notifications.empty'])
  // no unread total beside the list (the rail's badge counts what calls me; QA 12-10)
  items.push(...week(chatId).map((x) => ({ ...x, id: `${x.id}-new`, readAt: null })))
  await page.reload()
  await expect(page.getByTestId('activity-pick')).not.toContainText(/unread notification|읽지 않은 알림/)
})

test('"Mark all as read" under 나를 부른 것 reads those rows, under 전체 every one; old ?tab= links pick the nearest filter', async ({ page }) => {
  const chatId = await start(page)
  const items = week(chatId)
  await routeNotices(page, items)
  const bodies: unknown[] = []
  await page.route('**/api/notifications/read', (route) => {
    const body = route.request().postDataJSON() as { tab: string }
    bodies.push(body)
    for (const x of items) if (body.tab === 'all' || activityTabHas(x as never, 'calls')) x.readAt ??= new Date().toISOString()
    return route.fulfill({ json: { read: 2 } })
  })
  await page.reload()
  await page.getByTestId('rail-activity').click()
  await page.getByTestId('activity-chip-calls').click()
  await page.getByTestId('activity-panel-mark-all').click()
  expect(bodies).toEqual([{ tab: 'calls' }])
  // what called me is read: the number goes, a dot stays for the two other unread rows
  await expect(page.getByTestId('rail-activity-mark')).toHaveAttribute('data-mark', 'dot')
  await expect(page.getByTestId('activity-panel-mark-all')).toHaveCount(0)
  await page.getByTestId('activity-chip-all').click()
  await expect(page.getByTestId('activity-panel-dot')).toHaveCount(2)
  await page.getByTestId('activity-panel-mark-all').click()
  expect(bodies).toEqual([{ tab: 'calls' }, { tab: 'all' }])
  await expect(page.getByTestId('activity-panel-dot')).toHaveCount(0)
  await expect(page.getByTestId('rail-activity-mark')).toHaveCount(0)
  await expect(page.getByTestId('activity-panel-mark-all')).toHaveCount(0)
  // an old link to 멘션: 나를 부른 것
  await page.goto('/activity?tab=mentions')
  await expect(page.getByTestId('rail-activity')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('activity-chip-calls')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(3)
  // 대화's old 멘션·스레드 link and a removed filter: 전체, never a 404
  await page.goto('/activity?in=chats&tab=threads')
  await expect(page).toHaveURL(/\/activity\?tab=threads$/)
  await expect(page.getByTestId('activity-chip-all')).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/activity?in=chats')
  await expect(page).toHaveURL(/\/activity$/)
  await expect(page.getByTestId('activity-panel')).toBeVisible()
  for (const old of ['dms', 'trina', 'requests']) {
    await page.goto(`/activity?tab=${old}`)
    await expect(page.getByTestId('activity-chip-all')).toHaveAttribute('aria-pressed', 'true')
    await expect(rows(page)).toHaveCount(5)
  }
})

test('a filter picked after a link stays on Back: the address follows the filter, Back never puts the link\'s back', async ({ page }) => {
  const chatId = await start(page)
  await routeNotices(page, week(chatId))
  await page.goto('/activity?tab=mentions')
  await expect(page.getByTestId('activity-chip-calls')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('activity-chip-all').click()
  await expect(page).toHaveURL(/\/activity$/)
  await page.getByTestId('activity-chip-calls').click()
  await expect(page).toHaveURL(/\/activity\?tab=calls$/)
  // a notice opens on the right; Back: 알림 with 나를 부른 것 still picked
  await rows(page).first().click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
  await page.goBack()
  await expect(page).toHaveURL(/\/activity\?tab=calls$/)
  await expect(page.getByTestId('activity-chip-calls')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('activity-chip-all')).toHaveAttribute('aria-pressed', 'false')
})

// Two people joined one project: both notices open that project. Only the one opened is selected (a fill, semibold),
// the other stays read-looking; 활동 reopened from the rail keeps it; on a phone (no panel) the
// list never shows a read notice in bold.
test('two notices to one project: only the one opened is selected, at 1440 and 390', async ({ page }) => {
  await start(page)
  const H = { [CSRF_HEADER]: '1' }
  const project = ((await (await page.request.post('/api/projects', { headers: H, data: { name: 'Acme', scope: 'team', folderPath: 'acme', instructions: '' } })).json()) as { id: string }).id
  const joinedOne = (n: number, who: string, minutes: number): Item => notice(n, 'project.joined', minutes, { readAt: ago(1), projectJoined: { name: who, project: { id: project, name: 'Acme' } } })
  await routeNotices(page, [joinedOne(11, '민준', 5), joinedOne(12, '지아', 9)])
  await page.reload()
  await page.getByTestId('rail-activity').click()
  const two = rows(page)
  await expect(two).toHaveCount(2)
  const text = (i: number) => two.nth(i).getByTestId('activity-panel-text')
  for (const i of [0, 1]) await expect(text(i)).not.toHaveClass(/font-(semibold|medium)/)
  await two.nth(1).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${project}$`))
  await expect(two.nth(1)).toHaveAttribute('aria-current', 'page')
  await expect(two.nth(0)).not.toHaveAttribute('aria-current', 'page')
  // the open row is medium (docs/decisions/20261209-ui-polish-t3-chrome.md), the others read weight
  await expect(text(1)).toHaveClass(/font-medium/)
  await expect(text(0)).not.toHaveClass(/font-(semibold|medium)/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/activity-one-selected-1440-light.png` })
  // the other one: it alone
  await two.nth(0).click()
  await expect(two.nth(0)).toHaveAttribute('aria-current', 'page')
  await expect(two.nth(1)).not.toHaveAttribute('aria-current', 'page')
  // another place, a reload, and back: 활동 reopens that project with the same notice selected
  await page.getByTestId('rail-files').click()
  await expect(page.getByTestId('files-panel')).toBeVisible()
  await page.reload()
  await page.getByTestId('rail-activity').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${project}$`))
  await expect(two.nth(0)).toHaveAttribute('aria-current', 'page')
  await expect(two.nth(1)).not.toHaveAttribute('aria-current', 'page')
  // the same project opened from 프로젝트's list: that list's row is selected, 활동 is not lit (its panel is gone)
  await page.getByTestId('rail-projects').click()
  await page.getByTestId('projects-panel-row').filter({ hasText: 'Acme' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${project}$`))
  await expect(page.getByTestId('rail-projects')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('activity-panel')).toHaveCount(0)

  // a phone: 활동 is a page of its own, nothing in it looks selected, and a read notice is never bold
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/activity')
  const items = page.getByTestId('notification-item')
  await expect(items).toHaveCount(2)
  for (const i of [0, 1]) {
    await expect(items.nth(i).locator('[aria-current="page"]')).toHaveCount(0)
    await expect(items.nth(i).locator('.font-bold, .font-semibold')).toHaveCount(0)
  }
  await items.nth(1).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${project}$`))
  await page.goBack()
  await expect(items).toHaveCount(2)
  for (const i of [0, 1]) await expect(items.nth(i).locator('[aria-current="page"], .font-bold, .font-semibold')).toHaveCount(0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/activity-one-selected-390-light.png` })
})

// the two filters fit the panel's one line in every language, at 240 and 288 px; the title is never cut
for (const locale of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
  test(`the two filters on one line in ${locale}`, async ({ page }) => {
    const d = DICTS[locale]
    await page.setViewportSize({ width: 1100, height: 760 })
    await reset(page, { teamLocale: locale, usersFollowTeam: true })
    await signIn(page)
    const chat = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Weekly' } })
    await routeNotices(page, week(((await chat.json()) as { id: string }).id))
    for (const width of [1000, 1100, 1440]) {
      await page.setViewportSize({ width, height: 760 })
      await page.goto('/activity')
      await expect(rows(page)).toHaveCount(5)
      await expect(page.getByTestId('activity-chip-calls')).toContainText(d['feed.tab.calls'])
      const box = page.getByTestId('activity-panel-chips')
      const panel = (await page.getByTestId('activity-panel').boundingBox())!
      expect((await box.boundingBox())!.height).toBeLessThanOrEqual(34)
      const calls = (await page.getByTestId('activity-chip-calls').boundingBox())!
      expect(calls.x + calls.width).toBeLessThanOrEqual(panel.x + panel.width)
      expect(await page.getByTestId('panel-title').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
      if (SHOTS && (locale === 'ko' || locale === 'es')) await page.getByTestId('activity-panel').screenshot({ path: `${SHOTS}/notifications-line-${width}-${locale}.png` })
    }
  })
}

test('rows are two lines: where and when, then who and the line; a 1:1 DM names its person once', async ({ page }) => {
  await start(page)
  const room = (n: number, kind: string, o: Item) => notice(n, 'room.mention', n, { link: 'room', room: { id: id(n + 500), kind, message: id(n + 600), count: 1, people: 1, at: ago(n), reason: 'mention', ...o } })
  await routeNotices(page, [
    room(1, 'team', { name: '마케팅', from: '김민지', fromId: 'minji', preview: '@다현 이번 주 캠페인 시안 확인 부탁드려요. 금요일까지 꼭 봐 주세요.', thread: id(900) }),
    room(2, 'dm', { name: null, from: '이서연', fromId: 'seoyeon', preview: '파일 확인했어요' }),
  ])
  await page.reload()
  await page.getByTestId('rail-activity').click()
  await expect(rows(page)).toHaveCount(2)
  const first = rows(page).nth(0), dm = rows(page).nth(1)
  await expect(first.getByTestId('activity-panel-text')).toHaveText(`#마케팅 › ${t['rooms.thread']}`)
  await expect(first.getByTestId('activity-panel-meta')).toHaveText('김민지: @다현 이번 주 캠페인 시안 확인 부탁드려요. 금요일까지 꼭 봐 주세요.')
  await expect(dm.getByTestId('activity-panel-text')).toHaveText('이서연')
  await expect(dm.getByTestId('activity-panel-meta')).toHaveText('파일 확인했어요')
  // two lines each, the long line cut, not wrapped
  for (const r of [first, dm]) expect((await r.boundingBox())!.height).toBeLessThanOrEqual(50)
})
