// An existing private chat shared with its project's people (docs/DECISIONS.md "Shared project chats", "An existing chat
// shared"): a chat moved into a team project arrives private, with no switch in the move dialog (QA TC-1075), its
// header shows the lock (QA TC-1068); it is shared from the title menu's "공유" (Share) or the project page's
// "chats only you see" line, always after one plain question whose focus starts on 취소 (QA TC-1073); what the chat used
// is never a warning there (the press is the approval: docs/decisions/20261210-answer-share-just-sends.md); cancel
// leaves it private. The same from a chat row's "…" menu in the sidebar, and a second person sees the chat afterwards.
// At 1440 and 390 px wide, with axe on each dialog. The mock (test/mock/server.ts, "프로젝트 멤버와 공유"): "mine-source"
// in a question reads a note in my own folder, "memory" brings the memory note.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { chatList } from './nav'

/** the run a message is in (a group chat draws the rooms' runs: docs/decisions/20261210-group-chat-rooms-look.md) and its head */
/** who asked: someone else's question has their name above it, as in any chat (docs/decisions/20261211-one-chat-stream.md) */
const runHead = (m: Locator) => m.getByTestId('message-author')

const BOB = { username: 'bob', password: 'bob password 1' }
const post = (page: Page, path: string, data: object) => page.request.post(path, { headers: { [CSRF_HEADER]: '1' }, data })
const patch = (page: Page, path: string, data: object) => page.request.patch(path, { headers: { [CSRF_HEADER]: '1' }, data })

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** A team project on marketing/ (Olga and Bob read it), its setting on */
async function project(page: Page, share = true) {
  const r = await post(page, '/api/projects', { name: 'Launch', scope: 'team', folderPath: 'marketing', instructions: '' })
  expect(r.status()).toBe(201)
  const id = ((await r.json()) as { id: string }).id
  if (share) expect((await patch(page, `/api/projects/${id}`, { shareChats: true })).ok()).toBeTruthy()
  return id
}

/** A private chat of Olga's with one question answered, outside any project (or moved into `projectId`) */
async function privateChat(page: Page, question: string, projectId?: string) {
  const chat = (await (await post(page, '/api/chats', {})).json()) as { id: string; shared?: unknown }
  expect(chat.shared).toBeUndefined()
  expect((await post(page, `/api/chats/${chat.id}/messages`, { content: question, clientMessageId: uuidv7() })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  if (projectId) expect((await patch(page, `/api/chats/${chat.id}`, { projectId })).ok()).toBeTruthy()
  return chat.id
}

// reduced motion: dialogs and toasts appear without a transition axe could catch halfway
for (const vp of [{ name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }, { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } }]) {
  test.describe(`sharing an existing chat at ${vp.name}`, () => {
    test.use(vp.use)

    async function bob(browser: Browser) {
      const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', ...vp.use })
      const page = await ctx.newPage()
      await signIn(page, BOB)
      return page
    }
    const seenLine = (page: Page) => page.getByTestId(vp.phone ? 'composer-phone-footer' : 'composer-footer')
    /** the title menu's "Move to project", the project picked */
    async function openMove(page: Page) {
      await page.getByTestId('chat-menu').click()
      await page.getByTestId('chat-project-move').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('Launch', { exact: true }).click()
      return dialog
    }

    test('moved: it arrives private (no switch in the dialog), its header shows the lock; the title menu shares it, and Bob sees it', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const chatId = await privateChat(page, '출시 일정 정리해 줘')
      await page.goto(`/c/${chatId}`)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      const dialog = await openMove(page)
      // no share switch in the move dialog (QA TC-1075)
      await expect(dialog.getByTestId('chat-project-share')).toHaveCount(0)
      await expect(dialog.getByText('프로젝트 멤버와 공유', { exact: true })).toHaveCount(0)
      await audit(page, 'move dialog')
      await dialog.getByTestId('chat-project-save').click()
      await expect(page.getByTestId('toast').filter({ hasText: "'Launch' 프로젝트로 옮겼어요" })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      // private: the lock in the header and the full sentence under the box (QA TC-1068)
      // (a phone: no project chip in the header, QA 12-11)
      if (vp.phone) await expect(page.getByTestId('chat-project')).toHaveCount(0)
      else await expect(page.getByTestId('chat-project')).toHaveText('Launch')
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await expect(page.getByTestId('chat-private')).toHaveAccessibleName('이 채팅은 나만 볼 수 있어요.')
      await expect(seenLine(page)).toContainText('이 채팅은 나만 볼 수 있어요.')
      await audit(page, 'private chat in a team project')
      // Share in the header: the confirm first, the focus on 취소 (QA TC-1073)
      await page.getByTestId('chat-share').click()
      const ask = page.getByRole('dialog', { name: '이 채팅을 공유해서 2명이 볼 수 있게 할까요?' })
      await expect(ask.getByTestId('share-chat-cancel')).toBeFocused()
      await ask.getByTestId('share-chat-confirm').click()
      await expect(page.getByTestId('toast').filter({ hasText: '프로젝트 멤버와 공유했어요' })).toBeVisible()
      // the header's faces of who sees it, as for any group chat (no people mark: plan *-chat-header-faces.md)
      await expect(page.getByTestId('chat-header-face')).toHaveCount(2)
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await expect(page.getByTestId('chat-private')).toHaveCount(0)
      // a group chat: no who-sees line under the box (docs/decisions/20261210-group-chat-no-who-sees-line.md)
      await expect(page.getByText('2명이 이 채팅을 볼 수 있어요.')).toHaveCount(0)
      // shared now: no move in the menu (and no Share there: it is the header's button; a phone: the ⋯)
      await page.getByTestId(vp.phone ? 'chat-more' : 'chat-menu').click()
      await expect(page.getByTestId('chat-project-move')).toHaveCount(0)
      await page.keyboard.press('Escape')

      // Bob: on the project page, with the face and name of who wrote in it (beside the people icon; docs/DECISIONS.md
      // "Faces in every chat list"); he opens it and can write in it
      const b = await bob(browser)
      await b.goto(`/projects/${id}`)
      const row = b.getByTestId('project-chats').getByRole('link', { name: /출시 일정/ })
      await expect(row.getByTestId('project-chat-people-label')).toHaveText('공유 채팅 · Olga님이 시작함')
      await expect(row.getByTestId('shared-icon')).toBeVisible()
      await row.click()
      await expect(b.getByTestId('user-message')).toHaveCount(1)
      await expect(runHead(b.getByTestId('user-message'))).toContainText('Olga')
      await expect(b.getByTestId('composer-input')).toBeEditable()
      await b.context().close()
    })

    test('it used my own folder and memories: the question does not warn, its focus on 취소; cancel leaves it moved and private', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      await project(page)
      const chatId = await privateChat(page, 'mine-source memory 메모 정리해 줘')
      await page.goto(`/c/${chatId}`)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      const dialog = await openMove(page)
      await dialog.getByTestId('chat-project-save').click()
      const moved = page.getByTestId('toast').filter({ hasText: "'Launch' 프로젝트로 옮겼어요" })
      await expect(moved).toBeVisible()
      // (closed first: on a phone the short question sits under where the toast is, and axe below checks the dialog)
      await moved.getByRole('button', { name: '닫기' }).click()
      await expect(moved).toHaveCount(0)
      await page.getByTestId('chat-share').click()
      const ask = page.getByRole('dialog', { name: '이 채팅을 공유해서 2명이 볼 수 있게 할까요?' })
      await expect(ask).toBeVisible()
      await expect(ask.getByTestId('share-chat-note')).toHaveText('공유하면 지금까지의 대화도 모두 보여요. 공유는 되돌릴 수 없어요.')
      // what others can't see is no warning: the press is the approval
      await expect(ask.getByTestId('share-chat-warning')).toHaveCount(0)
      // 취소 is the default; the note comes first, before anything else in the dialog's body
      await expect(ask.getByTestId('share-chat-cancel')).toBeFocused()
      await expect(ask.getByTestId('share-chat-ask').locator('p').first()).toHaveAttribute('data-testid', 'share-chat-note')
      await audit(page, 'share confirm')
      // Enter on the focused 취소: nothing shared
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      // (a phone: no project chip in the header, QA 12-11)
      if (vp.phone) await expect(page.getByTestId('chat-project')).toHaveCount(0)
      else await expect(page.getByTestId('chat-project')).toHaveText('Launch')
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await expect(page.getByTestId('chat-private')).toBeVisible()
      const b = await bob(browser)
      expect((await b.request.get(`/api/chats/${chatId}`)).status()).toBe(404)
      await b.context().close()
    })

    test('from a chat row\'s "…" in the sidebar: moved, still private; the project page\'s "only you see" line shares it', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const chatId = await privateChat(page, 'mine-source 경쟁사 메모 정리해 줘')
      await page.goto('/')
      const list = await chatList(page)
      const row = list.getByRole('listitem').filter({ hasText: '경쟁사 메모' })
      await row.hover()
      await row.getByRole('button', { name: '채팅 메뉴', exact: true }).click()
      await row.getByTestId('chat-row-move').click()
      const dialog = page.getByRole('dialog', { name: '프로젝트로 옮기기' })
      await dialog.getByText('Launch', { exact: true }).click()
      await expect(dialog.getByTestId('chat-project-share')).toHaveCount(0)
      await audit(page, 'move dialog from the row menu')
      await dialog.getByTestId('chat-project-save').click()
      await expect(page.getByTestId('toast').filter({ hasText: "'Launch' 프로젝트로 옮겼어요" })).toBeVisible()
      // a computer's 트리나 기록 names the row's project; it is still private
      if (!vp.phone) await expect(list.getByRole('listitem').filter({ hasText: '경쟁사 메모' }).getByTestId('chat-row-project')).toHaveText('Launch')
      // the one place to share chats brought or moved in: the project page's line
      await page.goto(`/projects/${id}`)
      await page.getByTestId('private-chats-choose').click()
      await page.getByTestId('private-chats-list').getByTestId('private-chats-share').click()
      const ask = page.getByRole('dialog', { name: '이 채팅을 공유해서 2명이 볼 수 있게 할까요?' })
      await expect(ask.getByTestId('share-chat-warning')).toHaveCount(0)
      await audit(page, 'share confirm from the project page')
      await ask.getByTestId('share-chat-confirm').click()
      await expect(page.getByTestId('toast').filter({ hasText: '프로젝트 멤버와 공유했어요' })).toBeVisible()
      await expect(page.getByRole('dialog', { name: '이 채팅을 공유해서 2명이 볼 수 있게 할까요?' })).toHaveCount(0)
      const b = await bob(browser)
      expect((await b.request.get(`/api/chats/${chatId}`)).status()).toBe(200)
      await b.context().close()
    })

    test('the title menu asks first even when nothing is narrower: the sentence alone, then shared', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const chatId = await privateChat(page, '출시 일정 정리해 줘', id)
      await page.goto(`/c/${chatId}`)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      await page.getByTestId('chat-share').click()
      const ask = page.getByRole('dialog', { name: '이 채팅을 공유해서 2명이 볼 수 있게 할까요?' })
      await expect(ask.getByTestId('share-chat-note')).toHaveText('공유하면 지금까지의 대화도 모두 보여요. 공유는 되돌릴 수 없어요.')
      await expect(ask.getByTestId('share-chat-warning')).toHaveCount(0)
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await ask.getByTestId('share-chat-confirm').click()
      await expect(page.getByTestId('toast').filter({ hasText: '프로젝트 멤버와 공유했어요' })).toBeVisible()
      await expect(page.getByTestId('chat-header-people')).toBeVisible()
    })

    test('the title menu shares a private chat already in the project: the confirm, then shared; Bob sees it', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const quiet = await project(page)
      // moved in: it stays private; its creator's title menu offers the share in any team project (no setting gates it:
      // docs/DECISIONS.md "Team project chats shared by default")
      const before = await privateChat(page, 'mine-source 메모 정리해 줘', quiet)
      await page.goto(`/c/${before}`)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      // (a phone: no project chip in the header, QA 12-11)
      if (vp.phone) await expect(page.getByTestId('chat-project')).toHaveCount(0)
      else await expect(page.getByTestId('chat-project')).toHaveText('Launch')
      const item = page.getByTestId('chat-share')
      // one Share for both kinds of sharing (docs/DECISIONS.md "Chats shared with people and groups"), in the header
      await expect(item).toHaveAccessibleName('공유')
      await audit(page, 'chat header with share')
      await item.click()
      const ask = page.getByRole('dialog', { name: '이 채팅을 공유해서 2명이 볼 수 있게 할까요?' })
      await expect(ask.getByTestId('share-chat-warning')).toHaveCount(0)
      // asked again when something changed meanwhile, said so on top
      expect((await post(page, '/__test/share-changed', {})).ok()).toBeTruthy()
      await ask.getByTestId('share-chat-confirm').click()
      const again = page.getByRole('dialog', { name: '이 채팅을 공유해서 2명이 볼 수 있게 할까요?' })
      await expect(again.getByTestId('share-chat-changed')).toHaveText('그 사이 바뀐 것이 있어요. 다시 확인해 주세요')
      await expect(again.getByTestId('share-chat-cancel')).toBeFocused()
      await again.getByTestId('share-chat-confirm').click()
      await expect(page.getByTestId('toast').filter({ hasText: '프로젝트 멤버와 공유했어요' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByTestId('chat-header-people')).toBeVisible()
      // a group chat: no who-sees line under the box (docs/decisions/20261210-group-chat-no-who-sees-line.md)
      await expect(page.getByText('2명이 이 채팅을 볼 수 있어요.')).toHaveCount(0)
      await audit(page, 'shared chat after sharing')
      const b = await bob(browser)
      await b.goto(`/c/${before}`)
      await expect(runHead(b.getByTestId('user-message'))).toContainText('Olga')
      await expect(b.getByTestId('chat-header-people')).toBeVisible()
      await b.context().close()
    })
  })
}
