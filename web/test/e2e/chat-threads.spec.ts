// Old threads on AI answers in shared chats (docs/decisions/20261116-chat-answer-threads.md), read-only since shared
// chats became group chats (docs/decisions/20261210-shared-chat-group-chat.md: 답장 in the chat itself, no "Reply in
// thread"), against the mock (test/mock/server.ts "threads on AI answers": a chat counts as shared once POST
// /__test/people-chat marked it; replies are seeded over the API). The line under an answer opens its thread beside the
// chat at 1440 (its own address, /c/:chatId/t/:messageId) and over it at 390 with ‹ back; Esc and ✕ close it, the
// browser's back too. The foot says the thread is closed; there is no box. Delete asks first and removes a reply for
// everyone. axe on the panel.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const H = { [CSRF_HEADER]: '1' }
/** a reply under an answer, over the API (the app has no box for it any more) */
const seedReply = async (page: Page, chatId: string, answerId: string, text: string) =>
  expect((await page.request.post(`/api/chats/${chatId}/messages/${answerId}/thread`, { headers: H, data: { text, clientId: `cid-${uuidv7()}` } })).status()).toBe(201)

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** a chat of the signed-in person with one finished answer; `shared`: marked shared with people (the mock's switch) */
async function chatWithAnswer(page: Page, shared: boolean) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: 'Which seal goes on the quote?', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  expect((await page.request.patch(`/api/chats/${chat.id}`, { headers: H, data: { title: 'Quote for Hanbit' } })).ok()).toBeTruthy()
  if (shared) expect((await page.request.post('/__test/people-chat', { data: { chatId: chat.id, by: 'olga', audience: 3 } })).ok()).toBeTruthy()
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  return { chatId: chat.id, answerId: msgs.items.find((m) => m.role === 'assistant')!.id }
}

test.beforeEach(async ({ page }) => {
  await reset(page, { teamLocale: 'en' })
})

test('1440: the line under an answer opens its old thread beside the chat, read-only; no "Reply in thread"; Esc closes it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await chatWithAnswer(page, true)
  await seedReply(page, chatId, answerId, 'Use the corporate seal.')
  await page.goto(`/c/${chatId}`)
  const answer = page.locator(`[data-message-id="${answerId}"]`)
  await answer.hover()
  // a shared chat: 댓글 달기 under the answer (docs/decisions/20261211-comments-under-answers.md)
  await expect(answer.getByTestId('comment-add')).toBeVisible()
  await expect(answer.getByTestId('reply-in-thread')).toHaveCount(0)
  await answer.getByTestId('chat-thread-line').click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}/t/${answerId}$`))
  const panel = page.getByTestId('chat-thread')
  await expect(panel).toBeVisible()
  // the chat stays beside it
  await expect(page.getByTestId('chat-drop')).toBeVisible()
  await expect(panel.getByTestId('chat-thread-reply-text')).toHaveText('Use the corporate seal.')
  await expect(panel.getByTestId('chat-thread-closed')).toBeVisible()
  await expect(panel.getByTestId('chat-thread-input')).toHaveCount(0)
  // (the pointer off the answer: its hover-only buttons fade out, not caught half-faded by the contrast check)
  await page.mouse.move(2, 450)
  await page.waitForTimeout(400)
  await audit(page, 'thread, read-only')
  // Esc: back to the chat, one step back (the chat opened it)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
  await expect(panel).toHaveCount(0)
  await answer.getByTestId('chat-thread-line').click()
  await expect(page.getByTestId('chat-thread')).toBeVisible()
  await page.getByTestId('chat-thread-close').click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
})

/** a shared chat with `turns` questions and answers, each question long enough that the first answer is far up */
async function longSharedChat(page: Page, turns: number) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  for (let i = 0; i < turns; i++) {
    const content = `Question ${i + 1}: ` + Array.from({ length: 12 }, (_, l) => `line ${l + 1} of the brief for the Hanbit quote.`).join('\n')
    expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content, clientMessageId: uuidv7() } })).status()).toBe(202)
    await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  }
  expect((await page.request.post('/__test/people-chat', { data: { chatId: chat.id, by: 'olga', audience: 3 } })).ok()).toBeTruthy()
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  const answers = msgs.items.filter((m) => m.role === 'assistant').map((m) => m.id)
  // old threads under the first and a middle answer (their lines open them)
  await seedReply(page, chat.id, answers[0]!, 'An old reply.')
  await seedReply(page, chat.id, answers[3]!, 'Another old reply.')
  return { chatId: chat.id, first: answers[0]!, middle: answers[3]!, last: answers.at(-1)! }
}

// a notice, a push tap or a link opens a thread from outside the chat: the chat goes to the answer the thread is under
// and lights it (docs/decisions/20261120-notif-open-parent-message.md); a thread opened in the chat leaves it as it was
for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`${size.width}: a thread opened from outside the chat shows its answer in the chat, lit; one opened in the chat does not move it`, async ({ page }) => {
    await page.setViewportSize(size)
    await signIn(page)
    const { chatId, first, middle, last } = await longSharedChat(page, 6)
    // the address alone (a push tap's path, a link): the chat at the first answer, lit, not at the bottom
    await page.goto(`/c/${chatId}/t/${first}`)
    await expect(page.getByTestId('chat-thread')).toBeVisible()
    // a phone: the thread over the chat; its ‹ shows the chat at that answer
    if (size.width < 768) await page.getByTestId('chat-thread-back').click()
    const answer = page.locator(`[data-message-id="${first}"]`)
    await expect(answer).toHaveAttribute('data-focused', '')
    await expect(answer).toBeInViewport()
    // only the place: no box, outline or tint around the answer (owner 2026-11-21)
    expect(await answer.evaluate((el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.boxShadow, s.outlineStyle] })).toEqual(['rgba(0, 0, 0, 0)', 'none', 'none'])
    await expect(page.locator(`[data-message-id="${last}"]`)).not.toBeInViewport()
    // the chat open at its newest, then a phone's tap (the app's mycel:open: the router, no reload): the same
    await page.goto(`/c/${chatId}`)
    await expect(page.locator(`[data-message-id="${last}"]`)).toBeInViewport()
    await page.evaluate((path) => window.dispatchEvent(new CustomEvent('mycel:open', { detail: { path }, cancelable: true })), `/c/${chatId}/t/${first}`)
    await expect(page).toHaveURL(new RegExp(`/c/${chatId}/t/${first}$`))
    if (size.width >= 768) {
      await expect(answer).toHaveAttribute('data-focused', '')
      await expect(answer).toBeInViewport()
      // the thread line of another answer part way up: the thread changes, the chat stays put and lights nothing
      const other = page.locator(`[data-message-id="${middle}"]`)
      await expect(answer).not.toHaveAttribute('data-focused', '', { timeout: 5000 })
      // (its line first in sight: Playwright scrolls to what it clicks)
      await other.getByTestId('chat-thread-line').scrollIntoViewIfNeeded()
      await page.waitForTimeout(300)
      const before = (await other.boundingBox())!.y
      await other.getByTestId('chat-thread-line').click()
      await expect(page).toHaveURL(new RegExp(`/c/${chatId}/t/${middle}$`))
      await page.waitForTimeout(300)
      // the answer stays where it is on the screen (the browser's anchoring may change the list's scrollTop as rows above
      // settle; what the reader sees does not move)
      expect(Math.abs((await other.boundingBox())!.y - before)).toBeLessThan(4)
      await expect(page.locator('[data-message-id][data-focused]')).toHaveCount(0)
    }
  })
}

test('a private chat\'s answer has no 답장 and no thread, and its thread address is not found', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await chatWithAnswer(page, false)
  await page.goto(`/c/${chatId}`)
  const answer = page.locator(`[data-message-id="${answerId}"]`)
  await answer.hover()
  await expect(answer.getByTestId('copy-button').or(answer.getByTestId('answer-actions')).first()).toBeVisible()
  await expect(answer.getByTestId('reply-in-thread')).toHaveCount(0)
  await expect(answer.getByTestId('answer-reply')).toHaveCount(0)
  // a private chat needs no "@": no ✦ button either
  await expect(page.getByTestId('ai-call')).toHaveCount(0)
  expect((await page.request.get(`/api/chats/${chatId}/messages/${answerId}/thread`)).status()).toBe(404)
})

test('delete asks first and removes an old reply; another window of the chat sees it go without a reload', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await chatWithAnswer(page, true)
  await seedReply(page, chatId, answerId, 'First thought.')
  await page.goto(`/c/${chatId}/t/${answerId}`)
  const panel = page.getByTestId('chat-thread')
  await expect(panel.getByTestId('chat-thread-count')).toBeVisible()
  // another window on another device (the mock's realtime goes to every window)
  const other = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const bob = await other.newPage()
  await signIn(bob)
  await bob.goto(`/c/${chatId}`)
  const bobAnswer = bob.locator(`[data-message-id="${answerId}"]`)
  await expect(bobAnswer).toBeVisible()
  await expect(bobAnswer.getByTestId('chat-thread-line')).toBeVisible()
  await panel.getByTestId('chat-thread-reply').hover()
  await panel.getByTestId('chat-thread-reply').getByTestId('message-more').click()
  await page.getByTestId('chat-thread-delete').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByTestId('dialog-confirm').click()
  await expect(panel.getByTestId('chat-thread-reply')).toHaveCount(0)
  await expect(bobAnswer.getByTestId('chat-thread-line')).toHaveCount(0)
  await other.close()
})

test('390: the thread is the whole screen with ‹ back, which goes to the chat', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  const { chatId, answerId } = await chatWithAnswer(page, true)
  await seedReply(page, chatId, answerId, 'Seal, please.')
  await page.goto(`/c/${chatId}`)
  const answer = page.locator(`[data-message-id="${answerId}"]`)
  // the line under the answer is always in sight on a phone
  await answer.getByTestId('chat-thread-line').click()
  const panel = page.getByTestId('chat-thread')
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('chat-drop')).toBeHidden()
  await expect(panel.getByTestId('chat-thread-back')).toBeVisible()
  const back = await panel.getByTestId('chat-thread-back').boundingBox()
  expect(back!.height).toBeGreaterThanOrEqual(44)
  // nothing wider than the screen
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await audit(page, 'thread, phone')
  // ‹ from a thread opened by its address goes to the chat
  await page.goto(`/c/${chatId}/t/${answerId}`)
  await page.getByTestId('chat-thread-back').click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
})

test('closing the thread puts the focus back on what opened it, never on the page (QA TC-3888)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await chatWithAnswer(page, true)
  await seedReply(page, chatId, answerId, 'One reply.')
  await page.goto(`/c/${chatId}`)
  const answer = page.locator(`[data-message-id="${answerId}"]`)
  // the keyboard: the thread's line, Enter, then Esc
  await answer.getByTestId('chat-thread-line').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('chat-thread')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('chat-thread')).toHaveCount(0)
  await expect(answer.getByTestId('chat-thread-line')).toBeFocused()
  // the line under the answer, then ✕
  await answer.getByTestId('chat-thread-line').click()
  await expect(page.getByTestId('chat-thread')).toBeVisible()
  await page.getByTestId('chat-thread-close').click()
  await expect(answer.getByTestId('chat-thread-line')).toBeFocused()
  // opened from its address (a link): back to its answer's line
  await page.goto(`/c/${chatId}/t/${answerId}`)
  await expect(page.getByTestId('chat-thread')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(answer.getByTestId('chat-thread-line')).toBeFocused()
})
