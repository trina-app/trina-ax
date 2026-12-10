// An answer that reached the per-answer limit (tool calls or time) is not an error: it says it paused, and
// "이어서 하기" sends a continuation in the same chat (the mock scripts the limit with "cap-tools" / "cap-time").
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const lastAnswer = (page: Page) => page.getByTestId('assistant-message').last()
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, name) })
}
async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}

test('tool-call limit: the answer says it paused, and "이어서 하기" continues in the same chat', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'cap-tools sort these 40 applications')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  const paused = lastAnswer(page).getByTestId('answer-paused')
  await expect(paused).toHaveAttribute('data-reason', 'tool_limit')
  await expect(paused).toHaveAttribute('role', 'status')
  await expect(paused).toContainText('작업이 길어서 여기서 멈췄어요.')
  await expect(paused).toContainText('한 번의 답변에서 쓸 수 있는 작업 단계를 다 썼어요.')
  // told apart from an error and from a stop by the person
  await expect(lastAnswer(page).getByTestId('answer-error')).toHaveCount(0)
  await expect(lastAnswer(page)).not.toContainText('중지됨')
  await expect(page.getByTestId('continue')).toHaveText('이어서 하기')
  await shot(page, '2-paused-at-limit-continue.png')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/chats\/[^/]+\/messages$/.test(new URL(r.url()).pathname))
  await page.getByTestId('continue').click()
  expect((await sent).postDataJSON()).toMatchObject({ content: '이어서 해 주세요.', attachmentIds: [] })
  await expect(page.getByTestId('composer-input')).toBeFocused()
  await expect(page.getByTestId('user-text').last()).toHaveText('이어서 해 주세요.')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await expect(lastAnswer(page).getByTestId('answer-paused')).toHaveCount(0)
  // the paused answer keeps its note (history), without the button
  await expect(page.getByTestId('answer-paused')).toHaveCount(1)
  await expect(page.getByTestId('continue')).toHaveCount(0)
  // after a reload the note comes back from the server's stored answer
  await page.reload()
  await expect(page.getByTestId('answer-paused')).toHaveAttribute('data-reason', 'tool_limit')
  expect(realErrors(errors)).toEqual([])
})

test('time limit: its own words; a waiting message still goes when the paused answer ends', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'slow cap-time go through the whole folder, slow slow slow slow slow')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'streaming')
  await page.getByTestId('composer-input').fill('then email me the summary')
  await page.getByTestId('composer-input').press('Enter')
  await expect(page.getByTestId('outbox-item')).toHaveCount(1)
  await expect(page.getByTestId('user-text').last()).toHaveText('then email me the summary', { timeout: 20_000 })
  const paused = page.getByTestId('answer-paused')
  await expect(paused).toHaveAttribute('data-reason', 'time_limit')
  await expect(paused).toContainText('한 번의 답변에 쓸 수 있는 시간을 다 썼어요.')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await expect(page.getByTestId('continue')).toHaveCount(0)
})

test('time limit: the step it cut off shows as paused, not as a failed step', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'cap-time read every application in the folder')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await expect(lastAnswer(page).getByTestId('answer-paused')).toHaveAttribute('data-reason', 'time_limit')
  const steps = lastAnswer(page).getByTestId('steps')
  // folded: no "some steps failed" mark for a step the limit stopped
  await expect(steps.getByTestId('steps-failed')).toHaveCount(0)
  await steps.getByRole('button', { name: '작업 2단계' }).click()
  const cut = steps.getByRole('listitem').filter({ hasText: 'read applications/21.pdf' })
  await expect(cut.getByTestId('step-paused')).toBeVisible()
  // in words on screen, not only for a screen reader (QA 0.2.12 N3)
  await expect(cut.getByTestId('step-cut')).toHaveText('여기서 멈춤')
  await expect(steps.getByLabel('실패', { exact: true })).toHaveCount(0)
  await shot(page, '3-time-limit-step-paused.png')
  // after a reload the stored answer shows the same
  await page.reload()
  await expect(lastAnswer(page).getByTestId('steps').getByTestId('steps-failed')).toHaveCount(0)
})

test('an answer an update cut off: a neutral note, never "send it again", and "이어서 하기" continues', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'cut-update research the market')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
  const note = lastAnswer(page).getByTestId('answer-cut-off')
  await expect(note).toHaveAttribute('data-cause', 'update')
  await expect(note).toHaveAttribute('role', 'status')
  await expect(note).toContainText('트리나가 업데이트되는 동안 잠깐 멈췄어요.')
  // the text so far stays; no red error, no "send it again"
  await expect(lastAnswer(page)).toContainText('the answer')
  await expect(lastAnswer(page).getByTestId('answer-error')).toHaveCount(0)
  await expect(lastAnswer(page)).not.toContainText('다시 보내 주세요')
  await shot(page, '4-cut-off-by-update.png')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/chats\/[^/]+\/messages$/.test(new URL(r.url()).pathname))
  await page.getByTestId('continue').click()
  expect((await sent).postDataJSON()).toMatchObject({ content: '이어서 해 주세요.' })
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  // the cut answer keeps a quiet line, without the button
  await expect(page.getByTestId('answer-cut-off')).toHaveCount(1)
  await expect(page.getByTestId('continue')).toHaveCount(0)
  expect(realErrors(errors)).toEqual([])
})
