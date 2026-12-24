// Shared project chats, phase 1 (docs/DECISIONS.md "Shared project chats"): a project editor turns the setting on in the
// project's edit dialog (its hints: who will see new chats, what turning it off does, why it is off under safe
// operations; none for a personal project); a new chat in that project is seen and continued by the project's people.
// The chat's header has the people icon, the line under the box says how many see it, every question carries its
// sender's picture and name (mine too; a private chat neither), every list's row has the faces of the others who wrote
// in it (the project page, the Trina list, the phone's drawer, search; the names on hover and keyboard focus; the people
// icon while nobody else wrote; docs/DECISIONS.md "Faces in every chat list"), and only what the person may do is
// offered. A file from the computer is saved
// in the project folder ("채팅 첨부") with one line under the chips saying so; ✕ before sending puts it in the trash. While
// someone else's question is answered a line above the box says whose, and a message sent then waits under the
// conversation (with its files and their line) and goes after it; two people's waiting messages go in the order they
// were queued, the others seeing only how many wait (docs/decisions/20261118-shared-chat-queued-sends.md); the read card goes to the person
// who asked, the others see that it waits for them. The line under every box says who sees the chat ("나만 봐요", "나와
// 관리자만 봐요" or how many; docs/DECISIONS.md "Who sees it, always") and opens the members dialog for whoever may change them.
// At 1440 and 390 px wide, with axe on each screen. The mock (test/mock/server.ts, "shared project chats"): "hold" keeps
// an answer running until POST /__test/shared-release, "readcard" raises the read card first.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { chatList, chatRow, openSearch, showPanel } from './nav'

const BOB = { username: 'bob', password: 'bob password 1' }
const FOOTER_START = 'AI는 실수할 수 있어요. 중요한 내용은 확인해 주세요.'

const post = (page: Page, path: string, data: object) => page.request.post(path, { headers: { [CSRF_HEADER]: '1' }, data })
const patch = (page: Page, path: string, data: object) => page.request.patch(path, { headers: { [CSRF_HEADER]: '1' }, data })
/** who asked: someone else's question has their name and face above it, as in any chat (docs/decisions/20261211-one-chat-stream.md) */
const runHead = (m: Locator) => m.getByTestId('message-author-row')
const del = (page: Page, path: string) => page.request.delete(path, { headers: { [CSRF_HEADER]: '1' } })

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** A team project on marketing/, its setting on (or off) */
// a private (🔒) chat of a team project can never be asked for: the link page's one plain line, no button, no reason
// (efcb894aa, docs/decisions/20261116-chat-project-ask-access.md)
const CANT_ASK = '여기에는 권한을 요청할 수 없어요. 링크를 보낸 사람에게 물어보세요.'
async function project(page: Page, share = true) {
  const r = await post(page, '/api/projects', { name: 'Launch', scope: 'team', folderPath: 'marketing', instructions: '' })
  expect(r.status()).toBe(201)
  const id = ((await r.json()) as { id: string }).id
  if (share) expect((await patch(page, `/api/projects/${id}`, { shareChats: true })).ok()).toBeTruthy()
  return id
}

/** A shared chat of `page`'s person in the project, with one question answered */
async function sharedChat(page: Page, projectId: string, question: string) {
  const chat = (await (await post(page, '/api/chats', { projectId })).json()) as { id: string; shared?: unknown }
  expect(chat.shared).toBeTruthy()
  expect((await post(page, `/api/chats/${chat.id}/messages`, { content: question, clientMessageId: uuidv7() })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  return chat.id
}

const reason = async (r: { json: () => Promise<unknown> }) => ((await r.json()) as { error: { params?: { reason?: string } } }).error.params?.reason

/** a 1×1 PNG: Bob's photo */
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
/** Bob has a profile photo in this window (the mock keeps none): the people directory lists its version and the photo
 * route answers with it */
async function bobHasPhoto(ctx: BrowserContext) {
  await ctx.route(/\/api\/people$/, async (r) => {
    const res = await r.fetch()
    const body = (await res.json()) as { people: { id: string; avatarVersion?: number }[] }
    for (const p of body.people) if (p.id === 'bob') p.avatarVersion = 3
    await r.fulfill({ response: res, json: body })
  })
  await ctx.route(/\/api\/people\/bob\/avatar\?v=3$/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PHOTO }))
}

// reduced motion: a message's actions fade in and out (Messages.tsx); axe must not catch one halfway
for (const vp of [{ name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }, { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } }]) {
  test.describe(`shared project chats at ${vp.name}`, () => {
    test.use(vp.use)

    /** Bob (a member who can read marketing/) in a window of his own */
    async function bob(browser: Browser) {
      const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', ...vp.use })
      const page = await ctx.newPage()
      await signIn(page, BOB)
      return page
    }
    /** SHOT_DIR=<dir>: a screenshot of this screen, light and dark */
    const shotIf = async (p: Page, name: string) => {
      const dir = process.env.SHOT_DIR
      if (!dir) return
      for (const scheme of ['light', 'dark'] as const) {
        await p.emulateMedia({ colorScheme: scheme })
        await p.waitForTimeout(200)
        await p.screenshot({ path: `${dir}/queue-${name}-${vp.name}-${scheme}.png` })
      }
      await p.emulateMedia({ colorScheme: 'light' })
    }
    /** the line under the box that says who sees the chat: the row under the box on a computer, under it on a phone */
    const seenLine = (page: Page) => page.getByTestId(vp.phone ? 'composer-phone-footer' : 'composer-footer')
    /** a team project's box: the chip in its row right after + (QA TC-1401), described by who sees the chat being started;
     * the "Only me" switch itself, or a fixed chip while safe operations are on */
    const boxLine = (page: Page) => page.locator('[data-testid="only-me-toggle"], [data-testid="chat-visibility"]')

    test('a team project: new chats are shared, Only me keeps one private, no switch in the dialog, safe operations say why', async ({ page, browser }) => {
      const shots = async (p: Page, name: string) => {
        const dir = process.env.SHOT_DIR
        if (!dir) return
        for (const scheme of ['light', 'dark'] as const) {
          await p.emulateMedia({ colorScheme: scheme })
          await p.waitForTimeout(200)
          await p.screenshot({ path: `${dir}/team-box-${name}-${vp.name}-${scheme}.png` })
        }
        await p.emulateMedia({ colorScheme: 'light' })
      }
      await reset(page, { withAdmin: true })
      await signIn(page)
      const id = await project(page)
      await page.goto(`/projects/${id}`)
      // docs/DECISIONS.md "Team project chats shared by default": Olga, Bob and the two admins read marketing/
      await expect(page.getByTestId('project-chats-empty')).toHaveText('아직 채팅이 없어요. 여기서 물어보면 멤버 모두가 봐요.')
      await expect(boxLine(page)).toHaveAccessibleDescription('지금 시작하는 채팅은 이 프로젝트의 4명이 보고 이어 쓸 수 있어요.')
      const lock = page.getByTestId('only-me-toggle')
      await expect(lock).toHaveAttribute('aria-pressed', 'false')
      // in the box's row, right after +
      await expect(page.getByTestId('composer-tools').getByTestId('only-me-toggle')).toBeVisible()
      await expect(page.getByTestId('team-chat-line')).toHaveCount(0)
      await audit(page, 'project box, shared')
      await shots(page, 'shared')
      // the edit dialog has no sharing switch any more
      await page.getByTestId('project-menu').click()
      await page.getByTestId('project-edit').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('project-name')).toBeVisible()
      await expect(dialog.getByTestId('project-share-chats')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      expect(await reason(await patch(page, `/api/projects/${id}`, { shareChats: false }))).toBe('share_chats_always')

      // Only me: the line says so; the chat made is Olga's alone
      await lock.click()
      await expect(lock).toHaveAttribute('aria-pressed', 'true')
      await expect(boxLine(page)).toHaveAccessibleDescription('지금 시작하는 채팅은 나만 볼 수 있어요. 내 앱과 메모리를 쓸 수 있어요.')
      await audit(page, 'project box, only me')
      await shots(page, 'only-me')
      await page.getByTestId('composer-input').fill('내 메일 요약해 줘')
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
      const chatId = page.url().split('/c/')[1]!
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      // Bob: not on the project page; its link says it cannot be asked for, and nothing of it
      const b = await bob(browser)
      await b.goto(`/projects/${id}`)
      await expect(b.getByTestId('project-chats-empty')).toBeVisible()
      await b.goto(`/c/${chatId}`)
      await expect(b.getByTestId('link-access-cant-ask-line')).toHaveText(CANT_ASK)
      await expect(b.getByTestId('link-access-ask-button')).toHaveCount(0)
      await expect(b.getByTestId('link-access-cant-ask')).not.toContainText('내 메일')
      await b.context().close()
      // back on the project: the row has a lock, a line offers to share it, and the next new chat starts shared again
      await page.goto(`/projects/${id}`)
      await expect(page.getByTestId('project-chat').getByTestId('private-icon')).toBeVisible()
      await expect(page.getByTestId('private-chats-notice')).toContainText('나만 보는 채팅 1개')
      await expect(page.getByTestId('only-me-toggle')).toHaveAttribute('aria-pressed', 'false')
      await expect(boxLine(page)).toHaveAccessibleDescription('지금 시작하는 채팅은 이 프로젝트의 4명이 보고 이어 쓸 수 있어요.')
      // a shared chat: "Continue in a chat only you see" (the AI points there when asked for something personal) opens a
      // chat only I see with this conversation so far (docs/decisions/20261126-chat-fork.md); the box is empty
      await page.getByTestId('composer-input').fill('팀 일정 정리해 줘')
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      // a group chat: the faces of who sees it in place of the people mark (plan *-chat-header-faces.md)
      await expect(page.getByTestId('chat-header-people')).toBeVisible()
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      const sharedUrl = page.url()
      await page.getByTestId(vp.phone ? 'chat-more' : 'chat-menu').click()
      await page.getByTestId('chat-continue-privately').click()
      await expect(page).not.toHaveURL(sharedUrl)
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
      // the line back: above the messages on a computer, under the box on a phone (one line there, QA after #651)
      if (vp.phone) await expect(page.locator('[data-testid="who-sees"][data-fork]:visible').first()).toBeVisible()
      else await expect(page.getByTestId('chat-forked-from')).toBeVisible()
      await expect(page.getByTestId('user-message')).toContainText('팀 일정 정리해 줘')
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await expect(page.getByTestId('composer-input')).toHaveValue('')

      // safe operations (1A): new chats are only mine for now, and the line says why; no switch
      expect((await post(page, '/__test/confidential', { all: true })).ok()).toBeTruthy()
      await page.goto(`/projects/${id}`)
      await expect(boxLine(page)).toHaveAccessibleDescription('팀 보안 설정 때문에 지금은 새 채팅을 나만 볼 수 있어요.')
      await expect(page.getByTestId('only-me-toggle')).toHaveCount(0)
      await audit(page, 'project box, safe operations')
    })

    test('a file attached in the box (a shared chat made for it), then "Continue in a chat only you see" on another chat: a chat only I see with that conversation, the draft untouched (review M1)', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      await page.goto(`/projects/${id}`)
      // attach: the box makes its chat for the file now, shared (the switch was off)
      const made = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/chats')
      await page.getByTestId('file-input').setInputFiles({ name: '메모.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') })
      const draft = ((await (await made).json()) as { id: string; shared?: unknown })
      expect(draft.shared).toBeTruthy()
      await expect(page.getByTestId('attachment-chip')).toHaveAttribute('data-status', 'done')
      // the switch shows what that chat is, and cannot change it
      await expect(page.getByTestId('only-me-toggle')).toHaveAttribute('aria-pressed', 'false')
      await expect(page.getByTestId('only-me-toggle')).toBeDisabled()
      // leave: a shared chat of the project, asked something, then "Continue in a chat only you see"
      const other = (await (await post(page, '/api/chats', { projectId: id })).json()) as { id: string }
      await page.goto(`/c/${other.id}`)
      await page.getByTestId('composer-input').fill('@트리나 내 일정 알려줘')
      await page.getByTestId('send').click()
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      await page.getByTestId(vp.phone ? 'chat-more' : 'chat-menu').click()
      await page.getByTestId('chat-continue-privately').click()
      await expect(page).not.toHaveURL(new RegExp(`/c/${other.id}$`))
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
      const sent = page.url().split('/c/')[1]!
      expect(sent).not.toBe(draft.id)
      // the conversation came along; nobody else sees it; the box is empty and carries no chip of the draft
      await expect(page.getByTestId('user-message')).toContainText('내 일정 알려줘')
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await expect(page.getByTestId('attachment-chip')).toHaveCount(0)
      await expect(page.getByTestId('composer-input')).toHaveValue('')
      // the shared draft got nothing; Bob cannot open the new chat
      const msgs = (await (await page.request.get(`/api/chats/${draft.id}/messages`)).json()) as { items: unknown[] }
      expect(msgs.items).toEqual([])
      const b = await bob(browser)
      await b.goto(`/c/${sent}`)
      await expect(b.getByTestId('link-access-cant-ask-line')).toHaveText(CANT_ASK)
      await b.context().close()
    })

    test('a shared chat: the header mark, the line under the box, a second person continues, names above messages', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      await page.goto(`/projects/${id}`)
      await expect(boxLine(page)).toHaveAccessibleDescription('지금 시작하는 채팅은 이 프로젝트의 2명이 보고 이어 쓸 수 있어요.')
      await page.getByTestId('composer-input').fill('출시 일정 정리해 줘')
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
      const chatId = page.url().split('/c/')[1]!
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      // the faces of who sees it (2), no people mark or count (plan *-chat-header-faces.md)
      await expect(page.getByTestId('chat-header-people')).toBeVisible()
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      // a group chat: no who-sees line under the box (docs/decisions/20261210-group-chat-no-who-sees-line.md)
      if (vp.phone) await expect(seenLine(page)).toHaveCount(0)
      else await expect(seenLine(page)).toHaveText(FOOTER_START)
      // my own question: the private chat's bubble on the right, no name above it (docs/decisions/20261211-one-chat-stream.md);
      // the creator renames and deletes, nobody moves it
      await expect(page.getByTestId('user-message').getByTestId('to-ai-tag')).toHaveCount(0)
      await expect(runHead(page.getByTestId('user-message'))).toHaveCount(0)
      await expect(page.getByTestId('room-run')).toHaveCount(0)
      await page.getByTestId(vp.phone ? 'chat-more' : 'chat-menu').click()
      await expect(page.getByTestId('chat-rename')).toBeVisible()
      await expect(page.getByTestId('chat-delete')).toBeVisible()
      await expect(page.getByTestId('chat-project-move')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await audit(page, 'shared chat, its creator')

      // Bob: not in his list (he has not written in it), but on the project page with the face of who wrote in it (with
      // the people icon)
      const b = await bob(browser)
      expect(((await (await b.request.get('/api/chats')).json()) as { items: { id: string }[] }).items.map((c) => c.id)).not.toContain(chatId)
      await b.goto(`/projects/${id}`)
      const section = b.getByTestId('project-chats')
      await expect(section.getByRole('heading', { name: '트리나 채팅' })).toBeVisible()
      const row = section.getByRole('link', { name: /출시 일정/ })
      await expect(row.getByTestId('project-chat-people-label')).toHaveText('공유 채팅 · Olga님이 시작함')
      await expect(row.getByTestId('shared-icon')).toBeVisible()
      await audit(b, 'project page, a viewer')
      await row.click()
      await expect(b.getByTestId('user-message')).toHaveCount(1)
      await expect(runHead(b.getByTestId('user-message'))).toContainText('Olga')
      // not his to rename, delete, edit or answer again: the title's menu has 링크 복사 (a project chat keeps it), and
      // "Continue in a chat only you see" (a new "Only me" chat of the project with his last question:
      // docs/DECISIONS.md "Team project chats shared by default"); no edit, no "regenerate", no engine
      // (no 상단에 고정 and no 볼 수 있는 사람 here: pinning is the list's ···, the header's faces open who sees it,
      // docs/decisions/20261212-ux-cuts-chat.md, 2134844197; a phone's ⋯ has the project's way instead of the header's
      // crumb, 9b14fe8852)
      await b.getByTestId(vp.phone ? 'chat-more' : 'chat-menu').click()
      await expect(b.getByRole('menuitem')).toHaveText(vp.phone ? ['이 채팅의 댓글', '알림 설정', '링크 복사', "'Launch' 프로젝트 열기", '나만 보는 새 채팅에서 이어 하기'] : ['이 채팅의 댓글', '알림 설정', '링크 복사', '나만 보는 새 채팅에서 이어 하기'])
      await b.keyboard.press('Escape')
      await expect(b.getByTestId('chat-title')).toHaveText(/출시 일정/)
      await expect(b.getByTestId('edit-message')).toHaveCount(0)
      await expect(b.getByTestId('regenerate')).toHaveCount(0)
      await expect(b.getByTestId('suggest-skill')).toHaveCount(0)
      await audit(b, 'shared chat, a viewer')
      // he continues it
      await b.getByTestId('composer-input').fill('@트리나 안내 문구도 써 줘')
      await b.getByTestId('send').click()
      await expect(b.getByTestId('assistant-message')).toHaveCount(2)
      await expect(b.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      await expect(b.getByTestId('assistant-message').last()).toContainText('출시는 다음 주 화요일이에요')
      // his own answer is his to answer again; Olga's still is not (a group chat's answer: 복사 · 다시 만들기 under it,
      // 답장 · ⋯ on the hover bar; a phone's long press has the same items: group-chat.spec.ts)
      if (!vp.phone) {
        for (const [at, n] of [['last', 1], ['first', 0]] as const) {
          const answer = b.getByTestId('assistant-message')[at]()
          await answer.hover()
          await expect(answer.getByTestId('regenerate')).toHaveCount(n)
        }
      }
      // now it is in his list, with Olga's face beside the icon (computers: 트리나's 최근 기록; opened from the
      // project's page, 프로젝트 is the lit place, so he goes to 트리나 to see it)
      expect(((await (await b.request.get('/api/chats')).json()) as { items: { id: string }[] }).items.map((c) => c.id)).toContain(chatId)
      if (!vp.phone) {
        await showPanel(b, 'trina')
        await expect(b.getByTestId('trina-panel').getByRole('link', { name: /출시 일정.*공유 채팅 · Olga/ })).toBeVisible()
      }

      // Olga's screen reads the messages again when Bob's turn ends: his question with his name
      await expect(page.getByTestId('user-message')).toHaveCount(2)
      await expect(runHead(page.getByTestId('user-message').last())).toContainText('Bob')
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      await b.context().close()
    })

    test('who asked: the same bubble on the right as a private chat; someone else\'s question has their face and name above it, mine none', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      await bobHasPhoto(page.context())
      const id = await project(page)
      const chatId = await sharedChat(page, id, '출시 일정 정리해 줘')
      const b = await bob(browser)
      await bobHasPhoto(b.context())
      expect((await post(b, `/api/chats/${chatId}/messages`, { content: '안내 문구도 써 줘', clientMessageId: uuidv7() })).status()).toBe(202)
      await expect.poll(async () => ((await (await b.request.get(`/api/chats/${chatId}`)).json()) as { runState: string }).runState).toBe('idle')

      // a private chat of Olga's: the classes every chat's question and answer must have (docs/decisions/20261211-one-chat-stream.md)
      const own = ((await (await post(page, '/api/chats', { projectId: null })).json()) as { id: string; shared?: unknown })
      expect(own.shared).toBeFalsy()
      expect((await post(page, `/api/chats/${own.id}/messages`, { content: '회의록 요약해 줘', clientMessageId: uuidv7() })).status()).toBe(202)
      await expect.poll(async () => ((await (await page.request.get(`/api/chats/${own.id}`)).json()) as { runState: string }).runState).toBe('idle')
      await page.goto(`/c/${own.id}`)
      await expect(page.getByTestId('user-message')).toHaveCount(1)
      await expect(page.getByTestId('message-author-row')).toHaveCount(0)
      await expect(page.getByTestId('room-run')).toHaveCount(0)
      await expect(page.getByTestId('user-message').locator('img')).toHaveCount(0)
      const cls = (l: Locator) => l.first().evaluate((e) => e.className)
      const looks = async (p: Page, q: Locator) => ({ question: await cls(q), bubble: await cls(q.getByTestId('user-text')), answer: await cls(p.getByTestId('assistant-message').last()), row: await cls(p.getByTestId('assistant-message').last().getByTestId('answer-actions')) })
      const privateLook = await looks(page, page.getByTestId('user-message'))
      const right = async (p: Page, q: Locator) => {
        const [box, words] = [(await p.getByTestId('messages').locator(':scope > div').boundingBox())!, (await q.getByTestId('user-text').boundingBox())!]
        return Math.abs(box.x + box.width - (words.x + words.width))
      }
      const privateRight = await right(page, page.getByTestId('user-message'))

      // each window: my question exactly as in the private chat (same classes, the same right edge, no name); the other's
      // the same bubble with their name and face above it
      for (const [who, p, other, mineAt] of [['Olga', page, 'Bob', 0], ['Bob', b, 'Olga', 1]] as const) {
        await p.goto(`/c/${chatId}`)
        const questions = p.getByTestId('user-message')
        await expect(questions).toHaveCount(2)
        await expect(p.getByTestId('room-run')).toHaveCount(0)
        const mine = questions.nth(mineAt)
        const theirs = questions.nth(1 - mineAt)
        await expect(runHead(mine), who).toHaveCount(0)
        await expect(runHead(theirs), who).toContainText(other)
        expect(await looks(p, mine), who).toEqual(privateLook)
        expect(await cls(theirs), who).toBe(privateLook.question)
        expect(await cls(theirs.getByTestId('user-text')), who).toBe(privateLook.bubble)
        expect(Math.abs((await right(p, mine)) - privateRight), who).toBeLessThanOrEqual(2)
        expect(Math.abs((await right(p, theirs)) - privateRight), who).toBeLessThanOrEqual(2)
        if (other === 'Bob') {
          // Bob's photo beside his name, loaded
          const photo = runHead(theirs).locator('img').first()
          await expect(photo).toHaveAttribute('src', /\/api\/people\/bob\/avatar\?v=3$/)
          await expect.poll(() => photo.evaluate((e: HTMLImageElement) => e.complete ? e.naturalWidth : 0)).toBeGreaterThan(0)
          // the name sits above the words
          const [head, words] = [(await runHead(theirs).boundingBox())!, (await theirs.getByTestId('user-text').boundingBox())!]
          expect(words.y).toBeGreaterThanOrEqual(head.y + head.height - 1)
        }
        // no page that scrolls sideways on a phone
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      }
      await audit(page, 'author rows, the owner')
      await audit(b, 'author rows, a member')

      await b.context().close()
    })

    test('the project page: the faces of the others who wrote in a shared chat, the names on hover and focus; my private chat has none', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      await bobHasPhoto(page.context())
      const id = await project(page)
      const chatId = await sharedChat(page, id, '출시 일정과 안내 문구, 담당자별 할 일까지 한 번에 정리해 줘')
      const b = await bob(browser)
      await bobHasPhoto(b.context())
      expect((await post(b, `/api/chats/${chatId}/messages`, { content: '안내 문구도 써 줘', clientMessageId: uuidv7() })).status()).toBe(202)
      await expect.poll(async () => ((await (await b.request.get(`/api/chats/${chatId}`)).json()) as { runState: string }).runState).toBe('idle')
      // a chat of Olga's alone in the same project (made before the setting would share it: moved in)
      const own = ((await (await post(page, '/api/chats', { projectId: null, title: '내 메모 정리' })).json()) as { id: string }).id
      expect((await patch(page, `/api/chats/${own}`, { projectId: id })).ok()).toBeTruthy()

      await page.goto(`/projects/${id}`)
      const shared = page.getByTestId('project-chat').filter({ hasText: '출시 일정' })
      // Olga sees the other writer only: Bob's photo and, on a computer, his name beside the people icon
      await expect(shared.locator('img')).toHaveAttribute('src', /\/api\/people\/bob\/avatar\?v=3$/)
      await expect(shared.getByTestId('shared-icon')).toBeVisible()
      if (vp.phone) await expect(shared.getByTestId('project-chat-by')).toBeHidden()
      else await expect(shared.getByTestId('project-chat-by')).toHaveText('Bob')
      await expect(shared).toHaveAccessibleName(/^(?!.*Bob.*Bob)(?!.*Olga)출시 일정.*공유 채팅 · 내가 시작함 · 참여: Bob\s*\S/)
      // two others (the list as a server with Eve writing too answers it): two faces, the most recent first, no name, no
      // "+N"
      // every chat list (the row shows the chats store's live copy, which the main list fills, over the project's list)
      const chatLists = /\/api\/chats(\/groups)?(\?.*)?$/
      const others = async (people: { id: string; name: string }[], peopleCount: number) => {
        const put = (x: unknown): void => {
          if (Array.isArray(x)) return x.forEach(put)
          if (!x || typeof x !== 'object') return
          const o = x as { id?: string; shared?: object }
          if (o.id === chatId && o.shared) o.shared = { ...o.shared, people, peopleCount }
          for (const v of Object.values(o)) put(v)
        }
        await page.unroute(chatLists)
        await page.route(chatLists, async (r) => {
          if (r.request().method() !== 'GET') return r.fallback()
          const res = await r.fetch()
          const body = (await res.json()) as unknown
          put(body)
          await r.fulfill({ response: res, json: body })
        })
        await page.reload()
      }
      await others([{ id: 'bob', name: 'Bob' }, { id: 'eve', name: 'Eve' }], 2)
      const faces = shared.getByTestId('project-chat-people')
      await expect(faces.locator('img')).toHaveAttribute('src', /\/api\/people\/bob\/avatar\?v=3$/)
      await expect(faces.locator(':scope > *')).toHaveCount(2)
      await expect(faces.locator(':scope > span').first()).toHaveText('E')
      await expect(faces).toHaveAttribute('aria-hidden', 'true')
      await expect(shared.getByTestId('project-chat-by')).toHaveCount(0)
      await expect(shared.getByTestId('project-chat-more')).toHaveCount(0)
      await expect(shared.getByTestId('shared-icon')).toBeVisible()
      // the row reads the names once, the pictures say nothing; the title first (QA TC-990)
      await expect(shared).toHaveAccessibleName(/^(?!.*Eve.*Eve)(?!.*Bob.*Bob)출시 일정.*공유 채팅 · 내가 시작함 · 참여: Bob, Eve\s*\S/)
      // the title gives way, the faces and the time keep their room; the faces overlap
      const box = (l: ReturnType<Page['getByTestId']>) => l.boundingBox().then((x) => x!)
      const [row, stack] = [await box(shared), await box(faces)]
      expect(stack.width).toBeLessThan(40)
      expect(stack.width).toBeGreaterThan(30)
      expect(row.height).toBeLessThanOrEqual(48)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      // the private chat: no faces, no name
      const mine = page.getByTestId('project-chat').filter({ hasText: '내 메모 정리' })
      await expect(mine.getByTestId('shared-icon')).toHaveCount(0)
      await expect(mine.locator('img, [data-testid="project-chat-people"], [data-testid="project-chat-by"]')).toHaveCount(0)
      if (vp.phone) {
        // the title truncates rather than squeezing the faces
        const title = shared.getByTestId('project-row-title')
        expect(await title.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
        expect((await box(faces)).width).toBeGreaterThan(30)
      } else {
        // a mouse on the faces: the names; keyboard focus on the row: the same
        await faces.hover()
        await expect(page.getByRole('tooltip')).toHaveText('내가 시작함 · 참여: Bob, Eve')
        await page.mouse.move(0, 0)
        await expect(page.getByRole('tooltip')).toHaveCount(0)
        await shared.focus()
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Tab')
        await expect(shared).toBeFocused()
        await expect(page.getByRole('tooltip')).toHaveText('내가 시작함 · 참여: Bob, Eve')
        // the next stop is the row's "…" (링크 복사): the faces' names go, that button's own tip may show
        await page.keyboard.press('Tab')
        await expect(page.getByRole('tooltip').filter({ hasText: 'Bob, Eve' })).toHaveCount(0)
      }
      await audit(page, 'project page, faces')

      // five other writers (the list as a server with more people answers it): 3 faces and "+2" on a computer, 2 and "+3"
      // on a phone, the title still the one that gives way
      await others([{ id: 'eve', name: 'Eve' }, { id: 'dev', name: 'Dev' }, { id: 'cho', name: 'Cho' }], 5)
      const five = shared.getByTestId('project-chat-people')
      await expect(five.locator(':scope > :visible')).toHaveCount(vp.phone ? 3 : 4)
      await expect(shared.getByTestId(vp.phone ? 'project-chat-more-phone' : 'project-chat-more')).toHaveText(vp.phone ? '+3' : '+2')
      await expect(shared.getByTestId(vp.phone ? 'project-chat-more' : 'project-chat-more-phone')).toBeHidden()
      await expect(shared.getByTestId('project-chat-people-label')).toHaveText('공유 채팅 · 내가 시작함 · 참여: Eve, Dev, Cho 외 2명')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (vp.phone) expect(await shared.getByTestId('project-row-title').evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
      await page.unroute(chatLists)

      // Bob's page: Olga's face (he never sees his own); a chat only he wrote in: the people icon, no face
      const solo = await sharedChat(b, id, '회의록 요약해 줘')
      await b.goto(`/projects/${id}`)
      const theirs = b.getByTestId('project-chat').filter({ hasText: '출시 일정' })
      await expect(theirs.getByTestId('project-chat-people-label')).toHaveText('공유 채팅 · Olga님이 시작함')
      await expect(theirs.locator('img')).toHaveCount(0)
      const one = b.getByTestId('project-chats').locator(`a[href="/c/${solo}"]`)
      await expect(one.getByTestId('shared-icon')).toBeVisible()
      await expect(one.getByTestId('project-chat-by')).toHaveCount(0)
      await expect(one.locator('img, [data-testid="project-chat-people"]')).toHaveCount(0)
      await expect(one).toHaveAccessibleName(/^회의록 요약해 줘\s*공유 채팅\s*\S/)
      await audit(b, 'project page, faces, a member')
      await b.context().close()
    })

    test('every chat list: the others\' faces in the Trina list, the phone\'s drawer and search; the icon while nobody else wrote; row heights kept', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      await bobHasPhoto(page.context())
      const id = await project(page)
      // a shared chat Bob wrote in too (one other writer for Olga), one only Olga wrote in, one with many others (the
      // lists as a server with more people answers them) and a private chat of hers
      const withBob = await sharedChat(page, id, '출시 일정과 안내 문구 정리해 줘')
      const b = await bob(browser)
      expect((await post(b, `/api/chats/${withBob}/messages`, { content: '안내 문구도 써 줘', clientMessageId: uuidv7() })).status()).toBe(202)
      await expect.poll(async () => ((await (await b.request.get(`/api/chats/${withBob}`)).json()) as { runState: string }).runState).toBe('idle')
      await b.context().close()
      const onlyMe = await sharedChat(page, id, '주간 보고 초안 만들어 줘')
      const many = await sharedChat(page, id, '출시 체크리스트 만들어 줘')
      const own = ((await (await post(page, '/api/chats', { projectId: null, title: '내 메모 정리' })).json()) as { id: string }).id
      expect((await post(page, `/api/chats/${own}/messages`, { content: '메모 정리해 줘', clientMessageId: uuidv7() })).status()).toBe(202)
      await expect.poll(async () => ((await (await page.request.get(`/api/chats/${own}`)).json()) as { runState: string }).runState).toBe('idle')
      const people = [{ id: 'eve', name: 'Eve' }, { id: 'dev', name: 'Dev' }, { id: 'cho', name: 'Cho' }]
      const put = (x: unknown): void => {
        if (Array.isArray(x)) return x.forEach(put)
        if (!x || typeof x !== 'object') return
        const o = x as { id?: string; shared?: object }
        if (o.id === many && o.shared) o.shared = { ...o.shared, people, peopleCount: 5 }
        for (const v of Object.values(o)) put(v)
      }
      await page.route(/\/api\/chats(\/groups)?(\?.*)?$/, async (r) => {
        if (r.request().method() !== 'GET') return r.fallback()
        const res = await r.fetch()
        const body = (await res.json()) as unknown
        put(body)
        await r.fulfill({ response: res, json: body })
      })
      await page.goto('/')
      const shots = async (name: string) => {
        const dir = process.env.SHOT_DIR
        if (!dir) return
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme })
          await page.waitForTimeout(250)
          await page.screenshot({ path: `${dir}/${name}-${vp.name}-${scheme}.png` })
        }
        await page.emulateMedia({ colorScheme: 'light' })
      }

      // the Trina list (a phone: the drawer's history)
      const rowOf = (chatId: string) => chatRow(page, { id: chatId })
      const one = await rowOf(withBob)
      await expect(one.getByTestId('chat-row-people').locator(':scope > *')).toHaveCount(1)
      await expect(one.getByTestId('chat-row-people').locator('img')).toHaveAttribute('src', /\/api\/people\/bob\/avatar\?v=3$/)
      // the faces take the project tag's place; the project is said after the names (the drawer's history has no tag)
      await expect(one.getByTestId('chat-row-people-label')).toHaveText(/^공유 채팅 · 내가 시작함 · 참여: Bob( · Launch)?$/)
      await expect(one.getByTestId('chat-row-project')).toHaveCount(0)
      await expect(one.getByTestId('chat-row-by')).toHaveCount(0)
      await expect(one.getByTestId('shared-icon')).toBeVisible()
      await expect(one.getByRole('link')).toHaveAccessibleName(/^(?!.*Bob.*Bob)공유 채팅 출시 일정과 안내 문구.*공유 채팅 · 내가 시작함 · 참여: Bob( · Launch)?$/)
      const alone = await rowOf(onlyMe)
      await expect(alone.getByTestId('shared-icon')).toBeVisible()
      await expect(alone.getByTestId('chat-row-people')).toHaveCount(0)
      const lots = await rowOf(many)
      await expect(lots.getByTestId('chat-row-people').locator(':scope > :visible')).toHaveCount(vp.phone ? 3 : 4)
      await expect(lots.getByTestId(vp.phone ? 'chat-row-more-phone' : 'chat-row-more')).toHaveText(vp.phone ? '+3' : '+2')
      await expect(lots.getByTestId('chat-row-people-label')).toHaveText(/^공유 채팅 · 내가 시작함 · 참여: Eve, Dev, Cho 외 2명( · Launch)?$/)
      await expect(lots.getByTestId('shared-icon')).toBeVisible()
      const mine = await rowOf(own)
      await expect(mine.getByTestId('shared-icon')).toHaveCount(0)
      await expect(mine.getByTestId('chat-row-people')).toHaveCount(0)
      // row heights unchanged: a row with faces is as tall as a private one; the title keeps about half the row
      const height = async (l: ReturnType<Page['getByTestId']>) => (await l.getByRole('link').boundingBox())!.height
      const base = await height(mine)
      for (const r of [one, alone, lots]) expect(Math.abs((await height(r)) - base)).toBeLessThan(1)
      // (of the row's words: the link less its padding, which keeps clear of the "···")
      const link = lots.getByRole('link')
      const inner = await link.evaluate((e) => { const s = getComputedStyle(e); return e.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) })
      const nameBox = (await link.locator('span.min-w-0.flex-1').first().boundingBox())!
      expect(nameBox.width).toBeGreaterThan(inner * 0.45)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (!vp.phone) {
        await lots.getByTestId('chat-row-people').hover()
        await expect(page.getByRole('tooltip')).toHaveText(/^내가 시작함 · 참여: Eve, Dev, Cho 외 2명( · Launch)?$/)
        await page.mouse.move(0, 0)
      }
      await audit(page, 'Trina list, faces')
      await shots('p2-trina-list')

      // the project page: the same rule
      await page.goto(`/projects/${id}`)
      const pageRow = (chatId: string) => page.getByTestId('project-chats').locator(`a[href="/c/${chatId}"]`)
      await expect(pageRow(withBob).getByTestId('project-chat-people-label')).toHaveText('공유 채팅 · 내가 시작함 · 참여: Bob')
      await expect(pageRow(onlyMe).getByTestId('shared-icon')).toBeVisible()
      await expect(pageRow(many).getByTestId('project-chat-people-label')).toHaveText('공유 채팅 · 내가 시작함 · 참여: Eve, Dev, Cho 외 2명')
      await expect(pageRow(many).getByTestId('shared-icon')).toBeVisible()
      await shots('p2-project-page')

      // search: a chat someone else wrote in shows their faces; one only I wrote in, none
      await page.goto('/')
      await openSearch(page)
      const palette = page.getByTestId('search-palette')
      await palette.locator('input').first().fill('출시')
      const hit = palette.getByRole('option').filter({ hasText: '출시 일정과 안내 문구' })
      await expect(hit.getByTestId('search-row-faces')).toBeVisible()
      await expect(hit.getByTestId('search-row-people-label')).toHaveText('공유 채팅 · 내가 시작함 · 참여: Bob')
      const hitMany = palette.getByRole('option').filter({ hasText: '출시 체크리스트' })
      await expect(hitMany.getByTestId('search-row-people-label')).toHaveText('공유 채팅 · 내가 시작함 · 참여: Eve, Dev, Cho 외 2명')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await shots('p2-search')
      await palette.locator('input').first().fill('주간')
      await expect(palette.getByRole('option').filter({ hasText: '주간 보고' })).toBeVisible()
      await expect(palette.getByRole('option').filter({ hasText: '주간 보고' }).getByTestId('search-row-faces')).toHaveCount(0)
    })

    test('the queue line while someone else is answered, and the read card answered yes and no', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const chatId = await sharedChat(page, id, '출시 일정 정리해 줘')
      await page.goto(`/c/${chatId}`)
      const b = await bob(browser)
      await b.goto(`/c/${chatId}`)
      await expect(b.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')

      // Olga's question runs: Bob's box says whose turn it is, and what he sends now waits for it (no Stop: not his)
      await b.getByTestId('composer-input').fill('@트리나 나도 물어볼게')
      await page.getByTestId('composer-input').fill('@트리나 hold 일정표 다시 봐 줘')
      await page.getByTestId('send').click()
      await expect(page.getByTestId('stop')).toBeVisible()
      const hold = b.getByTestId('composer-hold')
      await expect(hold).toHaveText('Olga님의 질문에 답하는 중이에요. 지금 보내면 답이 끝난 뒤에 보낼게요.')
      await expect(b.getByTestId('send')).toHaveCount(0)
      await expect(b.getByTestId('stop')).toHaveCount(0)
      await expect(b.getByTestId('send-later')).toBeVisible()
      await expect(b.getByTestId('composer-input')).toHaveValue('@트리나 나도 물어볼게')
      await expect(b.getByTestId('composer-input')).toHaveAccessibleDescription(/Olga님의 질문에 답하는 중이에요/)
      // the question appears for him (read again when the turn started), and the answer as it is written (QA TC-4961,
      // docs/decisions/20261118-shared-chat-live-answers.md): the first half while it is still running
      await expect(b.getByTestId('user-message').last()).toContainText('hold 일정표 다시 봐 줘')
      await expect(b.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'streaming')
      await expect(b.getByTestId('assistant-message').last()).toContainText('네, 정리했어요.')
      await expect(b.getByTestId('assistant-message').last()).not.toContainText('안내 문구는')
      await shotIf(b, 'bob-live')
      await audit(b, 'queue line')
      // the server says the same to a send or a stop of his
      const busy = await post(b, `/api/chats/${chatId}/messages`, { content: 'x', clientMessageId: uuidv7() })
      expect(busy.status()).toBe(409)
      expect(await reason(busy)).toBe('shared_chat_busy')
      const stop = await post(b, `/api/chats/${chatId}/stop`, {})
      expect(stop.status()).toBe(403)
      expect(await reason(stop)).toBe('shared_chat_runner')
      expect((await post(page, '/__test/shared-release', { chatId })).ok()).toBeTruthy()
      await expect(hold).toHaveCount(0)
      await expect(b.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      await expect(b.getByTestId('assistant-message').last()).toContainText('출시는 다음 주 화요일이에요')
      await expect(b.getByTestId('composer-input')).toHaveValue('@트리나 나도 물어볼게')
      await expect(b.getByTestId('send')).toBeEnabled()
      await b.getByTestId('composer-input').fill('')

      // the read card: Olga's to answer, Bob sees that it waits for her
      await page.getByTestId('composer-input').fill('@트리나 readcard 3분기 숫자 알려 줘')
      await page.getByTestId('send').click()
      const card = page.getByTestId('ask-card')
      await expect(card).toHaveAttribute('data-origin', 'server')
      await expect(card).toContainText('AI가 finance/2026/q3.csv를 읽으려고 해요. 이 채팅을 보는 2명 중 1명은 이곳을 열 수 없어요. 읽으면 찾은 내용이 이 채팅에 남아, 나중에 볼 수 있게 되는 사람을 포함해')
      await expect(card.getByTestId('ask-yes')).toHaveText('읽고 공유하기')
      await expect(card.getByTestId('ask-no')).toHaveText('읽지 않기')
      await audit(page, 'read card')
      await expect(hold).toHaveText('Olga님의 확인을 기다리는 중이에요.')
      await expect(b.getByTestId('ask-card')).toHaveCount(0)
      await audit(b, 'card waiting')
      // only who it waits for: nothing of the card's words on the other person's screen
      await expect(b.locator('body')).not.toContainText('읽고 공유하기')
      await card.getByTestId('ask-yes').click()
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      await expect(page.getByTestId('assistant-message').last()).toContainText('3분기 금액은 100이에요')
      await expect(hold).toHaveCount(0)
      await expect(b.getByTestId('assistant-message').last()).toContainText('3분기 금액은 100이에요')

      // answered no: the step says it was not read, and the answer does without it
      await page.getByTestId('composer-input').fill('@트리나 readcard 다시 3분기')
      await page.getByTestId('send').click()
      await page.getByTestId('ask-card').getByTestId('ask-no').click()
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      await expect(page.getByTestId('assistant-message').last()).toContainText('그 파일은 읽지 않았어요')
      await expect(b.getByTestId('assistant-message').last()).toContainText('그 파일은 읽지 않았어요')
      await b.context().close()
    })

    test('queued sends: Bob\'s message with a file waits for Olga\'s answer, two people\'s go in the order they were queued, a reload keeps them', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const chatId = await sharedChat(page, id, '출시 일정 정리해 줘')
      await page.goto(`/c/${chatId}`)
      const b = await bob(browser)
      await b.goto(`/c/${chatId}`)
      await expect(b.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')

      // Olga's question runs; Bob attaches a file from his computer and says "이것도": it waits under the conversation
      await page.getByTestId('composer-input').fill('@트리나 hold 일정표 다시 봐 줘')
      await page.getByTestId('send').click()
      await expect(b.getByTestId('composer-hold')).toBeVisible()
      await b.getByTestId('file-input').setInputFiles({ name: 'plan-v2.zip', mimeType: 'application/zip', buffer: Buffer.from('PK\u0005\u0006' + '\u0000'.repeat(18)) })
      await expect(b.getByTestId('shared-upload-line')).toBeVisible()
      await b.getByTestId('composer-input').fill('@트리나 이것도')
      // (a phone makes a new line with Enter: the clock button queues it there)
      if (vp.phone) await b.getByTestId('send-later').click()
      else await b.getByTestId('composer-input').press('Enter')
      const outbox = b.getByTestId('outbox')
      await expect(outbox.getByTestId('outbox-text')).toHaveText('@트리나 이것도')
      await expect(outbox.getByText('plan-v2.zip')).toBeVisible()
      await expect(outbox.getByTestId('outbox-upload-line')).toHaveText('프로젝트 폴더(채팅 첨부)에 저장돼요 · 2명이 볼 수 있어요')
      await expect(outbox.getByTestId('outbox-status')).toHaveText('답이 끝나면 보낼게요.')
      await expect(b.getByTestId('composer-input')).toHaveValue('')
      // Olga sees only that one message waits, never its text or file
      await expect(page.getByTestId('outbox-others')).toHaveText('1명 대기 중')
      await expect(page.getByText('이것도')).toHaveCount(0)
      await expect(page.getByText('plan-v2.zip')).toHaveCount(0)
      await audit(b, 'queued in a shared chat')
      // Olga queues one too, after Bob; the server sends Bob's first
      await page.getByTestId('composer-input').fill('@트리나 그리고 요약도')
      // (a phone makes a new line with Enter: the clock button queues it there)
      if (vp.phone) await page.getByTestId('send-later').click()
      else await page.getByTestId('composer-input').press('Enter')
      await expect(page.getByTestId('outbox').getByTestId('outbox-text')).toHaveText('@트리나 그리고 요약도')
      await expect(b.getByTestId('outbox-others')).toHaveText('1명 대기 중')
      // a reload keeps Bob's waiting message, still waiting for the answer
      await b.reload()
      await expect(b.getByTestId('outbox').getByTestId('outbox-text')).toHaveText('@트리나 이것도')
      await expect(b.getByTestId('outbox').getByTestId('outbox-status')).toHaveText('답이 끝나면 보낼게요.')
      await shotIf(b, 'bob-queued')
      await shotIf(page, 'olga-sees-count')

      expect((await post(page, '/__test/shared-release', { chatId })).ok()).toBeTruthy()
      // Bob's goes first (with its file), then Olga's in the next turn: one turn each, in order
      const questions = (p: Page) => p.getByTestId('user-message')
      await expect(questions(page).nth(2)).toContainText('이것도')
      await expect(questions(page).nth(2)).toContainText('plan-v2.zip')
      await expect(questions(page).nth(3)).toContainText('그리고 요약도')
      await expect(questions(b).nth(3)).toContainText('그리고 요약도')
      await expect(b.getByTestId('outbox')).toHaveCount(0)
      await expect(page.getByTestId('outbox')).toHaveCount(0)
      await expect(b.getByTestId('outbox-others')).toHaveCount(0)
      // one conversation, no second version made by the waiting messages
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
      await expect(page.getByTestId('branch-nav')).toHaveCount(0)
      await b.context().close()
    })

    test('live lists: the project page shows, renames and drops a chat someone else starts; a folder taken away drops it from Bob\'s lists', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      await page.goto(`/projects/${id}`)
      await expect(page.getByTestId('project-chats-empty')).toHaveText('아직 채팅이 없어요. 여기서 물어보면 멤버 모두가 봐요.')
      // Bob's window, with every frame it receives kept (from its first socket on)
      const frames: string[] = []
      const b = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', ...vp.use })).newPage()
      b.on('websocket', (ws) => ws.on('framereceived', (f) => { if (typeof f.payload === 'string') frames.push(f.payload) }))
      await signIn(b, BOB)
      // Bob starts a shared chat: Olga's open page shows it at once, with his face (chat.updated carries who wrote)
      const chatId = await sharedChat(b, id, '출시 체크리스트 만들어 줘')
      const row = page.getByTestId('project-chats').locator(`a[href="/c/${chatId}"]`)
      await expect(row).toBeVisible()
      await expect(row.getByTestId('project-chat-people-label')).toHaveText('공유 채팅 · Bob님이 시작함')
      await expect(row.getByTestId('shared-icon')).toBeVisible()
      // renamed, deleted and brought back by Bob: the row follows each
      expect((await patch(b, `/api/chats/${chatId}`, { title: '출시 체크리스트 v2' })).ok()).toBeTruthy()
      await expect(row).toContainText('출시 체크리스트 v2')
      expect((await del(b, `/api/chats/${chatId}`)).ok()).toBeTruthy()
      await expect(row).toHaveCount(0)
      expect((await post(b, `/api/chats/${chatId}/restore`, {})).ok()).toBeTruthy()
      await expect(row).toBeVisible()
      await audit(page, 'project page, a chat added live')

      // the folder is taken from everyone: Bob's project page and his chat list drop the chat (he wrote in it) without a
      // reload, and nothing of it is sent to him
      await b.goto(`/projects/${id}`)
      const bobRow = b.getByTestId('project-chats').locator(`a[href="/c/${chatId}"]`)
      await expect(bobRow).toBeVisible()
      // his chat list (he wrote in the chat) in a second window of his: the drawer on a phone
      const b2 = await b.context().newPage()
      await b2.goto('/')
      const inList = (await chatList(b2)).getByRole('listitem').filter({ hasText: '출시 체크리스트 v2' })
      await expect(inList).toHaveCount(1)
      // and the chat itself open in a third window of his
      const b3 = await b.context().newPage()
      await b3.goto(`/c/${chatId}`)
      await expect(b3.getByTestId('messages')).toContainText('출시 체크리스트 만들어 줘')
      // (b3's own list holds the chat and its socket is up: the event below reaches it)
      const b3Frames: string[] = []
      b3.on('websocket', (ws) => ws.on('framereceived', (f) => { if (typeof f.payload === 'string') b3Frames.push(f.payload) }))
      const listRead = b3.waitForResponse((r) => new URL(r.url()).pathname === '/api/chats' && r.ok() && r.text().then((x) => x.includes(chatId), () => false))
      await b3.reload()
      await expect(b3.getByTestId('messages')).toContainText('출시 체크리스트 만들어 줘')
      await listRead
      await expect.poll(() => b3Frames.length).toBeGreaterThan(0)
      const from = frames.length
      expect((await post(page, '/__test/revoke', { path: 'marketing' })).ok()).toBeTruthy()
      await expect(bobRow).toHaveCount(0)
      await expect(inList).toHaveCount(0)
      // the open chat turns at once into the page of a chat he cannot open: no old messages, no box that cannot send
      // (QA TC-961); since efcb894aa that page is Ask for access (to join the project), with nothing of the chat
      await expect(b3.getByTestId('link-access-ask')).toBeVisible()
      await expect(b3.getByTestId('link-access-ask')).not.toContainText('출시 체크리스트')
      await expect(b3.getByTestId('messages')).toHaveCount(0)
      const after = frames.slice(from).map((f) => JSON.parse(f) as { type: string; data?: { chatId?: string; change?: string; chat?: unknown } }).filter((f) => f.data?.chatId === chatId)
      expect(after.map((f) => [f.type, f.data!.change, f.data!.chat])).toEqual([['chat.updated', 'deleted', null]])
      await b.context().close()
    })

    test('the trash: a shared chat I deleted is in mine too, and comes back from there; a deleted project\'s shared chat goes to its creator\'s', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const b = await bob(browser)
      const chatId = await sharedChat(b, id, '회의록 요약해 줘')
      expect((await patch(b, `/api/chats/${chatId}`, { title: 'Bob의 회의록 요약' })).ok()).toBeTruthy()
      // Olga (she made the project) deletes Bob's shared chat from its title menu: the confirm names the trash by its name
      await page.goto(`/c/${chatId}`)
      await page.getByTestId(vp.phone ? 'chat-more' : 'chat-menu').click()
      await page.getByTestId('chat-delete').click()
      await expect(page.getByRole('dialog')).toContainText('7일 동안 "삭제한 채팅"에 있다가 완전히 지워져요.')
      await page.getByTestId('dialog-confirm').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      // her trash has it (once), and so does Bob's
      await page.goto('/trash')
      const rows = page.getByTestId('trash-list').getByRole('listitem').filter({ hasText: 'Bob의 회의록 요약' })
      await expect(rows).toHaveCount(1)
      await audit(page, 'trash, a shared chat I deleted')
      await b.goto('/trash')
      await expect(b.getByTestId('trash-list').getByRole('listitem').filter({ hasText: 'Bob의 회의록 요약' })).toHaveCount(1)
      // she brings it back: it leaves both trashes, and is in the project again
      await rows.getByRole('button', { name: '되돌리기' }).click()
      await expect(rows).toHaveCount(0)
      await b.reload()
      // loaded: its rows or the empty line
      await expect(b.getByText('삭제한 채팅이 없어요').or(b.getByTestId('trash-list').getByRole('listitem').first())).toBeVisible()
      await expect(b.getByTestId('trash-list').getByRole('listitem').filter({ hasText: 'Bob의 회의록 요약' })).toHaveCount(0)
      expect(((await (await b.request.get(`/api/chats/${chatId}`)).json()) as { projectId: string | null }).projectId).toBe(id)

      // the project is deleted: the shared chat goes to Bob's trash (not Olga's), his own without project; brought back,
      // Olga cannot open it any more
      await page.goto(`/projects/${id}`)
      await page.getByTestId('project-menu').click()
      await page.getByTestId('project-delete').click()
      await page.getByTestId('dialog-confirm').click()
      await expect(page).toHaveURL(/\/projects$/)
      await page.goto('/trash')
      // loaded: its rows or the empty line
      await expect(page.getByText('삭제한 채팅이 없어요').or(page.getByTestId('trash-list').getByRole('listitem').first())).toBeVisible()
      await expect(page.getByTestId('trash-list').getByRole('listitem').filter({ hasText: 'Bob의 회의록 요약' })).toHaveCount(0)
      await b.goto('/trash')
      const his = b.getByTestId('trash-list').getByRole('listitem').filter({ hasText: 'Bob의 회의록 요약' })
      await expect(his).toHaveCount(1)
      await his.getByRole('button', { name: '되돌리기' }).click()
      await expect(his).toHaveCount(0)
      const back = (await (await b.request.get(`/api/chats/${chatId}`)).json()) as { projectId: string | null; shared?: unknown; deletedAt: string | null }
      expect([back.projectId, back.shared, back.deletedAt]).toEqual([null, undefined, null])
      expect((await page.request.get(`/api/chats/${chatId}`)).status()).toBe(404)
      await b.context().close()
    })

    test('the refusals: what someone may not do is not offered, and the server refuses it too', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const chatId = await sharedChat(page, id, '출시 일정 정리해 줘')
      const b = await bob(browser)

      // not his: rename, delete, another answer to Olga's question; nobody's: a move
      const rename = await patch(b, `/api/chats/${chatId}`, { title: 'mine now' })
      expect([rename.status(), await reason(rename)]).toEqual([403, 'shared_chat_creator'])
      const remove = await del(b, `/api/chats/${chatId}`)
      expect([remove.status(), await reason(remove)]).toEqual([403, 'shared_chat_manage'])
      const answer = ((await (await b.request.get(`/api/chats/${chatId}/messages`)).json()) as { items: { id: string; role: string }[] }).items.find((m) => m.role === 'assistant')!
      const again = await post(b, `/api/chats/${chatId}/messages/${answer.id}/regenerate`, {})
      expect([again.status(), await reason(again)]).toEqual([403, 'shared_chat_own_messages'])
      const other = ((await (await post(page, '/api/projects', { name: 'Other', scope: 'team', folderPath: 'docs', instructions: '' })).json()) as { id: string }).id
      const move = await patch(page, `/api/chats/${chatId}`, { projectId: other })
      expect([move.status(), await reason(move)]).toEqual([409, 'shared_chat_move'])
      await page.goto(`/c/${chatId}`)

      // a send refused in the moment (someone else's question began just before): it waits under the conversation like
      // any message sent during an answer (kept by the server), nothing shows as failed, and the server sends it once
      // that answer has ended
      await page.route(`**/api/chats/${chatId}/messages`, (r) => r.request().method() === 'POST'
        ? r.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'Bob님의 질문에 답하는 중이에요. 끝나면 보낼 수 있어요.', params: { reason: 'shared_chat_busy' } } } })
        : r.fallback())
      expect((await post(b, `/api/chats/${chatId}/messages`, { content: 'hold 일정표 다시 봐 줘', clientMessageId: uuidv7() })).status()).toBe(202)
      await page.getByTestId('composer-input').fill('@트리나 하나 더')
      // (once this window has heard of Bob's turn, the button is "send when the answer is done")
      await page.getByTestId('send').or(page.getByTestId('send-later')).click()
      await expect(page.getByTestId('outbox').getByTestId('outbox-text')).toHaveText('@트리나 하나 더')
      await expect(page.getByTestId('composer-input')).toHaveValue('')
      await expect(page.getByTestId('user-text').filter({ hasText: '하나 더' })).toHaveCount(0)
      await expect(page.getByTestId('send-failed')).toHaveCount(0)
      await audit(page, 'refused send')
      await page.unroute(`**/api/chats/${chatId}/messages`)
      expect((await post(page, '/__test/shared-release', { chatId })).ok()).toBeTruthy()
      await expect(page.getByTestId('user-text').last()).toHaveText('@트리나 하나 더')
      await expect(page.getByTestId('user-message')).toHaveCount(3)
      await expect(page.getByTestId('outbox')).toHaveCount(0)
      await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')

      // deleting the project says its shared chat goes to its creator's trash, by the trash's name; no red line
      await page.goto(`/projects/${id}`)
      await page.getByTestId('project-menu').click()
      await page.getByTestId('project-delete').click()
      await expect(page.getByRole('dialog')).toContainText('프로젝트만 지워지고 폴더와 내 채팅은 그대로 남아요. 공유 채팅은 7일 동안 만든 사람의 "삭제한 채팅"에 있어요.')
      await expect(page.getByTestId('project-delete-shared')).toHaveCount(0)
      await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
      // a project in place keeps its folder (docs/DECISIONS.md "Projects live only in projects/"): no folder to choose;
      // an admin reads in the members dialog (who sees it, in the title row) that this older project is outside
      // projects/, with the way to where its members are changed
      await page.getByTestId('project-menu').click()
      await page.getByTestId('project-edit').click()
      await expect(page.getByTestId('project-folder-choose')).toHaveCount(0)
      await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
      await expect(page.getByTestId('project-share')).toHaveCount(0)
      await page.getByTestId('project-who-sees').click()
      await expect(page.getByRole('dialog').getByTestId('project-members-locked')).toContainText('관리자 › 폴더 권한')
      await expect(page.getByRole('dialog').getByTestId('project-members-locked').getByRole('link')).toHaveAttribute('href', /^\/admin\/folders\?folder=/)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // safe operations (1A): a shared chat is read-only, and says where to ask instead
      expect((await post(page, '/__test/confidential', { all: true })).ok()).toBeTruthy()
      await b.goto(`/c/${chatId}`)
      await expect(b.getByTestId('shared-safe-ops')).toHaveText('이 팀의 보안 설정 때문에 공유 채팅을 이어갈 수 없어요. 내 채팅에서 물어봐 주세요.')
      await expect(b.getByTestId('composer-input')).toHaveCount(0)
      const blocked = await post(b, `/api/chats/${chatId}/messages`, { content: 'x', clientMessageId: uuidv7() })
      expect([blocked.status(), await reason(blocked)]).toEqual([409, 'safe_ops'])
      await audit(b, 'safe operations')
      await b.context().close()
    })

    test('a file from the computer in a project\'s new chat: saved in the project folder, one line says so; ✕ before sending puts it in the trash; sent, Bob sees it', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      await page.goto(`/projects/${id}`)
      const memo = { name: '견적 메모.txt', mimeType: 'text/plain', buffer: Buffer.from('acme quote notes') }
      const chip = page.getByTestId('attachment-chip')
      const line = page.getByTestId('shared-upload-line')
      // Olga and Bob read marketing/: the count is the one the line under the box gives
      await expect(boxLine(page)).toHaveAccessibleDescription('지금 시작하는 채팅은 이 프로젝트의 2명이 보고 이어 쓸 수 있어요.')
      // 📎 > from the computer (the file input behind it): the chip as usual, one line under it, no refusal
      await page.getByTestId('file-input').setInputFiles(memo)
      await expect(chip).toHaveAttribute('data-status', 'done')
      await expect(chip).toContainText('견적 메모.txt')
      await expect(line).toHaveText('프로젝트 폴더(채팅 첨부)에 저장돼요 · 2명이 볼 수 있어요')
      await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0)
      const folder = async () => ((await (await page.request.get(`/api/files/tree?path=${encodeURIComponent('marketing/채팅 첨부')}`)).json()) as { entries: { name: string }[] }).entries.map((e) => e.name)
      expect(await folder()).toEqual(['견적 메모.txt'])
      await audit(page, 'project box with a file from the computer')

      // ✕ before sending: the chip and the line go, the file goes to the trash (the button says so)
      await page.getByRole('button', { name: '견적 메모.txt 빼기 · 프로젝트 폴더에 저장된 파일은 휴지통으로 가요' }).click()
      await expect(chip).toHaveCount(0)
      await expect(line).toHaveCount(0)
      await expect.poll(folder).toEqual([])
      const trash = ((await (await page.request.get('/api/files/trash')).json()) as { items: { originalPath: string }[] }).items.map((x) => x.originalPath)
      expect(trash).toContain('marketing/채팅 첨부/견적 메모.txt')

      // again, and sent: the question carries it as a team file of the project folder, and Bob opens the chat with it
      await page.getByTestId('file-input').setInputFiles(memo)
      await expect(chip).toHaveAttribute('data-status', 'done')
      await page.getByTestId('composer-input').fill('이 메모로 견적서 초안 써 줘')
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\//)
      const chatId = new URL(page.url()).pathname.split('/').at(-1)!
      await expect(page.getByTestId('user-message').locator('[data-source="team"]')).toContainText('견적 메모.txt')
      const b = await bob(browser)
      await b.goto(`/c/${chatId}`)
      await expect(b.getByTestId('user-message').locator('[data-source="team"]')).toContainText('견적 메모.txt')
      // in the chat itself the same: a second file goes there too, with the line; a taken name gets " (2)"
      await b.getByTestId('file-input').setInputFiles(memo)
      await expect(b.getByTestId('attachment-chip')).toContainText('견적 메모 (2).txt')
      await expect(b.getByTestId('shared-upload-line')).toHaveText('프로젝트 폴더(채팅 첨부)에 저장돼요 · 2명이 볼 수 있어요')
      await audit(b, 'shared chat box with a file from the computer')
      await b.context().close()
    })

    test('an answer hidden from a later reader: one faint line in its place, nothing else of it', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page)
      const chatId = await sharedChat(page, id, '예산 정리해 줘')
      // Bob joined later and cannot open what the answer used: the server sends it withheld (Message.withheld; the mock
      // keeps no read records, so the answer is made so here, in the server's shape: docs/DECISIONS.md "People who see a
      // shared chat later")
      const b = await bob(browser)
      await b.route(new RegExp(`/api/chats/${chatId}/messages(\\?.*)?$`), async (r) => {
        if (r.request().method() !== 'GET') return r.fallback()
        const res = await r.fetch()
        const body = (await res.json()) as { items: Record<string, unknown>[] }
        for (const m of body.items) if (m.role === 'assistant') { Object.assign(m, { content: '', steps: [], files: null, model: null, engine: null, error: null, withheld: true }); delete m.sourceCount; delete m.receipt }
        await r.fulfill({ response: res, json: body })
      })
      await b.goto(`/c/${chatId}`)
      await expect(b.getByTestId('user-message')).toHaveCount(1)
      await expect(b.getByTestId('answer-withheld')).toHaveText('볼 수 없는 자료를 참고한 답이라 가려졌어요')
      const answer = b.getByTestId('assistant-message')
      for (const id of ['answer-actions', 'regenerate', 'share-to-room', 'suggest-skill', 'answer-sources']) await expect(answer.getByTestId(id)).toHaveCount(0)
      // the question stays, with who asked
      await expect(runHead(b.getByTestId('user-message'))).toContainText('Olga')
      await audit(b, 'shared chat, an answer hidden from me')
      const dir = process.env.SHOT_DIR
      if (dir) await b.screenshot({ path: `${dir}/withheld-${vp.name}.png` })
      await b.context().close()
    })

    // docs/DECISIONS.md "Who sees it, always": the line under the box always says who sees the chat, and opens the members
    // dialog for whoever may change them while the chat is shared. SHOT_DIR=<dir> saves light and dark screenshots.
    test('who sees it, always: only me, a member added from the line makes it 2, a member alone in projects/ reads 나만 봐요', async ({ page, browser }) => {
      const shots = async (p: Page, name: string) => {
        const dir = process.env.SHOT_DIR
        if (!dir) return
        for (const scheme of ['light', 'dark'] as const) {
          await p.emulateMedia({ colorScheme: scheme })
          await p.waitForTimeout(200)
          await p.screenshot({ path: `${dir}/who-sees-${name}-${vp.name}-${scheme}.png` })
        }
        await p.emulateMedia({ colorScheme: 'light' })
      }
      await reset(page)
      await signIn(page)
      // a team project of Olga (the owner) with nobody else in it, its chats shared
      const id = ((await (await post(page, '/api/projects', { name: 'Solo', scope: 'team', instructions: '' })).json()) as { id: string }).id
      expect((await patch(page, `/api/projects/${id}`, { shareChats: true })).ok()).toBeTruthy()
      await page.goto(`/projects/${id}`)
      await expect(boxLine(page)).toHaveAccessibleDescription('새 채팅은 나만 볼 수 있어요.')
      // the title row says the same words
      await expect(page.getByTestId('project-who-sees')).toHaveText('나만 봐요')
      // one quiet chip in the box's row (QA TC-1401), on a phone too: no taller than the row's other buttons
      await expect(page.getByTestId('composer-tools').getByTestId('only-me-toggle')).toBeVisible()
      expect((await boxLine(page).boundingBox())!.height).toBeLessThanOrEqual(36)
      await audit(page, 'project box, only me')
      await shots(page, 'project-only-me')
      // Olga may change the members: Share in the title row opens the dialog; Bob added (one press)
      await page.getByTestId('project-share').click()
      await expect(page.getByTestId('project-members-dialog')).toBeVisible()
      await page.getByTestId('project-participants-search').fill('Bob')
      await page.getByTestId('participant-add-user-bob').click()
      // one press (QA TC-3092): only people added, what they will see in place
      await expect(page.getByTestId('project-widen-inline')).toBeVisible()
      await page.getByTestId('project-members-save').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(boxLine(page)).toHaveAccessibleDescription('지금 시작하는 채팅은 이 프로젝트의 2명이 보고 이어 쓸 수 있어요.')
      // the title row: its members' faces (Olga and Bob)
      await expect(page.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(2)

      // the open chat has no line under the box (a group chat); the header's Share opens the same dialog: Bob out again,
      // only me, and then the line says so
      await page.getByTestId('composer-input').fill('주간 보고 정리해 줘')
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
      await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
      await expect(page.getByTestId('who-sees')).toHaveCount(0)
      await shots(page, 'chat-two')
      // (a phone: the faces, its header has no Share icon)
      await page.getByTestId(vp.phone ? 'chat-header-open' : 'chat-share').click()
      await page.getByTestId('participant-remove-user-bob').click()
      await page.getByTestId('project-members-save').click()
      // taking Bob out asks first, by name (QA TC-1067)
      await page.getByTestId('dialog-confirm').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(seenLine(page)).toHaveText(vp.phone ? '이 채팅은 나만 볼 수 있어요.' : `${FOOTER_START} 이 채팅은 나만 볼 수 있어요.`)
      await audit(page, 'shared chat, only me')

      // a chat without a project: only me, nothing to open (a phone's new chat is /new)
      await page.goto(vp.phone ? '/new' : '/')
      await page.getByTestId('composer-input').fill('혼자 볼 메모')
      await page.getByTestId('send').click()
      await expect(page).toHaveURL(/\/c\/[0-9a-f-]+$/)
      await expect(seenLine(page)).toHaveText(vp.phone ? '이 채팅은 나만 볼 수 있어요.' : `${FOOTER_START} 이 채팅은 나만 볼 수 있어요.`)
      await expect(seenLine(page).getByRole('button')).toHaveCount(0)
      await shots(page, 'chat-only-me')

      // Bob alone in a shared project of his: members only (docs/DECISIONS.md "Project contents only for members"), so
      // the owner does not see it, and it says "나만 봐요" ("나와 관리자만" is only for a project made before outside projects/)
      const b = await bob(browser)
      const H = { [CSRF_HEADER]: '1' }
      const own = ((await (await b.request.post('/api/projects', { headers: H, data: { name: 'Solo Bob', scope: 'team', instructions: '' } })).json()) as { id: string }).id
      expect((await b.request.patch(`/api/projects/${own}`, { headers: H, data: { shareChats: true } })).ok()).toBeTruthy()
      await b.goto(`/projects/${own}`)
      await expect(boxLine(b)).toHaveAccessibleDescription('새 채팅은 나만 볼 수 있어요.')
      await expect(b.getByTestId('project-who-sees')).toHaveText('나만 봐요')
      await shots(b, 'project-member-alone')
      // Bob in Olga's project (Olga changes its members): the faces, no Share
      const theirs = ((await (await post(page, '/api/projects', { name: 'With Bob', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: 'bob' }] })).json()) as { id: string }).id
      expect((await patch(page, `/api/projects/${theirs}`, { shareChats: true })).ok()).toBeTruthy()
      await b.goto(`/projects/${theirs}`)
      await expect(boxLine(b)).toHaveAccessibleDescription('지금 시작하는 채팅은 이 프로젝트의 2명이 보고 이어 쓸 수 있어요.')
      await expect(b.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(2)
      await expect(b.getByTestId('project-share')).toHaveCount(0)
      await audit(b, 'project box, a member who cannot change the members')
      await b.context().close()
    })
  })
}
