// A phone's lists keep their place (lib/keptScroll.ts). The owner: "on mobile there's a chat list; when I go into a chat
// and come back, the scroll jumps to the top". At 390 px with touch: scroll the 트리나 history (☰) and 대화's list down,
// open a row, come back (the page's ‹, the phone's Back), and the list is where it was, with the opened row in sight at
// the height it had. New rows that arrive while the chat is open don't move it out of sight. 알림 and a Drive folder (its
// rows are buttons: found again by data-row-key) do the same, and a sign-out leaves nothing for the next person.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { navChatRow, openPhoneDrawer, openTab, phoneListScroller, signOut } from './nav'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const H = { [CSRF_HEADER]: '1' }
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const base = { canRename: false, managerId: null, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastSeq: 0, lastMessage: null, muted: false }
const room = (i: number, min: number) => ({ ...base, id: uuidv7(), kind: 'group', name: `대화방 ${String(i).padStart(2, '0')}`, groupId: null, memberCount: 3, peers: [{ id: 'bob', name: 'Bob' }], createdAt: ago(9000), activityAt: ago(min) })

/** where a row's top is below its list's top (px), and whether it is wholly in the list's view */
async function rowPlace(list: Locator, row: Locator) {
  const l = (await list.boundingBox())!
  const r = (await row.boundingBox())!
  return { offset: r.y - l.y, inView: r.y >= l.y - 1 && r.y + r.height <= l.y + l.height + 1 }
}
const scrollTop = (list: Locator) => list.evaluate((el) => el.scrollTop)

/** Scroll the list down (mobile WebKit has no wheel: the list's own scroll), then pick a row wholly in view below the
 * middle. */
async function scrollAndPick(page: Page, list: Locator, rows: Locator) {
  await list.evaluate((el) => { el.scrollTop = 1400 })
  await expect.poll(() => scrollTop(list)).toBeGreaterThan(600)
  // let the list settle
  await page.waitForTimeout(300)
  const n = await rows.count()
  for (let i = 0; i < n; i++) {
    const p = await rowPlace(list, rows.nth(i))
    if (p.inView && p.offset > 250) return { row: rows.nth(i), offset: p.offset, top: await scrollTop(list) }
  }
  throw new Error('no row in view')
}

test('트리나 history (☰): back from a chat, the history is where it was, the opened chat in sight', async ({ page }) => {
  await reset(page)
  await signIn(page)
  for (let i = 0; i < 45; i++) expect((await page.request.post('/api/chats', { headers: H, data: { title: `보고서 ${String(i).padStart(2, '0')}` } })).ok()).toBeTruthy()
  await page.reload()
  await openPhoneDrawer(page)
  const list = phoneListScroller(page, 'trina')
  await expect(navChatRow(page, { title: '보고서 00' })).toBeAttached()
  const rows = list.locator('a[href^="/c/"]')
  const picked = await scrollAndPick(page, list, rows)
  const title = (await picked.row.innerText()).split('\n')[0]!.trim()
  await picked.row.click()
  await expect(page).toHaveURL(/\/c\//)

  // the chat's ‹, then ☰: the same place
  await page.getByTestId('chat-back').click()
  await openPhoneDrawer(page)
  const again = list.locator('a[href^="/c/"]').filter({ hasText: title }).first()
  await expect.poll(() => scrollTop(list)).toBeGreaterThan(600)
  await expect.poll(async () => Math.abs((await scrollTop(list)) - picked.top)).toBeLessThanOrEqual(2)
  const p = await rowPlace(list, again)
  expect(p.inView).toBe(true)
  expect(Math.abs(p.offset - picked.offset)).toBeLessThanOrEqual(2)

  // the phone's Back too
  await again.click()
  await expect(page).toHaveURL(/\/c\//)
  await page.goBack()
  await openPhoneDrawer(page)
  await expect.poll(async () => Math.abs((await rowPlace(list, again)).offset - picked.offset)).toBeLessThanOrEqual(2)
})

test('대화: back from a room, the list is where it was; rooms that came meanwhile keep the opened one in sight', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const rooms = Array.from({ length: 40 }, (_, i) => room(i, 10 + i))
  expect((await page.request.post('/__test/rooms', { data: { rooms } })).ok()).toBeTruthy()
  await openTab(page, 'chats')
  await expect(page).toHaveURL(/\/rooms$/)
  const list = phoneListScroller(page, 'chats')
  const rows = list.getByTestId('rooms-row')
  await expect(rows).toHaveCount(40)
  const picked = await scrollAndPick(page, list, rows)
  const href = (await picked.row.getAttribute('href'))!
  await picked.row.click()
  await expect(page).toHaveURL(new RegExp(`${href}$`))

  // the room's ‹: the same place, the row where it was
  await page.getByTestId('room-back').click()
  await expect(page).toHaveURL(/\/rooms$/)
  const again = list.locator(`a[href="${href}"]`)
  await expect.poll(async () => Math.abs((await scrollTop(list)) - picked.top)).toBeLessThanOrEqual(2)
  let p = await rowPlace(list, again)
  expect(p.inView).toBe(true)
  expect(Math.abs(p.offset - picked.offset)).toBeLessThanOrEqual(2)

  // in the room again, five new rooms arrive (the list is read again); the phone's Back: the opened row still in sight
  await again.click()
  await expect(page).toHaveURL(new RegExp(`${href}$`))
  const more = Array.from({ length: 5 }, (_, i) => ({ ...room(i, 1), name: `새 대화방 ${i}` }))
  expect((await page.request.post('/__test/rooms', { data: { rooms: [...more, ...rooms] } })).ok()).toBeTruthy()
  await page.goBack()
  await expect(page).toHaveURL(/\/rooms$/)
  await expect(rows).toHaveCount(45)
  await expect.poll(async () => (await rowPlace(list, again)).inView).toBe(true)
  p = await rowPlace(list, again)
  expect(Math.abs(p.offset - picked.offset)).toBeLessThanOrEqual(2)

  // a sign-out (no page load) and a sign-in again: the list starts at its top, nothing of the last place is kept
  await signOut(page)
  await page.getByTestId('login-username').fill('olga')
  await page.getByTestId('login-password').fill('correct horse battery')
  await page.getByTestId('login-submit').click()
  await expect(page).not.toHaveURL(/\/login/)
  // the sign-in comes back to 나, where the sign-out was: its ‹ goes to 대화
  const me = page.getByTestId('settings-dialog')
  await expect(me.or(page.getByTestId('composer-input')).or(page.getByTestId('rooms-page')).first()).toBeVisible()
  if (await me.isVisible()) await me.getByRole('button', { name: /^뒤로/ }).first().click()
  await openTab(page, 'chats')
  await expect(rows).toHaveCount(45)
  await page.waitForTimeout(500)
  expect(await scrollTop(list)).toBe(0)
})

const nid = (n: number) => `019a5f00-0000-7000-8000-${String(n).padStart(12, '0')}`

test.describe('알림', () => {
  // the notices are answered here (page.route); WebKit's service worker would fetch them past it
  test.use({ serviceWorkers: 'block' })
  test('알림: back from a notice, the list is where it was, the opened notice in sight', async ({ page }) => {
    await reset(page)
    const items = Array.from({ length: 40 }, (_, i) => ({
      id: nid(10 + i), eventType: 'room.dm', sourceId: nid(1000 + i), code: 'room.dm', createdAt: ago(5 + i * 7), readAt: null, chatId: null, link: 'room', outcome: null,
      room: { id: nid(400 + i), from: 'Bob', fromId: 'bob', kind: 'dm', name: null, reason: 'message', message: nid(600 + i), preview: `회의 자료 ${i + 1}번 확인 부탁드려요`, count: 1, people: 1, at: ago(5 + i * 7) },
    }))
    // (before the sign-in: the tab's count and a kept first page read it then)
    await page.route((u) => u.pathname === '/api/notifications', (route) => route.fulfill({ json: { items, nextCursor: null, unreadCount: items.length } }))
    await signIn(page)
    await openTab(page, 'activity')
    const list = phoneListScroller(page, 'activity')
    const rows = list.getByTestId('notification-item')
    await expect(rows).toHaveCount(40)
    const picked = await scrollAndPick(page, list, rows)
    const key = (await picked.row.getAttribute('data-row-key'))!
    await picked.row.getByRole('link').click()
    await expect(page).toHaveURL(/\/rooms\//)
    await page.goBack()
    await expect(page).toHaveURL(/\/activity/)
    const again = list.locator(`[data-row-key="${key}"]`)
    await expect.poll(async () => Math.abs((await rowPlace(list, again)).offset - picked.offset)).toBeLessThanOrEqual(2)
    expect((await rowPlace(list, again)).inView).toBe(true)
  })
})

test('a Drive folder: back from a folder opened in it, the folder is where it was; the folder opened starts at its top', async ({ page }) => {
  await reset(page)
  await signIn(page)
  for (let i = 0; i < 40; i++) expect((await page.request.post('/__test/file', { headers: H, data: { path: `groups/big/폴더 ${String(i).padStart(2, '0')}/a.txt`, text: 'x' } })).ok()).toBeTruthy()
  await page.goto('/files?path=groups%2Fbig')
  const list = phoneListScroller(page, 'files')
  const rows = page.getByTestId('file-row')
  await expect(rows).toHaveCount(40)
  const picked = await scrollAndPick(page, list, rows)
  const key = (await picked.row.getAttribute('data-row-key'))!
  await picked.row.getByRole('button').first().click()
  await expect.poll(() => page.evaluate(() => new URLSearchParams(location.search).get('path'))).toBe(key)
  // the folder opened: its own top (the same scrolling box, another folder)
  await expect(rows).toHaveCount(1)
  expect(await scrollTop(list)).toBe(0)
  await page.goBack()
  await expect.poll(() => page.evaluate(() => new URLSearchParams(location.search).get('path'))).toBe('groups/big')
  await expect(rows).toHaveCount(40)
  const again = list.locator(`[data-row-key="${key}"]`)
  await expect.poll(async () => Math.abs((await rowPlace(list, again)).offset - picked.offset)).toBeLessThanOrEqual(2)
  expect((await rowPlace(list, again)).inView).toBe(true)
})
