// A file in 드라이브 on a phone (phone review 12-11, 390 with touch):
// - 트리나에게 묻기 opens a new chat with the file on the 트리나 tab: the bar marks 트리나 and a tap on 드라이브 shows
//   드라이브 again, not 트리나's page (it opened inside 드라이브's stack: 트리나 on screen with 드라이브 marked, a second
//   tap needed; lib/screenHistory.ts openOnAi);
// - the preview's ⋯ offers "Add to <chat>" only for the chat the file was opened from: from 드라이브 none, though a chat
//   was made earlier in this tab (it offered "Reply with exactly one word: pong" 채팅 left on another screen;
//   lib/teamAttach.ts currentChatTarget).
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { openTab, tabButton } from './nav'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const SHOTS = process.env.SHOTS_DIR ?? 'test-results'
const row = (page: Page, name: string) => page.getByTestId('file-row').filter({ hasText: name })

test("a file's ⋯ offers only the chat it came from; 트리나에게 묻기 switches to the 트리나 tab and 드라이브 keeps its own", async ({ page }) => {
  await reset(page)
  await signIn(page)
  expect((await page.request.post('/__test/file', { headers: { [CSRF_HEADER]: '1' }, data: { path: 'shared/ask/note.md', text: '# Note\n\nhello\n' } })).ok()).toBeTruthy()

  // a chat of mine, and a file opened from its answer: its ⋯ adds the file to that chat
  await page.getByTestId('composer-input').fill('sources: 3분기 매출 정리해 줘')
  await page.getByTestId('send').click()
  await expect(page).toHaveURL(/\/c\//)
  const answer = page.getByTestId('assistant-message').last()
  await expect(answer).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
  const box = answer.getByTestId('answer-sources')
  await box.getByRole('button', { name: /참고한 파일/ }).click()
  await box.getByTestId('answer-source').nth(0).getByTestId('answer-source-loc').nth(0).click()
  const panel = page.getByTestId('file-panel')
  await expect(panel.getByTestId('file-panel-title')).toHaveText('report.pdf')
  await panel.getByTestId('file-panel-more').click()
  await expect(page.getByTestId('file-more-add-to-chat')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('file-more-add-to-chat')).toHaveCount(0)

  // 드라이브: a file there offers no chat to add to (the chat above is another screen's)
  await page.goto('/files?path=shared%2Fask')
  await row(page, 'note.md').getByRole('button').first().click()
  await expect(panel.getByTestId('file-panel-title')).toHaveText('note.md')
  await panel.getByTestId('file-panel-more').click()
  await expect(page.getByTestId('file-more-download')).toBeVisible()
  await expect(page.getByTestId('file-more-add-to-chat')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/file-more-from-drive-390.png` })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('file-more-download')).toHaveCount(0)

  // 트리나에게 묻기: the 트리나 tab, marked, with the file in its box
  await panel.getByTestId('file-ask-ai').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(tabButton(page, 'ai')).toHaveAttribute('aria-current', 'page')
  await expect(tabButton(page, 'files')).not.toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('attachment-chip').filter({ hasText: 'note.md' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/file-ask-trina-390.png` })

  // one tap on 드라이브: 드라이브 again (its folder), marked; 트리나 keeps its page
  await openTab(page, 'files')
  await expect(page).toHaveURL(/\/files/)
  await expect(tabButton(page, 'files')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('composer')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/file-ask-back-to-drive-390.png` })
  await openTab(page, 'ai')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('attachment-chip').filter({ hasText: 'note.md' })).toBeVisible()
})
