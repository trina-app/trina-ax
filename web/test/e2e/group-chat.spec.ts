// A shared chat (docs/decisions/20261211-comments-under-answers.md, option D): the box always asks Trina; people talk in
// comments under her answers. Against the mock (test/mock/server.ts "people messages"): the box to Trina without
// "@트리나", a comment with a mention and its notice, the line under the answer (grey, orange while unread), the comments
// beside the chat (a sheet on a phone, opened from the long-press sheet), "이 채팅의 댓글", the chatter hint, a private
// chat with no comment control, old people messages as comments, a guest whose AI is off, the notice level.
// SHOTS_DIR=<folder>: screenshots of each step.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { openRail, reset, signIn } from './helpers'
import { DICTS } from '../../src/i18n'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
/** a screenshot in light and in dark (SHOTS_DIR only) */
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS_DIR) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(250)
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** a chat of Olga's with one finished answer, shared by name with `people` (Bob by default; the mock's chats shared
 * with people and groups) */
async function sharedChat(page: Page, o: { people?: string[]; question?: string } = {}) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: o.question ?? '견적서에 어떤 도장을 찍어요?', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  expect((await page.request.patch(`/api/chats/${chat.id}`, { headers: H, data: { title: '한빛 견적' } })).ok()).toBeTruthy()
  const subjects = (o.people ?? ['bob']).map((id) => ({ subjectType: 'user', subjectId: id }))
  const p = (await (await page.request.post(`/api/chats/${chat.id}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey?: string }
  expect((await page.request.put(`/api/chats/${chat.id}/audience`, { headers: H, data: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })).ok()).toBeTruthy()
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  return { chatId: chat.id, answerId: msgs.items.find((m) => m.role === 'assistant')!.id }
}

async function second(browser: Browser, who: { username: string; password: string }, size: { width: number; height: number }) {
  const ctx = await browser.newContext({ viewport: size, locale: 'ko-KR' })
  const page = await ctx.newPage()
  await signIn(page, who)
  return { ctx, page }
}

// the chat's own box (a comment panel beside it has one of its own)
const box = (page: Page) => page.getByTestId('chat-drop').getByTestId('composer-input')
async function write(page: Page, text: string) {
  await box(page).click()
  await page.keyboard.type(text)
}
test.beforeEach(async ({ page }) => {
  await reset(page)
})

/** the answer's comments: its line under it, or 댓글 달기 there on hover with none (a computer); the long-press sheet's (a
 * phone) */
async function openComments(page: Page, answer: Locator, phone: boolean) {
  if (phone) {
    const b = (await answer.locator('p').first().boundingBox())!
    const at = { pointerType: 'touch', isPrimary: true, clientX: b.x + 12, clientY: b.y + Math.min(10, b.height / 2), bubbles: true }
    await answer.locator('p').first().dispatchEvent('pointerdown', at)
    await page.waitForTimeout(650)
    await answer.locator('p').first().dispatchEvent('pointerup', at)
    await page.waitForTimeout(450)
    // the private chat's sheet with 댓글 달기 first (docs/decisions/20261211-one-chat-stream.md)
    await expect(page.getByRole('menuitem').first()).toHaveText('댓글 달기')
    await expect(page.getByTestId('side-answer-copy')).toBeVisible()
    await shot(page, 'comments-390-sheet')
    await page.getByTestId('answer-sheet-comment').click()
  } else {
    // 댓글 달기 is in sight without a hover (QA 12-11)
    await expect(answer.getByTestId('comment-add')).toBeVisible()
    const line = answer.getByTestId('comment-line')
    await (await line.count() ? line : answer.getByTestId('comment-add')).click()
  }
  await expect(page.getByTestId('comments-panel')).toBeVisible()
}

for (const [label, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  test.describe(label, () => {
    test.use({ viewport: size, ...(label === '390' ? { hasTouch: true, isMobile: true } : {}) })
    test(`${label}: the box asks Trina without "@트리나"; a comment with a mention under her answer; Bob's line turns orange, his notice; his reply`, async ({ page, browser }) => {
      const phone = label === '390'
      await signIn(page)
      const { chatId, answerId } = await sharedChat(page)
      await page.goto(`/c/${chatId}`)
      // no ✦ button, no "@트리나" token: the box always asks Trina
      await expect(page.getByTestId('ai-call')).toHaveCount(0)
      await write(page, '견적서 요약해 줘')
      const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/messages`))
      await page.getByTestId('composer').getByTestId('send').click()
      expect((await asked).postDataJSON()).toMatchObject({ content: '견적서 요약해 줘' })
      await expect(page.getByTestId('assistant-message')).toHaveCount(2, { timeout: 20_000 })
      await expect(page.getByTestId('people-message')).toHaveCount(0)
      // one stream in every chat (docs/decisions/20261211-one-chat-stream.md): my question is the private chat's bubble on
      // the right with no name; Trina's answer has the private chat's row; no rooms' runs here
      await expect(page.getByTestId('room-run')).toHaveCount(0)
      await expect(page.getByTestId('message-hover-bar')).toHaveCount(0)
      const myQ = page.getByTestId('user-message').last()
      await expect(myQ).toHaveClass(/\bitems-end\b/)
      await expect(myQ.getByTestId('user-text')).toHaveClass(/\bbg-bubble\b/)
      await expect(myQ.getByTestId('message-author')).toHaveCount(0)
      await expect(page.getByTestId('assistant-message').last().getByTestId('answer-actions')).toBeVisible()
      // a comment under the first answer, with "@Bob"
      const answer = page.locator(`[data-message-id="${answerId}"]`)
      await openComments(page, answer, phone)
      await shot(page, `comments-${label}-empty`)
      const cbox = page.getByTestId('comments-panel').getByTestId('composer-input')
      await cbox.click()
      await page.keyboard.type('@Bo')
      await page.getByTestId('mention-option').filter({ hasText: 'Bob' }).click()
      await page.keyboard.type('확인해 주세요')
      const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
      await page.getByTestId('comments-panel').getByTestId('send').click()
      expect((await sent).postDataJSON()).toMatchObject({ answerId, mentions: ['bob'] })
      const mine = page.getByTestId('comments-panel').getByTestId('people-message').last()
      await expect(mine.getByTestId('people-text')).toContainText('확인해 주세요')
      await expect(mine.getByTestId('room-mention-person')).toHaveText('@Bob')
      await shot(page, `comments-${label}-panel`)
      await audit(page, `comments panel (${label})`)
      await page.getByTestId('comments-panel-close').click()
      // Bob: the line under the answer, orange with one new; his notice (a mention); he opens it and replies
      const bob = await second(browser, BOB, size)
      await bob.page.goto(`/c/${chatId}`)
      const line = bob.page.locator(`[data-message-id="${answerId}"]`).getByTestId('comment-line')
      await expect(line).toContainText('댓글 1개')
      await expect(line).toHaveAttribute('data-unread', '')
      await expect(line.getByTestId('comment-new')).toHaveText('새 댓글 1')
      await shot(bob.page, `comments-${label}-line-new`)
      const notes = (await (await bob.page.request.get('/api/notifications')).json()) as { items: { code?: string }[] }
      expect(JSON.stringify(notes)).toContain('확인해 주세요')
      await line.click()
      await expect(bob.page.getByTestId('comments-panel').getByTestId('people-message')).toHaveCount(1)
      await bob.page.getByTestId('comments-panel').getByTestId('composer-input').click()
      await bob.page.keyboard.type('네, 봤어요')
      await bob.page.getByTestId('comments-panel').getByTestId('send').click()
      await expect(bob.page.getByTestId('comments-panel').getByTestId('people-message')).toHaveCount(2)
      // read: grey again for Bob
      await bob.page.getByTestId('comments-panel-close').click()
      await expect(line).not.toHaveAttribute('data-unread', '')
      // Olga's line: 2, with one new from Bob
      const myLine = page.locator(`[data-message-id="${answerId}"]`).getByTestId('comment-line')
      await expect(myLine).toContainText('댓글 2개')
      await expect(myLine).toHaveAttribute('data-unread', '')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width)
      await bob.ctx.close()
    })
  })
}

test('1440: "@전체" in the comment box (docs/decisions/20261221-comment-mention-everyone.md): the first row, the send\'s mentionsAll, the word as a mention; Bob\'s notice', async ({ page, browser }) => {
  await reset(page, { withAdmin: true })
  await signIn(page)
  const { chatId, answerId } = await sharedChat(page, { people: ['bob', 'dana'] })
  await page.goto(`/c/${chatId}`)
  await openComments(page, page.locator(`[data-message-id="${answerId}"]`), false)
  const cbox = page.getByTestId('comments-panel').getByTestId('composer-input')
  await cbox.click()
  await page.keyboard.type('@')
  const first = page.getByTestId('mention-option').first()
  await expect(first).toHaveAttribute('data-all', '')
  await expect(first).toContainText('전체')
  await expect(first).toContainText('이 대화의 다른 2명에게 알림')
  await expect(page.getByTestId('mention-option')).toHaveCount(3)
  await shot(page, 'comments-mention-all-list')
  await page.keyboard.press('Enter')
  await page.keyboard.type('점심 같이 해요')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
  await page.getByTestId('comments-panel').getByTestId('send').click()
  expect((await sent).postDataJSON()).toMatchObject({ answerId, content: '@전체 점심 같이 해요', mentionsAll: true })
  const mine = page.getByTestId('comments-panel').getByTestId('people-message').last()
  await expect(mine.getByTestId('mention-all')).toHaveText('@전체')
  await shot(page, 'comments-mention-all-sent')
  await audit(page, 'comments panel with @전체')
  // Bob: a mention notice, and the word stands out (strong: it mentions him too)
  const bob = await second(browser, BOB, { width: 1440, height: 900 })
  const notes = (await (await bob.page.request.get('/api/notifications')).json()) as unknown
  expect(JSON.stringify(notes)).toContain('점심 같이 해요')
  await bob.page.goto(`/c/${chatId}`)
  await bob.page.locator(`[data-message-id="${answerId}"]`).getByTestId('comment-line').click()
  const his = bob.page.getByTestId('comments-panel').getByTestId('mention-all')
  await expect(his).toHaveText('@전체')
  await expect(his).toHaveClass(/bg-accent-soft/)
  await shot(bob.page, 'comments-mention-all-bob')
  await bob.ctx.close()
})

test('1440: "이 채팅의 댓글" lists the comments by answer, newest first; a click opens that answer\'s comments', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await sharedChat(page)
  expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '도장은 법인 인감으로요', answerId } })).ok()).toBeTruthy()
  await page.goto(`/c/${chatId}`)
  await page.getByTestId('chat-menu').click()
  await page.getByTestId('chat-comments-all').click()
  const group = page.getByTestId('all-comments-group')
  await expect(group).toHaveCount(1)
  await expect(group).toContainText('도장은 법인 인감으로요')
  await page.keyboard.press('Escape')
  // migrated comments (QA 12-11): a leftover "@트리나" call, "@name" glued to it, a photo or file sent alone
  const photo = { id: uuidv7(), name: 'seal.png', path: '', size: 10, mime: 'image/png', kind: 'image', source: 'chat' }
  const pdf = { id: uuidv7(), name: 'quote.pdf', path: '', size: 10, mime: 'application/pdf', kind: 'pdf', source: 'chat' }
  // (the photo on the chat itself: its own group)
  for (const c of [{ content: '', attachments: [photo] }, { content: '@트리나', attachments: [pdf, { ...pdf, id: uuidv7() }], answerId }, { content: '@트리나@Olga 점심 같이 먹을래요?', mentions: ['olga'], answerId }])
    expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', ...c } })).ok()).toBeTruthy()
  await page.getByTestId('chat-menu').click()
  await page.getByTestId('chat-comments-all').click()
  await expect(group).toHaveCount(2)
  const answerGroup = page.locator(`[data-testid="all-comments-group"][data-answer-id="${answerId}"]`)
  await expect(answerGroup).toContainText('댓글 3개')
  await expect(answerGroup.getByTestId('comment-preview')).toHaveText(['파일 2개를 보냈어요', '@Olga 점심 같이 먹을래요?'])
  // the two newest, and the rest as "댓글 N개 더 보기" (QA 12-11: only two showed, with nothing saying there were more)
  await expect(answerGroup.getByTestId('all-comments-more')).toHaveText('댓글 1개 더 보기')
  await expect(page.locator('[data-testid="all-comments-group"][data-answer-id=""]').getByTestId('all-comments-more')).toHaveCount(0)
  await expect(answerGroup).not.toContainText('트리나')
  await expect(page.locator('[data-testid="all-comments-group"][data-answer-id=""]').getByTestId('comment-preview')).toHaveText(['사진을 보냈어요'])
  await shot(page, 'comments-1440-all')
  await answerGroup.click()
  await expect(page.getByTestId('comments-panel')).toHaveAttribute('data-answer-id', answerId)
  await expect(page.getByTestId('comments-panel')).toContainText('도장은 법인 인감으로요')
  // the panel's head: the answer's first words as plain text (no Markdown spacing)
  await expect(page.getByTestId('comments-panel-where')).not.toContainText('*')
})

test('1440: the chatter hint: "회의 언제?" offers 댓글로 남기기 (a comment on the newest answer); Enter still asks Trina', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  await write(page, '회의 언제?')
  const hint = page.getByTestId('chatter-hint')
  // the mockup's one button (QA 12-11)
  await expect(hint).toHaveText('댓글로 남길까요?')
  await shot(page, 'comments-1440-chatter-hint')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
  await hint.getByTestId('chatter-hint-comment').click()
  expect((await sent).postDataJSON()).toMatchObject({ content: '회의 언제?', answerId })
  await expect(box(page)).toHaveValue('')
  await expect(page.locator(`[data-message-id="${answerId}"]`).getByTestId('comment-line')).toContainText('댓글 1개')
  // its toast's 보기 opens that answer's comments
  const toastEl = page.getByTestId('toast').filter({ hasText: '댓글로 남겼어요' })
  await toastEl.getByRole('button', { name: '보기' }).click()
  await expect(page.getByTestId('comments-panel')).toHaveAttribute('data-answer-id', answerId)
  await expect(page.getByTestId('comments-panel')).toContainText('회의 언제?')
  await page.getByTestId('comments-panel-close').click()
  // the same words, Enter: to Trina
  await write(page, '점심 어디서?')
  await expect(hint).toBeVisible()
  const asked = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/messages`))
  await page.keyboard.press('Enter')
  expect((await asked).postDataJSON()).toMatchObject({ content: '점심 어디서?' })
  // a request does not look like chatter
  await write(page, '이 견적서를 표로 정리해 줘')
  await expect(hint).toHaveCount(0)
  await box(page).fill('')
  // two answers now: with the first one's comments open, the hint leaves the words there, not under the newest
  await expect(page.getByTestId('assistant-message')).toHaveCount(2, { timeout: 20_000 })
  await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
  const newest = await page.getByTestId('assistant-message').last().getAttribute('data-message-id')
  await page.locator(`[data-message-id="${answerId}"]`).getByTestId('comment-line').click()
  await expect(page.getByTestId('comments-panel')).toHaveAttribute('data-answer-id', answerId)
  await write(page, '회의 몇 시?')
  const sent2 = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
  await hint.getByTestId('chatter-hint-comment').click()
  expect((await sent2).postDataJSON()).toMatchObject({ content: '회의 몇 시?', answerId })
  await expect(page.getByTestId('comments-panel').getByTestId('people-message')).toHaveCount(2)
  // closed: the newest answer again
  await page.getByTestId('comments-panel-close').click()
  await write(page, 'ㅋㅋ 좋네요')
  const sent3 = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
  await hint.getByTestId('chatter-hint-comment').click()
  expect((await sent3).postDataJSON()).toMatchObject({ content: 'ㅋㅋ 좋네요', answerId: newest })
})

test('1440: a private chat has no comment control; old people messages of a shared chat show as comments', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const own = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${own.id}/messages`, { headers: H, data: { content: '정리해 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${own.id}`)).json()) as { runState: string }).runState).toBe('idle')
  await page.goto(`/c/${own.id}`)
  const a = page.getByTestId('assistant-message').last()
  await a.hover()
  await expect(a.getByTestId('comment-add')).toHaveCount(0)
  await expect(page.getByTestId('comment-line')).toHaveCount(0)
  await write(page, '회의 언제?')
  await expect(page.getByTestId('chatter-hint')).toHaveCount(0)
  await page.getByTestId('chat-menu').click()
  await expect(page.getByTestId('chat-comments-all')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // a shared chat with people messages from before: under the answer before them, or on the chat (migration 489)
  const { chatId, answerId } = await sharedChat(page)
  expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '예전에 한 말', answerId: 'last' } })).ok()).toBeTruthy()
  expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '채팅에 단 말' } })).ok()).toBeTruthy()
  await page.goto(`/c/${chatId}`)
  await expect(page.getByTestId('people-message')).toHaveCount(0)
  await expect(page.locator(`[data-message-id="${answerId}"]`).getByTestId('comment-line')).toContainText('댓글 1개')
  const card = page.getByTestId('chat-comments-card')
  await expect(card).toContainText('채팅 댓글 1개')
  await expect(card).toContainText('채팅에 단 말')
  await card.click()
  await expect(page.getByTestId('comments-panel')).toContainText('채팅에 단 말')
  await shot(page, 'comments-1440-chat-level')
})

test('390: a guest whose AI is off gets a comment box (the newest answer), no 다시 만들기', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const project = (await (await page.request.post('/api/projects', { headers: H, data: { name: '한빛 프로젝트', scope: 'team' } })).json()) as { id: string }
  expect((await page.request.post('/__test/guest', { data: { id: 'gina', name: 'Gina', place: { kind: 'project', id: project.id }, ai: { mode: 'none' } } })).ok()).toBeTruthy()
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: { projectId: project.id, title: '한빛 자료' } })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '자료 정리해 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  const gctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', serviceWorkers: 'block', hasTouch: true, isMobile: true })
  const guest = await gctx.newPage()
  await guest.goto('/login')
  await guest.getByTestId('login-username').fill('gina')
  await guest.getByTestId('login-password').fill('gina password 1')
  await guest.getByTestId('login-submit').click()
  await expect(guest.getByTestId('login-submit')).toHaveCount(0)
  await guest.goto(`/c/${chat.id}`)
  await expect(box(guest)).toHaveAttribute('placeholder', '댓글 달기 · 최근 답에 달려요')
  await expect(guest.getByTestId('regenerate')).toHaveCount(0)
  await write(guest, '자료는 내일 보내 드릴게요')
  const sent = guest.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chat.id}/people-messages`))
  await guest.getByTestId('send').click()
  const body = (await sent).postDataJSON() as { answerId: string | null }
  expect(body.answerId).toBeTruthy()
  await shot(guest, 'comments-390-guest')
  await gctx.close()
})

test.describe('390 sheet', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  // (the private chat's regenerate, chat.regenerate: "다시 생성"; the group-chat-only "다시 만들기" wording is gone)
  test('390: the long-press sheet on an answer to my question is the private chat\'s: 댓글 달기, 대화에 보내기, 새 채팅으로, 다시 생성 (docs/decisions/20261211-one-chat-stream.md)', async ({ page }) => {
    await signIn(page)
    const { chatId, answerId } = await sharedChat(page)
    await page.goto(`/c/${chatId}`)
    const answer = page.locator(`[data-message-id="${answerId}"]`)
    await expect(answer).toHaveAttribute('data-status', 'done')
    const p = answer.locator('p').first()
    const b = (await p.boundingBox())!
    const at = { pointerType: 'touch', isPrimary: true, clientX: b.x + 12, clientY: b.y + Math.min(10, b.height / 2), bubbles: true }
    await p.dispatchEvent('pointerdown', at)
    await page.waitForTimeout(650)
    await p.dispatchEvent('pointerup', at)
    await page.waitForTimeout(450)
    await expect(page.getByRole('menuitem').first()).toHaveText('댓글 달기')
    for (const id of ['answer-sheet-share', 'answer-sheet-new-chat', 'side-answer-regenerate']) await expect(page.getByTestId(id), id).toBeVisible()
    await expect(page.getByTestId('answer-sheet-share')).toHaveText(DICTS.ko['chat.shareToRoom'])
    await expect(page.getByTestId('answer-sheet-new-chat')).toHaveText(DICTS.ko['chat.group.newChat'])
    await expect(page.getByTestId('side-answer-regenerate')).toHaveText(DICTS.ko['chat.regenerate'])
    await shot(page, 'answer-sheet-390')
  })
})

test('1440: the title menu\'s 알림: three levels, the default\'s marked 기본값; a choice says so and marks the title; the default\'s level goes back to it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  await page.getByTestId('chat-menu').click()
  await expect(page.getByTestId('chat-mute')).toHaveCount(0)
  await page.getByTestId('chat-notify').click()
  // three levels, no fourth "기본값" row; the default (a chat shared with people: every message) ticked and marked
  await expect(page.getByTestId('chat-notify-default')).toHaveCount(0)
  const all = page.getByTestId('chat-notify-all')
  await expect(all).toHaveAttribute('aria-checked', 'true')
  await expect(all).toContainText('기본값')
  await expect(page.getByTestId('chat-notify-mentions')).not.toContainText('기본값')
  await shot(page, 'group-1440-notify')
  await expect(page.getByTestId('chat-notify-mark')).toHaveCount(0)
  const req = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/notify-level'))
  await page.getByTestId('chat-notify-off').click()
  expect((await req).postDataJSON()).toEqual({ level: 'off' })
  // no toast (the menu's tick says it); a bell crossed out after the title
  await expect(page.getByTestId('toast')).toHaveCount(0)
  await expect(page.getByTestId('chat-notify-mark')).toHaveAttribute('data-level', 'off')
  await shot(page, 'group-1440-notify-off')
  await page.getByTestId('chat-menu').click()
  await page.getByTestId('chat-notify').click()
  await expect(page.getByTestId('chat-notify-off')).toHaveAttribute('aria-checked', 'true')
  // the default's level still marked while my own choice is in force (from my notification settings)
  await expect(page.getByTestId('chat-notify-all')).toContainText('기본값')
  const mentions = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/notify-level'))
  await page.getByTestId('chat-notify-mentions').click()
  expect((await mentions).postDataJSON()).toEqual({ level: 'mentions' })
  // mentions only: no mark
  await expect(page.getByTestId('chat-notify-mark')).toHaveCount(0)
  await page.getByTestId('chat-menu').click()
  await page.getByTestId('chat-notify').click()
  await expect(page.getByTestId('chat-notify-mentions')).toHaveAttribute('aria-checked', 'true')
  // the default's level: back to the default (level null), and no mark
  const back = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/notify-level'))
  await page.getByTestId('chat-notify-all').click()
  expect((await back).postDataJSON()).toEqual({ level: null })
  await expect(page.getByTestId('chat-notify-mark')).toHaveCount(0)
})

// A comment's "@" mention of me is a mention notice (QA 12-10): listed under 나를 부른 것 with who and its first line,
// counted on the rail at once; its row opens the chat at that comment (/c/<chat>/p/<id>): its answer's comments open,
// the comment lit there, never "That message is no longer here"
test('1440: a mention inside a question to Trina, opened from 나를 부른 것 (/m/), lights that message (QA 12-10 on a real server)', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await sharedChat(page)
  await page.goto('/')
  await expect(page.getByTestId('rail-activity')).toBeVisible()
  const b = await second(browser, BOB, { width: 1440, height: 900 })
  // Bob's question to Trina that also mentions Olga: saved as a question, so its notice opens /c/<chat>/m/<id>
  const sent = await b.page.request.post(`/api/chats/${chatId}/messages`, { headers: H, data: { content: '@Olga 위 파일 요약해 줘 @트리나', clientMessageId: uuidv7(), mentions: ['olga'] } })
  expect(sent.status()).toBe(202)
  const questionId = ((await sent.json()) as { userMessage: { id: string } }).userMessage.id
  await expect(page.getByTestId('rail-activity-mark')).toHaveAttribute('data-n', '1')
  await openRail(page, 'activity')
  await page.getByTestId('activity-chip-calls').click()
  const row = page.getByTestId('activity-panel-row').filter({ hasText: '위 파일 요약해 줘' })
  await expect(row).toHaveCount(1)
  await row.click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}/m/${questionId}$`))
  const target = page.locator(`[data-testid="user-message"][data-message-id="${questionId}"], [data-message-id="${questionId}"]`).first()
  await expect(target).toBeInViewport()
  // lit for about 2 s, as a people message's mention (/p/) is; gone after
  await expect(target).toHaveAttribute('data-flash', '')
  expect(await target.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  await expect(target).not.toHaveAttribute('data-flash', '', { timeout: 4000 })
  // an ?answer= link (not a notice's) keeps no look: only the place (the owner's rule of 2026-11-21)
  await page.goto(`/c/${chatId}?answer=${questionId}`)
  const linked = page.locator(`[data-message-id="${questionId}"]`).first()
  await expect(linked).toHaveAttribute('data-focused', '')
  await expect(linked).not.toHaveAttribute('data-flash', '')
  await b.ctx.close()
})

test('1440: a people message mentioning me: 나를 부른 것 with who and its words, the rail\'s number at once; opening it lands on the message', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const ko = DICTS.ko
  await signIn(page)
  const { chatId, answerId } = await sharedChat(page)
  await page.goto('/')
  await expect(page.getByTestId('rail-activity')).toBeVisible()
  const b = await second(browser, BOB, { width: 1440, height: 900 })
  // a few plain ones first (no call), then the mention
  for (const text of ['도장 이미지 찾았어요', '견적서 양식은 이걸로 해요']) expect((await b.page.request.post(`/api/chats/${chatId}/people-messages`, { headers: H, data: { content: text, clientId: uuidv7(), answerId } })).status()).toBe(201)
  const sent = await b.page.request.post(`/api/chats/${chatId}/people-messages`, { headers: H, data: { content: '@Olga 직인 위치 확인 부탁해요', clientId: uuidv7(), mentions: ['olga'], answerId } })
  expect(sent.status()).toBe(201)
  const mentionId = ((await sent.json()) as { id: string }).id
  // the rail's number moves without a reload (notifications.changed)
  await expect(page.getByTestId('rail-activity-mark')).toHaveAttribute('data-n', '1')
  await openRail(page, 'activity')
  await page.getByTestId('activity-chip-calls').click()
  const row = page.getByTestId('activity-panel-row').filter({ hasText: '직인 위치 확인 부탁해요' })
  await expect(row).toHaveCount(1)
  await expect(row.getByTestId('activity-panel-who')).toHaveText('Bob')
  await expect(row.getByTestId('activity-panel-where')).toHaveText('한빛 견적')
  await expect(row).toHaveAttribute('data-unread', '')
  await shot(page, 'people-mention-calls')
  await row.click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}/p/${mentionId}$`))
  // the comment's answer opens its comments, the comment lit there (docs/decisions/20261211-comments-under-answers.md)
  const target = page.getByTestId('comments-panel').locator(`[data-testid="people-message"][data-message-id="${mentionId}"]`)
  await expect(target).toBeVisible()
  await expect(target).toBeInViewport()
  // lit for about 2 s, as a tapped quote's original (QA 12-10: no highlight showed): seen at 0.4 s, gone after
  await expect(target).toHaveAttribute('data-flash', '')
  expect(await target.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  await expect(target).not.toHaveAttribute('data-flash', '', { timeout: 4000 })
  await expect(page.getByText(ko['share.widenList.gone'])).toHaveCount(0)
  await shot(page, 'people-mention-landed')
  await b.ctx.close()
})
