// UX cuts in the chat (docs/decisions/20261212-ux-cuts-chat.md), at 1440 and 390: a phone answer's row is 복사 and a ⋯
// that opens the long-press sheet (텍스트 선택 in it), a computer's row keeps every action; an artifact's card says its
// folder and the answer has no second "파일 1개 저장"; a new chat's title menu has no 상단에 고정.
// UXCUTS_SHOTS=<dir>: screenshots.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const H = { [CSRF_HEADER]: '1' }
const SHOTS = process.env.UXCUTS_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

async function chatWithAnswer(page: Page) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: 'Which seal goes on the quote?', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  return { chatId: chat.id, answerId: msgs.items.find((m) => m.role === 'assistant')!.id }
}

const VPS = [
  { name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } },
  { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' as const, reducedMotion: 'reduce' as const } },
]

for (const vp of VPS) {
  test.describe(`at ${vp.name} px`, () => {
    test.use(vp.use)

    test("the newest answer's row: a phone shows 복사 and ⋯ (the sheet), a computer every action", async ({ page }) => {
      await reset(page)
      await signIn(page)
      const { chatId, answerId } = await chatWithAnswer(page)
      await page.goto(`/c/${chatId}`)
      const answer = page.locator(`[data-message-id="${answerId}"]`)
      await expect(answer.getByTestId('answer-actions')).toBeVisible()
      const clip = (id: string) => answer.getByTestId(id).evaluate((e) => getComputedStyle(e).clipPath)
      expect(await clip('answer-actions-tap')).not.toBe('inset(50%)')
      await expect(answer.getByTestId('answer-actions-tap').getByRole('button')).toBeVisible()
      if (vp.phone) {
        // the rest of the row out of sight (still read by a screen reader); the model's name too
        expect(await clip('answer-actions-tap-more')).toBe('inset(50%)')
        const more = answer.getByTestId('answer-actions-more')
        await expect(more).toBeVisible()
        await expect(more).toHaveAccessibleName('메시지 메뉴')
        const box = (await more.boundingBox())!
        expect(box.height).toBeGreaterThanOrEqual(44)
        await shot(page, `a-answer-row-${vp.name}`)
        await more.tap()
        const sheet = page.getByRole('menu', { name: '메시지 메뉴' })
        await expect(sheet).toBeVisible()
        await expect(sheet.getByTestId('message-select-text')).toBeVisible()
        await expect(sheet.getByTestId('side-answer-regenerate')).toBeVisible()
        await shot(page, `a-answer-sheet-${vp.name}`)
        await page.keyboard.press('Escape')
        await expect(sheet).toHaveCount(0)
      } else {
        // a computer: unchanged, every action in the row and no ⋯
        expect(await clip('answer-actions-tap-more')).not.toBe('inset(50%)')
        await expect(answer.getByTestId('regenerate')).toBeVisible()
        await expect(answer.getByTestId('answer-actions-more')).toBeHidden()
        await shot(page, `a-answer-row-${vp.name}`)
      }
      // the title menu: no 상단에 고정 (the chat list's)
      await page.getByTestId('chat-menu').click()
      await expect(page.getByTestId('chat-copy-link')).toBeVisible()
      await expect(page.getByTestId('chat-pin')).toHaveCount(0)
      await shot(page, `a-title-menu-${vp.name}`)
    })

    test("an artifact's card says its folder; no second \"파일 1개 저장\" for it, an edit keeps the list", async ({ page }) => {
      await reset(page)
      await signIn(page)
      await page.getByTestId('composer-input').fill('/tdeck 주간 영업 보고')
      await page.getByTestId('send').click()
      const answer = page.locator('[data-testid="assistant-message"][data-status="done"]')
      await expect(answer).toHaveCount(1, { timeout: 20_000 })
      const card = answer.getByTestId('artifact-doc-card')
      await expect(card).toBeVisible()
      await expect(card.getByTestId('artifact-doc-card-line')).toHaveText('슬라이드 · v1 · 내 파일 › 아티팩트')
      await expect(answer.getByTestId('file-summary')).toHaveCount(0)
      await card.scrollIntoViewIfNeeded()
      await shot(page, `a-artifact-card-${vp.name}`)
      // version 2 changes the file: its list stays ("수정")
      await page.getByTestId('composer-input').fill('/tdeck 주간 영업 보고')
      await page.getByTestId('send').click()
      await expect(answer).toHaveCount(2, { timeout: 20_000 })
      await expect(answer.last().getByTestId('artifact-doc-card-line')).toHaveText('슬라이드 · v2 · 내 파일 › 아티팩트')
      await expect(answer.last().getByTestId('file-summary')).toBeVisible()
    })
  })
}
