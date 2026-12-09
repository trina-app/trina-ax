// A phone's tabs (docs/decisions/20261201-phone-activity-tab.md, "Projects: a place of their own…", "Phones: the 트리나
// tab as before the redesign", docs/decisions/20261209-simple-member-ui.md): 트리나 · 파일 · 프로젝트 · 채팅 · 활동, and
// 더보기 (예약 작업, 스킬, then 나's Settings) from my photo at the right of each tab's top. 트리나 opens on Home's message box with ☰,
// which opens the history drawer (검색, the history, my status, 삭제한 기록); `/new` comes back to `/`;
// every "new chat with something ready" lands on that box with it (a file asked about, a scheduled task's start
// sentence, /?prompt= and /?project= links); 프로젝트 is every project and its page; 파일 is the team folder's places; 활동
// is every notice, with the count; 나 is headed 나 with ‹, the team's row, the status and away; Back stays in each tab;
// a notice's link opens in 활동; stacks kept from the old 나 tab move to 활동; a one-time line under 활동 says where
// Settings went. Screenshots of each tab at 390,
// light and dark, go to SHOTS when it is set.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, PRODUCT_NAMED_AFTER_AI } from '@mycel/shared/api'
import { PRODUCT } from '@mycel/shared'
import { navRail, OWNER, reset } from './helpers'
import { DICTS } from '../../src/i18n'

const t = DICTS.ko
const ai = PRODUCT_NAMED_AFTER_AI ? t['rooms.aiName'] : PRODUCT.shortName
const H = { [CSRF_HEADER]: '1' }
const MEMBER = { username: 'bob', password: 'bob password 1' }
const SHOTS = process.env.SHOTS ?? ''

async function start(page: Page, who?: typeof MEMBER) {
  await page.setViewportSize({ width: 390, height: 844 })
  await reset(page)
  await navRail(page)
  await page.goto('/login')
  await page.getByTestId('login-username').fill((who ?? OWNER).username)
  await page.getByTestId('login-password').fill((who ?? OWNER).password)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('composer-input').or(page.getByTestId('welcome'))).toBeVisible()
}
async function chat(page: Page, title: string, projectId: string | null = null): Promise<string> {
  const r = await page.request.post('/api/chats', { headers: H, data: { title, ...(projectId ? { projectId } : {}) } })
  expect(r.ok()).toBeTruthy()
  return ((await r.json()) as { id: string }).id
}
async function project(page: Page, name: string): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: H, data: { name, scope: 'team', instructions: '' } })
  expect(r.status()).toBe(201)
  return ((await r.json()) as { id: string }).id
}
const tabs = (page: Page) => page.getByTestId('bottom-tabs').last()
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${SHOTS}/${name}-390-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

test('트리나 · 파일 · 프로젝트 · 채팅 · 활동; 트리나 is Home\'s box with ☰, the drawer holds the history and its rows', async ({ page }) => {
  await start(page)
  const launch = await project(page, 'Acme launch')
  for (const n of [1, 2]) await chat(page, `Launch plan ${n}`, launch)
  for (const n of [1, 2, 3]) await chat(page, `Weekly notes ${n}`)
  await page.goto('/')
  // the order since docs/decisions/20261209-simple-member-ui.md (채팅 while the team shows its rooms, as the mock's does)
  await expect(tabs(page).getByTestId('bottom-tab-label')).toHaveText([ai, t['sidebar.files'], t['projects.title'], t['tabs.chats'], t['inbox.title']])
  expect(t['tabs.chats']).toBe('대화방')
  await expect(tabs(page).getByTestId('tab-ai')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await expect(page.getByTestId('topbar-title')).toHaveText(ai)
  await expect(page.getByTestId('phone-trina-home')).toHaveCount(0)
  // ☰: the drawer, with the history and its rows
  await page.getByTestId('menu-open').click()
  const drawer = page.getByTestId('trina-drawer')
  await expect(drawer).toBeVisible()
  for (const id of ['drawer-search', 'recents-toggle', 'my-status-row', 'nav-trash']) await expect(drawer.getByTestId(id)).toBeVisible()
  // 예약 작업 and 스킬 are 더보기's, from the photo (docs/decisions/20261209-simple-member-ui.md)
  for (const id of ['nav-scheduled', 'nav-skills']) await expect(drawer.getByTestId(id)).toHaveCount(0)
  await expect(drawer.getByTestId('trina-group')).toHaveCount(0)
  await expect(drawer.getByTestId('trina-all-projects')).toHaveCount(0)
  const rows = drawer.locator('li a[href^="/c/"]')
  await expect(rows.filter({ hasText: 'Weekly notes 3' })).toBeVisible()
  // nothing sideways
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await shot(page, 'trina-drawer')
  // a chat from the drawer (it closes), and Back to Home
  await rows.filter({ hasText: 'Weekly notes 3' }).click()
  await expect(page).toHaveURL(/\/c\//)
  await expect(drawer).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('menu-open')).toBeVisible()
  await expect(page.getByTestId('composer-input')).toBeVisible()
})

test('/new comes back to Home\'s box (its question kept), the tab bar shows; a chat\'s ‹ opens Home too (no ✦ there)', async ({ page }) => {
  await start(page)
  await page.goto('/new')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await expect(page.getByTestId('bottom-tabs')).toBeVisible()
  await page.goto('/new?prompt=hello%20acme')
  await expect(page).toHaveURL(/\/\?prompt=hello/)
  await expect(page.getByTestId('composer-input')).toHaveValue('hello acme')
  // a chat opened by its address: no ✦ (docs/decisions/20261118-phone-trina-button-in-ai-chats.md), its ‹ is the box
  const id = await chat(page, 'Plan')
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('chat-title')).toBeVisible()
  await expect(page.getByTestId('chat-new')).toHaveCount(0)
  await page.getByTestId('chat-back').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('composer-input')).toBeVisible()
})

test('a new chat with something ready lands on the box with it: a file, a scheduled task\'s start, ?prompt= and ?project=', async ({ page }) => {
  await start(page)
  // "트리나에게 이 파일 물어보기" on a file: the file attached on Home
  await page.goto('/files?path=marketing')
  const row = page.getByTestId('file-row').filter({ hasText: 'notes.txt' })
  await row.getByTestId('file-menu').click()
  await page.getByTestId('chat-with-file').click()
  await expect(page).toHaveURL(/\/$/)
  const chip = page.locator('[data-testid="attachment-chip"][data-source="team"]')
  await expect(chip).toContainText('notes.txt')
  await shot(page, 'new-chat-attachment')
  // a scheduled task's "describe it in a chat"
  await page.goto('/scheduled')
  await page.getByTestId('scheduled-empty-chat').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('composer-input')).toHaveValue(/평일 오전 9시마다/)
  // links that carry a question or a project (a skill, a bookmark, a notification)
  await page.goto('/?prompt=hello%20acme')
  await expect(page).toHaveURL(/\/\?prompt=hello/)
  await expect(page.getByTestId('composer-input')).toHaveValue('hello acme')
  const p = await project(page, 'Acme launch')
  await page.goto(`/?project=${p}`)
  await expect(page).toHaveURL(new RegExp(`/\\?project=${p}`))
  await expect(page.getByText(t['home.inProject'], { exact: false })).toBeVisible()
  // ‹ goes to the project (not the history drawer)
  await expect(page.getByTestId('menu-open')).toHaveCount(0)
  await page.getByTestId('topbar-back').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${p}$`))
})

test('파일 is the team folder\'s places; a project\'s folder goes back to 파일; the team folder\'s top is its label', async ({ page }) => {
  await start(page)
  await project(page, 'Acme launch')
  await page.goto('/')
  await tabs(page).getByTestId('tab-files').click()
  await expect(page).toHaveURL(/\/files$/)
  await expect(page.getByTestId('phone-files-home')).toBeVisible()
  await expect(page.getByTestId('files-title')).toHaveText(t['sidebar.files'])
  await expect(page.getByTestId('files-panel-recent')).toBeVisible()
  await expect(page.getByTestId('files-panel-mine')).toBeVisible()
  await expect(page.getByTestId('files-panel-trash')).toBeVisible()
  await shot(page, 'files-tab')
  await page.getByTestId('files-panel-project').filter({ hasText: 'Acme launch' }).click()
  await expect(page).toHaveURL(/path=projects/)
  await expect(page.getByTestId('files-back')).toContainText(t['sidebar.files'])
  await page.getByTestId('files-back').click()
  await expect(page.getByTestId('phone-files-home')).toBeVisible()
  await page.getByTestId('files-panel-root').click()
  await expect(page).toHaveURL(/\/files\?team=1$/)
  // a top folder from there: ‹ goes back to the team folder's top, then to 파일
  await page.getByTestId('file-row').filter({ hasText: 'marketing' }).first().click()
  await expect(page).toHaveURL(/path=marketing/)
  await expect(page.getByTestId('files-back')).toContainText(t['files.root'])
  await page.getByTestId('files-back').click()
  await expect(page).toHaveURL(/\/files\?team=1$/)
  await page.getByTestId('files-back').click()
  await expect(page.getByTestId('phone-files-home')).toBeVisible()
  await page.getByTestId('files-panel-recent').click()
  await expect(page.getByTestId('recent-files')).toBeVisible()
  await page.getByTestId('files-back').click()
  await expect(page.getByTestId('phone-files-home')).toBeVisible()
})

test('프로젝트 is every project and its page; Back stays in each tab', async ({ page }) => {
  await start(page)
  const p = await project(page, 'Acme launch')
  await chat(page, 'Launch plan', p)
  await page.goto('/')
  await tabs(page).getByTestId('tab-projects').click()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(tabs(page).getByTestId('tab-projects')).toHaveAttribute('aria-current', 'page')
  await shot(page, 'projects-tab')
  await page.getByTestId('projects-panel-row').filter({ hasText: 'Acme launch' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${p}$`))
  await expect(tabs(page).getByTestId('tab-projects')).toHaveAttribute('aria-current', 'page')
  // another tab, then back to 프로젝트: the project again
  await tabs(page).getByTestId('tab-files').click()
  await expect(page.getByTestId('phone-files-home')).toBeVisible()
  await tabs(page).getByTestId('tab-projects').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${p}$`))
  // ‹: the list (never another tab)
  await page.getByTestId('topbar-back').click()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByTestId('projects-panel-row')).toHaveCount(1)
  await expect(page.getByTestId('projects-team-folder-row')).toHaveCount(0)
  // a project's address opened from outside lights 프로젝트
  await page.goto(`/projects/${p}`)
  await expect(tabs(page).getByTestId('tab-projects')).toHaveAttribute('aria-current', 'page')
})

test('나 from my photo: headed 나 with ‹ back, the team with 팀원 초대 and 관리자 (owner), status and away, no 활동 row; a member sees no invite or Admin', async ({ page }) => {
  await start(page)
  await page.goto('/')
  // the photo opens 더보기 (its rows, then Settings: docs/decisions/20261209-simple-member-ui.md)
  await page.getByTestId('me-open').click()
  await expect(page).toHaveURL(/\/more$/)
  for (const id of ['nav-scheduled', 'nav-skills', 'more-settings', 'logout']) await expect(page.getByTestId(id)).toBeVisible()
  await page.getByTestId('more-settings').click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByTestId('settings-title')).toHaveText(t['tabs.me'])
  // ‹ names 더보기, the page under it
  await expect.soft(page.getByTestId('settings-leave')).toContainText(t['more.title'])
  await expect(page.getByTestId('settings-team')).toBeVisible()
  await expect(page.getByTestId('settings-invite')).toBeVisible()
  await expect(page.getByTestId('settings-admin')).toBeVisible()
  await expect(page.getByTestId('settings-inbox')).toHaveCount(0)
  await expect(page.getByTestId('settings-status')).toHaveText(new RegExp(t['status.set']))
  await expect(page.getByTestId('settings-away')).toHaveText(t['presence.setAway'])
  await shot(page, 'me-tab')
  await page.getByTestId('settings-away').click()
  await expect(page.getByTestId('settings-away')).toHaveText(t['presence.setActive'])
  await page.getByTestId('settings-away').click()
  await expect(page.getByTestId('settings-away')).toHaveText(t['presence.setAway'])
  await page.getByTestId('settings-invite').click()
  await expect(page.getByRole('dialog', { name: t['teamMenu.invite'] })).toBeVisible()
})

test('a member\'s 나 has no 팀원 초대 or 관리자; 대화 is unchanged', async ({ page }) => {
  await start(page, MEMBER)
  await page.goto('/settings')
  await expect(page.getByTestId('settings-team')).toBeVisible()
  await expect(page.getByTestId('settings-invite')).toHaveCount(0)
  await expect(page.getByTestId('settings-admin')).toHaveCount(0)
  await tabs(page).getByTestId('tab-chats').click()
  await expect(page).toHaveURL(/\/rooms$/)
  await shot(page, 'chats-tab')
})

test('my photo: the same place at the right end of every tab\'s top, none on a page under it; it opens 나 on that tab, ‹ goes back', async ({ page }) => {
  await start(page)
  await project(page, 'Acme launch')
  await page.goto('/')
  const right: number[] = []
  for (const [id, path] of [['tab-ai', /\/$/], ['tab-chats', /\/rooms$/], ['tab-projects', /\/projects$/], ['tab-files', /\/files$/], ['tab-activity', /\/activity$/]] as const) {
    await tabs(page).getByTestId(id).click()
    await expect(page).toHaveURL(path)
    const photo = page.getByTestId('me-open')
    await expect(photo).toHaveCount(1)
    await expect(photo).toBeVisible()
    // the bar may draw again as the page's lists come in: measure once it holds still
    let box: { x: number; width: number } | null = null
    await expect.poll(async () => (box = await photo.boundingBox()) && Math.round(box.x + box.width)).toBeGreaterThan(380)
    expect(box!.width).toBeGreaterThanOrEqual(44)
    right.push(Math.round(box!.x + box!.width))
    await shot(page, `${id.slice(4)}-root`)
  }
  // one place on every tab (the bar's right edge, 4 px in)
  expect(new Set(right).size).toBe(1)
  expect(right[0]).toBeGreaterThan(380)
  // 활동 stays marked under 더보기 and 나; each ‹ names the page under it and goes back (the photo opens 더보기 first:
  // docs/decisions/20261209-simple-member-ui.md)
  await page.getByTestId('me-open').click()
  await expect(page).toHaveURL(/\/more$/)
  await expect(tabs(page).getByTestId('tab-activity')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('topbar-back')).toContainText(t['inbox.title'])
  await page.getByTestId('more-settings').click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(tabs(page).getByTestId('tab-activity')).toHaveAttribute('aria-current', 'page')
  await expect.soft(page.getByTestId('settings-leave')).toContainText(t['more.title'])
  await shot(page, 'me-from-activity')
  await page.getByTestId('settings-leave').click()
  await expect(page).toHaveURL(/\/more$/)
  await page.getByTestId('topbar-back').click()
  await expect(page).toHaveURL(/\/activity$/)
  // a page under a tab: no photo
  await tabs(page).getByTestId('tab-projects').click()
  await page.getByTestId('projects-panel-row').first().click()
  await expect(page).toHaveURL(/\/projects\/.+/)
  await expect(page.getByTestId('me-open')).toHaveCount(0)
})

test('활동 is a tab with the count; its one-time line says Settings are under the photo, then never again', async ({ page }) => {
  await start(page)
  await page.goto('/')
  await tabs(page).getByTestId('tab-activity').click()
  await expect(page).toHaveURL(/\/activity$/)
  await expect(page.getByTestId('topbar-back')).toHaveCount(0)
  await expect(page.getByTestId('topbar-title')).toHaveText(t['inbox.title'])
  await expect(page.getByTestId('activity-me-hint')).toHaveText(t['feed.meHint'])
  await shot(page, 'activity-tab')
  // marked seen once it has been in view (an IntersectionObserver's answer comes a frame later)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mycel.meHint.seen'))).toBe('1')
  await page.reload()
  // the list has loaded (a row or its empty state) before the line is looked for, so its absence means something
  await expect(page.getByTestId('notification-item').or(page.getByText(t['notifications.empty'])).first()).toBeVisible()
  await expect(page.getByTestId('activity-me-hint')).toHaveCount(0)
})

test('the one-time line below the fold is not marked seen until it scrolls into view', async ({ page }) => {
  await start(page)
  // a short window: the line sits under the empty state, out of view
  await page.setViewportSize({ width: 390, height: 420 })
  await page.goto('/activity')
  await expect(page.getByText(t['notifications.empty'])).toBeVisible()
  const hint = page.getByTestId('activity-me-hint')
  await expect(hint).toHaveCount(1)
  await expect(hint).not.toBeInViewport()
  expect(await page.evaluate(() => localStorage.getItem('mycel.meHint.seen'))).toBeNull()
  await hint.scrollIntoViewIfNeeded()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mycel.meHint.seen'))).toBe('1')
})

test('links from notifications: a notice opens in 활동 (Back stays there); a Settings page opens 나 on no tab, ‹ leads to 트리나', async ({ page }) => {
  await start(page)
  // a notice by its id (what a phone notification's tap opens): 활동, its list, marked
  await page.goto('/activity/n-unknown')
  await expect(page).toHaveURL(/\/activity\?n=n-unknown$/)
  await expect(tabs(page).getByTestId('tab-activity')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('topbar-back')).toHaveCount(0)
  // a scheduled task's result opens Settings › 알림 (server push-events.ts): 나 with its list under it, no tab marked
  await page.goto('/settings/notifications')
  await expect(page.getByTestId('notifications')).toBeVisible()
  await expect(tabs(page).locator('[aria-current="page"]')).toHaveCount(0)
  await expect(page.getByTestId('settings-back')).toContainText(t['tabs.me'])
  await page.getByTestId('settings-back').click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByTestId('settings-leave')).toContainText(ai)
  await page.getByTestId('settings-leave').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(tabs(page).getByTestId('tab-ai')).toHaveAttribute('aria-current', 'page')
})

test('a stack kept from the old 나 tab (this browser tab, before the update) comes back under 활동', async ({ page }) => {
  await start(page)
  await page.goto('/')
  const me = ((await (await page.request.get('/api/me')).json()) as { user: { id: string } }).user.id
  // what the 나 tab had saved: its list, then 활동 and its Mentions tab
  await page.evaluate((user) => sessionStorage.setItem('mycel.tabStacks.v3', JSON.stringify({ user, stacks: { me: [{ k: 'a', p: '/settings' }, { k: 'b', p: '/activity' }, { k: 'c', p: '/activity?tab=mentions' }] } })), me)
  await tabs(page).getByTestId('tab-activity').click()
  await expect(page).toHaveURL(/\/activity\?tab=mentions$/)
  // (멘션 is 나를 부른 것 now: docs/decisions/20261209-simple-member-ui-2.md)
  await expect(page.getByTestId('activity-tab-calls')).toHaveAttribute('aria-selected', 'true')
  await expect(tabs(page).getByTestId('tab-activity')).toHaveAttribute('aria-current', 'page')
  // nothing of 나 was put back, and 활동 twice (one screen whatever its filter) is one entry: the latest
  const trail = await page.evaluate(() => (history.state as { scr?: { trail?: { p: string }[] } } | null)?.scr?.trail?.map((x) => x.p) ?? [])
  expect(trail).toEqual(['/activity?tab=mentions'])
})
