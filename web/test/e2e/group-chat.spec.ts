// A shared chat as a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md; plan 3b), against
// the mock (test/mock/server.ts "people messages"): two people and Trina in one chat, a message to people while Trina
// works, a reply to Trina's answer, a guest whose AI is off, the notice level, and a phone's long press. "@트리나" in a
// message is the one way to ask her (docs/decisions/20261210-group-chat-at-only.md).
// SHOTS_DIR=<folder>: screenshots of each step.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { openRail, reset, signIn } from './helpers'
import { DICTS } from '../../src/i18n'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` }) }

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

const box = (page: Page) => page.getByTestId('composer-input')
async function write(page: Page, text: string) {
  await box(page).click()
  await page.keyboard.type(text)
}
const lastPeople = (page: Page) => page.getByTestId('people-message').last()
/** the run a message is in (the rooms' runs: components/rooms/MessageRun.tsx MessageRuns), and the name at its top */
const runOf = (m: Locator) => m.locator('xpath=ancestor::*[@data-testid="room-run"][1]')
const runHead = (m: Locator) => runOf(m).getByTestId('room-run-head')
/** my newest people message once the server has it (its own id, no longer the stand-in), by that id */
async function sentPeople(page: Page) {
  await expect(lastPeople(page)).not.toHaveAttribute('data-message-id', /^local:/)
  return page.locator(`[data-message-id="${await lastPeople(page).getAttribute('data-message-id')}"]`)
}

test.beforeEach(async ({ page }) => {
  await reset(page)
})

test('1440: two people and Trina: a message goes to people unless it calls "@트리나" (no switch, no Ask chip), 답장 with its quote, the ✦ button', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  const bob = await second(browser, BOB, { width: 1440, height: 900 })
  await bob.page.goto(`/c/${chatId}`)
  // no switch: the box says how to call her, and a plain message goes to people
  await expect(page.getByTestId('address-switch')).toHaveCount(0)
  await expect(box(page)).toHaveAttribute('placeholder', '메시지 보내기 · @트리나로 트리나 부르기')
  // ✦ with her name on a computer
  await expect(page.getByTestId('ai-call')).toHaveText('트리나')
  await expect(page.getByTestId('ai-call')).toHaveAccessibleName('@트리나 부르기')
  await box(page).click()
  await page.keyboard.press('Tab')
  await expect(box(page)).not.toBeFocused()
  await box(page).click()
  await page.keyboard.type('점심 먹고 같이 봐요')
  await page.keyboard.press('Enter')
  // the rooms' look (docs/decisions/20261210-group-chat-rooms-look.md): mine in my run under my face and name, no
  // bubble and no side; Bob's window: the same under my name, without a reload
  await expect(lastPeople(page)).toHaveAttribute('data-mine', '')
  await expect(lastPeople(page)).not.toHaveAttribute('data-message-id', /^local:/)
  const mine = page.locator(`[data-message-id="${await lastPeople(page).getAttribute('data-message-id')}"]`)
  await expect(mine).toHaveAttribute('data-mine', '')
  await expect(mine.getByTestId('people-text')).toHaveText('점심 먹고 같이 봐요')
  await expect(runHead(mine)).toContainText('Olga')
  expect(await mine.getByTestId('people-text').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  // left-aligned like everyone's: the words start where the run's name starts
  const [nameBox, textBox] = [(await runHead(mine).boundingBox())!, (await mine.getByTestId('people-text').boundingBox())!]
  expect(Math.abs(nameBox.x - textBox.x)).toBeLessThan(2)
  // a date line on top of the day, as a room's
  await expect(page.getByTestId('room-day').first()).toBeVisible()
  const atBob = lastPeople(bob.page)
  await expect(atBob.getByTestId('people-text')).toHaveText('점심 먹고 같이 봐요')
  await expect(runHead(atBob)).toContainText('Olga')
  await expect(atBob).not.toHaveAttribute('data-mine', '')
  // no "Ask Trina" chip under it: "@트리나" (or a reply to my own message with it) asks her
  await expect(page.getByTestId('ask-ai-chip')).toHaveCount(0)
  // the title menu, kept short (docs/decisions/20261210-group-chat-polish.md): mine has no 링크 복사 (it is in Share's
  // dialog); Bob's has 숨기기 and no 나가기 (that is in the who-sees dialog) and no 앱에서 열기
  await page.getByTestId('chat-menu').click()
  await expect(page.getByTestId('chat-copy-link')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await bob.page.getByTestId('chat-menu').click()
  await expect(bob.page.getByTestId('chat-hide')).toBeVisible()
  await expect(bob.page.getByTestId('chat-copy-link')).toBeVisible()
  await expect(bob.page.getByTestId('chat-leave')).toHaveCount(0)
  await expect(bob.page.getByTestId('chat-open-in-app')).toHaveCount(0)
  await bob.page.keyboard.press('Escape')
  // no who-sees line under either box (docs/decisions/20261210-group-chat-no-who-sees-line.md): the header says who sees
  // it, and opens the dialog (Bob's with 나가기)
  for (const p of [page, bob.page]) await expect(p.getByTestId('who-sees')).toHaveCount(0)
  await bob.page.getByTestId('chat-who-sees').click()
  await expect(bob.page.getByTestId('chat-share-leave')).toBeVisible()
  await bob.page.keyboard.press('Escape')
  await shot(page, 'group-1440-people')
  // the hover bar: 답장 · ⋯ only (no reactions, deferred)
  await atBob.hover()
  const bar = atBob.getByTestId('message-hover-bar')
  await expect(bar).toBeVisible()
  await expect(bar.locator('button')).toHaveCount(2)
  await expect(bar.getByTestId('hover-react')).toHaveCount(0)
  await shot(bob.page, 'group-1440-hover')
  // Bob answers with 답장: the quote above his box, then on his message; my window shows it with the quote
  await atBob.getByTestId('people-reply').click()
  await expect(bob.page.getByTestId('composer-reply')).toContainText('답장 · Olga')
  // a reply to a person: no "@트리나" put in the box
  await expect(box(bob.page)).toHaveValue('')
  await write(bob.page, '좋아요, 1시에요')
  await bob.page.keyboard.press('Enter')
  await expect(bob.page.getByTestId('composer-reply')).toHaveCount(0)
  const reply = lastPeople(page)
  await expect(reply.getByTestId('people-text')).toContainText('좋아요, 1시에요')
  await expect(reply.getByTestId('message-quote')).toContainText('점심 먹고 같이 봐요')
  // the quote: a thin bar, the name above its words, above the reply's words
  expect((await reply.getByTestId('message-quote').boundingBox())!.y).toBeLessThan((await reply.getByTestId('people-text').boundingBox())!.y)
  // a tap on the quote: the original, lit
  await reply.getByTestId('message-quote').click()
  await expect(mine).toHaveAttribute('data-flash', '')
  // the light is the row's own box: it starts under the run's name and time line
  const [head, row] = [(await runHead(mine).boundingBox())!, (await mine.boundingBox())!]
  expect(row.y).toBeGreaterThanOrEqual(head.y + head.height - 1)
  expect(await mine.evaluate((e) => getComputedStyle(e).boxShadow)).toBe('none')
  // lit: a soft background for a moment (index.css), then plain again
  expect(await mine.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  await expect(mine).not.toHaveAttribute('data-flash', '', { timeout: 4000 })
  await shot(page, 'group-1440-reply')
  // "@트리나" anywhere asks her (the ✦ puts it at the caret); the question is a row like any (no ✦ tag)
  await write(page, '1시 회의 안건 ')
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveCount(0)
  await page.getByTestId('ai-call').click()
  await expect(box(page)).toHaveValue('1시 회의 안건 @트리나 ')
  await expect(box(page)).toBeFocused()
  // the token shows the call while the text has it, and goes with it
  // no cue (the owner-reviewed mockup): the orange "@트리나" token in the box is the sign
  await expect(page.getByTestId('ai-call-cue')).toHaveCount(0)
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveText('@트리나')
  await shot(page, 'group-1440-cue')
  // the space, then the call as one piece (a token, as in a room's box)
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(box(page)).toHaveValue('1시 회의 안건 ')
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveCount(0)
  await page.getByTestId('ai-call').click()
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveText('@트리나')
  await page.keyboard.type('정리해 줘')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/messages`))
  await page.keyboard.press('Enter')
  expect((await sent).postDataJSON()).toMatchObject({ content: '1시 회의 안건 @트리나 정리해 줘' })
  const q = page.getByTestId('user-message').last()
  await expect(q.getByTestId('message-mention')).toHaveText('@트리나')
  await expect(q.getByTestId('to-ai-tag')).toHaveCount(0)
  await expect(q).toHaveAttribute('data-mine', '')
  // no run of its own: it joins my run with my people messages
  await expect(runHead(q)).toContainText('Olga')
  // Bob sees it in my run; her answer is a run under her face and name, with no "· Olga에게"
  const qAtBob = bob.page.getByTestId('user-message').last()
  await expect(runHead(qAtBob)).toContainText('Olga')
  await expect(qAtBob.getByTestId('to-ai-tag')).toHaveCount(0)
  const answerAtBob = bob.page.getByTestId('assistant-message').last()
  await expect(runHead(answerAtBob)).toContainText('트리나')
  await expect(runHead(answerAtBob)).not.toContainText('Olga')
  await expect(bob.page.getByTestId('answer-for')).toHaveCount(0)
  await shot(bob.page, 'group-1440-answer')
  // the chat on screen is read when her answer lands: its row in the list keeps no dot (QA 12-10)
  await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
  await expect(page.locator(`[data-chat-id="${chatId}"] [data-testid="marker-new"], a[href="/c/${chatId}"] [data-testid="marker-new"]`)).toHaveCount(0)
  await audit(page, 'group chat 1440')
  await bob.ctx.close()
})

test('1440: the mention list offers Trina and the people who see the chat; "@someone" outside it is a hint to me alone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  // a teammate the chat's people list does not have (the mock's "outsider")
  expect((await page.request.post('/__test/guest', { data: { id: 'outsider', name: '하나', place: { kind: 'room', id: 'r-none' } } })).ok()).toBeTruthy()
  const { chatId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  await box(page).click()
  await page.keyboard.type('@')
  const menu = page.getByTestId('mention-menu')
  await expect(menu).toBeVisible()
  const opts = menu.getByTestId('mention-option')
  // Trina first, then the people
  await expect(opts.first()).toHaveAttribute('data-ai', '')
  await expect(opts.first()).toContainText('트리나')
  await expect(opts.filter({ hasText: 'Bob' })).toHaveCount(1)
  await expect(opts.filter({ hasText: '하나' })).toHaveCount(0)
  await page.keyboard.type('Bo')
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('@Bob ')
  // Enter right after "@" picks (Trina first), never sends a bare "@" (QA 12-10)
  const anySend = page.waitForRequest((r) => r.method() === 'POST' && /\/(people-)?messages$/.test(r.url()), { timeout: 1500 }).then(() => true, () => false)
  await box(page).fill('')
  await page.keyboard.type('@')
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('@트리나 ')
  expect(await anySend).toBe(false)
  await box(page).fill('@')
  await expect(page.getByTestId('send')).toBeDisabled()
  await box(page).fill('')
  await page.keyboard.type('@Bo')
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue('@Bob ')
  // the picked name stands out in the box as in a room's box (QA 12-10 item 9: it stayed plain text)
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="person"]')).toHaveText('@Bob')
  await page.keyboard.type('봐 주세요 @하나 도')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/people-messages'))
  await page.keyboard.press('Enter')
  // "@someone text" with Enter goes out as typed (QA 12-10: Enter in the "@" list picks; with the list closed it sends)
  expect((await sent).postDataJSON()).toMatchObject({ content: '@Bob 봐 주세요 @하나 도', mentions: ['bob'] })
  // and in orange in the sent message, as in a room
  await expect(lastPeople(page).getByTestId('room-mention-person')).toHaveText('@Bob')
  await expect(page.getByTestId('mention-outside-hint')).toContainText('하나님은 이 채팅을 볼 수 없어서')
  await shot(page, 'group-1440-mention-hint')
  // a particle after her name, or her name in another language, still calls her; an address does not
  for (const [text, to] of [['@트리나야 이것도 봐 줘', 'messages'], ['@Trina check this', 'messages'], ['see @Trina.com', 'people-messages']] as const) {
    await write(page, text)
    const req = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/${to}`))
    await page.keyboard.press('Enter')
    await req
    await expect(box(page)).toHaveValue('')
    if (to === 'messages') await expect(page.getByTestId('stop')).toHaveCount(0, { timeout: 15_000 })
  }
})

test('1440: while Trina works a message to people goes at once; one to Trina waits ("대기 중 · 1", cancel); Trina answered ↑', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  // ("hold": the mock's answer waits half written until /__test/shared-release)
  await write(page, '@트리나 hold 이번 주 일정 정리해 줘')
  await page.keyboard.press('Enter')
  const running = page.getByTestId('assistant-message').last()
  await expect(page.getByTestId('stop')).toBeVisible()
  await expect(box(page)).toHaveValue('')
  // to people (no "@트리나"): Send (not "later"), saved at once while she works
  await page.keyboard.type('저는 목요일 오후 안 돼요')
  await expect(page.getByTestId('send')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(lastPeople(page).getByTestId('people-text')).toHaveText('저는 목요일 오후 안 돼요')
  await expect(page.getByTestId('outbox')).toHaveCount(0)
  // to Trina while she works: it waits in my line with its place, and can be taken back
  await page.keyboard.type('@트리나 금요일도 같이 봐 줘')
  await expect(page.getByTestId('send-later')).toBeVisible()
  await page.keyboard.press('Enter')
  const tag = page.getByTestId('outbox-group-tag')
  await expect(tag).toContainText('대기 중 · 1')
  await expect(tag.getByTestId('to-ai-tag')).toHaveCount(0)
  await shot(page, 'group-1440-waiting')
  await page.getByTestId('outbox-remove').click()
  await expect(page.getByTestId('outbox')).toHaveCount(0)
  // a reply to her earlier answer while she works: it waits with its quote and its mention (AddQueuedBody)
  const first = page.getByTestId('assistant-message').first()
  await first.hover()
  await first.getByTestId('answer-reply').click()
  await expect(page.getByTestId('composer-reply')).toBeVisible()
  // nothing put in the box for a reply to her (the owner, QA 12-10 item 11): the person calls her
  await expect(box(page)).toHaveValue('')
  await page.keyboard.type('@트리나 @Bo')
  await page.getByTestId('mention-option').filter({ hasText: 'Bob' }).click()
  await page.keyboard.type('님 것도 같이 봐 줘')
  const queued = page.waitForRequest((r) => r.method() === 'POST' && /\/queued$/.test(r.url()))
  await page.keyboard.press('Enter')
  expect((await queued).postDataJSON()).toMatchObject({ replyTo: { kind: 'message' }, mentions: ['bob'] })
  const waitingRow = page.getByTestId('outbox-item')
  await expect(waitingRow.getByTestId('message-quote')).toContainText('트리나')
  await expect(waitingRow.getByTestId('outbox-text')).toContainText('@Bob')
  await shot(page, 'group-1440-waiting-reply')
  await page.getByTestId('outbox-remove').click()
  await expect(page.getByTestId('outbox')).toHaveCount(0)
  // her answer stays where it started: above my people message
  const order = await page.locator('[data-testid="assistant-message"], [data-testid="people-message"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(order.slice(-2)).toEqual(['assistant-message', 'people-message'])
  // scrolled away from it when it lands: "트리나가 답했어요 ↑", which goes to it
  await page.getByTestId('messages').evaluate((el) => { el.scrollTop = 0 })
  for (let i = 0; i < 6; i++) await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: `줄 ${i}\n`.repeat(6) } })
  expect((await page.request.post('/__test/shared-release', { data: { chatId } })).ok()).toBeTruthy()
  await expect(page.getByTestId('stop')).toHaveCount(0, { timeout: 30_000 })
  const chip = page.getByTestId('ai-answered-chip')
  if (await chip.count()) {
    await chip.click()
    await expect(running).toBeInViewport()
  }
})

test('1440: 답장 on Trina\'s answer leaves the box empty; with "@트리나" it asks her, the question shows the quote; ⋯ has 싫어요 and 새 채팅으로', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // a server that takes problem reports (싫어요 is the 👎 report: docs/decisions/20261126-problem-reports.md)
  await page.route('**/api/me', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const r = await route.fetch()
    const me = await r.json()
    await route.fulfill({ response: r, json: { ...me, team: { ...me.team, problemReports: true }, server: { ...me.server, problemReports: 'hosted' } } })
  })
  await signIn(page)
  const { chatId, answerId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  const answer = page.locator(`[data-message-id="${answerId}"]`)
  await answer.hover()
  await expect(answer.getByTestId('reply-in-thread')).toHaveCount(0)
  // no ⓘ in a group chat's answer row: its ⋯ names the model that answered
  await expect(answer.getByTestId('answer-model')).toHaveCount(0)
  await answer.getByTestId('answer-more').click()
  await expect(page.getByTestId('answer-model-line')).toBeVisible()
  await expect(page.getByTestId('side-answer-report')).toContainText('싫어요')
  await expect(page.getByTestId('answer-sheet-new-chat')).toContainText('새 채팅으로')
  await page.keyboard.press('Escape')
  await answer.hover()
  await answer.getByTestId('answer-reply').click()
  // nothing put in the box (QA 12-10 item 11); the chip says "답장 · 트리나" whatever the text says (the token is the sign)
  await expect(box(page)).toHaveValue('')
  await expect(box(page)).toBeFocused()
  await expect(page.getByTestId('composer-reply-to')).toHaveText('답장 · 트리나')
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveCount(0)
  // the quote's preview has no Markdown marks (QA 12-10 item 7)
  await expect(page.getByTestId('composer-reply')).not.toContainText('**')
  await page.keyboard.type('법인 인감이면 사본도 필요해요? @트리나')
  // (the "@" list is open on "트리나": Esc closes it, so Enter sends)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mention-menu')).toHaveCount(0)
  await expect(page.getByTestId('composer-reply-to')).toHaveText('답장 · 트리나')
  await expect(page.getByTestId('ai-call-cue')).toHaveCount(0)
  // "@트리나" stands out in the box as a room's mention does (QA 12-10 item 9)
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveText('@트리나')
  await shot(page, 'group-1440-reply-to-trina')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/messages`))
  await page.keyboard.press('Enter')
  // the call stays in the message, at the end as typed (QA 12-10 item 10: Trina's request loses it at the server)
  expect((await sent).postDataJSON()).toMatchObject({ content: '법인 인감이면 사본도 필요해요? @트리나', replyTo: { kind: 'message', id: answerId } })
  const q = page.getByTestId('user-message').last()
  // and shows in orange in the sent message (item 9)
  await expect(q.getByTestId('message-mention')).toHaveText('@트리나')
  await expect(q.getByTestId('message-quote')).toBeVisible()
  await expect(q.getByTestId('to-ai-tag')).toHaveCount(0)
  // the quote: one line with "…", narrower than the column
  const quoteText = q.getByTestId('quote-text')
  expect((await quoteText.boundingBox())!.height).toBeLessThanOrEqual(24)
  expect(await quoteText.evaluate((e) => getComputedStyle(e).textOverflow)).toBe('ellipsis')
  expect((await q.getByTestId('message-quote').boundingBox())!.width).toBeLessThanOrEqual(28 * 16 + 1)
  // every message's words select with a mouse: the question's and the answer's (the row turns selection off)
  expect(await q.getByTestId('user-text').evaluate((e) => getComputedStyle(e).userSelect)).toBe('text')
  expect(await answer.locator('.answer').first().evaluate((e) => getComputedStyle(e).userSelect)).toBe('text')
  // a real drag with the mouse across the answer's first line selects its words
  await answer.locator('.answer p').first().scrollIntoViewIfNeeded()
  const line = (await answer.locator('.answer p').first().boundingBox())!
  await page.mouse.move(line.x + 2, line.y + line.height / 2)
  await page.mouse.down()
  await page.mouse.move(line.x + Math.min(line.width - 2, 120), line.y + line.height / 2, { steps: 5 })
  await page.mouse.up()
  expect(await page.evaluate(() => getSelection()?.toString().length ?? 0)).toBeGreaterThan(0)
  await page.evaluate(() => getSelection()?.removeAllRanges())
  await expect(box(page)).toHaveValue('')
})

test('1440: a reply to Trina\'s answer without "@트리나" goes to people; a "#" room goes as its name', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await sharedChat(page)
  expect((await page.request.post('/api/rooms', { headers: H, data: { kind: 'group', userIds: ['bob'], name: '디자인팀' } })).ok()).toBeTruthy()
  await page.goto(`/c/${chatId}`)
  const answer = page.locator(`[data-message-id="${answerId}"]`)
  await answer.hover()
  await answer.getByTestId('answer-reply').click()
  await expect(box(page)).toHaveValue('')
  await expect(box(page)).toBeFocused()
  await expect(box(page)).toHaveAttribute('placeholder', '메시지 보내기 · @트리나로 트리나 부르기')
  await expect(page.getByTestId('composer-reply-to')).toHaveText('답장 · 트리나')
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveCount(0)
  // typed then taken out: it goes back to people (the token follows the text)
  await page.keyboard.type('@트리나 ')
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveText('@트리나')
  await box(page).fill('')
  await expect(page.getByTestId('composer-reply-to')).toHaveText('답장 · 트리나')
  await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveCount(0)
  // the + stays for a message to people (photos and files go with whichever way the words decide)
  await expect(page.getByTestId('attach-button')).toBeVisible()
  await page.keyboard.type('이건 우리끼리 정해요 ')
  // a room picked from "#": people read its name, never the AI's token
  await page.keyboard.type('#디자인')
  await expect(page.getByTestId('room-ref-menu')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(box(page)).toHaveValue(/#디자인팀\s?$/)
  await page.waitForTimeout(200)
  await page.keyboard.press('End')
  await page.keyboard.type(' 방에서요')
  await expect(page.getByTestId('room-ref-menu')).toHaveCount(0)
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
  await page.keyboard.press('Enter')
  const body = (await sent).postDataJSON() as { content: string; replyTo?: unknown }
  expect(body.replyTo).toEqual({ kind: 'message', id: answerId })
  expect(body.content).toMatch(/^이건 우리끼리 정해요 #디자인팀 +방에서요$/)
  expect(body.content).not.toContain('](room:')
  await expect(lastPeople(page).getByTestId('message-quote')).toBeVisible()
  // the reply's quote is gone; the + stays (files go to Trina with "@트리나")
  await expect(page.getByTestId('composer-reply')).toHaveCount(0)
  await expect(page.getByTestId('attach-button')).toBeVisible()
  // a box cleared by hand forgets its saved draft: a reload does not bring "@트리나" back (QA 12-10 item 8)
  await write(page, '@트리나 ')
  await box(page).fill('')
  await page.reload()
  await expect(box(page)).toHaveValue('')
})

test('1440: a reply of just "@트리나" to my own people message gets her answer, no error (QA 12-10)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  await write(page, '근데 또 고객사에서 중국 모델은 안쓰고 싶데')
  await page.keyboard.press('Enter')
  const m = await sentPeople(page)
  await m.hover()
  await m.getByTestId('people-reply').click()
  await expect(page.getByTestId('composer-reply')).toBeVisible()
  await page.keyboard.type('@트리나')
  await page.keyboard.press('Escape')
  const answers = await page.getByTestId('assistant-message').count()
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/messages`))
  await page.keyboard.press('Enter')
  expect((await sent).postDataJSON()).toMatchObject({ content: '@트리나', replyTo: { kind: 'people' } })
  await expect(page.getByTestId('assistant-message')).toHaveCount(answers + 1)
  await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
  await expect(page.getByTestId('send-failed')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('입력값을 확인해 주세요')
})

test('1440: a chat with 2,000 people messages reads one page on opening; older ones on the way up', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await sharedChat(page)
  expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '메모', count: 2000 } })).ok()).toBeTruthy()
  const reads: string[] = []
  page.on('request', (r) => { if (r.method() === 'GET' && /\/people-messages(\?|$)/.test(r.url())) reads.push(r.url()) })
  await page.goto(`/c/${chatId}`)
  await expect(lastPeople(page).getByTestId('people-text')).toHaveText('메모 2000')
  await page.waitForTimeout(1500)
  expect(reads).toHaveLength(1)
  // the conversation older than the oldest people message read waits: Olga's question is not shown yet
  await expect(page.getByTestId('user-message')).toHaveCount(0)
  // up: one more page
  await page.getByTestId('people-message').first().scrollIntoViewIfNeeded()
  await page.mouse.move(720, 300)
  await page.mouse.wheel(0, -20000)
  await expect.poll(() => reads.length).toBe(2)
  await page.waitForTimeout(800)
  expect(reads.length).toBeLessThanOrEqual(3)
})

test('1440: edit shows (수정됨), delete leaves 삭제된 메시지, and a quote of it says so; no read count', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await sharedChat(page)
  await page.goto(`/c/${chatId}`)
  await write(page, '견적 금액 120만 원')
  await page.keyboard.press('Enter')
  const m = await sentPeople(page)
  await expect(m.getByTestId('people-text')).toHaveText('견적 금액 120만 원')
  const id = (await m.getAttribute('data-message-id'))!
  // no read count on my message, as in rooms (docs/decisions/20261210-group-chat-no-read-count.md)
  await expect(m.getByTestId('people-read-by')).toHaveCount(0)
  await expect(m).not.toContainText('읽음')
  await m.hover()
  await m.getByTestId('people-more').click()
  await page.getByTestId('people-sheet-edit').click()
  // an "@name" added in the edit is kept (the server keeps who may be mentioned)
  await page.getByTestId('people-edit-input').fill('견적 금액 130만 원 @Bob')
  const edited = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().includes(`/people-messages/${id}`))
  await page.getByTestId('people-edit-save').click()
  expect((await edited).postDataJSON()).toMatchObject({ mentions: ['bob'] })
  await expect(m.getByTestId('people-text')).toContainText('견적 금액 130만 원')
  await expect(m.getByTestId('people-edited')).toHaveText('(수정됨)')
  // Bob quotes it, then I delete it: a stub, and his quote reads "삭제된 메시지"
  expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '확인했어요', replyTo: { kind: 'people', id } } })).ok()).toBeTruthy()
  await expect(lastPeople(page).getByTestId('message-quote')).toContainText('130만')
  await m.hover()
  await m.getByTestId('people-more').click()
  await page.getByTestId('people-sheet-delete').click()
  await page.getByTestId('dialog-confirm').click()
  await expect(page.locator(`[data-message-id="${id}"]`).getByTestId('people-deleted')).toContainText('삭제된 메시지')
  await page.reload()
  await expect(lastPeople(page).getByTestId('message-quote')).toContainText('삭제된 메시지')
  await shot(page, 'group-1440-deleted')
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

test('a guest whose AI is off writes to people in their own project chat: no ✦, no "@트리나" in the list; the team sees their name', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const project = (await (await page.request.post('/api/projects', { headers: H, data: { name: '한빛 프로젝트', scope: 'team' } })).json()) as { id: string }
  expect((await page.request.post('/__test/guest', { data: { id: 'gina', name: 'Gina', place: { kind: 'project', id: project.id }, ai: { mode: 'none' } } })).ok()).toBeTruthy()
  // (a guest without AI lands on no chat box: signed in by hand)
  const gctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', serviceWorkers: 'block' })
  const guest = { ctx: gctx, page: await gctx.newPage() }
  await guest.page.goto('/login')
  await guest.page.getByTestId('login-username').fill('gina')
  await guest.page.getByTestId('login-password').fill('gina password 1')
  await guest.page.getByTestId('login-submit').click()
  await expect(guest.page.getByTestId('login-submit')).toHaveCount(0)
  // a guest sees no shared chat but their own (server/src/chat/shared.ts ofChat): Gina's chat in her project, which the
  // project's members see
  const chat = (await (await guest.page.request.post('/api/chats', { headers: H, data: { projectId: project.id, title: 'Gina 자료' } })).json()) as { id: string }
  await guest.page.goto(`/c/${chat.id}`)
  await expect(box(guest.page)).toBeVisible()
  await expect(guest.page.getByTestId('ai-call')).toHaveCount(0)
  await expect(box(guest.page)).toHaveAttribute('placeholder', '메시지 보내기')
  // the + as for anyone writing to people (what it offers follows the guest's upload rule: Chat.shared.canUpload)
  await expect(guest.page.getByTestId('attach-button')).toBeVisible()
  // her phone header: her own chat's 공유 icon, and no people-mark button (that is only for someone a chat shared with
  // people and groups was shared with: docs/decisions/20261210-group-chat-no-who-sees-line.md)
  await expect(guest.page.getByTestId('chat-share')).toBeVisible()
  await expect(guest.page.getByRole('button', { name: /공유 채팅/ })).toHaveCount(0)
  await expect(guest.page.locator('button[data-testid="chat-shared"]')).toHaveCount(0)
  // the no-AI band is not in a group chat: she still talks to people
  await expect(guest.page.getByTestId('ai-access-banner')).toHaveCount(0)
  // "@" lists no Trina for her (the team's people only); typed anyway, she is told before the send
  await write(guest.page, '@')
  await expect(guest.page.getByTestId('mention-option').and(guest.page.locator('[data-ai]'))).toHaveCount(0)
  await guest.page.keyboard.type('트리나 도와줘')
  await expect(guest.page.getByTestId('ai-call-cue')).toHaveText('이 채팅에서는 트리나를 부를 수 없어요')
  await shot(guest.page, 'group-390-guest-cue')
  await box(guest.page).fill('')
  await expect(guest.page.getByTestId('ai-call-cue')).toHaveCount(0)
  await write(guest.page, '자료는 내일 보내 드릴게요')
  await guest.page.keyboard.press('Enter')
  await expect(lastPeople(guest.page).getByTestId('people-text')).toHaveText('자료는 내일 보내 드릴게요')
  await shot(guest.page, 'group-390-guest')
  await page.goto(`/c/${chat.id}`)
  const atOlga = lastPeople(page)
  await expect(runHead(atOlga)).toContainText('Gina')
  await expect(atOlga.getByTestId('people-text')).toHaveText('자료는 내일 보내 드릴게요')
  await guest.ctx.close()
})

test.describe('390, touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' })

  async function longPress(page: Page, el: Locator) {
    const b = (await el.boundingBox())!
    const at = { pointerType: 'touch', isPrimary: true, clientX: b.x + 12, clientY: b.y + Math.min(10, b.height / 2), bubbles: true }
    await el.dispatchEvent('pointerdown', at)
    await page.waitForTimeout(650)
    await el.dispatchEvent('pointerup', at)
    await page.waitForTimeout(450)
  }

  test('390: someone a chat is shared with: the header\'s people mark is a 44 px button named for who sees it, opening the dialog with 나가기', async ({ page, browser }) => {
    await signIn(page)
    const { chatId } = await sharedChat(page)
    const bob = await second(browser, BOB, { width: 390, height: 844 })
    await bob.page.goto(`/c/${chatId}`)
    await expect(box(bob.page)).toBeVisible()
    // no Share for him, no who-sees line under his box: the mark is his way to who sees it
    await expect(bob.page.getByTestId('chat-share')).toHaveCount(0)
    await expect(bob.page.getByTestId('who-sees')).toHaveCount(0)
    const mark = bob.page.getByRole('button', { name: '공유 채팅 · 2명이 볼 수 있어요' })
    await expect(mark).toBeVisible()
    await expect(mark).toHaveAttribute('data-testid', 'chat-shared')
    const b = (await mark.boundingBox())!
    expect(b.width).toBeGreaterThanOrEqual(44)
    expect(b.height).toBeGreaterThanOrEqual(44)
    await mark.click()
    await expect(bob.page.getByTestId('chat-share-leave')).toBeVisible()
    await bob.page.keyboard.press('Escape')
    await expect(bob.page.getByRole('dialog')).toHaveCount(0)
    await bob.ctx.close()
  })

  test('390: the ✦ in the box, a long press on a people message: 답장 · 복사 · 수정 · 삭제; on an answer: 답장 first', async ({ page }) => {
    await signIn(page)
    const { chatId, answerId } = await sharedChat(page)
    await page.goto(`/c/${chatId}`)
    const sw = page.getByTestId('ai-call')
    await expect(sw).toBeVisible()
    expect((await sw.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expect(page.getByTestId('address-switch')).toHaveCount(0)
    // a phone: the ✦ alone, its name says it
    expect((await sw.boundingBox())!.width).toBeLessThanOrEqual(48)
    // Korean words stay whole when the box wraps ("@트리나" never splits at 390: QA 12-10)
    expect(await box(page).evaluate((e) => getComputedStyle(e).wordBreak)).toBe('keep-all')
    await expect(sw).toHaveAccessibleName('@트리나 부르기')
    // the engine picker keeps its words beside it, and the two never overlap
    const picker = page.getByTestId('engine-picker')
    await expect(picker).toContainText('Claude')
    const [a, b] = [(await sw.boundingBox())!, (await picker.boundingBox())!]
    expect(a.x + a.width).toBeLessThanOrEqual(b.x)
    // one people icon in the header: the Share icon at the right, no people mark beside the title
    await expect(page.getByTestId('chat-share')).toBeVisible()
    await expect(page.getByTestId('chat-shared')).toHaveCount(0)
    // no who-sees line under the box (docs/decisions/20261210-group-chat-no-who-sees-line.md); Share opens who sees it
    await expect(page.getByTestId('composer-phone-footer')).toHaveCount(0)
    await expect(page.getByTestId('who-sees')).toHaveCount(0)
    await page.getByTestId('chat-share').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await shot(page, 'group-390-header')
    await sw.click()
    await expect(page.getByTestId('ai-call-cue')).toHaveCount(0)
    await expect(page.getByTestId('composer').locator('[data-token-layer="front"] [data-token="ai"]')).toHaveText('@트리나')
    await shot(page, 'group-390-cue')
    await box(page).fill('')
    await write(page, '도장 사진 올려 둘게요')
    await page.getByTestId('send').click()
    const m = await sentPeople(page)
    await expect(m.getByTestId('people-text')).toHaveText('도장 사진 올려 둘게요')
    // the rooms' runs at phone width too: my face and name above my message, no bubble
    await expect(runHead(m)).toContainText('Olga')
    expect(await m.getByTestId('people-text').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
    // no hover bar on a phone: the long press has them
    await expect(m.getByTestId('message-hover-bar')).toBeHidden()
    await longPress(page, m.getByTestId('people-text'))
    await expect(page.getByTestId('people-sheet-reply')).toBeVisible()
    await expect(page.getByTestId('people-sheet-copy')).toBeVisible()
    await expect(page.getByTestId('people-sheet-edit')).toBeVisible()
    await expect(page.getByTestId('people-sheet-delete')).toBeVisible()
    await shot(page, 'group-390-sheet')
    await page.getByTestId('people-sheet-reply').click()
    await expect(page.getByTestId('composer-reply')).toBeVisible()
    // the newest message stays in sight while the reply's quote is open above the box
    await expect(m.getByTestId('people-text')).toBeInViewport()
    await shot(page, 'group-390-reply')
    await page.getByTestId('composer-reply-cancel').click()
    const answer = page.locator(`[data-message-id="${answerId}"]`)
    await longPress(page, answer.locator('p').first())
    const first = page.getByRole('menu').getByRole('menuitem').first()
    await expect(first).toHaveAttribute('data-testid', 'answer-sheet-reply')
    await page.keyboard.press('Escape')
    // nothing wider than the screen
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await audit(page, 'group chat 390')
  })
})

// Photos and files on a message to people (docs/decisions/20261210-people-message-attachments.md): words without
// "@트리나" go to people, and the + takes files from the computer as for Trina, a photo goes alone (no text), a file with words; Bob's
// window shows the photo as a thumbnail and the file as a row on the left, and each opens the preview through the chat.
const PEOPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
for (const [label, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  test(`${label}: a photo and a file to people: thumbnails and a file row on both sides, the preview opens for the other person`, async ({ page, browser }) => {
    await page.setViewportSize(size)
    await signIn(page)
    const { chatId } = await sharedChat(page)
    await page.goto(`/c/${chatId}`)
    const bob = await second(browser, BOB, size)
    await bob.page.goto(`/c/${chatId}`)
    // no "@트리나" in the words: to people; the + is there for them too: a photo alone
    const chip = page.getByTestId('attachment-chip')
    await page.getByTestId('file-input').setInputFiles({ name: '현장.png', mimeType: 'image/png', buffer: PEOPLE_PNG })
    await expect(chip).toHaveAttribute('data-status', 'done')
    const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/people-messages`))
    await page.getByTestId('send').click()
    const body = (await sent).postDataJSON() as { content: string; attachmentIds: string[] }
    expect(body.content).toBe('')
    expect(body.attachmentIds).toHaveLength(1)
    await expect(chip).toHaveCount(0)
    const photo = await sentPeople(page)
    await expect(photo).toHaveAttribute('data-mine', '')
    await expect(photo.getByTestId('attachment-image')).toBeVisible()
    await expect(photo.getByTestId('people-text')).toHaveCount(0)
    // nothing to ask Trina with: no Ask chip under a photo alone
    await expect(page.getByTestId('ask-ai-chip')).toHaveCount(0)
    // then a file with words (no "@트리나": still to people)
    await page.getByTestId('file-input').setInputFiles({ name: '견적 메모.txt', mimeType: 'text/plain', buffer: Buffer.from('Quote memo: seal on page 2') })
    await expect(chip).toHaveAttribute('data-status', 'done')
    await write(page, '견적 메모예요')
    await page.keyboard.press('Enter')
    const memo = await sentPeople(page)
    await expect(memo.locator('[data-source="chat"]')).toContainText('견적 메모.txt')
    await expect(memo.getByTestId('people-text')).toHaveText('견적 메모예요')
    await shot(page, `group-${label}-files-mine`)
    await audit(page, `people files, mine (${label})`)

    // Bob: both on the left under Olga's name, without a reload
    const atBob = bob.page.getByTestId('people-message')
    const photoAtBob = atBob.filter({ has: bob.page.getByTestId('attachment-image') }).last()
    await expect(photoAtBob).not.toHaveAttribute('data-mine', '')
    await expect(runHead(photoAtBob)).toContainText('Olga')
    await expect.poll(() => photoAtBob.getByTestId('attachment-image').locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    const memoAtBob = atBob.filter({ hasText: '견적 메모예요' }).last()
    const row = memoAtBob.locator('[data-source="chat"]')
    await expect(row).toContainText('견적 메모.txt')
    await shot(bob.page, `group-${label}-files-bob`)
    await audit(bob.page, `people files, the other side (${label})`)
    // the photo opens the image viewer, the file the preview beside the chat (a sheet on a phone), read through the chat
    await photoAtBob.getByTestId('attachment-image').click()
    await expect(bob.page.getByTestId('image-viewer-original')).toHaveAttribute('data-state', 'shown')
    await bob.page.keyboard.press('Escape')
    await expect(bob.page.getByTestId('image-viewer-original')).toHaveCount(0)
    const read = bob.page.waitForResponse((r) => new RegExp(`/api/chats/${chatId}/files/`).test(r.url()))
    await row.click()
    expect((await read).status()).toBe(200)
    await expect(bob.page.getByText('Quote memo: seal on page 2')).toBeVisible()
    await shot(bob.page, `group-${label}-files-preview`)
    // Bob replies to the photo: its quote says what it was
    if (label === '1440') {
      await photoAtBob.hover()
      await photoAtBob.getByTestId('people-reply').click()
      await expect(bob.page.getByTestId('composer-reply')).toContainText('사진을 보냈어요')
      await bob.page.getByTestId('composer-reply-cancel').click()
    }
    // "@트리나" in the words: the file goes to her with them (the conversation's send, not a people message)
    await page.getByTestId('file-input').setInputFiles({ name: '도장.png', mimeType: 'image/png', buffer: PEOPLE_PNG })
    await expect(chip).toHaveAttribute('data-status', 'done')
    const toAi = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/api/chats/${chatId}/messages`))
    await write(page, '@트리나 이 도장 확인해 줘')
    await page.keyboard.press('Enter')
    expect(((await toAi).postDataJSON() as { attachmentIds: string[] }).attachmentIds).toHaveLength(1)
    await bob.ctx.close()
  })
}

// QA 12-10 (build 1b3997981a): a people message's "@" mention of me is a mention notice: listed under 나를 부른 것 with
// who and its first line, counted on the rail at once; its row opens the chat at that people message (/c/<chat>/p/<id>),
// never "That message is no longer here"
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
  const { chatId } = await sharedChat(page)
  await page.goto('/')
  await expect(page.getByTestId('rail-activity')).toBeVisible()
  const b = await second(browser, BOB, { width: 1440, height: 900 })
  // a few plain ones first (no call), then the mention
  for (const text of ['도장 이미지 찾았어요', '견적서 양식은 이걸로 해요']) expect((await b.page.request.post(`/api/chats/${chatId}/people-messages`, { headers: H, data: { content: text, clientId: uuidv7() } })).status()).toBe(201)
  const sent = await b.page.request.post(`/api/chats/${chatId}/people-messages`, { headers: H, data: { content: '@Olga 직인 위치 확인 부탁해요', clientId: uuidv7(), mentions: ['olga'] } })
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
  const target = page.locator(`[data-testid="people-message"][data-message-id="${mentionId}"]`)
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
