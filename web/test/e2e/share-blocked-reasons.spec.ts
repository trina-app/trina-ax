// Share never hides without a reason (docs/decisions/20261202-side-chat-share-room.md): in a chat's header, where my
// chat can't be shared, why, in Share's place (a confidential chat, a team where every chat is confidential, a
// scheduled task's chat); a phone keeps the Share icon and says why in a toast. A room's side chat (✦) says whose room
// it is beside and offers "Share with the room" (SideChatShareDialog: the room's people only) and "Send to a
// conversation" (its newest answer, to the room). At 1440 and 390, Korean and English, light and dark; SHOT_DIR keeps
// screenshots.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { OWNER, reset, signIn } from './helpers'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
const SHOTS = process.env.SHOT_DIR

async function as(browser: Browser, who: { username: string; password: string }, o: { width?: number; dark?: boolean; ko?: boolean } = {}) {
  const width = o.width ?? 1440
  const ctx = await browser.newContext({ locale: o.ko ? 'ko-KR' : 'en-US', viewport: { width, height: width < 768 ? 844 : 900 }, colorScheme: o.dark ? 'dark' : 'light', serviceWorkers: 'block' })
  const p = await ctx.newPage()
  await signIn(p, who)
  return p
}
/** a chat with one answer, by the API (`content` with "confidential" makes it a confidential chat in the mock) */
async function chatOf(p: Page, data: Record<string, unknown> = {}, content = 'Summarise the budget') {
  const chat = (await (await p.request.post('/api/chats', { headers: H, data })).json()) as { id: string }
  expect((await p.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content, clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await p.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  return chat.id
}
async function designRoom(p: Page) {
  return ((await (await p.request.post('/api/rooms', { headers: H, data: { kind: 'group', userIds: ['bob'], name: 'Design' } })).json()) as { id: string }).id
}
const shot = async (p: Page, name: string) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }) }
const noSideScroll = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('a side chat says whose room it is beside, shares with that room, and stops sharing', async ({ page, browser }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const room = await designRoom(page)
  const side = await chatOf(page, { sideRoomId: room })
  for (const dark of [false, true]) {
    const p = await as(browser, OWNER, { dark })
    await p.goto(`/c/${side}`)
    await expect(p.getByTestId('chat-who-sees')).toHaveText('Side chat of #Design')
    await expect(p.getByTestId('chat-share')).toHaveText('Share with the room')
    await expect(p.getByTestId('chat-send-latest')).toHaveText('Send to a conversation')
    expect(await noSideScroll(p)).toBe(true)
    await shot(p, `side-header-1440-en-${dark ? 'dark' : 'light'}`)
    await p.close()
  }
  const p = await as(browser, OWNER)
  await p.goto(`/c/${side}`)
  // "Send to a conversation": the newest answer, its room picked
  await p.getByTestId('chat-send-latest').click()
  await expect(p.getByRole('dialog')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  // Share with the room: the room's people, said in plain words; then shared
  await p.getByTestId('chat-share').click()
  const dialog = p.getByTestId('side-share-dialog')
  await expect(dialog.getByTestId('side-share-body')).toContainText('People in #Design (2 people) can see this chat')
  await shot(p, 'side-share-dialog-1440-en-light')
  await p.getByTestId('side-share-confirm').click()
  await expect(p.getByTestId('side-share-dialog')).toHaveCount(0)
  await expect(p.getByTestId('chat-who-sees')).toHaveText('#Design · 2 people')
  await expect(p.getByTestId('chat-share')).toHaveText('Share')
  await shot(p, 'side-shared-header-1440-en-light')
  // bob, in the room, opens it and reads who sees it
  const b = await as(browser, BOB)
  await b.goto(`/c/${side}`)
  await expect(b.getByTestId('chat-who-sees')).toHaveText('#Design · 2 people')
  await expect(b.getByTestId('chat-share')).toHaveCount(0)
  await b.getByTestId('chat-who-sees').click()
  await expect(b.getByTestId('side-share-shared')).toContainText('Olga')
  await expect(b.getByTestId('side-share-stop')).toHaveCount(0)
  await b.close()
  // its creator stops sharing: only them again
  await p.getByTestId('chat-share').click()
  await expect(p.getByTestId('side-share-shared')).toBeVisible()
  await p.getByTestId('side-share-stop').click()
  await expect(p.getByTestId('chat-who-sees')).toHaveText('Side chat of #Design')
  await expect(p.getByTestId('chat-share')).toHaveText('Share with the room')
})

test('a chat that cannot be shared says why in Share\'s place, at 1440 and on a phone', async ({ page, browser }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const secret = await chatOf(page, {}, 'This is confidential: the salary sheet')
  expect((await page.request.post('/__test/schedule', { data: { title: 'Weekly summary', runs: 1 } })).ok()).toBeTruthy()
  const scheduled = ((await (await page.request.get('/api/chats')).json()) as { items: { id: string; schedule?: unknown }[] }).items.find((c) => c.schedule)!.id
  const p = await as(browser, OWNER)
  await p.goto(`/c/${secret}`)
  await expect(p.getByTestId('chat-share-reason')).toHaveText("Confidential chat: it can't be shared")
  await expect(p.getByTestId('chat-share')).toHaveCount(0)
  await shot(p, 'confidential-header-1440-en-light')
  await p.goto(`/c/${scheduled}`)
  await expect(p.getByTestId('chat-share-reason')).toHaveText("A scheduled task's chat can't be shared")
  // a phone: the Share icon stays and says why
  const phone = await as(browser, OWNER, { width: 390 })
  await phone.goto(`/c/${secret}`)
  await phone.getByTestId('chat-share-blocked').click()
  await expect(phone.getByText("Confidential chat: it can't be shared")).toBeVisible()
  expect(await noSideScroll(phone)).toBe(true)
  await shot(phone, 'confidential-phone-390-en-light')
  // every chat confidential (Safe operations 1A): the team's reason
  expect((await page.request.post('/__test/confidential', { data: { all: true } })).ok()).toBeTruthy()
  const plain = await chatOf(page)
  await p.goto(`/c/${plain}`)
  await expect(p.getByTestId('chat-share-reason')).toHaveText("Every chat in this team is confidential, so it can't be shared")
})

test('Korean, light and dark, at 1440 and 390: the side chat header and the reasons', async ({ page, browser }) => {
  await reset(page, { teamLocale: 'ko', usersFollowTeam: true })
  await signIn(page)
  const room = await designRoom(page)
  const side = await chatOf(page, { sideRoomId: room })
  const secret = await chatOf(page, {}, 'confidential 급여표 정리')
  for (const dark of [false, true]) {
    for (const width of [1440, 390]) {
      const p = await as(browser, OWNER, { dark, width, ko: true })
      const tag = `${width}-ko-${dark ? 'dark' : 'light'}`
      await p.goto(`/c/${side}`)
      if (width === 1440) {
        await expect(p.getByTestId('chat-who-sees')).toHaveText('#Design의 옆 채팅이에요')
        await expect(p.getByTestId('chat-share')).toHaveText('대화의 사람에게 공유')
        await expect(p.getByTestId('chat-send-latest')).toHaveText('대화에 보내기')
      } else await expect(p.getByTestId('chat-share')).toBeVisible()
      expect(await noSideScroll(p)).toBe(true)
      await shot(p, `side-header-${tag}`)
      await p.getByTestId('chat-share').click()
      await expect(p.getByTestId('side-share-body')).toContainText('#Design 사람 2명이 이 채팅을 보고')
      await shot(p, `side-share-dialog-${tag}`)
      await p.keyboard.press('Escape')
      await p.goto(`/c/${secret}`)
      if (width === 1440) await expect(p.getByTestId('chat-share-reason')).toHaveText('기밀 채팅이라 공유할 수 없어요')
      else await expect(p.getByTestId('chat-share-blocked')).toBeVisible()
      await shot(p, `confidential-header-${tag}`)
      await p.close()
    }
  }
})
