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

test('a confidential chat (Safe operations 1A) has no 대화방에 보내기: the server would refuse it', async ({ page }) => {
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
    await page.getByTestId('share-to-room').click()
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

// It starts a thread in the room (docs/decisions/20261210-answer-to-room-thread.md): the chat shows one line under the
// answer, "대화방에서 이야기 중", which opens the thread; a reply there shows as "답글 1개" in the chat; the card's "채팅에서
// 보기" goes back to the answer. Trina reading the thread is the server's (tests/security/answer-room-thread.test.ts).
const SHOTS = '/private/tmp/claude-501/-Users-potenlab-orca-workspaces-trina-ax-Trina-ax/b3b3f754-6c71-4fcc-bafd-879c933581a5/scratchpad/answer-thread-shots'
for (const [label, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  test.describe(`${label}`, () => {
    test.use({ viewport: size, ...(label === '390' ? { hasTouch: true, isMobile: true } : {}) })
    test(`${label}: send → the thread in the room → the line under the answer with its count → back to the answer`, async ({ page }) => {
      const shot = async (name: string) => { if (process.env.ANSWER_THREAD_SHOTS) await page.screenshot({ path: `${SHOTS}/${label}-${name}.png` }) }
      await start(page)
      await ask(page, '시안 B와 C 중에 뭐가 나아?')
      const chatUrl = page.url()
      await expect(page.getByTestId('room-thread-line')).toHaveCount(0)
      const share = page.getByTestId('share-to-room')
      if (label === '390') {
        // a phone: the answer's row is in its long-press sheet only when older; the newest keeps its row
        await expect(share).toBeVisible()
      }
      await share.click()
      const dialog = page.getByRole('dialog', { name: '대화에 보내기' })
      await dialog.getByTestId('share-room-option').filter({ hasText: '마케팅팀' }).click()
      await dialog.getByTestId('share-room-send').click()
      await expect(dialog).toHaveCount(0)
      // at once under the answer: the line, no count yet
      const line = page.getByTestId('room-thread-line')
      await expect(line).toHaveText(/대화방에서 이야기 중/)
      await expect(line).not.toContainText('답글')
      // (the toast is checked once its 200 ms entrance has ended: mid-fade its text is drawn translucent, and axe measured
      // that, not the toast's colours, which pass: #1d6b3a on #e5f3e9)
      const sent = page.getByTestId('toast').filter({ hasText: '마케팅팀에 보냈어요' })
      await expect(sent).toHaveCSS('opacity', '1')
      await shot('chat-line')
      await audit(page, `chat line (${label})`)
      // it opens the thread, the answer card on top
      await line.click()
      await expect(page).toHaveURL(new RegExp(`/rooms/${TEAM}/t/`))
      const thread = page.getByTestId('room-thread')
      await expect(thread.getByTestId('room-shared-answer')).toBeVisible()
      await thread.getByTestId('room-composer').getByRole('textbox').fill('B안으로 가요')
      await thread.getByTestId('room-send').click()
      await expect(thread).toContainText('B안으로 가요')
      // the pointer off the card (a table's copy button fades in under it; axe measured it mid-fade), its fade ended
      await page.mouse.move(1, size.height - 1)
      await expect(thread.locator('[class*="group-hover:opacity-100"]').first()).toHaveCSS('opacity', /^(0|1)$/)
      await shot('thread')
      await audit(page, `thread (${label})`)
      // back to the answer from the card
      await thread.getByTestId('room-shared-answer-chat').click()
      await expect(page).toHaveURL(new RegExp(`${new URL(chatUrl).pathname}\\?answer=`))
      await expect(page.getByTestId('room-thread-line')).toHaveText(/대화방에서 이야기 중\s*· 답글 1개/)
      await shot('chat-count')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width)
    })
  })
}
