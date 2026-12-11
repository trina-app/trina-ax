// A private chat and a shared chat look and act the same on a phone (phone review 12-11; the owner's rule, and the one
// stream of PR #1397), at 390 with touch, as a member (Bob: no AI picker in his box):
// - one message box: the text on top and the row under it in both (the private one was one line, its placeholder cut
//   "/로 스:"), the placeholder whole;
// - one long-press sheet, the same actions in the same order; only 댓글 달기 (a shared chat's: people to read it) and
//   스킬로 제안 (a chat I wrote alone: the server refuses a suggestion from a chat several people wrote) differ;
// - 댓글 달기 opens the comments with the caret in their box; closing comments a mention's link opened takes /p/<id> off
//   the address (Back or a reload opened them again);
// - a sheet goes on a swipe down. The comments part also at 1440 (댓글 달기 under the answer).
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { DICTS } from '../../src/i18n'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
const SIZE = { width: 390, height: 844 }
const SHOTS = process.env.SHOTS_DIR ?? 'test-results'
const t = DICTS.ko

async function asked(page: Page, chatId: string, question: string) {
  expect((await page.request.post(`/api/chats/${chatId}/messages`, { headers: H, data: { content: question, clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chatId}`)).json()) as { runState: string }).runState).toBe('idle')
}

/** Olga's chat shared with Bob; Bob's own private chat and his question in the shared one (each with its answer) */
async function chats(browser: Browser) {
  const ctx = await browser.newContext({ viewport: SIZE, locale: 'ko-KR', hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await reset(page)
  await signIn(page)
  const shared = ((await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }).id
  await asked(page, shared, '견적서에 어떤 도장을 찍어요?')
  const subjects = [{ subjectType: 'user', subjectId: 'bob' }]
  const p = (await (await page.request.post(`/api/chats/${shared}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey?: string }
  expect((await page.request.put(`/api/chats/${shared}/audience`, { headers: H, data: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })).ok()).toBeTruthy()
  await ctx.clearCookies()
  await signIn(page, BOB)
  const mine = ((await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }).id
  await asked(page, mine, '회의록 템플릿 3줄로 알려줘')
  await asked(page, shared, '회의록 제목은 어떻게 정해요?')
  return { ctx, page, mine, shared }
}

async function longPress(page: Page, answer: Locator) {
  const p = answer.locator('p').first()
  const b = (await p.boundingBox())!
  const at = { pointerType: 'touch', isPrimary: true, clientX: b.x + 12, clientY: b.y + Math.min(10, b.height / 2), bubbles: true }
  await p.dispatchEvent('pointerdown', at)
  await page.waitForTimeout(650)
  await p.dispatchEvent('pointerup', at)
  await expect(page.getByRole('menu')).toBeVisible()
  await page.waitForTimeout(450)
}

/** the box's shape: the frame's height, the row under the text, the placeholder whole */
async function boxShape(page: Page) {
  const box = page.getByTestId('chat-drop').getByTestId('composer')
  const input = box.getByTestId('composer-input')
  await expect(input).toBeVisible()
  const field = (await input.boundingBox())!
  const send = (await box.getByTestId('send').boundingBox())!
  const attach = (await box.getByTestId('attach-button').boundingBox())!
  const placeholder = await input.evaluate((el: HTMLTextAreaElement) => {
    const cs = getComputedStyle(el)
    const c = document.createElement('canvas').getContext('2d')!
    c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    return { text: el.placeholder, fits: c.measureText(el.placeholder).width <= el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) }
  })
  return {
    frame: Math.round((await box.boundingBox())!.height),
    // the row: + and send under the text, + at the left
    row: send.y >= field.y + field.height - 1 && attach.y >= field.y + field.height - 1,
    placeholder,
  }
}

test('390: a private and a shared chat have one box and one long-press sheet', async ({ browser }) => {
  const { ctx, page, mine, shared } = await chats(browser)
  const seen: Record<string, { box: Awaited<ReturnType<typeof boxShape>>; sheet: (string | null)[] }> = {}
  for (const [name, id] of [['private', mine], ['shared', shared]] as const) {
    await page.goto(`/c/${id}`)
    const answer = page.getByTestId('assistant-message').last()
    await expect(answer).toHaveAttribute('data-status', 'done')
    const box = await boxShape(page)
    await page.screenshot({ path: `${SHOTS}/parity-${name}-box-390.png` })
    await longPress(page, answer)
    const sheet = await page.getByRole('menu').getByRole('menuitem').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
    await page.screenshot({ path: `${SHOTS}/parity-${name}-sheet-390.png` })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    seen[name] = { box, sheet }
  }
  const { private: a, shared: b } = seen as Record<'private' | 'shared', (typeof seen)[string]>
  // one box: two rows in both, as tall, the placeholder whole
  expect(a.box.row).toBe(true)
  expect(b.box.row).toBe(true)
  expect(Math.abs(a.box.frame - b.box.frame)).toBeLessThanOrEqual(1)
  expect(a.box.placeholder).toEqual({ text: t['chat.askPlaceholder'], fits: true })
  expect(b.box.placeholder.fits).toBe(true)
  // one sheet: the same items in the same order, but for 댓글 달기 (shared) and 스킬로 제안 (private)
  const common = (xs: (string | null)[]) => xs.filter((x) => x !== 'answer-sheet-comment' && x !== 'side-answer-suggest')
  expect(common(a.sheet)).toEqual(common(b.sheet))
  expect(a.sheet).toContain('answer-sheet-new-chat')
  expect(b.sheet[0]).toBe('answer-sheet-comment')
  expect(a.sheet).not.toContain('answer-sheet-comment')
  expect(b.sheet).not.toContain('side-answer-suggest')
  expect(common(a.sheet)).toEqual(['side-answer-copy', 'message-select-text', 'answer-sheet-share', 'answer-sheet-new-chat', 'side-answer-regenerate', 'side-answer-report'].filter((x) => a.sheet.includes(x)))

  // 새 채팅으로 in the private chat: a new chat from that answer
  await page.goto(`/c/${mine}`)
  await longPress(page, page.getByTestId('assistant-message').last())
  await page.getByTestId('answer-sheet-new-chat').click()
  await expect(page).not.toHaveURL(new RegExp(`/c/${mine}$`))
  await expect(page).toHaveURL(/\/c\//)
  await ctx.close()
})

test('390: 댓글 달기 puts the caret in the comment box; closing a mention\'s comments takes /p/ off the address; a sheet goes on a swipe down', async ({ browser }) => {
  const { ctx, page, shared } = await chats(browser)
  await page.goto(`/c/${shared}`)
  const answer = page.getByTestId('assistant-message').last()
  await expect(answer).toHaveAttribute('data-status', 'done')

  // a swipe down closes the sheet (a short one does not)
  await longPress(page, answer)
  const menu = page.getByRole('menu')
  const cdp = await ctx.newCDPSession(page)
  const swipe = async (dy: number) => {
    const b = (await menu.boundingBox())!
    const x = b.x + b.width / 2, y = b.y + 20
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 6 }] })
    await page.waitForTimeout(150)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await swipe(30)
  await page.waitForTimeout(300)
  await expect(menu).toBeVisible()
  await swipe(200)
  await expect(menu).toHaveCount(0)
  // no item was picked by the finger that let go
  await expect(page.getByTestId('comments-panel')).toHaveCount(0)

  // 댓글 달기: the comments, the caret in their box
  await longPress(page, answer)
  await page.getByTestId('answer-sheet-comment').click()
  const panel = page.getByTestId('comments-panel')
  await expect(panel).toBeVisible()
  await expect(panel.getByTestId('composer-input')).toBeFocused()
  await expect(page.locator('[data-keyboard-hold]')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/parity-comment-focus-390.png` })
  await panel.getByTestId('comments-panel-close').click()
  await expect(panel).toHaveCount(0)

  // a mention's link opens a comment; closing them leaves /c/<chat>, so a reload does not open them again
  const answerId = (await answer.getAttribute('data-message-id'))!
  const posted = await page.request.post(`/api/chats/${shared}/people-messages`, { headers: H, data: { content: '이걸로 정해요', clientId: uuidv7(), answerId } })
  expect(posted.status()).toBe(201)
  const comment = ((await posted.json()) as { id?: string; message?: { id: string } })
  const commentId = comment.id ?? comment.message!.id
  await page.goto(`/c/${shared}/p/${commentId}`)
  await expect(panel).toBeVisible()
  await panel.getByTestId('comments-panel-close').click()
  await expect(panel).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/c/${shared}$`))
  await page.reload()
  await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
  await expect(panel).toHaveCount(0)
  await ctx.close()
})

test('1440: 댓글 달기 puts the caret in the comment box; closing a mention\'s comments takes /p/ off the address', async ({ browser }) => {
  const { ctx, page, shared } = await chats(browser)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/c/${shared}`)
  const answer = page.getByTestId('assistant-message').last()
  await expect(answer).toHaveAttribute('data-status', 'done')
  await answer.getByTestId('comment-add').click()
  const panel = page.getByTestId('comments-panel')
  await expect(panel.getByTestId('composer-input')).toBeFocused()
  await page.screenshot({ path: `${SHOTS}/parity-comment-focus-1440.png` })
  await panel.getByTestId('comments-panel-close').click()
  const answerId = (await answer.getAttribute('data-message-id'))!
  const posted = await page.request.post(`/api/chats/${shared}/people-messages`, { headers: H, data: { content: '이걸로 정해요', clientId: uuidv7(), answerId } })
  const comment = ((await posted.json()) as { id?: string; message?: { id: string } })
  await page.goto(`/c/${shared}/p/${comment.id ?? comment.message!.id}`)
  await expect(panel).toBeVisible()
  await panel.getByTestId('comments-panel-close').click()
  await expect(page).toHaveURL(new RegExp(`/c/${shared}$`))
  await page.reload()
  await expect(answer).toHaveAttribute('data-status', 'done')
  await expect(panel).toHaveCount(0)
  await ctx.close()
})
