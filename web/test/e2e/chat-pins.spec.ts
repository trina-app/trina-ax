// Pinned chats in a real browser (docs/DECISIONS.md "Pinned chats"): a chat row's "···" pins it ("상단에 고정"), its row
// goes to the 트리나 list's 고정 section with a pin before the title, and stays there after a reload;
// "고정 해제" puts it back. A right-click on the row opens the same menu, and on a phone the "···" opens it as a sheet.
// A project's page lists my pins there first, with the same pin.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { chatList, pinnedChats, showChats } from './nav'
import { DICTS } from '../../src/i18n'

const t = DICTS.ko
const title = (row: Locator) => row.locator('a[href^="/c/"] .truncate')
const post = (page: Page, url: string, data: unknown = {}) => page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })

async function someChats(page: Page, n: number) {
  for (let i = 1; i <= n; i++) expect((await post(page, '/api/chats', { title: `채팅 ${i}` })).ok()).toBeTruthy()
}

test('"상단에 고정" moves the row to the 트리나 list\'s 고정 with a pin, after a reload too; "고정 해제" puts it back', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await someChats(page, 8)
  await page.reload()
  const list = await chatList(page)
  await expect(pinnedChats(page)).toHaveCount(0)
  const row = list.locator('li', { hasText: '채팅 2' }).first()
  await row.hover()
  await row.getByTestId('chat-row-menu').click()
  await expect(page.getByTestId('chat-row-pin')).toHaveText(t['chat.pin'])
  await page.getByTestId('chat-row-pin').click()
  await expect(pinnedChats(page)).toHaveCount(1)
  await expect(title(pinnedChats(page).first())).toHaveText('채팅 2')
  await expect(pinnedChats(page).first().getByTestId('chat-pin-icon')).toHaveAccessibleName(t['chat.pinned'])
  // the server keeps it
  await page.reload()
  await showChats(page)
  await expect(title(pinnedChats(page).first())).toHaveText('채팅 2')
  // "고정 해제"
  const pinned = pinnedChats(page).first()
  await pinned.hover()
  await pinned.getByTestId('chat-row-menu').click()
  await expect(page.getByTestId('chat-row-pin')).toHaveCount(0)
  await page.getByTestId('chat-row-unpin').click()
  await expect(pinnedChats(page)).toHaveCount(0)
})

test('a right-click on the row opens the same menu; two pins, the most recent first', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await someChats(page, 6)
  await page.reload()
  const list = await chatList(page)
  for (const name of ['채팅 3', '채팅 5']) {
    await list.locator('li', { hasText: name }).first().locator('a').first().click({ button: 'right' })
    await page.getByTestId('chat-row-pin').click()
    await expect(pinnedChats(page).filter({ hasText: name }).getByTestId('chat-pin-icon')).toBeVisible()
  }
  await expect(pinnedChats(page).locator('a[href^="/c/"] .truncate')).toHaveText(['채팅 5', '채팅 3'])
})

test.describe('a phone (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the 트리나 tab: the "···" sheet pins the chat, and its row goes to 고정', async ({ page }) => {
    await reset(page)
    await signIn(page)
    await someChats(page, 4)
    await page.reload()
    const list = await chatList(page)
    await expect(list.locator('li a[href^="/c/"]')).toHaveCount(4)
    await list.locator('li', { hasText: '채팅 1' }).first().getByTestId('chat-row-menu').click()
    await expect(page.getByTestId('menu-sheet-title')).toHaveText('채팅 1')
    await page.getByTestId('chat-row-pin').click()
    await expect(pinnedChats(page)).toHaveCount(1)
    await expect(title(pinnedChats(page).first())).toHaveText('채팅 1')
  })
})

// UX cuts 12-11 (docs/decisions/20261212-ux-cuts-chat.md): the chat's title menu no longer pins; a pinned chat is
// unpinned and pinned again from the list's "···" (a sheet on a phone), at 1440 and 390
for (const vp of [{ name: '1440', use: { viewport: { width: 1440, height: 900 } } }, { name: '390', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } }]) {
  test.describe(`at ${vp.name} px`, () => {
    test.use(vp.use)
    test("the chat's title menu has no pin; a pinned chat is unpinned and pinned again from the list menu", async ({ page }) => {
      await reset(page)
      await signIn(page)
      await someChats(page, 3)
      const id = ((await (await post(page, '/api/chats', { title: '목록에서 고정' })).json()) as { id: string }).id
      expect((await post(page, `/api/chats/${id}/pin`)).ok()).toBeTruthy()
      await page.goto(`/c/${id}`)
      // the title menu (a phone: the same menu as a sheet): no 상단에 고정 / 고정 해제
      await page.getByTestId('chat-menu').click()
      await expect(page.getByTestId('chat-rename')).toBeVisible()
      await expect(page.getByTestId('chat-pin')).toHaveCount(0)
      await expect(page.getByTestId('chat-unpin')).toHaveCount(0)
      await page.keyboard.press('Escape')
      if (vp.name === '390') await page.goto('/')
      await showChats(page)
      const pinned = pinnedChats(page).first()
      await expect(title(pinned)).toHaveText('목록에서 고정')
      const rowMenu = async () => {
        const row = pinnedChats(page).or((await chatList(page)).locator('li', { hasText: '목록에서 고정' })).first()
        if (vp.name === '1440') await row.hover()
        await row.getByTestId('chat-row-menu').click()
      }
      await rowMenu()
      await page.getByTestId('chat-row-unpin').click()
      await expect(pinnedChats(page)).toHaveCount(0)
      await rowMenu()
      await expect(page.getByTestId('chat-row-pin')).toHaveText(t['chat.pin'])
      await page.getByTestId('chat-row-pin').click()
      await expect(pinnedChats(page)).toHaveCount(1)
      await expect(title(pinnedChats(page).first())).toHaveText('목록에서 고정')
      await page.screenshot({ path: `${process.env.UXCUTS_SHOTS ?? 'test-results'}/a-pin-from-list-${vp.name}.png` })
    })
  })
}

test("a project's page lists my pins there first, with the pin", async ({ page }) => {
  await reset(page)
  await signIn(page)
  const p = await post(page, '/api/projects', { name: 'Launch', scope: 'team', folderPath: 'marketing', instructions: '' })
  expect(p.status()).toBe(201)
  const projectId = ((await p.json()) as { id: string }).id
  const ids: string[] = []
  for (const title of ['오래된 기록', '중간 기록', '새 기록']) ids.push(((await (await post(page, '/api/chats', { title, projectId })).json()) as { id: string }).id)
  expect((await post(page, `/api/chats/${ids[0]}/pin`)).ok()).toBeTruthy()
  await page.goto(`/projects/${projectId}`)
  const list = page.getByTestId('project-chats').getByTestId('project-chat')
  await expect(list).toHaveText([/오래된 기록/, /새 기록/, /중간 기록/])
  await expect(list.first().getByTestId('chat-pin-icon')).toHaveAccessibleName(t['chat.pinned'])
  await expect(list.nth(1).getByTestId('chat-pin-icon')).toHaveCount(0)
})
