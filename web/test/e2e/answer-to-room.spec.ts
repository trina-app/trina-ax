// "대화방에 보내기" (components/chat/ShareToRoom.tsx): a finished answer of my own AI chat goes to a room I am in as my
// message. Ask, get the answer, open the picker from the answer's row, find the room, add a note; 보내기 sends it at once
// (the press is the yes: docs/decisions/20261210-answer-share-just-sends.md), links stay links. The toast opens the room,
// where the answer is a quote under my note, headed "트리나 답변", a file I cannot open has a lock, and there is no 수정 in
// its menu. A long answer is said to be cut before it goes, and arrives cut. On a phone the picker is a bottom sheet.
// Every step passes axe.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

// a computer at 1440 px (the phone tests below at 390 px)
test.use({ viewport: { width: 1440, height: 900 } })

const TEAM = uuidv7()
const DM = uuidv7()
const base = { canRename: false, managerId: null, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastSeq: 0, lastMessage: null, muted: false }
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const ROOMS = [
  { ...base, id: TEAM, kind: 'team', name: '마케팅팀', groupId: uuidv7(), memberCount: 6, peers: [{ id: 'bob', name: 'Bob' }], createdAt: ago(600), activityAt: ago(5) },
  { ...base, id: DM, kind: 'dm', name: null, groupId: null, memberCount: 2, peers: [{ id: 'bob', name: 'Bob' }], createdAt: ago(600), activityAt: ago(10) },
]

/** No serious accessibility problem (the picker's search, list and options; the room). */
async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

async function start(page: Page) {
  await reset(page)
  await signIn(page)
  expect((await page.request.post('/__test/rooms', { data: { rooms: ROOMS } })).ok()).toBeTruthy()
}

/** A new chat with one question answered; the answer's row is in view (the newest answer's). */
async function ask(page: Page, question: string) {
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Share' } })
  const id = ((await r.json()) as { id: string }).id
  await page.goto(`/c/${id}`)
  await page.getByTestId('composer-input').fill(question)
  await page.getByTestId('send').click()
  await expect(page.locator('[data-testid="assistant-message"][data-status="done"]')).toHaveCount(1, { timeout: 20_000 })
}

test('an answer goes to a room as my message: pick, note, one press, the toast, the quote in the room', async ({ page }) => {
  await start(page)
  await ask(page, 'sources 이번 분기 매출은 어디서 보면 돼?')
  const share = page.getByTestId('share-to-room')
  await expect(share).toHaveAccessibleName('대화에 보내기')
  await share.click()
  const dialog = page.getByRole('dialog', { name: '대화에 보내기' })
  // my rooms as the "#" list shows them; the search finds one, Esc would close it all
  await expect(dialog.getByTestId('share-room-option')).toHaveText([/마케팅팀\s*멤버 6명/, /Bob · 1:1/])
  await expect(dialog.getByTestId('share-room-send')).toBeDisabled()
  await dialog.getByTestId('share-room-search').fill('마케')
  await expect(dialog.getByTestId('share-room-option')).toHaveCount(1)
  await dialog.getByTestId('share-room-search').press('Enter')
  await expect(dialog.getByTestId('share-room-note')).toBeFocused()
  await expect(dialog.getByTestId('share-room-option')).toHaveAttribute('aria-selected', 'true')
  await audit(page, 'picker')
  await dialog.getByTestId('share-room-note').fill('회의 전에 봐 주세요')
  await expect(dialog.getByTestId('share-room-cut')).toHaveCount(0)
  await dialog.getByTestId('share-room-note').press('Enter')
  // one press: no second step, even though the answer read material some people of the room cannot see
  await expect(dialog).toHaveCount(0)
  const toast = page.getByTestId('toast').filter({ hasText: '마케팅팀에 보냈어요' })
  await expect(toast).toBeVisible()
  await toast.getByRole('button', { name: '열기' }).click()
  // it started a thread there: Open goes to it (docs/decisions/20261210-answer-to-room-thread.md)
  await expect(page).toHaveURL(new RegExp(`/rooms/${TEAM}/t/`))
  // in the room: my note, then the answer as a quote with its file links
  const msg = page.getByTestId('room-scroller').getByTestId('room-message').filter({ has: page.getByTestId('room-shared-answer') })
  await expect(msg).toHaveCount(1)
  await expect(msg).toContainText('회의 전에 봐 주세요')
  await expect(msg.getByTestId('room-shared-answer-head')).toHaveText('트리나 답변')
  await expect(msg.getByTestId('room-shared-answer').getByTestId('team-file-chip')).toHaveCount(2)
  await audit(page, 'room')
  // copy and delete stay; no 수정
  await msg.hover()
  await msg.getByTestId('message-more').click()
  await expect(page.getByTestId('message-copy')).toBeVisible()
  await expect(page.getByTestId('message-delete')).toBeVisible()
  await expect(page.getByTestId('message-edit')).toHaveCount(0)
})

test('linked files stay links: the press sends at once, nothing is attached, and a file I cannot open has a lock', async ({ page }) => {
  await start(page)
  await ask(page, 'share files 견적서 정리해서 보내 줘')
  await page.getByTestId('share-to-room').click()
  const dialog = page.getByRole('dialog', { name: '대화에 보내기' })
  await dialog.getByTestId('share-room-option').filter({ hasText: '마케팅팀' }).click()
  await dialog.getByTestId('share-room-note').fill('견적 공유해요')
  await dialog.getByTestId('share-room-send').click()
  await expect(dialog).toHaveCount(0)
  const toast = page.getByTestId('toast').filter({ hasText: '마케팅팀에 보냈어요' })
  await expect(toast).toBeVisible()
  await expect(toast).not.toContainText('첨부')
  await toast.getByRole('button', { name: '열기' }).click()
  await expect(page).toHaveURL(new RegExp(`/rooms/${TEAM}/t/`))
  const msg = page.getByTestId('room-scroller').getByTestId('room-message').filter({ has: page.getByTestId('room-shared-answer') })
  await expect(msg).toContainText('acme-quote.md')
  await expect(msg.getByTestId('room-file')).toHaveCount(0)
  // the file I cannot open: its name after a lock, and why on hover; nothing to open
  const locked = msg.getByTestId('room-shared-answer').getByTestId('team-file-text')
  await expect(locked).toHaveCount(1)
  await expect(locked).toContainText('payroll.csv')
  await expect(locked.getByTestId('team-file-lock')).toBeVisible()
  await locked.hover()
  await expect(page.getByRole('tooltip')).toHaveText('열 수 없어요: 옮겨졌거나 지워졌거나 권한이 없어요')
  await expect(msg.getByTestId('room-shared-answer').getByTestId('team-file-chip')).toHaveCount(2)
  await audit(page, 'room with a locked file')
})

test('a long answer is said to be cut before it goes, and arrives cut; Esc closes the picker', async ({ page }) => {
  await start(page)
  await ask(page, 'long list 캠페인 아이디어')
  await page.getByTestId('share-to-room').click()
  const dialog = page.getByRole('dialog', { name: '대화에 보내기' })
  await dialog.getByTestId('share-room-search').press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByTestId('share-to-room').click()
  await dialog.getByTestId('share-room-option').filter({ hasText: 'Bob' }).click()
  await expect(dialog.getByTestId('share-room-cut')).toHaveText('답변이 길어서 앞부분만 보내요 · 나머지는 내 트리나 기록에 있어요')
  await dialog.getByTestId('share-room-send').click()
  await expect(page.getByTestId('toast').filter({ hasText: 'Bob · 1:1에 보냈어요' })).toBeVisible()
  await page.goto(`/rooms/${DM}`)
  const quote = page.getByTestId('room-scroller').getByTestId('room-shared-answer')
  await expect(quote).toContainText('아이디어 1:')
  await expect(quote).not.toContainText('아이디어 400:')
  await expect(quote).toContainText('전체는 내 트리나 기록에서')
})

test('a confidential chat (Safe operations 1A) has no 대화에 보내기: the server would refuse it', async ({ page }) => {
  await start(page)
  // the mock makes a chat confidential when a message in it says so, as Safe operations 1A does
  await ask(page, 'confidential 이번 분기 매출 정리')
  await expect(page.getByTestId('assistant-message').getByTestId('regenerate')).toBeVisible()
  await expect(page.getByTestId('share-to-room')).toHaveCount(0)
})

test.describe('a phone (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the picker is a bottom sheet with the note and 보내기 at its foot', async ({ page }) => {
    await start(page)
    await ask(page, 'sources 이번 분기 매출은 어디서 보면 돼?')
    // a phone's row is 복사 and ⋯: 대화에 보내기 is in the sheet ⋯ opens (docs/decisions/20261212-ux-cuts-chat.md)
    await page.getByTestId('answer-actions-more').last().tap()
    await page.getByTestId('answer-sheet-share').click()
    const dialog = page.getByRole('dialog', { name: '대화에 보내기' })
    await expect(dialog.getByTestId('share-room-option')).toHaveCount(2)
    const box = (await dialog.boundingBox())!
    expect(Math.round(box.y + box.height)).toBe(844)
    expect(box.width).toBe(390)
    // nothing pushes the keyboard up before a tap: the search is not focused
    await expect(dialog.getByTestId('share-room-search')).not.toBeFocused()
    const send = (await dialog.getByTestId('share-room-send').boundingBox())!
    expect(send.y + send.height).toBeLessThanOrEqual(844)
    // no page-wide sideways scroll
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
})

// In a shared project chat, an answer sent to its project's room: its comments ARE that room's thread (option D step 2,
// docs/decisions/20261211-answer-comments-room-thread.md). No line under the answer (the "댓글 N개" line covers it); the
// comment panel has a "# 런칭" chip to the room's thread; a comment written in the chat is in the room's thread, and one
// written in the room's thread is in the chat's panel. Who sees what is the server's (tests/security/answer-comments-
// room-thread.test.ts).
const PROJECT_ROOM = uuidv7()
const LAUNCH = { ...base, id: PROJECT_ROOM, kind: 'group', name: '런칭', groupId: null, projectRoom: true, project: { id: uuidv7(), name: '런칭', folderPath: 'projects/런칭', canSave: true, room: true }, memberCount: 3, peers: [{ id: 'bob', name: 'Bob' }], createdAt: ago(600), activityAt: ago(3) }
const H = { [CSRF_HEADER]: '1' }

/** a chat of mine with one finished answer, shared with Bob (the mock's chats shared with people) */
async function sharedChat(page: Page) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '시안 B와 C 중에 뭐가 나아?', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  const subjects = [{ subjectType: 'user', subjectId: 'bob' }]
  const p = (await (await page.request.post(`/api/chats/${chat.id}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey?: string }
  expect((await page.request.put(`/api/chats/${chat.id}/audience`, { headers: H, data: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })).ok()).toBeTruthy()
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  return { chatId: chat.id, answerId: msgs.items.find((m) => m.role === 'assistant')!.id }
}

/** the answer's comments: its line (or 댓글 달기 on hover) on a computer, the long-press sheet's on a phone */
async function openComments(page: Page, answer: ReturnType<Page['locator']>, phone: boolean) {
  if (phone) {
    const b = (await answer.locator('p').first().boundingBox())!
    const at = { pointerType: 'touch', isPrimary: true, clientX: b.x + 12, clientY: b.y + Math.min(10, b.height / 2), bubbles: true }
    await answer.locator('p').first().dispatchEvent('pointerdown', at)
    await page.waitForTimeout(650)
    await answer.locator('p').first().dispatchEvent('pointerup', at)
    await page.waitForTimeout(450)
    await page.getByTestId('answer-sheet-comment').click()
  } else {
    await answer.hover()
    const line = answer.getByTestId('comment-line')
    await (await line.count() ? line : answer.getByTestId('comment-add')).click()
  }
  await expect(page.getByTestId('comments-panel')).toBeVisible()
}

for (const [label, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  test.describe(`${label}`, () => {
    test.use({ viewport: size, ...(label === '390' ? { hasTouch: true, isMobile: true } : {}) })
    test(`${label}: a project chat's answer in its room: a comment in the chat is in the room's thread; a reply there is in the chat's panel`, async ({ page }) => {
      const phone = label === '390'
      const shot = async (name: string) => { if (process.env.STEP2_SHOTS) await page.screenshot({ path: `${process.env.STEP2_SHOTS}/${label}-${name}.png` }) }
      await reset(page)
      await signIn(page)
      expect((await page.request.post('/__test/rooms', { data: { rooms: [...ROOMS, LAUNCH] } })).ok()).toBeTruthy()
      const { chatId, answerId } = await sharedChat(page)
      await page.goto(`/c/${chatId}`)
      const answer = page.locator(`[data-message-id="${answerId}"]`)
      await expect(answer).toBeVisible()
      // a shared chat's answer has a private chat's actions (docs/decisions/20261211-one-chat-stream.md): 대화방에 보내기
      // in its row (answer-actions-tap-more) and in a phone's long-press sheet (QA 12-11: a phone could not reach it)
      const dialog = page.getByRole('dialog', { name: '대화에 보내기' })
      await expect(answer.getByTestId('answer-actions-tap-more').getByTestId('share-to-room')).toHaveAccessibleName('대화에 보내기')
      if (phone) {
        // (the long press: the sheet redraws while the chat's comment and room reads land, so open it again until the
        // item is pressed and the dialog is up)
        const p = answer.locator('p').first()
        await expect(async () => {
          if (await dialog.isVisible()) return
          await page.keyboard.press('Escape')
          const b = (await p.boundingBox())!
          const at = { pointerType: 'touch', isPrimary: true, clientX: b.x + 12, clientY: b.y + Math.min(10, b.height / 2), bubbles: true }
          await p.dispatchEvent('pointerdown', at)
          await page.waitForTimeout(650)
          await p.dispatchEvent('pointerup', at)
          await page.waitForTimeout(450)
          await expect(page.getByTestId('answer-sheet-share')).toHaveText('대화에 보내기', { timeout: 2_000 })
          await shot('answer-sheet')
          await page.getByTestId('answer-sheet-share').click({ timeout: 2_000 })
          await expect(dialog).toBeVisible({ timeout: 2_000 })
        }).toPass({ timeout: 20_000 })
      } else {
        await expect(async () => {
          if (await dialog.isVisible()) return
          await page.keyboard.press('Escape')
          await answer.hover()
          await answer.getByTestId('answer-actions-tap-more').getByTestId('share-to-room').click({ timeout: 2_000 })
          await expect(dialog).toBeVisible({ timeout: 2_000 })
        }).toPass({ timeout: 20_000 })
      }
      await dialog.getByTestId('share-room-option').filter({ hasText: '런칭' }).click()
      await dialog.getByTestId('share-room-send').click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByTestId('toast').filter({ hasText: '런칭에 보냈어요' })).toHaveCSS('opacity', '1')
      // (a computer: the toast stays up while the comments open, QA 12-11 it covered their box)
      const sentToast = page.getByTestId('toast').filter({ hasText: '런칭에 보냈어요' })
      // no line of its own under the answer (#1368's is cut): the comments' line covers the talk
      await expect(page.getByTestId('room-thread-line')).toHaveCount(0)
      // a comment in the chat, the room's chip in the panel's head
      await openComments(page, answer, phone)
      const panel = page.getByTestId('comments-panel')
      const chip = panel.getByTestId('comments-room-chip')
      await expect(chip).toHaveText('런칭')
      // the chat's box says comment; a toast up now sits above the box, never over it (QA 12-11: "보냈어요" covered it)
      await expect(panel.getByTestId('composer-input')).toHaveAttribute('placeholder', '댓글 달기 · 사람들에게만 가요')
      if (!phone) {
        await expect(sentToast).toBeVisible()
        const box = (await panel.getByTestId('comments-foot').boundingBox())!
        await expect.poll(async () => { const b = (await sentToast.boundingBox())!; return Math.round(b.y + b.height) }).toBeLessThanOrEqual(Math.round(box.y))
      }
      await panel.getByTestId('composer-input').click()
      await page.keyboard.type('B안으로 가요')
      await panel.getByTestId('send').click()
      await expect(panel.getByTestId('people-message').last().getByTestId('people-text')).toContainText('B안으로 가요')
      await page.mouse.move(1, size.height - 1)
      await shot('chat-panel')
      await audit(page, `chat comments with the room chip (${label})`)
      // the chip: the room's thread, the card on top, the comment written in the chat under it
      await chip.click()
      await expect(page).toHaveURL(new RegExp(`/rooms/${PROJECT_ROOM}/t/`))
      const thread = page.getByTestId('room-thread')
      await expect(thread.getByTestId('thread-answer-card').getByTestId('room-shared-answer')).toBeVisible()
      const inRoom = thread.getByTestId('comments-panel')
      await expect(inRoom.getByTestId('people-message')).toHaveCount(1)
      // the room's thread of an answer card is its comments: one name for one thing (QA 12-11), the head says 댓글 and
      // the box the chat's own words
      await expect(thread.getByRole('heading').first()).toContainText('댓글')
      await expect(thread.getByRole('heading').first()).not.toContainText('스레드')
      await expect(inRoom.getByTestId('composer-input')).toHaveAttribute('placeholder', '댓글 달기 · 사람들에게만 가요')
      await expect(inRoom.getByTestId('people-text')).toContainText('B안으로 가요')
      // a reply in the room's thread: a comment of the same answer
      await inRoom.getByTestId('composer-input').click()
      await page.keyboard.type('회의 때 확정해요')
      const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
      await inRoom.getByTestId('send').click()
      expect((await sent).postDataJSON()).toMatchObject({ answerId })
      await expect(inRoom.getByTestId('people-message')).toHaveCount(2)
      await page.mouse.move(1, size.height - 1)
      await expect(thread.locator('[class*="group-hover:opacity-100"]').first()).toHaveCSS('opacity', /^(0|1)$/)
      await shot('room-thread')
      await audit(page, `room thread of comments (${label})`)
      // the room's timeline: the card's line says 댓글 N개, as under the answer in the chat
      if (!phone) {
        const line = page.getByTestId('room-messages').first().getByTestId('room-thread-line')
        await expect(line).toContainText(/댓글 \d+개/)
        await expect(line).not.toContainText('답글')
      }
      // back in the chat: both comments under the answer (the link 44 px tall on a phone: phone review 12-11)
      if (phone) expect((await thread.getByTestId('room-shared-answer-chat').boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await thread.getByTestId('room-shared-answer-chat').click()
      await expect(page).toHaveURL(new RegExp(`/c/${chatId}\\?answer=`))
      await expect(answer.getByTestId('comment-line')).toContainText('댓글 2개')
      await openComments(page, answer, phone)
      await expect(page.getByTestId('comments-panel').getByTestId('people-text')).toHaveText(['B안으로 가요', '회의 때 확정해요'])
      await shot('chat-both')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width)
    })
  })
}
