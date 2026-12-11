// The header of a chat someone shared with me by name or group (components/chat/SharedChat.tsx SharedByLine; plan
// docs/AGENTS/plan/20261121-0510-shared-chat-header-sharer.md): its name, truncated on one line with the whole name as
// a tooltip, and "{name}님이 공유" with their face after the title on a computer. A phone has no such line (QA 12-11: in a
// shared chat's header, next to its people icon, the line ran into the first message): the bar stays one 48px line and
// the people icon opens who sees it, whose list names who started it. Its creator sees no "shared by"; a shared project chat keeps
// "Project / Title" and nothing new; both stay one 48px bar. At 1440 and 390 px wide; SHOTS_DIR=<dir> takes each header light and dark.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }
const LONG = '3분기 예산 질문과 다음 달 마케팅 캠페인 일정, 그리고 새 직원 온보딩 체크리스트까지 한 번에 정리하기'

async function shots(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR
  if (!dir) return
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${dir}/${name}-${scheme}.png`, clip: { x: 0, y: 0, width: page.viewportSize()!.width, height: 160 } })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** a chat of the signed-in person with one answer, named */
async function chatOf(page: Page, title: string, projectId?: string) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: projectId ? { projectId } : {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '예산 요약해 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  expect((await page.request.patch(`/api/chats/${chat.id}`, { headers: H, data: { title } })).ok()).toBeTruthy()
  return chat.id
}
async function shareWithBob(page: Page, chatId: string) {
  const subjects = [{ subjectType: 'user', subjectId: 'bob' }]
  const p = (await (await page.request.post(`/api/chats/${chatId}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey?: string }
  expect((await page.request.put(`/api/chats/${chatId}/audience`, { headers: H, data: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })).ok()).toBeTruthy()
}
async function open(page: Page, chatId: string) {
  await page.goto(`/c/${chatId}`)
  await expect(page.getByTestId('assistant-message')).toHaveAttribute('data-status', 'done')
  await expect(page.getByTestId('chat-title')).toBeVisible()
}

for (const vp of [{ name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }, { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } }]) {
  test.describe(`a shared chat's header at ${vp.name}`, () => {
    test.use(vp.use)

    async function bob(browser: Browser) {
      const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ko-KR', ...vp.use })
      const page = await ctx.newPage()
      await signIn(page, BOB)
      return page
    }
    /** the header is one bar of this height (48px), the title on one line */
    async function oneBar(page: Page, height = 48) {
      expect(Math.round((await page.getByTestId('chat-bar').boundingBox())!.height)).toBe(height)
      const title = page.getByTestId('chat-title')
      const lineHeight = await title.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 20)
      expect((await title.locator('span').first().boundingBox())!.height).toBeLessThanOrEqual(lineHeight + 2)
    }
    test('a recipient sees the title and who shared it; its creator does not', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const chatId = await chatOf(page, LONG)
      await shareWithBob(page, chatId)

      const b = await bob(browser)
      await open(b, chatId)
      await shots(b, `sharer-recipient-${vp.name}`)
      // the whole name as the title's tooltip, truncated on one line
      await expect(b.getByTestId('chat-title').locator('[title]').first()).toHaveAttribute('title', LONG)
      const by = b.getByTestId('chat-shared-by')
      // a group chat: the faces of who sees it, no people icon (plan *-chat-header-faces.md)
      await expect(b.getByTestId('chat-header-face')).toHaveCount(2)
      await expect(b.getByTestId('chat-shared')).toHaveCount(0)
      await oneBar(b)
      // the messages start below the bar: nothing of the header runs into them (QA 12-11, a phone in dark)
      const bar = (await b.getByTestId('chat-bar').boundingBox())!
      expect((await b.getByTestId('messages').boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height - 0.5)
      if (vp.phone) {
        // a phone: no line; the faces open who sees it, which names who started it
        await expect(by).toHaveCount(0)
        await b.getByTestId('chat-header-open').click()
        await expect(b.getByRole('dialog')).toContainText('Olga')
        await expect(b.getByRole('dialog')).toContainText('이 채팅을 시작함')
        await b.keyboard.press('Escape')
        await expect(b.getByRole('dialog')).toHaveCount(0)
      } else {
        // a computer: in the title's row
        await expect(by).toBeVisible()
        await expect(by.locator('.truncate')).toHaveText('Olga님이 공유')
        await expect(by).toHaveAttribute('title', 'Olga님이 공유')
        const titleBox = (await b.getByTestId('chat-title').boundingBox())!
        const byBox = (await by.boundingBox())!
        expect(Math.abs(byBox.y + byBox.height / 2 - (titleBox.y + titleBox.height / 2))).toBeLessThan(4)
      }
      // the header's words name nobody but who shared it (the faces' label names who sees it, for a screen reader)
      await expect(b.getByTestId('chat-title')).not.toContainText('Bob')
      if (!vp.phone) await expect(b.getByTestId('chat-shared-by')).not.toContainText('Bob')
      // the title still opens its menu (a phone: the ⋯); 링크 복사 is in the who-sees dialog the faces open, not here
      // (docs/decisions/20261212-ux-cuts-chat.md)
      await b.getByTestId(vp.phone ? 'chat-more' : 'chat-menu').click()
      await expect(b.getByTestId('chat-hide')).toBeVisible()
      await expect(b.getByTestId('chat-copy-link')).toHaveCount(0)
      await b.keyboard.press('Escape')
      await b.context().close()

      // the creator: no "shared by"
      await open(page, chatId)
      // the faces; Share on a computer, a phone's is in who sees it
      await expect(page.getByTestId('chat-header-face')).toHaveCount(2)
      await expect(page.getByTestId('chat-shared')).toHaveCount(0)
      await expect(page.getByTestId('chat-share')).toHaveCount(vp.phone ? 0 : 1)
      await expect(page.getByTestId('chat-shared-by')).toHaveCount(0)
      await oneBar(page)
      await shots(page, `sharer-creator-${vp.name}`)
    })

    test('a shared project chat keeps "Project / Title" and nothing new', async ({ page, browser }) => {
      await reset(page)
      await signIn(page)
      const r = await page.request.post('/api/projects', { headers: H, data: { name: 'Launch', scope: 'team', folderPath: 'marketing', instructions: '' } })
      expect(r.status()).toBe(201)
      const projectId = ((await r.json()) as { id: string }).id
      expect((await page.request.patch(`/api/projects/${projectId}`, { headers: H, data: { shareChats: true } })).ok()).toBeTruthy()
      const chatId = await chatOf(page, '런칭 일정 정리', projectId)

      const b = await bob(browser)
      await open(b, chatId)
      // (a phone: no project chip, the title gets the room; the project is in the title's menu: QA 12-11)
      if (vp.phone) await expect(b.getByTestId('chat-project')).toHaveCount(0)
      else await expect(b.getByTestId('chat-project')).toHaveText('Launch')
      await expect(b.getByTestId('chat-title')).toContainText('런칭 일정 정리')
      await expect(b.getByTestId('chat-shared-by')).toHaveCount(0)
      await oneBar(b)
      await shots(b, `sharer-project-${vp.name}`)
      // a phone (no "shared by" line anywhere): the header's faces (a group chat) or people mark still open who sees it
      if (vp.phone) {
        const mark = b.getByTestId('chat-bar').locator('[data-testid="chat-header-open"], [data-testid="chat-shared"], [data-testid="chat-share"]').first()
        await expect(mark).toBeVisible()
        await mark.click()
        // a shared project chat: its project's members (the chat's people)
        await expect(b.getByRole('dialog')).toBeVisible()
        await expect(b.getByRole('dialog').getByRole('heading')).toContainText('Launch')
      }
      await b.context().close()
    })
  })
}
