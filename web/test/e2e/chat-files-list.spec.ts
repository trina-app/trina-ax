// "이 채팅의 파일 (N)" with a long list (plan docs/AGENTS/plan/20261212-0010-chat-files-drive-list.md;
// components/chat/WorkCard.tsx WorkFilesSheet), against the mock: a chat of Olga's only she sees, whose answer saved
// marketing/report.md, plus 140 more saved files read into the same answer (the card reads the messages on screen).
// The list: one line per file (the shared ListRow, Drive's type icon, the date at the end), no "트리나" under every
// name, a name search at the top, "폴더에서 보기" in the title row; a row opens the file beside the chat (1440) or its
// preview (390). 1440: a wider dialog; 390: a full-height sheet whose rows are big enough to tap.
// SHOTS_DIR=<folder> (and SHOTS_TAG=<before|after>): screenshots at 1440 and 390, light and dark.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const H = { [CSRF_HEADER]: '1' }
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS_DIR) return
  // the dialog's pop-in done first
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))))
  await page.screenshot({ path: `${process.env.SHOTS_DIR}/${process.env.SHOTS_TAG ?? 'after'}-${name}.png` })
}

/** 140 more names, as a real chat's: decks, profiles, pages, a licence and a font among them */
const EXTRA = Array.from({ length: 140 }, (_, i) => {
  const kinds = ['company-profile.pdf', 'deck.html', '기획안.md', 'budget.xlsx', 'LICENSE.txt', 'PretendardVariable.woff2', 'photo.png']
  return `marketing/f${String(i).padStart(3, '0')}-${kinds[i % kinds.length]}`
})

async function chatWith141Files(page: Page) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '이번 주 files 정리해 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
  await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  const answerId = msgs.items.find((m) => m.role === 'assistant')!.id
  await page.route(`**/api/chats/${chat.id}/messages*`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    const body = (await res.json()) as { items: { id: string; files?: { saved: { path: string; action: string }[]; conflicts?: unknown[]; rejected?: unknown[] } | null }[] }
    // older first: the answer's own report.md stays the newest
    for (const m of body.items) if (m.id === answerId) m.files = { conflicts: [], rejected: [], ...(m.files ?? {}), saved: [...EXTRA.map((path) => ({ path, action: 'create' })), ...(m.files?.saved ?? [])] }
    await route.fulfill({ response: res, json: body })
  })
  return chat.id
}

async function openList(page: Page, phone: boolean) {
  if (phone) await page.getByTestId('work-card-button').click()
  const card = page.getByTestId(phone ? 'work-card-sheet' : 'work-card')
  await expect(card.getByTestId('work-card-files-count')).toHaveText('141')
  await card.getByTestId('work-card-all-files').click()
  const list = page.getByTestId('work-files-sheet')
  await expect(list).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('이 채팅의 파일 (141)')
  return list
}

test.beforeEach(async ({ page }) => {
  await reset(page)
})

for (const [name, viewport] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${name} ${scheme}: 141 files as one-line rows, searchable, 폴더에서 보기 in reach, a row opens the file`, async ({ page }) => {
      const phone = name === '390'
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize(viewport)
      await signIn(page)
      const chatId = await chatWith141Files(page)
      await page.goto(`/c/${chatId}`)
      await expect(page.getByTestId('assistant-message').first()).toBeVisible()
      const list = await openList(page, phone)
      await shot(page, `chat-files-${name}-${scheme}`)

      // every file, newest first (the answer's own report.md came last), each one line: no "트리나" under the names
      const rows = list.getByTestId('chat-file-row')
      await expect(rows).toHaveCount(141)
      await expect(rows.first()).toContainText('report.md')
      await expect(list.getByText('트리나', { exact: true })).toHaveCount(0)
      const box = (await rows.nth(1).boundingBox())!
      if (phone) expect(box.height).toBeGreaterThanOrEqual(44)
      else expect(box.height).toBeLessThanOrEqual(40)
      // the dialog: wider than the old 480 px on a computer; the whole height on a phone
      const dialog = (await page.getByRole('dialog').boundingBox())!
      if (phone) expect(dialog.height).toBeGreaterThan(844 * 0.85)
      else expect(dialog.width).toBeGreaterThan(560)
      // 폴더에서 보기: in the title row beside ×, in reach without scrolling 141 rows, and nothing at the bottom
      const folder = page.getByTestId('chat-files-open-folder')
      await expect(folder).toBeInViewport()
      const head = (await page.getByRole('dialog').locator('h2').boundingBox())!
      const at = (await folder.boundingBox())!
      expect(Math.abs(at.y + at.height / 2 - (head.y + head.height / 2))).toBeLessThan(8)
      await expect(page.getByTestId('modal-footer')).toBeHidden()

      // the search stays at the top while the list scrolls under it, nothing showing through above it
      const search = list.getByTestId('chat-files-search')
      const top = (await search.boundingBox())!.y
      await rows.nth(60).scrollIntoViewIfNeeded()
      await expect(search).toBeInViewport()
      expect(Math.abs((await search.boundingBox())!.y - top)).toBeLessThan(2)
      await shot(page, `chat-files-${name}-${scheme}-scrolled`)

      // search by name: a few letters, case aside; nothing matching says so; clearing brings all back
      await search.fill('LICENSE')
      await expect(rows).toHaveCount(20)
      await search.fill('REPORT')
      await expect(rows).toHaveCount(1)
      await expect(rows.first().locator('mark')).toHaveText('report')
      await shot(page, `chat-files-${name}-${scheme}-search`)
      await search.fill('없는파일')
      await expect(rows).toHaveCount(0)
      await expect(list.getByTestId('chat-files-none')).toBeVisible()
      await search.fill('')
      await expect(rows).toHaveCount(141)

      // a row opens the file as Drive does, and the dialog goes
      await search.fill('report')
      await rows.first().click()
      await expect(list).toHaveCount(0)
      await expect(page.getByTestId('file-panel').or(page.getByTestId('side-panel')).or(page.getByTestId('file-preview')).first()).toBeVisible()
    })
  }
}
