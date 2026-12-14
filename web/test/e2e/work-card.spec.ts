// The work card beside a chat and the fork's way back (plan docs/AGENTS/plan/20261209-2334-shared-chat-3c.md;
// components/chat/WorkCard.tsx, lib/workCard.ts), against the mock: Olga's chat shared with Bob, whose answer saved
// marketing/report.md (the mock saves it for a question with "files"); who has it open: POST /__test/chat-viewers.
// The card holds only the files and (a shared chat) the comments, each only when not empty, and shows (or its header
// button) only when one has something (UX review 12-11); who is looking is the header's ringed faces.
// 1440: the card floats in the right margin, clear of the messages and the box, with the file and
// "폴더에서 보기" opening Files at the folder; ⌄ folds it and the header button brings it back. 1280: no room, the header
// button opens it as a popover. 390: never floating; a chat only I see opens it as a sheet from its header icon, a group
// chat's phone header has none (plan docs/AGENTS/plan/*-chat-header-faces.md: its faces' rings say who is here); its ⋯
// says "이 채팅의 댓글 (N)" and "이 채팅의 파일 (N)", the files as a sheet; a chat only I see has them from its header button
// only. The files section reads as the comments': "이 채팅의 파일 N", the newest 3, one link (모두 보기 with more). Who has it
// open now also rings their faces among the header's faces of who sees it in green (me included), on a computer and on
// a phone. "새 채팅으로" under an answer: a private chat whose top row leads back with "원래 채팅 ›".
// SHOTS_DIR=<folder>: screenshots of each state.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const H = { [CSRF_HEADER]: '1' }
const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` }) }

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** a chat of Olga's whose answer saved a file; shared by name with Bob unless `own` */
async function chatWithFile(page: Page, o: { own?: boolean } = {}) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '이번 주 files 정리해 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  expect((await page.request.patch(`/api/chats/${chat.id}`, { headers: H, data: { title: '주간 보고' } })).ok()).toBeTruthy()
  if (!o.own) {
    const subjects = [{ subjectType: 'user', subjectId: 'bob' }]
    const p = (await (await page.request.post(`/api/chats/${chat.id}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey?: string }
    expect((await page.request.put(`/api/chats/${chat.id}/audience`, { headers: H, data: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })).ok()).toBeTruthy()
  }
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  return { chatId: chat.id, answerId: msgs.items.find((m) => m.role === 'assistant')!.id }
}
const viewing = (page: Page, chatId: string, ids: string[]) => page.request.post('/__test/chat-viewers', { data: { chatId, ids } })
/** the header's faces: Bob's and mine (Olga), both ringed in green as both have it open, saying so on hover */
async function headerRings(page: Page) {
  const faces = page.getByTestId('chat-header-face')
  await expect(faces).toHaveCount(2)
  for (const f of await faces.all()) {
    await expect(f).toHaveAttribute('data-here', '')
    // a green ring: the theme's "ok" colour in the face's shadow (Tailwind's ring)
    expect(await f.locator('> *').evaluate((e) => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--color-ok)'
      document.body.append(probe)
      const ok = getComputedStyle(probe).color
      probe.remove()
      return getComputedStyle(e).boxShadow.includes(ok)
    })).toBe(true)
  }
  await expect(page.getByTestId('chat-header-open')).toContainText('지금 보고 있어요: Olga, Bob')
}

test.beforeEach(async ({ page }) => {
  await reset(page)
})

for (const scheme of ['light', 'dark'] as const) {
  test(`1440 ${scheme}: the card floats beside the chat, clear of it; 폴더에서 보기 opens Files at the folder; ⌄ folds it`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    const { chatId } = await chatWithFile(page)
    await viewing(page, chatId, ['bob', 'olga'])
    await page.goto(`/c/${chatId}`)
    const card = page.getByTestId('work-card')
    await expect(card).toBeVisible()
    await expect(page.getByTestId('work-card-button')).toHaveCount(0)
    // the files section as the comments' (QA 12-11: it read "폴더 · marketing"): "이 채팅의 파일 1", the row, 폴더에서 보기
    const files = card.getByTestId('work-card-files')
    await expect(files.locator('h3')).toHaveText('이 채팅의 파일1')
    await expect(files.getByTestId('work-card-files-count')).toHaveText('1')
    await expect(files).not.toContainText('폴더 · ')
    await expect(files.getByTestId('work-card-open-folder')).toHaveText('폴더에서 보기›')
    await expect(card.getByTestId('work-card-file')).toHaveCount(1)
    await expect(card.getByTestId('work-card-file')).toContainText('report.md')
    // one line, as the whole list's (owner 12-12): Trina's file says nothing about who made it
    await expect(card.getByTestId('work-card-file')).not.toContainText('트리나')
    await expect(card.getByTestId('work-file-by')).toHaveCount(0)
    // who is looking is not in the card (UX review 12-11): the header's ringed faces say it; no comments yet: no 댓글
    await expect(card.getByTestId('work-card-viewers')).toHaveCount(0)
    await expect(card.getByTestId('work-card-comments')).toHaveCount(0)
    // two people have it open: both faces in the header are ringed
    await headerRings(page)
    // clear of the messages and the box
    const c = (await card.boundingBox())!
    for (const el of [page.getByTestId('assistant-message').first(), page.locator('[data-bottom-bar]')]) {
      const b = (await el.boundingBox())!
      expect(b.x + b.width).toBeLessThanOrEqual(c.x)
    }
    await audit(page, `work card 1440 ${scheme}`)
    await shot(page, `work-card-1440-${scheme}`)
    // nobody else now
    await viewing(page, chatId, [])
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    // only me: no ring in the header (my face alone says nothing there)
    await expect(page.getByTestId('chat-header-face')).toHaveCount(2)
    await expect(page.locator('[data-testid="chat-header-face"][data-here]')).toHaveCount(0)
    // fold: the header button brings it back (remembered on this device)
    await card.getByTestId('work-card-fold').click()
    await expect(card).toHaveCount(0)
    await page.reload()
    await expect(page.getByTestId('work-card-button')).toBeVisible()
    await expect(page.getByTestId('work-card')).toHaveCount(0)
    await page.getByTestId('work-card-button').click()
    await expect(page.getByTestId('work-card')).toBeVisible()
    // the folder in Files
    await page.getByTestId('work-card-open-folder').click()
    await expect(page).toHaveURL(/\/files\?path=marketing$/)
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`1440 ${scheme}: 댓글 in the card: none yet (no section), a comment arrives live (unread, orange), a line opens its comments, 모두 보기 opens the list`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    const { chatId, answerId } = await chatWithFile(page)
    await page.goto(`/c/${chatId}`)
    const card = page.getByTestId('work-card')
    const section = card.getByTestId('work-card-comments')
    // no comment yet: no section, no empty line (UX review 12-11)
    await expect(card.getByTestId('work-card-files')).toBeVisible()
    await expect(section).toHaveCount(0)
    // Bob comments: it shows without a reload (the chat.people event), unread in orange, the "@트리나" call left out
    expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '보고서 잘 봤어요', answerId } })).ok()).toBeTruthy()
    expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '@트리나@Olga 금요일까지 될까요?', mentions: ['olga'], answerId } })).ok()).toBeTruthy()
    const lines = section.getByTestId('work-card-comment')
    await expect(lines).toHaveCount(2)
    // the card holds the files, then the comments, nothing else
    expect(await card.locator('section').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toEqual(['work-card-files', 'work-card-comments'])
    await expect(section.getByTestId('work-card-comments-count')).toHaveText('2')
    await expect(lines.getByTestId('comment-preview')).toHaveText(['@Olga 금요일까지 될까요?', '보고서 잘 봤어요'])
    await expect(lines.first()).toHaveAttribute('data-unread', '')
    await expect(section.getByTestId('work-card-comments-new')).toHaveCount(0)
    await audit(page, `work card comments 1440 ${scheme}`)
    await shot(page, `work-card-comments-1440-${scheme}`)
    // a line: that answer's comments beside the chat (and read: no orange left)
    await lines.first().click()
    await expect(page.getByTestId('comments-panel')).toBeVisible()
    await expect(page.getByTestId('comments-panel').getByTestId('people-message')).toHaveCount(2)
    await page.getByTestId('comments-panel-close').click()
    await expect(section.locator('[data-testid="work-card-comment"][data-unread]')).toHaveCount(0)
    // 모두 보기: "이 채팅의 댓글"
    await expect(section.getByTestId('work-card-all-comments')).toHaveAttribute('aria-label', '댓글 모두 보기')
    await section.getByTestId('work-card-all-comments').click()
    await expect(page.getByTestId('all-comments')).toBeVisible()
    await expect(page.getByTestId('all-comments-group')).toHaveCount(1)
    await expect(page.getByTestId('all-comments-group')).toContainText('보고서 잘 봤어요')
  })
}

test('1440: a chat only I see has its folder but no "who is looking"; a file opens beside the chat', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId } = await chatWithFile(page, { own: true })
  await page.goto(`/c/${chatId}`)
  const card = page.getByTestId('work-card')
  await expect(card.getByTestId('work-card-file')).toContainText('report.md')
  await expect(card.getByTestId('work-card-viewers')).toHaveCount(0)
  await card.getByTestId('work-card-file').click()
  await expect(page.getByTestId('file-panel').or(page.getByTestId('side-panel')).first()).toBeVisible()
})

test('1440 and 1280: a chat only I see with no file has no work card and no header button (no empty card)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '안녕하세요', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  await page.goto(`/c/${chat.id}`)
  await expect(page.getByTestId('assistant-message').first()).toBeVisible()
  await expect(page.getByTestId('work-card')).toHaveCount(0)
  await expect(page.getByTestId('work-card-button')).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 860 })
  await expect(page.getByTestId('work-card-button')).toHaveCount(0)
})

test('1280: no room beside the chat: the header button opens the card as a popover', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await signIn(page)
  const { chatId } = await chatWithFile(page)
  await viewing(page, chatId, ['bob'])
  await page.goto(`/c/${chatId}`)
  await expect(page.getByTestId('assistant-message').first()).toBeVisible()
  await expect(page.getByTestId('work-card')).toHaveCount(0)
  const button = page.getByTestId('work-card-button')
  await expect(button).toBeVisible()
  await expect(button).toHaveText('작업 카드')
  await button.click()
  const pop = page.getByTestId('work-card-popover')
  await expect(pop).toBeVisible()
  await expect(pop.getByTestId('work-card-file')).toContainText('report.md')
  await expect(pop.getByTestId('work-card-viewers')).toHaveCount(0)
  await shot(page, 'work-card-1280-popover')
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  await expect(button).toBeFocused()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`390 ${scheme}: never floating; a group chat's header has the ringed faces and no work card button; a chat only I see opens it as a sheet`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    const { chatId, answerId } = await chatWithFile(page)
    await viewing(page, chatId, ['bob'])
    await page.goto(`/c/${chatId}`)
    await expect(page.getByTestId('assistant-message').first()).toBeVisible()
    await expect(page.getByTestId('work-card')).toHaveCount(0)
    // the phone's header: the two faces, ringed; no work card there, in the row or the ⋯ (plan *-chat-header-faces.md)
    await headerRings(page)
    await shot(page, `work-card-390-header-${scheme}`)
    await expect(page.getByTestId('work-card-button')).toHaveCount(0)
    // its ⋯ with no comment yet: "이 채팅의 댓글", never "(0)"
    await page.getByTestId('chat-more').click()
    await expect(page.getByTestId('chat-comments-all')).toHaveText('이 채팅의 댓글')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('chat-comments-all')).toHaveCount(0)
    // its ⋯: "이 채팅의 댓글 (N)" and "이 채팅의 파일 (N)", the files as a sheet
    expect((await page.request.post('/__test/people-say', { data: { chatId, as: 'bob', content: '확인했어요', answerId } })).ok()).toBeTruthy()
    await page.getByTestId('chat-more').click()
    await expect(page.getByTestId('chat-comments-all')).toContainText('이 채팅의 댓글 (1)')
    await expect(page.getByTestId('chat-files-all')).toContainText('이 채팅의 파일 (1)')
    await shot(page, `work-card-390-more-${scheme}`)
    await page.getByTestId('chat-files-all').click()
    const files = page.getByTestId('work-files-sheet')
    await expect(files).toBeVisible()
    await expect(files.getByTestId('chat-file-row')).toContainText('report.md')
    await expect(files.getByTestId('work-card-comments')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(files).toHaveCount(0)
    // a chat only I see keeps its header button and sheet
    const own = await chatWithFile(page, { own: true })
    await page.goto(`/c/${own.chatId}`)
    await expect(page.getByTestId('assistant-message').first()).toBeVisible()
    await page.getByTestId('work-card-button').click()
    const sheet = page.getByTestId('work-card-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByTestId('work-card-file')).toContainText('report.md')
    // its rows are big enough to tap
    expect((await sheet.getByTestId('work-card-file').boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await audit(page, `work card 390 ${scheme}`)
    await shot(page, `work-card-390-${scheme}`)
    await sheet.getByTestId('work-card-open-folder').click()
    await expect(page).toHaveURL(/\/files\?path=marketing$/)
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`390 ${scheme}: a chat only I see: its files from the header's work card button, no second "이 채팅의 파일" in its title menu`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    const own = await chatWithFile(page, { own: true })
    await page.goto(`/c/${own.chatId}`)
    await expect(page.getByTestId('assistant-message').first()).toBeVisible()
    // the header's button: its sheet is the card's section, "이 채팅의 파일 1"
    await page.getByTestId('work-card-button').click()
    const sheet = page.getByTestId('work-card-sheet')
    await expect(sheet.getByTestId('work-card-files').locator('h3')).toHaveText('이 채팅의 파일1')
    await expect(sheet.getByTestId('work-card-file')).toContainText('report.md')
    await audit(page, `own chat sheet 390 ${scheme}`)
    await shot(page, `work-card-390-own-sheet-${scheme}`)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    // the title's menu: no files entry (review of #1406: the header button is the way to them)
    await page.getByTestId('chat-menu').click()
    await expect(page.getByTestId('chat-copy-link')).toBeVisible()
    await expect(page.getByTestId('chat-files-all')).toHaveCount(0)
    await shot(page, `work-card-390-own-menu-${scheme}`)
  })
}

/** the chat's answer as if it had saved these files too (the mock saves one; the card reads the messages on screen) */
async function moreFiles(page: Page, chatId: string, answerId: string, paths: string[]) {
  await page.route(`**/api/chats/${chatId}/messages*`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    const body = (await res.json()) as { items: { id: string; files?: { saved: { path: string; action: string }[]; conflicts?: unknown[]; rejected?: unknown[] } | null }[] }
    for (const m of body.items) if (m.id === answerId) m.files = { conflicts: [], rejected: [], ...(m.files ?? {}), saved: [...(m.files?.saved ?? []), ...paths.map((path) => ({ path, action: 'create' }))] }
    await route.fulfill({ response: res, json: body })
  })
}

for (const [name, viewport] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  test(`${name}: five files: the card says 5, shows the newest 3, and 모두 보기 opens the whole list (a distinct name for each 모두 보기)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await signIn(page)
    const { chatId, answerId } = await chatWithFile(page, { own: true })
    await moreFiles(page, chatId, answerId, ['marketing/a.md', 'marketing/b.md', 'marketing/c.md', 'marketing/d.md'])
    await page.goto(`/c/${chatId}`)
    await expect(page.getByTestId('assistant-message').first()).toBeVisible()
    if (name === '390') await page.getByTestId('work-card-button').click()
    const card = page.getByTestId(name === '390' ? 'work-card-sheet' : 'work-card')
    const files = card.getByTestId('work-card-files')
    await expect(files.getByTestId('work-card-files-count')).toHaveText('5')
    await expect(files.getByTestId('work-card-file')).toHaveCount(3)
    // one link: 모두 보기 (no 폴더에서 보기 beside it), named for the files
    await expect(files.getByTestId('work-card-open-folder')).toHaveCount(0)
    const all = files.getByTestId('work-card-all-files')
    await expect(all).toHaveText('모두 보기›')
    await expect(all).toHaveAttribute('aria-label', '파일 모두 보기')
    await shot(page, `work-card-${name}-five-files`)
    await all.click()
    const list = page.getByTestId('work-files-sheet')
    await expect(list).toBeVisible()
    await expect(page.getByRole('dialog')).toContainText('이 채팅의 파일 (5)')
    await expect(list.getByTestId('chat-file-row')).toHaveCount(5)
    // the whole list: the folder's link in its title row (owner 12-12: not under the list), no 모두 보기 again
    await expect(list.getByTestId('work-card-all-files')).toHaveCount(0)
    await expect(page.getByTestId('chat-files-open-folder')).toBeVisible()
    await audit(page, `all files ${name}`)
    await shot(page, `work-card-${name}-all-files`)
    // the card's popover or sheet closed first: one dialog at a time
    await expect(page.getByTestId('work-card-sheet')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
  })
}

test('1440: 새 채팅으로 under an answer makes a chat only I see, whose top row leads back with 원래 채팅 ›', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  const { chatId, answerId } = await chatWithFile(page)
  await page.goto(`/c/${chatId}`)
  const answer = page.locator(`[data-message-id="${answerId}"]`)
  // one more item of the answer's own row, as in any chat (docs/decisions/20261211-one-chat-stream.md)
  await answer.hover()
  await answer.getByTestId('answer-new-chat').click()
  await expect(page).not.toHaveURL(new RegExp(`/c/${chatId}$`))
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
  // only mine: no group chat, nobody else looking
  await expect(page.getByTestId('who-sees').first()).toHaveAttribute('data-who', 'me')
  const back = page.getByTestId('chat-forked-back')
  await expect(back).toHaveText('원래 채팅›')
  await expect(page.getByTestId('chat-forked-from')).toHaveText('‘주간 보고’에서 이어 왔어요')
  await shot(page, 'fork-back-1440')
  await back.click()
  await expect(page).toHaveURL(new RegExp(`/c/${chatId}$`))
  await expect(page.getByTestId('chat-header-people')).toBeVisible()
})
