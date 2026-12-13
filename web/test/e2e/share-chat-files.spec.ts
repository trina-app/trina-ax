// A chat's files follow its people (docs/decisions/20261213-chat-files-follow-membership.md; before it
// 20261121-share-chat-files.md) at 1440 and 390 px wide. Olga's chat made a quote PDF and its HTML in her own folder
// (My files › 견적 › Sincere) and links them in the answer.
//   1. She shares it with Bob: the Share dialog says in one quiet line "이 채팅의 파일 2개도 함께 볼 수 있어요. 이 채팅이 고친 내 파일은 파일 전체가 보여요." (no
//      checkbox, nothing copied); Bob opens both files from the links, read only, and goes on in the chat.
//   2. Already shared: the line is there on its own, Save off with no change.
//   3. Taken out of the chat: Bob's link no longer opens the file (the panel's "can't be found").
//   4. A link that does not open for another reason: "can't be found"; a teammate's file the chat did not make: [보기 요청].
// The mock (test/mock/server.ts "Share the files from this chat too?"): POST /__test/chat-made {chatId, files, link}.
// QA screenshots with SHOTS_DIR set: light and dark.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { isPhone } from './nav'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
const DIR = 'users/olga/견적/Sincere'
const PDF = '견적서_Sincere_마케팅에이전트.pdf'
const HTML = '견적서_Sincere_마케팅에이전트.html'
const TITLE = 'Sincere 견적'

async function shots(page: Page, name: string) {
  if (!process.env.SHOTS_DIR) return
  const w = page.viewportSize()?.width ?? 0
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${w}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}
async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** Olga's chat with one answer that made the two files in her own folder and links them */
async function quoteChat(page: Page) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: 'Sincere 견적서 만들어 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  expect((await page.request.patch(`/api/chats/${chat.id}`, { headers: H, data: { title: TITLE } })).ok()).toBeTruthy()
  expect((await page.request.post('/__test/chat-made', { data: { chatId: chat.id, link: true, files: [{ path: `${DIR}/${PDF}`, content: '견적서 Sincere 6,000,000원' }, { path: `${DIR}/${HTML}`, content: '<h1>견적서 Sincere</h1><p>6,000,000원</p>' }] } })).ok()).toBeTruthy()
  return chat.id
}
/** shared with Bob by the API, without the files (the preview's key with the save) */
async function shareWithoutFiles(page: Page, chatId: string) {
  const subjects = [{ subjectType: 'user', subjectId: 'bob' }]
  const p = (await (await page.request.post(`/api/chats/${chatId}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey: string }
  expect((await page.request.put(`/api/chats/${chatId}/audience`, { headers: H, data: { subjects, confirmKey: p.previewKey } })).ok()).toBeTruthy()
}
async function openChat(page: Page, chatId: string) {
  await page.goto(`/c/${chatId}`)
  await expect(page.getByTestId('assistant-message').first()).toHaveAttribute('data-status', 'done')
}
async function openShare(page: Page, chatId: string) {
  await openChat(page, chatId)
  // (a phone's group chat has no Share icon: its faces open the same dialog, plan *-chat-header-faces.md)
  await (isPhone(page) ? page.getByTestId('chat-share').or(page.getByTestId('chat-header-open')) : page.getByTestId('chat-share')).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('chat-share-dialog')).toBeVisible()
  return dialog
}
const fileLink = (page: Page, name: string) => page.getByTestId('assistant-message').getByTestId('team-file-chip').filter({ hasText: name })
const panel = (page: Page) => page.getByTestId('file-panel')
/** a file that does not open for me: the header keeps the name and Close only (no "Show in Files", download, Ask
 * Trina, add to chat, share or ⋯), and the title says nothing about where the file is */
async function blockedHeader(page: Page) {
  const header = panel(page).locator('header')
  await expect(header.getByRole('button')).toHaveCount(1)
  await expect(header.getByRole('button', { name: '닫기' })).toBeVisible()
  for (const name of ['드라이브에서 열기', '다운로드', '크게 보기']) await expect(header.getByRole('button', { name })).toHaveCount(0)
  for (const id of ['file-ask-ai', 'file-ask-trina', 'file-add-to-chat', 'file-panel-more', 'panel-expand']) await expect(header.getByTestId(id)).toHaveCount(0)
  const title = panel(page).getByTestId('file-panel-title')
  await expect(title).toHaveAttribute('title', PDF)
  await expect(title).not.toHaveAttribute('draggable', 'true')
  await expect(header).not.toContainText('Sincere/')
}

for (const vp of [{ name: '1440', use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }, { name: '390', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } }]) {
  test.describe(`sharing a chat's files at ${vp.name}`, () => {
    test.use(vp.use)
    async function as(browser: Browser, who: { username: string; password: string }) {
      const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', ...vp.use })
      const page = await ctx.newPage()
      await signIn(page, who)
      return page
    }

    test('Olga shares: one quiet line about the files, and Bob opens both from the links, read only, and goes on', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const chatId = await quoteChat(page)
      const dialog = await openShare(page, chatId)
      await expect(dialog.getByTestId('chat-share-files-line')).toHaveCount(0)
      await page.getByTestId('chat-share-picker-search').fill('Bob')
      await page.getByTestId('participant-add-user-bob').click()
      await expect(dialog.getByTestId('chat-share-files-line')).toHaveText('이 채팅의 파일 2개도 함께 볼 수 있어요. 이 채팅이 고친 내 파일은 파일 전체가 보여요.')
      // no copy step: nothing to tick, one Share button
      for (const id of ['chat-share-files-step', 'chat-share-files-check', 'chat-share-without-files', 'chat-share-with-files']) await expect(dialog.getByTestId(id)).toHaveCount(0)
      await expect(dialog.getByTestId('chat-share-save')).toHaveText('공유')
      await audit(page, 'share dialog')
      await shots(page, 'share-files-line')
      await dialog.getByTestId('chat-share-save').click()
      await expect(page.getByTestId('toast').filter({ hasText: '1명과 공유했어요' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      // her own link is still her file (nothing was copied)
      await expect(fileLink(page, PDF)).not.toHaveAttribute('data-copy', '')
      const bob = await as(browser, BOB)
      await openChat(bob, chatId)
      for (const name of [PDF, HTML]) {
        await fileLink(bob, name).click()
        await expect(panel(bob).getByTestId('file-panel-title')).toContainText(name)
        await expect(panel(bob).getByTestId('chat-file-ask')).toHaveCount(0)
        await expect(panel(bob).getByTestId('file-moved-no')).toHaveCount(0)
        // read only: no pencil for him
        await expect(panel(bob).getByTestId('file-edit')).toHaveCount(0)
        if (name === PDF) await shots(bob, 'member-opens-file')
        if (isPhone(bob)) { await bob.goBack(); await expect(panel(bob)).toHaveCount(0) }
      }
      // and he goes on in the chat with the AI
      await bob.getByTestId('composer-input').fill('견적 금액을 5,500,000원으로 고쳐 줘')
      await bob.getByTestId('send').click()
      await expect(bob.getByTestId('assistant-message')).toHaveCount(2)
      await expect(bob.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      await bob.context().close()
    })

    test('already shared: the line on its own, Save off with no change', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const chatId = await quoteChat(page)
      await shareWithoutFiles(page, chatId)
      const dialog = await openShare(page, chatId)
      await expect(dialog.getByTestId('chat-share-files-line')).toHaveText('이 채팅의 파일 2개도 함께 볼 수 있어요. 이 채팅이 고친 내 파일은 파일 전체가 보여요.')
      await expect(dialog.getByTestId('chat-share-files-step')).toHaveCount(0)
      await expect(dialog.getByTestId('chat-share-save')).toBeDisabled()
      await audit(page, 'already-shared dialog')
    })

    test('Bob taken out of the chat: his link no longer opens the file', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const chatId = await quoteChat(page)
      await shareWithoutFiles(page, chatId)
      const bob = await as(browser, BOB)
      await openChat(bob, chatId)
      await fileLink(bob, PDF).click()
      await expect(panel(bob).getByTestId('file-panel-title')).toContainText(PDF)
      await expect(panel(bob).getByTestId('file-moved-no')).toHaveCount(0)
      // the file itself, through the chat and without it
      const url = `/api/files/download?path=${encodeURIComponent(`${DIR}/${PDF}`)}&disposition=attachment&preview=true`
      expect((await bob.request.get(`${url}&chat=${chatId}`)).status()).toBe(200)
      expect((await bob.request.get(url)).status()).toBe(404)
      expect((await page.request.put(`/api/chats/${chatId}/audience`, { headers: H, data: { subjects: [] } })).ok()).toBeTruthy()
      expect((await bob.request.get(`${url}&chat=${chatId}`)).status()).toBe(404)
      await bob.context().close()
    })

    test('a link that does not open for any other reason: "can\'t be found", and the same bare header', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const chatId = await quoteChat(page)
      await shareWithoutFiles(page, chatId)
      const bob = await as(browser, BOB)
      // the file does not open for him (gone, not the chat's, someone else's folder), and the server's one answer for it
      await bob.route('**/api/files/download?**', (r) => r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'not found' } } }))
      await bob.route('**/api/chats/*/file-access?*', (r) => r.fulfill({ json: { status: 'no' } }))
      await openChat(bob, chatId)
      await fileLink(bob, PDF).click()
      // a 'no' asks where it went first (#334, components/FileMoved.tsx), then the usual line
      await expect(panel(bob).getByTestId('file-moved-no')).toBeVisible()
      // and who can share it: the line alone was a dead end (QA after #651)
      await expect(panel(bob).getByTestId('file-moved-who')).toHaveText('파일 주인이나 관리자가 공유해 줄 수 있어요.')
      await blockedHeader(bob)
      await shots(bob, 'cant-open-panel')
      await bob.context().close()
    })

    test('a teammate\'s file linked here that the chat did not make: [보기 요청], an ordinary file request (QA after #651)', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const chatId = await quoteChat(page)
      await shareWithoutFiles(page, chatId)
      const bob = await as(browser, BOB)
      // a team file linked in a message he sees, by someone who can read it, that the chat did not make
      await bob.route('**/api/files/download?**', (r) => r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'not found' } } }))
      const asked: unknown[] = []
      await bob.route('**/api/chats/*/file-access**', (r) => {
        if (r.request().method() === 'POST') { asked.push(r.request().postDataJSON()); return r.fulfill({ json: { status: 'sent', askedAt: new Date().toISOString() } }) }
        return r.fulfill({ json: { status: 'view', by: '김지수' } })
      })
      await openChat(bob, chatId)
      await fileLink(bob, PDF).click()
      const ask = panel(bob).getByTestId('chat-file-view')
      await expect(ask).toContainText('이 파일을 볼 권한이 없어요.')
      await expect(ask).toContainText('김지수님에게 보기 요청을 보낼 수 있어요.')
      await ask.getByTestId('chat-file-view-send').click()
      await expect(panel(bob).getByTestId('chat-file-view-sent')).toHaveText('요청을 보냈어요. 답은 알림에서 볼 수 있어요.')
      expect(asked).toHaveLength(1)
      await shots(bob, 'view-ask-panel')
      await bob.context().close()
    })
  })
}
