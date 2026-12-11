// "Share" for a chat outside projects (docs/DECISIONS.md "Chats shared with people and groups", QA TC-1405): the
// Drive-model Share dialog (components/chat/ChatShareDialog.tsx) at 1440 and 390 px wide. Every exit: Save is off with
// no change; a pick says "new"; ✕ on a saved row strikes it out with Undo; ✕/Esc with unsaved changes asks "Discard
// changes?" (Keep editing keeps the picks, Discard leaves); a failed save keeps the picks with the error above the
// button; one press (docs/decisions/20261210-answer-share-just-sends.md, the owner 2026-12-10): no check is asked and
// nothing warns, Share saves at once, its toast has Undo (the people as before) and Copy link. The person it is shared with finds it in their list and in Activity ("Olga shared a chat with you" with its
// title), continues it, hides it from their list (opening it brings it back), and sees "This chat is no longer shared
// with you" with Go to Home when taken out while it is open. A personal project's chat explains and offers Move, after
// which the dialog opens again; the admin's delete-account dialog counts the person's shared chats. axe on each dialog.
// The mock (test/mock/server.ts "chats shared with people and groups"): POST /__test/chat-share {confirm, fail,
// filesNotCopied}.
import fs from 'node:fs'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { activityRows, chatList, isPhone } from './nav'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
const SORA_PASSWORD = 'sora-Password-1'

/** QA screenshots (SHOTS_DIR set by hand): light, then dark */
async function shots(page: Page, name: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** Sora (a member) joins; a chat of Olga's outside projects with one answer, named */
async function world(page: Page, title = 'Q3 budget questions') {
  expect((await page.request.post('/api/admin/users', { headers: H, data: { id: 'sora', username: 'sora', name: '김소라', role: 'member', groupIds: [], temporaryPassword: SORA_PASSWORD } })).ok()).toBeTruthy()
  return chatOf(page, title)
}
async function chatOf(page: Page, title: string, projectId?: string) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: projectId ? { projectId } : {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '예산 요약해 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  expect((await page.request.patch(`/api/chats/${chat.id}`, { headers: H, data: { title } })).ok()).toBeTruthy()
  const answer = ((await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }).items.find((m) => m.role === 'assistant')!
  return { chatId: chat.id, answerId: answer.id }
}
/** who sees it, saved by the API (the creator's page): the preview first, its key with the save (QA TC-3092: a save
 * that brings anyone in carries the key of the check) */
async function saveAudience(page: Page, chatId: string, subjects: { subjectType: 'user' | 'group'; subjectId: string }[]) {
  const p = (await (await page.request.post(`/api/chats/${chatId}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey?: string }
  return page.request.put(`/api/chats/${chatId}/audience`, { headers: H, data: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })
}

for (const vp of [{ name: '1440', use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }, { name: '390', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } }]) {
  test.describe(`sharing a chat with people at ${vp.name}`, () => {
    test.use(vp.use)

    async function as(browser: Browser, who: { username: string; password: string }) {
      const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', ...vp.use })
      const page = await ctx.newPage()
      await signIn(page, who)
      return page
    }
    async function openShare(page: Page, chatId: string) {
      await page.goto(`/c/${chatId}`)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      // (a phone's group chat has no Share icon: its faces open the same dialog)
      const opener = isPhone(page) ? page.getByTestId('chat-share').or(page.getByTestId('chat-header-open')) : page.getByTestId('chat-share')
      await expect(opener).toBeVisible()
      if (await page.getByTestId('chat-share').count()) await expect(page.getByTestId('chat-share')).toHaveAccessibleName('공유')
      await opener.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('chat-share-dialog')).toBeVisible()
      await expect(dialog.getByTestId('chat-share-picker')).toBeVisible()
      return dialog
    }
    async function pick(page: Page, name: string, id: string, type: 'user' | 'group' = 'user') {
      await page.getByTestId('chat-share-picker-search').fill(name)
      await page.getByTestId(`participant-add-${type}-${id}`).click()
      await expect(page.getByTestId(`participant-${type}-${id}`)).toHaveAttribute('data-state', 'new')
    }

    test('share: empty, a pick, Discard asked (Keep editing keeps it), Save; Bob finds it in his list and Activity and continues it', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const w = await world(page)
      const dialog = await openShare(page, w.chatId)
      // empty: me, who started it, without ✕; nothing to save
      await expect(dialog.getByTestId('participant-user-olga')).toHaveAttribute('data-state', 'fixed')
      await expect(dialog.getByTestId('participant-tags-user-olga')).toContainText('이 채팅을 시작함')
      await expect(dialog.getByTestId('participant-remove-user-olga')).toHaveCount(0)
      await expect(dialog.getByTestId('chat-share-save')).toBeDisabled()
      await expect(dialog.getByTestId('chat-share-save')).toHaveText('공유')
      await expect(dialog.getByTestId('chat-share-note')).toHaveText('추가한 사람은 처음부터 채팅 전체를 보고 AI에게 물어볼 수 있어요.')
      await audit(page, 'share dialog, empty')
      await pick(page, 'Bob', 'bob')
      // a group adds the line that whoever joins it later sees the chat too
      await pick(page, '재무팀', (await (await page.request.get('/api/me')).json() as { groups: { id: string }[] }).groups[0]!.id, 'group')
      await expect(dialog.getByTestId('chat-share-grey')).toHaveText('부서를 추가하면 나중에 그 부서에 들어오는 사람도 이 채팅을 보게 돼요.')
      await audit(page, 'share dialog, with picks')
      const groupId = (await (await page.request.get('/api/me')).json() as { groups: { id: string }[] }).groups[0]!.id
      await dialog.getByTestId(`participant-remove-group-${groupId}`).click()
      await expect(dialog.getByTestId('chat-share-grey')).toHaveCount(0)
      await expect(dialog.getByTestId('chat-share-save')).toBeEnabled()
      // ✕ with a pick not saved: asked first; Keep editing keeps it
      await page.keyboard.press('Escape')
      const ask = page.getByRole('dialog', { name: '변경 사항을 버릴까요?' })
      await expect(ask).toBeVisible()
      await expect(ask.getByTestId('dialog-cancel')).toHaveText('계속 편집')
      await expect(ask.getByTestId('dialog-confirm')).toHaveText('버리기')
      await audit(page, 'discard ask')
      await ask.getByTestId('dialog-cancel').click()
      await expect(page.getByTestId('participant-user-bob')).toHaveAttribute('data-state', 'new')
      await page.getByTestId('chat-share-save').click()
      await expect(page.getByTestId('toast').filter({ hasText: '1명과 공유했어요' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      // a group chat's header: the faces of who sees it, no people icon or count (plan *-chat-header-faces.md); a phone
      // has no Share icon either (who sees it, in its ⋯ and on the faces, is the Share dialog)
      await expect(page.getByTestId('chat-header-people')).toBeVisible()
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await expect(page.getByTestId('chat-who-sees')).toHaveCount(0)
      if (isPhone(page)) {
        await expect(page.getByTestId('chat-share')).toHaveCount(0)
        await expect(page.getByTestId('chat-more')).toBeVisible()
      } else await expect(page.getByTestId('chat-share')).toBeVisible()
      // a group chat: no who-sees line under the box (docs/decisions/20261210-group-chat-no-who-sees-line.md); the
      // header's faces open the dialog again
      await expect(page.getByTestId('who-sees')).toHaveCount(0)
      if (isPhone(page)) await expect(page.getByTestId('composer-phone-footer')).toHaveCount(0)
      else await expect(page.getByTestId('composer-footer')).toHaveText('AI는 실수할 수 있어요. 중요한 내용은 확인해 주세요.')
      await page.getByTestId('chat-header-open').click()
      await expect(page.getByTestId('participant-user-bob')).toHaveAttribute('data-state', 'member')
      await expect(page.getByTestId('chat-share-save')).toHaveText('저장')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // Bob: in his list, and in Activity with who shared it and its title, which opens it
      const bob = await as(browser, BOB)
      await bob.goto('/')
      const list = await chatList(bob)
      await expect(list.locator(`a[href="/c/${w.chatId}"]`).first()).toBeVisible()
      if (isPhone(bob)) {
        await bob.goto('/activity')
        const notice = bob.getByTestId('notification-item').filter({ hasText: 'Olga님이 채팅을 공유했어요.' })
        await expect(notice).toContainText('Q3 budget questions')
        await notice.getByRole('link').first().click()
      } else {
        const row = (await activityRows(bob)).filter({ hasText: 'Olga님이 채팅을 공유했어요.' })
        await expect(row).toContainText('Q3 budget questions')
        await row.click()
      }
      await expect(bob).toHaveURL(new RegExp(`/c/${w.chatId}`))
      // no Share for him; he may hide it, and continue it
      await expect(bob.getByTestId('chat-share')).toHaveCount(0)
      // no who-sees line under his box either: the header's faces open who sees it, with his 나가기
      await expect(bob.getByTestId('who-sees')).toHaveCount(0)
      await bob.getByTestId('chat-header-open').click()
      await expect(bob.getByTestId('chat-share-leave')).toBeVisible()
      // one way out: the ✕ (and Esc), no 닫기 button beside it; the title whole, on up to two lines, never cut to "…"
      const sheet = bob.getByRole('dialog')
      await expect(bob.getByTestId('chat-share-close')).toHaveCount(0)
      await expect(sheet.getByRole('button', { name: '닫기' })).toHaveCount(1)
      const title = bob.getByTestId('chat-share-title')
      await expect(title).not.toHaveClass(/\btruncate\b/)
      expect(await title.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1)).toBe(true)
      await sheet.getByRole('button', { name: '닫기' }).click()
      await expect(bob.getByRole('dialog')).toHaveCount(0)
      await bob.getByTestId(isPhone(bob) ? 'chat-more' : 'chat-menu').click()
      await expect(bob.getByTestId('chat-hide')).toBeVisible()
      await expect(bob.getByTestId('chat-continue-privately')).toBeVisible()
      await bob.keyboard.press('Escape')
      await bob.getByTestId('composer-input').fill('@트리나 Bob 질문이에요')
      await bob.getByTestId('send').click()
      await expect(bob.getByTestId('assistant-message')).toHaveCount(2)
      await expect(bob.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      // one stream in every chat (docs/decisions/20261211-one-chat-stream.md): his question and Olga's are the same
      // right-hand bubble, hers with her name above it, his with none; no rooms' runs in the stream
      const qs = bob.getByTestId('user-message')
      await expect(qs).toHaveCount(2)
      await expect(bob.getByTestId('room-run')).toHaveCount(0)
      await expect(qs.first().getByTestId('message-author')).toHaveText('Olga')
      await expect(qs.last().getByTestId('message-author')).toHaveCount(0)
      for (const q of [qs.first(), qs.last()]) {
        await expect(q).toHaveClass(/\bitems-end\b/)
        await expect(q.getByTestId('user-text')).toHaveClass(/\bbg-bubble\b/)
      }
      await bob.context().close()
    })

    test('remove, Undo, Discard; a failed save keeps the picks; removing everyone makes it mine again', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const w = await world(page)
      expect((await saveAudience(page, w.chatId, [{ subjectType: 'user', subjectId: 'bob' }, { subjectType: 'user', subjectId: 'sora' }])).ok()).toBeTruthy()
      const dialog = await openShare(page, w.chatId)
      await expect(dialog.getByTestId('chat-share-save')).toBeDisabled()
      // ✕ on a saved row: its tooltip says what was seen stays seen (a computer); struck out with Undo; Undo puts it back
      if (!isPhone(page)) {
        await dialog.getByTestId('participant-remove-user-bob').hover()
        await expect(page.getByRole('tooltip')).toHaveText('Bob 빼기 · 이미 본 내용은 되돌릴 수 없어요.')
      }
      await dialog.getByTestId('participant-remove-user-bob').click()
      await expect(dialog.getByTestId('participant-user-bob')).toHaveAttribute('data-state', 'removed')
      await expect(dialog.getByTestId('chat-share-save')).toBeEnabled()
      await audit(page, 'share dialog, a row struck out')
      await dialog.getByTestId('participant-undo-user-bob').click()
      await expect(dialog.getByTestId('participant-user-bob')).toHaveAttribute('data-state', 'member')
      await expect(dialog.getByTestId('chat-share-save')).toBeDisabled()
      // a change, then ✕: Discard leaves it as it was
      await dialog.getByTestId('participant-remove-user-sora').click()
      if (isPhone(page)) {
        // a phone's Back asks too; Keep editing keeps the sheet, and Back asks again
        await page.goBack()
        await page.getByRole('dialog', { name: '변경 사항을 버릴까요?' }).getByTestId('dialog-cancel').click()
        await expect(page.getByTestId('participant-user-sora')).toHaveAttribute('data-state', 'removed')
        await page.goBack()
        await expect(page.getByRole('dialog', { name: '변경 사항을 버릴까요?' })).toBeVisible()
        await page.getByRole('dialog', { name: '변경 사항을 버릴까요?' }).getByTestId('dialog-cancel').click()
        await expect(page.getByTestId('participant-user-sora')).toHaveAttribute('data-state', 'removed')
        await expect(page).toHaveURL(new RegExp(`/c/${w.chatId}$`))
      }
      await page.getByRole('dialog').getByRole('button', { name: '닫기' }).first().click()
      await page.getByRole('dialog', { name: '변경 사항을 버릴까요?' }).getByTestId('dialog-confirm').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      const again = await openShare(page, w.chatId)
      await expect(again.getByTestId('participant-user-sora')).toHaveAttribute('data-state', 'member')
      // a failed save: the error above the button, the picks kept; again, it saves
      await page.request.post('/__test/chat-share', { headers: H, data: { fail: 1 } })
      await again.getByTestId('participant-remove-user-sora').click()
      await again.getByTestId('chat-share-save').click()
      await expect(again.getByTestId('chat-share-error')).toHaveText('저장하지 못했어요. 바꾼 내용은 그대로 있어요. 다시 시도해 주세요.')
      await expect(again.getByTestId('participant-user-sora')).toHaveAttribute('data-state', 'removed')
      await audit(page, 'share dialog, save failed')
      await again.getByTestId('chat-share-save').click()
      await expect(page.getByTestId('toast').filter({ hasText: '저장했어요' })).toBeVisible()
      // everyone out: said before the save; then the chat is mine alone again
      const last = await openShare(page, w.chatId)
      await last.getByTestId('participant-remove-user-bob').click()
      await expect(last.getByTestId('chat-share-only-you')).toBeVisible()
      await last.getByTestId('chat-share-save').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
    })

    test('one press (the owner, 2026-12-10): no pending line or warning, even with something at stake; Share once; Undo takes Bob out again', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const w = await world(page)
      // what the old check would have warned about: nothing of it shows now
      await page.request.post('/__test/chat-share', { headers: H, data: { confirm: { memoryAnswers: 2, fileAnswers: 1, places: [{ kind: 'mine' }], earlierFiles: 2 }, filesNotCopied: 1 } })
      const dialog = await openShare(page, w.chatId)
      await pick(page, 'Bob', 'bob')
      await expect(dialog.getByTestId('chat-share-save')).toHaveText('공유')
      await expect(dialog.getByTestId('chat-share-save')).toBeEnabled()
      for (const id of ['chat-share-warning', 'chat-share-grey', 'chat-share-changed']) await expect(dialog.getByTestId(id)).toHaveCount(0)
      await expect(dialog.getByText('아직 이 채팅을 확인하지 못했어요', { exact: false })).toHaveCount(0)
      await audit(page, 'share dialog, a pick, no check')
      if (process.env.SHOTS_DIR) await shots(page, `just-share-${vp.name}`)
      await dialog.getByTestId('chat-share-save').click()
      const toast = page.getByTestId('toast').filter({ hasText: '1명과 공유했어요' })
      await expect(toast).toBeVisible()
      // what could not go with it, after the save
      await expect(page.getByTestId('toast').filter({ hasText: '전에 첨부한 파일 1개는 공유하지 못했어요' })).toBeVisible()
      await expect(toast.getByTestId('toast-link-2')).toHaveText('링크 복사')
      const b = await as(browser, BOB)
      await expect.poll(async () => (await b.request.get(`/api/chats/${w.chatId}`)).status()).toBe(200)
      // Undo: who saw it before (only me): Bob loses it again
      await toast.getByTestId('toast-link').click()
      await expect(page.getByTestId('toast').filter({ hasText: '되돌렸어요' })).toBeVisible()
      await expect.poll(async () => (await b.request.get(`/api/chats/${w.chatId}`)).status()).toBe(404)
      await b.context().close()
    })
    test('nothing at stake: no box, one press; add two and take one out: still one press', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const w = await world(page)
      const dialog = await openShare(page, w.chatId)
      await pick(page, 'Bob', 'bob')
      await pick(page, '김소라', 'sora')
      await dialog.getByTestId('participant-remove-user-sora').click()
      await expect(dialog.getByTestId('chat-share-save')).toBeEnabled()
      await expect(dialog.getByTestId('chat-share-warning')).toHaveCount(0)
      await expect(dialog.getByTestId('chat-share-note')).toBeVisible()
      if (process.env.SHOTS_DIR) await shots(page, `3092-${vp.name}-nothing`)
      await dialog.getByTestId('chat-share-save').click()
      await expect(page.getByTestId('toast').filter({ hasText: '1명과 공유했어요' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    })

    test('Bob hides it from his list (opening it brings it back); taken out while it is open, he is told and goes Home', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const w = await world(page)
      expect((await saveAudience(page, w.chatId, [{ subjectType: 'user', subjectId: 'bob' }])).ok()).toBeTruthy()
      const bob = await as(browser, BOB)
      await bob.goto('/')
      let list = await chatList(bob)
      const link = list.locator(`a[href="/c/${w.chatId}"]`).first()
      await expect(link).toBeVisible()
      if (isPhone(bob)) {
        // a phone: the title menu's item (leaves for Home)
        await bob.goto(`/c/${w.chatId}`)
        await bob.getByTestId('chat-more').click()
        await bob.getByTestId('chat-hide').click()
      } else {
        const row = list.locator('li', { has: bob.locator(`a[href="/c/${w.chatId}"]`) }).first()
        await row.hover()
        await row.getByRole('button', { name: '채팅 메뉴', exact: true }).click()
        await expect(bob.getByTestId('chat-row-hide')).toHaveText('내 목록에서 숨기기')
        await bob.getByTestId('chat-row-hide').click()
      }
      await expect(bob.getByTestId('toast').filter({ hasText: '내 목록에서 숨겼어요' })).toBeVisible()
      if (isPhone(bob)) await expect(bob.getByTestId('menu-open')).toBeVisible()
      list = await chatList(bob)
      await expect(list.locator(`a[href="/c/${w.chatId}"]`)).toHaveCount(0)
      // opened again (a link): back in the list
      await bob.goto(`/c/${w.chatId}`)
      await expect(bob.getByTestId('assistant-message').first()).toBeVisible()
      await expect.poll(async () => ((await (await bob.request.get('/api/chats')).json()) as { items: { id: string }[] }).items.some((c) => c.id === w.chatId)).toBe(true)
      // he is typing when Olga takes him out while it is open: "no longer shared with you", what he typed kept with Copy
      // (QA TC-2032), and the way Home
      await bob.getByTestId('composer-input').fill('반쯤 쓴 질문: 3분기 예산에서')
      expect((await saveAudience(page, w.chatId, [{ subjectType: 'user', subjectId: 'sora' }])).ok()).toBeTruthy()
      await expect(bob.getByTestId('chat-not-found')).toHaveAttribute('data-gone', 'shared')
      await expect(bob.getByTestId('chat-not-found')).toContainText('이 채팅은 더 이상 나와 공유되어 있지 않아요.')
      await expect(bob.getByTestId('chat-gone-draft-text')).toHaveText('반쯤 쓴 질문: 3분기 예산에서')
      await expect(bob.getByTestId('chat-gone-draft').getByRole('button', { name: '복사' })).toBeVisible()
      await audit(bob, 'lost access')
      if (process.env.SHOTS_DIR) await shots(bob, `2032-lost-open-${vp.name}`)
      // the link opened cold later says the same (QA TC-2009), not the general "can't be opened" page
      await bob.goto('/')
      await bob.goto(`/c/${w.chatId}`)
      await expect(bob.getByTestId('chat-not-found')).toHaveAttribute('data-gone', 'shared')
      await expect(bob.getByTestId('chat-not-found')).toContainText('이 채팅은 더 이상 나와 공유되어 있지 않아요.')
      await expect(bob.getByTestId('chat-not-found-why')).toHaveCount(0)
      await expect(bob.getByTestId('chat-gone-draft-text')).toHaveText('반쯤 쓴 질문: 3분기 예산에서')
      if (process.env.SHOTS_DIR) await shots(bob, `2009-lost-cold-${vp.name}`)
      await bob.getByTestId('chat-gone-home').click()
      await expect(bob).toHaveURL(/\/$/)
      await bob.context().close()
      // a chat Bob was never in: not "no longer shared", but Ask for access (Olga could share it with him: efcb894aa,
      // docs/decisions/20261116-chat-project-ask-access.md), with nothing of the chat
      const other = await chatOf(page, 'Never shared')
      const bob2 = await as(browser, BOB)
      await bob2.goto(`/c/${other.chatId}`)
      await expect(bob2.getByTestId('link-access-ask')).toHaveAttribute('data-kind', 'chat')
      await expect(bob2.getByTestId('link-access-ask')).not.toContainText('Never shared')
      await expect(bob2.getByTestId('chat-not-found')).toHaveCount(0)
      if (process.env.SHOTS_DIR) await shots(bob2, `2034-never-shared-ask-${vp.name}`)
      await bob2.context().close()
    })

    test('a personal project: why not, Move out, the dialog again; the row menu offers Share', async ({ page }) => {
      await reset(page)
      await signIn(page)
      await world(page)
      const r = await page.request.post('/api/projects', { headers: H, data: { name: '내 메모', scope: 'personal', participants: [], instructions: '' } })
      expect(r.status()).toBe(201)
      const projectId = ((await r.json()) as { id: string }).id
      const c = await chatOf(page, 'Personal notes', projectId)
      await page.goto(`/c/${c.chatId}`)
      await page.getByTestId('chat-share').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('chat-share-personal')).toContainText('개인 프로젝트의 채팅은 나만 봐요')
      await audit(page, 'share dialog, personal project')
      await dialog.getByTestId('chat-share-move').click()
      const move = page.getByRole('dialog')
      await move.getByText('프로젝트 없음', { exact: true }).click()
      await move.getByTestId('chat-project-save').click()
      await expect(page.getByRole('dialog').getByTestId('chat-share-dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      if (!isPhone(page)) {
        const list = await chatList(page)
        const row = list.locator('li', { has: page.locator(`a[href="/c/${c.chatId}"]`) }).first()
        await row.hover()
        await row.getByRole('button', { name: '채팅 메뉴', exact: true }).click()
        await expect(page.getByTestId('chat-row-share')).toHaveText('공유')
        await page.getByTestId('chat-row-share').click()
        await expect(page.getByRole('dialog').getByTestId('chat-share-dialog')).toBeVisible()
      }
    })

    test('the admin deleting an account is told how many of their shared chats go with it', async ({ page, browser }) => {
      // (the members table is the computer's; the dialog is the same on a phone)
      test.skip(vp.name === '390')
      await reset(page)
      await signIn(page)
      await world(page)
      // Bob shares a chat with Olga, who writes in it
      const bob = await as(browser, BOB)
      const s = await chatOf(bob, 'Bob plan')
      expect((await saveAudience(bob, s.chatId, [{ subjectType: 'user', subjectId: 'olga' }])).ok()).toBeTruthy()
      expect((await page.request.post(`/api/chats/${s.chatId}/messages`, { headers: H, data: { content: 'Olga 질문', clientMessageId: uuidv7() } })).status()).toBe(202)
      await bob.context().close()
      await page.goto('/admin/members')
      await page.getByTestId('members-table').getByRole('row').filter({ hasText: 'Bob' }).getByTestId('member-more').click()
      await page.getByTestId('delete-member-bob').click()
      await expect(page.getByTestId('member-delete-shared-chats')).toContainText('1개')
      await audit(page, 'delete account dialog')
    })

    // QA 11-15 (TC-2264, TC-2271): someone taken out by name who is in a picked group keeps it through the group, the
    // dialog and the save say so; after Discard the focus is back on the menu button that opened it
    test('taken out by name, kept through a group; Discard gives the focus back to Share', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const w = await world(page)
      const groupId = (await (await page.request.get('/api/me')).json() as { groups: { id: string }[] }).groups[0]!.id
      expect((await page.request.patch(`/api/admin/groups/${groupId}`, { headers: H, data: { memberIds: ['olga', 'bob'] } })).ok()).toBeTruthy()
      expect((await saveAudience(page, w.chatId, [{ subjectType: 'user', subjectId: 'bob' }, { subjectType: 'group', subjectId: groupId }])).ok()).toBeTruthy()
      const dialog = await openShare(page, w.chatId)
      await expect(dialog.getByTestId('participant-user-bob')).toBeVisible()
      await dialog.getByTestId('participant-remove-user-bob').click()
      await expect(dialog.getByTestId('chat-share-keeps-through')).toHaveText('Bob 님은 재무팀에 있어서 계속 볼 수 있어요.')
      await expect(dialog.getByTestId('chat-share-live')).toContainText('Bob 님은 재무팀에 있어서 계속 볼 수 있어요.')
      await audit(page, 'share dialog, kept through a group')
      if (process.env.SHOTS_DIR) await shots(page, `2264-keeps-through-${vp.name}`)
      await dialog.getByTestId('chat-share-save').click()
      await expect(page.getByTestId('toast').filter({ hasText: 'Bob 님은 재무팀에 있어서 계속 볼 수 있어요.' })).toBeVisible()
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/2264-saved-toast-${vp.name}.png` })
      // Bob still sees it
      expect(((await (await page.request.get(`/api/chats/${w.chatId}/audience`)).json()) as { count?: number }).count).toBe(2)
      // a pick, then Discard: the focus goes back to the header's Share (a phone: the faces), which opened it, not the page
      await openShare(page, w.chatId)
      await pick(page, '김소라', 'sora')
      await page.getByTestId('chat-share-cancel').click()
      await page.getByRole('dialog', { name: '변경 사항을 버릴까요?' }).getByTestId('dialog-confirm').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByTestId(isPhone(page) ? 'chat-header-open' : 'chat-share')).toBeFocused()
    })

    // QA 11-15 (TC-2023): a photo with its place, attached in a chat shared with people: the server keeps it without its
    // Exif (smaller) and says how many bytes arrived; the box no longer calls it "did not arrive whole"
    test('a photo with its place attaches in a chat shared with people', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const w = await world(page)
      expect((await saveAudience(page, w.chatId, [{ subjectType: 'user', subjectId: 'bob' }])).ok()).toBeTruthy()
      await page.goto(`/c/${w.chatId}`)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      const photo = fs.readFileSync(path.resolve(import.meta.dirname, '../../../tests/fixtures/exif/portrait-o1.jpg'))
      await page.getByTestId('file-input').setInputFiles({ name: 'site.jpg', mimeType: 'image/jpeg', buffer: photo })
      await expect(page.getByTestId('attachment-chip')).toHaveAttribute('data-status', 'done')
      await expect(page.getByText('파일이 다 도착하지 않았어요', { exact: false })).toHaveCount(0)
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/2023-gps-attached-${vp.name}.png` })
    })

    // QA 11-15 (TC-2263): the person who shared it has their account turned off: the line under the box says who shared
    // it with me, not "Only you can see this chat."
    test('the sharer\'s account turned off: the line under the box says who shared it', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      await world(page)
      const bob = await as(browser, BOB)
      const s = await chatOf(bob, 'Bob plan')
      expect((await saveAudience(bob, s.chatId, [{ subjectType: 'user', subjectId: 'olga' }])).ok()).toBeTruthy()
      await bob.context().close()
      expect((await page.request.patch('/api/admin/users/bob', { headers: H, data: { status: 'disabled' } })).ok()).toBeTruthy()
      await page.goto(`/c/${s.chatId}`)
      // (the box's own footer: a phone has its own line under the box, as the share test above reads it)
      await expect(page.getByTestId(isPhone(page) ? 'composer-phone-footer' : 'composer-footer').getByTestId('who-sees')).toHaveText('Bob님이 나와 공유한 채팅이에요. 지금은 다른 사람은 볼 수 없어요.')
      if (process.env.SHOTS_DIR) await shots(page, `2263-footer-${vp.name}`)
    })
  })
}

// QA 11-15 (TC-2270) and TC-3092: the Share dialog at 390 in every language: the warning in place and the buttons'
// words inside them, Cancel beside Share
test.describe('the Share dialog\'s buttons at 390 in every language', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  for (const locale of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
    test(locale, async ({ page }) => {
      await reset(page, { teamLocale: locale, usersFollowTeam: true })
      await signIn(page)
      const w = await chatOf(page, 'Q3 budget questions')
      await page.goto(`/c/${w.chatId}`)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      await page.getByTestId('chat-share').click()
      const dialog = page.getByRole('dialog')
      await page.getByTestId('chat-share-picker-search').fill('Bob')
      await page.getByTestId('participant-add-user-bob').click()
      await expect(dialog.getByTestId('chat-share-save')).toBeEnabled()
      for (const id of ['chat-share-save', 'chat-share-cancel']) {
        const fits = await dialog.getByTestId(id).evaluate((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= window.innerWidth)
        expect({ locale, id, fits }).toEqual({ locale, id, fits: true })
      }
      if (process.env.SHOTS_DIR) await shots(page, `3092-${locale}-390-share`)
      // English and Korean at 1440 too (QA screenshots by hand)
      if (process.env.SHOTS_DIR && (locale === 'en' || locale === 'ko')) {
        await page.setViewportSize({ width: 1440, height: 900 })
        await expect(dialog.getByTestId('chat-share-save')).toBeVisible()
        await shots(page, `3092-${locale}-1440-share`)
      }
    })
  }
})

// The cut-first header of a group chat (plan docs/AGENTS/plan/*-chat-header-faces.md): a phone's row is the title, the
// faces and one ⋯. The ⋯ has 이 채팅의 댓글 and 알림 (no Share, people mark or notebook icon in the row); the faces open
// who sees it, where the person it was shared with reaches 링크 복사 and 나가기. HEADER_SHOTS=<dir>: the
// header at 1440 and 390, light and dark.
test.describe('a group chat\'s header: faces and one ⋯', () => {
  for (const vp of [{ name: '1440', use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }, { name: '390', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } }]) {
    test(`${vp.name}: the faces open who sees it; a phone's ⋯ holds what the row had, and 나가기`, async ({ page, browser }) => {
      await page.setViewportSize(vp.use.viewport)
      await reset(page)
      await signIn(page)
      const w = await world(page)
      expect((await saveAudience(page, w.chatId, [{ subjectType: 'user', subjectId: 'bob' }, { subjectType: 'user', subjectId: 'sora' }])).ok()).toBeTruthy()
      const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', ...vp.use })
      const bob = await ctx.newPage()
      await signIn(bob, BOB)
      await bob.goto(`/c/${w.chatId}`)
      await expect(bob.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      const bar = bob.getByTestId('chat-bar')
      // the faces of all three who see it, nothing that repeats them
      await expect(bar.getByTestId('chat-header-face')).toHaveCount(3)
      for (const id of ['chat-shared', 'chat-who-sees', 'chat-share']) await expect(bar.getByTestId(id)).toHaveCount(0)
      expect(Math.round((await bar.boundingBox())!.height)).toBe(48)
      const dir = process.env.HEADER_SHOTS
      const shoot = async (name: string, full = false) => {
        if (!dir) return
        for (const scheme of ['light', 'dark'] as const) {
          await bob.emulateMedia({ colorScheme: scheme })
          await bob.waitForTimeout(150)
          await bob.screenshot({ path: `${dir}/${name}-${vp.name}-${scheme}.png`, ...(full ? {} : { clip: { x: 0, y: 0, width: vp.use.viewport.width, height: 220 } }) })
        }
        await bob.emulateMedia({ colorScheme: 'light' })
      }
      await shoot('header')
      if (vp.name === '1440') {
        await expect(bar.getByTestId('chat-more')).toHaveCount(0)
        await bar.getByTestId('chat-header-open').click()
        await expect(bob.getByTestId('chat-share-leave')).toBeVisible()
        await ctx.close()
        return
      }
      // a phone, right after load (QA 12-11 read the ⋯ as missing until a tap): the ⋯ whole in the window, nothing over
      // it, its dots 22 px, the faces whole on its left
      const more = bar.getByTestId('chat-more')
      await expect(more).toBeInViewport({ ratio: 1 })
      expect(await more.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })).toBe(true)
      expect((await more.locator('svg').boundingBox())!.width).toBe(22)
      const facesBox = (await bar.getByTestId('chat-header-people').boundingBox())!
      expect(facesBox.x + facesBox.width).toBeLessThanOrEqual((await more.boundingBox())!.x)
      if (process.env.FINAL_SHOTS) await bob.screenshot({ path: `${process.env.FINAL_SHOTS}/phone-header-fresh-390.png`, clip: { x: 0, y: 0, width: 390, height: 120 } })
      // a phone: title, faces, ⋯ and nothing else in the row (no "Olga님이 공유" line either)
      await expect(bar.getByTestId('chat-menu')).toHaveCount(0)
      await expect(bar.getByTestId('chat-shared-by')).toHaveCount(0)
      for (const id of ['chat-project-room', 'work-card-button', 'chat-notify-mark']) await expect(bar.getByTestId(id)).toHaveCount(0)
      await bar.getByTestId('chat-more').click()
      const sheet = bob
      await expect(sheet.getByTestId('chat-comments-all')).toBeVisible()
      await expect(sheet.getByTestId('chat-notify')).toBeVisible()
      // no 볼 수 있는 사람 and no 링크 복사 here: the faces open who sees it, with 링크 복사 and 나가기
      // (docs/decisions/20261212-ux-cuts-chat.md)
      await expect(sheet.getByTestId('chat-who-sees-item')).toHaveCount(0)
      await expect(sheet.getByTestId('chat-copy-link')).toHaveCount(0)
      await expect(sheet.getByTestId('chat-hide')).toBeVisible()
      await shoot('more-sheet', true)
      await bob.keyboard.press('Escape')
      await bar.getByTestId('chat-header-open').click()
      await expect(bob.getByTestId('chat-share-leave')).toBeVisible()
      await expect(bob.getByTestId('chat-share-copy-link')).toBeVisible()
      await bob.keyboard.press('Escape')
      await expect(bob.getByRole('dialog')).toHaveCount(0)
      // notifications off: the small bell-off mark beside the title, and only then
      await bar.getByTestId('chat-more').click()
      await bob.getByTestId('chat-notify').click()
      await bob.getByTestId('chat-notify-off').click()
      await expect(bar.getByTestId('chat-notify-mark')).toBeVisible()
      // the bell-off mark and the first face do not touch (QA 12-11)
      const bell = (await bar.getByTestId('chat-notify-mark').boundingBox())!
      const firstFace = (await bar.getByTestId('chat-header-face').first().boundingBox())!
      expect(firstFace.x - (bell.x + bell.width)).toBeGreaterThanOrEqual(6)
      if (process.env.FINAL_SHOTS) await bob.screenshot({ path: `${process.env.FINAL_SHOTS}/phone-header-muted-390.png`, clip: { x: 0, y: 0, width: 390, height: 120 } })
      await shoot('header-muted')
      await ctx.close()
    })
  }
})

// A server where every chat is confidential reads no faces (Chat.tsx: no mention-people read), so a phone's group chat
// has no faces to tap: its ⋯ keeps 볼 수 있는 사람 and 링크 복사 then, a way to who sees it and to the link
// (docs/decisions/20261212-ux-cuts-chat.md, review of #1415).
test.describe('a phone group chat with no faces (every chat confidential)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  test('its ⋯ has 볼 수 있는 사람 and 링크 복사, and who sees it opens', async ({ page, browser }) => {
    await reset(page)
    await signIn(page)
    const w = await world(page)
    expect((await saveAudience(page, w.chatId, [{ subjectType: 'user', subjectId: 'bob' }, { subjectType: 'user', subjectId: 'sora' }])).ok()).toBeTruthy()
    expect((await page.request.post('/__test/confidential', { data: { all: true } })).ok()).toBeTruthy()
    const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
    const bob = await ctx.newPage()
    await signIn(bob, BOB)
    await bob.goto(`/c/${w.chatId}`)
    const bar = bob.getByTestId('chat-bar')
    await expect(bar.getByTestId('chat-more')).toBeVisible()
    await expect(bar.getByTestId('chat-header-face')).toHaveCount(0)
    await bar.getByTestId('chat-more').click()
    await expect(bob.getByTestId('chat-who-sees-item')).toHaveText(/볼 수 있는 사람 · 3명/)
    await expect(bob.getByTestId('chat-copy-link')).toBeVisible()
    if (process.env.UXCUTS_SHOTS) await bob.screenshot({ path: `${process.env.UXCUTS_SHOTS}/a-no-faces-more-390.png` })
    await bob.getByTestId('chat-who-sees-item').click()
    await expect(bob.getByTestId('chat-share-copy-link')).toBeVisible()
    await ctx.close()
  })
})
