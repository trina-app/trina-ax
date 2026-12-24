// A conversation's "⋯" and hidden conversations in the browser (docs/DECISIONS.md "대화 숨기기";
// components/rooms/RoomMenu.tsx): the menu in a room's header by kind (a group chat's 이름 바꾸기 and 대화방 나가기, a DM's
// 대화 숨기기, a team room's 숨기기, 알림 설정 opening the bell's levels, 링크 복사), on a sidebar row (hover, keyboard, right-click),
// on a phone a long press on a row of the 대화 list; hidden rooms out of the sidebar and the counts, under "숨긴 대화 N"
// on the conversations page with 다시 보이기, and shown again when opened. The rooms are answered through page.route
// (rooms-mock.ts routeRooms). In English at 1440 and 900 px, the notification menus stay inside the window. With
// SHOTS_DIR set, the last tests save the screens for review (1440 and 390, light and dark; 1440 light in English).
import fs from 'node:fs'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'
import { navRoomLinks, navRoomRow, navRoomRows, navRoomsList, roomRowLink, roomRowMenu, showRooms, tabMark } from './nav'
import { routeRooms, type MockRoomSpec } from './rooms-mock'

test.use({ serviceWorkers: 'block' })

const rid = (n: number) => `019a5f00-0000-7000-8000-0000000b${String(n).padStart(4, '0')}`
const SORA = { id: 'sora', name: '김소라' }
const MINSU = { id: 'minsu', name: '이민수' }
const JIWOO = { id: 'jiwoo', name: '박지우' }
const GROUP = rid(1), DM = rid(2), TEAM = rid(3), ALL = rid(4), HIDDEN_DM = rid(5)
const ROOMS: MockRoomSpec[] = [
  { id: GROUP, kind: 'group', name: '디자인 리뷰', peers: [SORA, MINSU], unread: 2, ago: 3, last: '시안 2차 올렸어요' },
  { id: DM, kind: 'dm', name: null, peers: [SORA], unread: 1, ago: 8, last: '내일 회의 10시 맞죠?' },
  { id: TEAM, kind: 'team', name: '개발팀', peers: [MINSU, JIWOO], ago: 20, last: '배포 끝났어요' },
  { id: ALL, kind: 'all', name: null, peers: [SORA, MINSU, JIWOO], ago: 45, last: '점심 같이 하실 분' },
  // hidden, with the newest message and two unread: in none of the rows or counts
  { id: HIDDEN_DM, kind: 'dm', name: null, peers: [JIWOO], unread: 2, ago: 1, last: '지난번 자료 감사해요', hidden: true },
]

async function start(page: Page, rooms = ROOMS, locale?: 'en') {
  await reset(page, locale ? { teamLocale: locale, usersFollowTeam: true } : {})
  const state = await routeRooms(page, rooms)
  await signIn(page)
  // the rooms list: the sidebar's 대화, or the 대화 panel beside the rail
  await showRooms(page)
  return state
}
const sidebarRow = (page: Page, name: string) => navRoomRow(page, name)

test('sidebar: a hidden room is in no row or count; a row\'s "⋯" on hover, focus and right-click; hiding a DM', async ({ page }) => {
  const state = await start(page)
  await expect(navRoomLinks(page)).toHaveCount(4)
  await expect(navRoomsList(page)).not.toContainText('박지우')
  // the 대화 panel has no cap: no "더 보기"; the hidden one is behind its own row

  // hover: the "⋯" takes the pill's place, with its tooltip
  const row = sidebarRow(page, '김소라')
  const menu = roomRowMenu(row)
  expect(await menu.evaluate((e) => getComputedStyle(e).opacity)).toBe('0')
  await row.hover()
  await expect.poll(() => menu.evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  expect(await row.getByTestId('room-unread').evaluate((e) => getComputedStyle(e).opacity)).toBe('0')
  await menu.hover()
  await expect(page.getByRole('tooltip')).toHaveText('더 보기')
  await expect(menu).toHaveAccessibleName('김소라 더 보기')

  // right-click anywhere on the row: the same menu, a DM's items (폴더로 옮기기: the list's own folders)
  await page.mouse.move(0, 0)
  await roomRowLink(row).click({ button: 'right' })
  const items = page.getByRole('menu').getByRole('menuitem')
  await expect(items).toHaveText(['상단에 고정', '섹션으로 옮기기', '알림 설정', '링크 복사', /새 프로젝트$/, '앱 추가', '내 목록에서 숨기기'])
  await page.getByTestId('room-menu-hide').click()
  await expect.poll(() => state.hidden).toEqual([{ roomId: DM, hidden: true }])
  await expect(navRoomLinks(page)).toHaveCount(3)
  // where it went and how it comes back, with an undo
  await expect(page.getByText('대화를 숨겼어요. 새 메시지가 오면 다시 보여요.')).toBeVisible()
  await page.getByRole('button', { name: '실행 취소' }).click()
  await expect.poll(() => state.hidden).toEqual([{ roomId: DM, hidden: true }, { roomId: DM, hidden: false }])
  await expect(navRoomLinks(page)).toHaveCount(4)

  // the keyboard: Tab onto a row shows its "⋯", Enter opens it, Esc gives the focus back
  const team = sidebarRow(page, '개발팀')
  await roomRowLink(team).focus()
  await page.keyboard.press('Tab')
  await expect(roomRowMenu(team)).toBeFocused()
  await expect.poll(() => roomRowMenu(team).evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('room-menu-hide')).toHaveText('내 목록에서 숨기기')
  await page.keyboard.press('Escape')
  await expect(roomRowMenu(team)).toBeFocused()
})

test('the room header\'s "⋯" by kind; 초대하기 (the add list); 알림 설정 opens the bell\'s levels; 이름 바꾸기; 링크 복사', async ({ page }) => {
  const state = await start(page)
  const items = page.getByRole('menu').getByRole('menuitem')
  // a named group room, a private channel since d927951c8 (docs/decisions/20261117-named-groups-private-channels.md):
  // rename (its members may; it keeps a name), leave (with the confirm)
  await page.goto(`/rooms/${GROUP}`)
  await expect(page.getByTestId('room-title')).toHaveText('디자인 리뷰')
  await page.getByTestId('room-menu').click()
  await expect(items).toHaveText(['이 대화에서 검색', '상단에 고정', '섹션으로 옮기기', '알림 설정', '링크 복사', '이름 바꾸기', '프로젝트로 만들기', '비공개 채널에 추가', '앱 추가', '비공개 채널 나가기'])
  // 이름 바꾸기: the info's name field in a prompt (a private channel keeps a name: no "empty shows the members' names");
  // the room's info has no 나가기
  await page.getByTestId('room-menu-rename').click()
  const prompt = page.getByRole('dialog', { name: '이름 바꾸기' })
  await expect(prompt.getByText('비우면 멤버 이름으로 보여요.')).toHaveCount(0)
  const field = prompt.getByRole('textbox', { name: '비공개 채널 이름' })
  await expect(field).toHaveValue('디자인 리뷰')
  await expect(field).toBeFocused()
  await field.fill('디자인 리뷰 2차')
  await field.press('Enter')
  await expect.poll(() => state.updated).toEqual([{ roomId: GROUP, body: { name: '디자인 리뷰 2차' } }])
  await expect(page.getByTestId('room-title')).toHaveText('디자인 리뷰 2차')
  // the keyboard is back on the "⋯"
  await expect(page.getByTestId('room-menu')).toBeFocused()
  state.updated.length = 0
  await page.getByTestId('room-members-button').click()
  await expect(page.getByTestId('room-info')).toBeVisible()
  await expect(page.getByTestId('room-leave')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByTestId('room-menu').click()
  await expect(items).toHaveText(['이 대화에서 검색', '상단에 고정', '섹션으로 옮기기', '알림 설정', '링크 복사', '이름 바꾸기', '프로젝트로 만들기', '비공개 채널에 추가', '앱 추가', '비공개 채널 나가기'])
  // 알림 설정: the bell's own four levels, the keyboard in them
  await page.getByTestId('room-menu-notify').click()
  await expect(page.getByRole('menuitemradio')).toHaveCount(4)
  await expect(page.getByTestId('room-notify-default')).toBeFocused()
  await page.getByTestId('room-notify-off').click()
  await expect.poll(() => state.updated).toEqual([{ roomId: GROUP, body: { notifyLevel: 'off' } }])
  // 링크 복사: the room's address
  await page.getByTestId('room-menu').click()
  await page.getByTestId('room-menu-link').click()
  await expect(page.getByText('링크를 복사했어요.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${new URL(page.url()).origin}/rooms/${GROUP}`)
  // leaving asks first; then the room is gone
  await page.getByTestId('room-menu').click()
  await page.getByTestId('room-menu-leave').click()
  await page.getByRole('dialog').getByRole('button', { name: '비공개 채널 나가기' }).click()
  await expect.poll(() => state.left).toEqual([GROUP])
  await expect(page).toHaveURL(/\/rooms$/)

  // a DM: hide; hiding the room on screen goes to the list
  await page.goto(`/rooms/${DM}`)
  await page.getByTestId('room-menu').click()
  await expect(items).toHaveText(['이 대화에서 검색', '상단에 고정', '섹션으로 옮기기', '알림 설정', '링크 복사', /새 프로젝트$/, '사람 추가', '앱 추가', '내 목록에서 숨기기'])
  await page.getByTestId('room-menu-hide').click()
  await expect(page).toHaveURL(/\/rooms$/)
  await expect.poll(() => state.hidden).toEqual([{ roomId: DM, hidden: true }])
  // the list took the room's place: Back does not open it again (which would show it again)
  await page.goBack()
  await expect(page).not.toHaveURL(new RegExp(DM))
  await page.waitForTimeout(300)
  expect(state.hidden).toEqual([{ roomId: DM, hidden: true }])
  // a team room and the everyone room: hide (they follow the groups: no leave)
  for (const id of [TEAM, ALL]) {
    await page.goto(`/rooms/${id}`)
    await page.getByTestId('room-menu').click()
    await expect(items).toHaveText(['이 대화에서 검색', '상단에 고정', '섹션으로 옮기기', '알림 설정', '링크 복사', '앱 추가', '내 목록에서 숨기기'])
    await page.keyboard.press('Escape')
  }
})

test('the conversations page: "숨긴 대화 N" at the end, 다시 보이기; opening a hidden room shows it again', async ({ page }) => {
  const state = await start(page)
  // a computer: the page beside the 대화 panel keeps only the hidden ones; the panel is the list
  await page.goto('/rooms')
  await expect(navRoomLinks(page)).toHaveCount(4)
  const toggle = page.getByTestId('rooms-hidden-toggle')
  await expect(toggle).toHaveText('숨긴 대화 1')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(page.getByTestId('rooms-hidden-row')).toHaveText(/박지우/)
  await page.getByTestId('rooms-hidden-show').click()
  await expect.poll(() => state.hidden).toEqual([{ roomId: HIDDEN_DM, hidden: false }])
  await expect(navRoomLinks(page)).toHaveCount(5)
  await expect(page.getByTestId('rooms-hidden')).toHaveCount(0)
  // back in the list (its 1:1 section)
  await expect(sidebarRow(page, '박지우')).toHaveCount(1)

  // hide the team room from its row's "⋯", then open it by its address: it is shown again
  await roomRowLink(sidebarRow(page, '개발팀')).click({ button: 'right' })
  await page.getByTestId('room-menu-hide').click()
  await expect(page.getByTestId('rooms-hidden-toggle')).toHaveText('숨긴 대화 1')
  await page.goto(`/rooms/${TEAM}`)
  await expect(page.getByTestId('room-title')).toHaveText('개발팀')
  await expect.poll(() => state.hidden.at(-1)).toEqual({ roomId: TEAM, hidden: false })
})

test('WCAG 2.2 AA (axe), light and dark: the conversations page with its hidden section and a row\'s menu, a room\'s header menu', async ({ page }) => {
  await start(page)
  const check = async (where: string) => {
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
    const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
  }
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await page.goto('/rooms')
    const toggle = page.getByTestId('rooms-hidden-toggle')
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
    await expect(page.getByTestId('rooms-hidden-row')).toHaveCount(1)
    await check(`${scheme} /rooms`)
    // a row's menu: the 대화 panel's (the page beside it has no rows of its own on a computer)
    await roomRowLink(navRoomRows(page).first()).click({ button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await check(`${scheme} /rooms row menu`)
    await page.keyboard.press('Escape')
    await page.goto(`/rooms/${GROUP}`)
    await page.getByTestId('room-menu').click()
    await expect(page.getByRole('menu')).toBeVisible()
    await check(`${scheme} room header menu`)
  }
})

test('a room hidden elsewhere while it is on screen stays hidden when the page reloads (a refresh, an update)', async ({ page }) => {
  const state = await start(page)
  await page.goto(`/rooms/${TEAM}`)
  await expect(page.getByTestId('room-title')).toHaveText('개발팀')
  // another device hides it (the same server answer)
  await page.evaluate((id) => fetch(`/api/rooms/${id}/hidden`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden: true }) }), TEAM)
  await page.reload()
  await expect(page.getByTestId('room-title')).toHaveText('개발팀')
  await page.waitForTimeout(500)
  expect(state.hidden).toEqual([{ roomId: TEAM, hidden: true }])
  // the room on screen still shows in the sidebar; another room's row leaves it out
  await navRoomLinks(page).filter({ hasText: '김소라' }).click()
  await expect(navRoomLinks(page).filter({ hasText: '개발팀' })).toHaveCount(0)
})

test('the conversations page: a row\'s "⋯" over its end, the preview stopping before it', async ({ page }) => {
  // the page's own rows are the phone layout's 대화 list (a computer's list is the 대화 panel): a narrow window with a mouse
  await page.setViewportSize({ width: 390, height: 844 })
  await start(page)
  await page.goto('/rooms')
  const row = page.getByTestId('rooms-row').filter({ hasText: '개발팀' })
  const pad = () => row.evaluate((e) => getComputedStyle(e).paddingRight)
  const before = await pad()
  await row.hover()
  await expect.poll(pad).toBe('56px')
  // the row's own "⋯" (beside its link, in the same list item)
  const menu = page.locator('li').filter({ has: row }).getByTestId('rooms-row-menu')
  await expect.poll(() => menu.evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  const preview = (await row.locator('span.truncate.text-sm').boundingBox())!
  expect(preview.x + preview.width).toBeLessThanOrEqual((await menu.boundingBox())!.x)
  expect(before).not.toBe('56px')
})

// a computer's menu inside the window (components/rooms/MenuButton.tsx menuSpot), in English, whose words are the
// longest: a sidebar row's notification menu is wider than the room left of the row's "⋯" and slides right; it is no
// longer cut by the window's left edge (nor by the sidebar's list, which scrolls)
const inWindow = async (page: Page, menu: Locator) => {
  const box = (await menu.boundingBox())!
  const view = page.viewportSize()!
  expect(box.x).toBeGreaterThanOrEqual(8)
  expect(box.y).toBeGreaterThanOrEqual(8)
  expect(box.x + box.width).toBeLessThanOrEqual(view.width - 8)
  expect(box.y + box.height).toBeLessThanOrEqual(view.height - 8)
}
// 900 px with reduced motion: every property then has a short transition (index.css), which must not hold the menu at 0,0
for (const [width, reducedMotion] of [[1440, 'no-preference'], [900, 'reduce']] as const) {
  test(`at ${width}px, in English: a sidebar row's and the room header's notification menus stay inside the window, each item on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion })
    await start(page, ROOMS, 'en')
    const row = sidebarRow(page, '김소라')
    await row.hover()
    await roomRowMenu(row).click()
    await row.getByTestId('room-menu-notify').click()
    let menu = row.getByRole('menu', { name: 'Notify me about' })
    await expect(menu.getByRole('menuitemradio')).toHaveCount(4)
    await expect(page.getByTestId('room-notify-default')).toBeFocused()
    await inWindow(page, menu)
    // under the row, not cut at the window's left (inWindow) nor by the 대화 panel's scrolling list: both its ends are
    // the menu (beside the rail the panel leaves it room to the left of the "⋯", so it need not slide right)
    const rowBox = (await row.boundingBox())!, box = (await menu.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(rowBox.y + rowBox.height)
    for (const x of [box.x + 4, box.x + box.width - 4]) expect(await menu.evaluate((m, p) => m.contains(document.elementFromPoint(p.x, p.y)), { x, y: box.y + box.height / 2 })).toBe(true)
    // the longest item ("Default (from settings) · All messages") on one line, as tall as "Off"
    // measured once the menu's 150 ms open (scale .98 → 1, 86207a2035) is over
    const settled = (m: Locator) => m.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)))
    await settled(menu)
    const height = async (id: string) => (await page.getByTestId(id).boundingBox())!.height
    expect(await height('room-notify-default')).toBe(await height('room-notify-off'))
    // Esc closes it and gives the keyboard back to the row's "⋯"
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(roomRowMenu(row)).toBeFocused()

    // the room header's "⋯" › Notification settings: the bell's menu, at the window's right
    await page.goto(`/rooms/${GROUP}`)
    await page.getByTestId('room-menu').click()
    await page.getByTestId('room-menu-notify').click()
    menu = page.getByRole('menu', { name: 'Notify me about' })
    await expect(menu.getByRole('menuitemradio')).toHaveCount(4)
    await inWindow(page, menu)
    await settled(menu)
    expect(await height('room-notify-default')).toBe(await height('room-notify-off'))
    // its right edge in line with the bell's
    const bell = (await page.getByTestId('room-notify').boundingBox())!
    const header = (await menu.boundingBox())!
    expect(Math.abs(header.x + header.width - (bell.x + bell.width))).toBeLessThanOrEqual(1)
  })
}

test('at a short window: a sidebar row\'s right-click menu opens above the pointer where it would run off the bottom', async ({ page }) => {
  await start(page, ROOMS, 'en')
  const row = sidebarRow(page, '김소라')
  // the window ends a little under the row
  const at = (await row.boundingBox())!
  await page.setViewportSize({ width: 1440, height: Math.round(at.y + at.height + 60) })
  // (at the pointer since the row context menu, MenuButton useRowMenu: its bottom above the point clicked)
  await roomRowLink(row).click({ button: 'right', position: { x: 24, y: 6 } })
  const link = (await roomRowLink(row).boundingBox())!
  const menu = row.getByRole('menu')
  // 상단에 고정, 섹션으로 옮기기, 알림 설정, 앱 추가, 새 프로젝트, 링크 복사, 대화 숨기기
  await expect(menu.getByRole('menuitem')).toHaveCount(7)
  await inWindow(page, menu)
  const box = (await menu.boundingBox())!
  // not under the pointer (it would run off): above it when it fits there, else its bottom kept 8px in
  const vh = page.viewportSize()!.height
  if (link.y + 6 - 4 - 8 >= box.height) expect(box.y + box.height).toBeLessThanOrEqual(link.y + 6)
  else expect(Math.round(box.y + box.height)).toBe(vh - 8)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a long press on a row of the 대화 list opens its menu as a sheet; the 대화 tab leaves a hidden room out', async ({ page }) => {
    const state = await start(page)
    await page.goto('/rooms')
    // the tab counts what the app icon counts for rooms, the unread messages (b8d9e1cfed): 2 + 1 among the rooms shown;
    // the hidden DM's 2 are not counted
    await expect(tabMark(page, 'chats')).toContainText('안 읽은 메시지 3개')
    const row = page.getByTestId('rooms-row').filter({ hasText: '개발팀' })
    // no "⋯" on a touch screen: the long press is the way
    await expect(page.getByTestId('rooms-row-menu').first()).toBeHidden()
    await row.dispatchEvent('pointerdown', { button: 0, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 100 })
    await page.waitForTimeout(650)
    await row.dispatchEvent('pointerup', { button: 0, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 100 })
    const sheet = page.getByRole('menu')
    await expect(sheet.getByRole('menuitem')).toHaveText(['상단에 고정', '섹션으로 옮기기', '알림 설정', '링크 복사', '앱 추가', '내 목록에서 숨기기'])
    // the room it is about, on top of the sheet (the row is under the scrim)
    await expect(sheet.getByTestId('menu-sheet-title')).toHaveText('개발팀')
    // a sheet from the bottom, 48px rows, the room still on screen under it (no room opened by the finger lifting)
    const box = (await sheet.boundingBox())!
    expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(840)
    expect((await sheet.getByRole('menuitem').first().boundingBox())!.height).toBeGreaterThanOrEqual(48)
    await expect(page).toHaveURL(/\/rooms$/)
    await page.waitForTimeout(450)
    await page.getByTestId('room-menu-hide').click()
    await expect.poll(() => state.hidden).toEqual([{ roomId: TEAM, hidden: true }])
    await expect(page.getByTestId('rooms-row')).toHaveCount(3)

    // in a room, the top bar has the "⋯" and no bell: its 알림 설정 says the level now (QA TC-257)
    await page.goto(`/rooms/${DM}`)
    await expect(page.getByTestId('room-menu')).toBeVisible()
    await expect(page.getByTestId('room-notify')).toHaveCount(0)
    await page.getByTestId('room-menu').click()
    // the header's "⋯" also has 초대하기 (the add list), after the pin
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['이 대화에서 검색', '상단에 고정', '섹션으로 옮기기', /^알림 설정\s*· \S/, '링크 복사', /새 프로젝트$/, '사람 추가', '앱 추가', '내 목록에서 숨기기'])
  })
})

// ---------------- screenshots for review (SHOTS_DIR) ----------------
const shots = (page: Page) => {
  const dir = process.env.SHOTS_DIR!
  fs.mkdirSync(dir, { recursive: true })
  return (name: string) => page.screenshot({ path: path.join(dir, `${name}.png`) })
}

test('screenshots at 1440: header menus by kind, a sidebar row and its menu, the hidden section (light and dark)', async ({ page }) => {
  test.skip(!process.env.SHOTS_DIR, 'SHOTS_DIR not set')
  test.setTimeout(180_000)
  const shot = shots(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await start(page)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    for (const [id, name] of [[GROUP, 'group'], [DM, 'dm'], [TEAM, 'team']] as const) {
      await page.goto(`/rooms/${id}`)
      await expect(page.getByTestId('room-message')).toHaveCount(1)
      await page.getByTestId('room-menu').click()
      await expect(page.getByRole('menu')).toBeVisible()
      await shot(`1440-${scheme}-header-${name}`)
      await page.keyboard.press('Escape')
    }
    await page.goto(`/rooms/${TEAM}`)
    await sidebarRow(page, '김소라').hover()
    await shot(`1440-${scheme}-sidebar-hover`)
    await roomRowLink(sidebarRow(page, '김소라')).click({ button: 'right' })
    await expect(page.getByRole('menu')).toBeVisible()
    await shot(`1440-${scheme}-sidebar-menu`)
    await page.keyboard.press('Escape')
    await page.goto('/rooms')
    const toggle = page.getByTestId('rooms-hidden-toggle')
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
    await page.getByTestId('rooms-row').first().hover()
    await shot(`1440-${scheme}-rooms-hidden`)
  }
})

test('screenshots at 1440 in English (light): the notification menu from a sidebar row and from the room header', async ({ page }) => {
  test.skip(!process.env.SHOTS_DIR, 'SHOTS_DIR not set')
  const shot = shots(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await start(page, ROOMS, 'en')
  await page.goto(`/rooms/${TEAM}`)
  await expect(page.getByTestId('room-message')).toHaveCount(1)
  const row = sidebarRow(page, '김소라')
  await row.hover()
  await roomRowMenu(row).click()
  await row.getByTestId('room-menu-notify').click()
  await expect(page.getByRole('menu', { name: 'Notify me about' })).toBeVisible()
  await shot('1440-light-en-sidebar-row-notify')
  await page.keyboard.press('Escape')
  await page.getByTestId('room-menu').click()
  await page.getByTestId('room-menu-notify').click()
  await expect(page.getByRole('menu', { name: 'Notify me about' })).toBeVisible()
  await shot('1440-light-en-header-notify')
})

test.describe('phone screenshots', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('screenshots at 390: the 대화 list with its hidden section, a long-press sheet, a room\'s top bar and its menu (light and dark)', async ({ page }) => {
    test.skip(!process.env.SHOTS_DIR, 'SHOTS_DIR not set')
    test.setTimeout(180_000)
    const shot = shots(page)
    await start(page)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.goto('/rooms')
      const toggle = page.getByTestId('rooms-hidden-toggle')
      if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
      await expect(page.getByTestId('rooms-hidden-row')).toHaveCount(1)
      await shot(`390-${scheme}-rooms-hidden`)
      const row = page.getByTestId('rooms-row').filter({ hasText: '개발팀' })
      await row.dispatchEvent('pointerdown', { button: 0, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 100 })
      await page.waitForTimeout(650)
      await row.dispatchEvent('pointerup', { button: 0, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 100 })
      await expect(page.getByRole('menu')).toBeVisible()
      await shot(`390-${scheme}-longpress-sheet`)
      await page.waitForTimeout(450)
      await page.keyboard.press('Escape')
      for (const [id, name] of [[DM, 'dm'], [GROUP, 'group']] as const) {
        await page.goto(`/rooms/${id}`)
        await expect(page.getByTestId('room-message')).toHaveCount(1)
        await shot(`390-${scheme}-room-${name}`)
        await page.getByTestId('room-menu').click()
        await expect(page.getByRole('menu')).toBeVisible()
        await shot(`390-${scheme}-header-${name}`)
        await page.keyboard.press('Escape')
      }
    }
  })
})
