// No AI answers the person (docs/DECISIONS.md "W2 — AI connection first"): Home shows one quiet line under the greeting
// (QA TC-5447) instead of its top row, the suggestions and the line above the box, and one "AI 연결하기" opening the ways
// as equal buttons ("API 키로 연결" first, none picked: docs/decisions/20261207-no-ai-connection-default.md); each opens the simple dialog in place (the whole team,
// no name, the terms in one line, no password). The mock team server always answers AI, so GET
// /api/me/ai-access is answered here as a team with no connection.
import { expect, test, type Page } from '@playwright/test'
import { reset, signIn, watchConsole, realErrors } from './helpers'

const BOB = { username: 'bob', password: 'bob password 1' }
const noAi = (page: Page, action: 'connect_team' | 'ask_owner' | 'connect_own') =>
  page.route('**/api/me/ai-access', (r) => r.fulfill({ json: { usable: false, action, requested: false } }))
/** the team allows a shared Claude subscription (the mock's team does not): Claude among the ways, no warning first */
const sharedClaude = (page: Page) => page.route('**/api/admin/credentials', async (r) => {
  const res = await r.fetch()
  r.fulfill({ response: res, json: { ...(await res.json()), sharedSubscriptions: true } })
})

test.use({ viewport: { width: 390, height: 844 } })

test('the owner\'s Home without AI: one line under the greeting, one button "AI 연결하기"; the equal ways, the API key first; Claude opens the simple dialog, the whole team', async ({ page }) => {
  const errors = watchConsole(page)
  await reset(page)
  await noAi(page, 'connect_team')
  await sharedClaude(page)
  await signIn(page)
  const card = page.getByTestId('no-ai-card')
  await expect(page.getByTestId('no-ai-line')).toHaveText('AI를 연결하면 바로 시작할 수 있어요.')
  await expect(page.getByTestId('ai-access-banner')).toHaveCount(0)
  await expect(page.getByTestId('welcome-resume')).toHaveCount(0)
  await expect(page.getByTestId('often-asked')).toHaveCount(0)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  // one line, one button (no way picked): under the greeting, over the box, nothing on top of the page
  await expect(card.getByRole('button')).toHaveText(['AI 연결하기'])
  await expect(page.getByTestId('home-top').getByTestId('no-ai-card')).toHaveCount(0)
  const y = async (id: string) => (await page.getByTestId(id).first().boundingBox())!.y
  const h1 = (await page.locator('h1').boundingBox())!.y
  expect(h1).toBeLessThan(await y('no-ai-card'))
  expect(await y('no-ai-card')).toBeLessThan(await y('composer-input'))
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // typed anyway: not sent, a line under the box says why, the text stays
  await page.getByTestId('composer-input').fill('이번 주 회의록 정리해 줘')
  await expect(page.getByTestId('composer-blocked').locator('p')).toHaveText('AI를 연결해야 보낼 수 있어요. 쓴 글은 그대로 둘게요.')
  await expect(page.getByTestId('send')).toBeDisabled()
  await page.getByTestId('send').click({ force: true })
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('composer-input')).toHaveValue('이번 주 회의록 정리해 줘')
  await page.getByTestId('composer-input').fill('')
  // "AI 연결하기": the ways as equal buttons, the API key first
  await card.getByTestId('no-ai-connect').click()
  const ways = page.getByTestId('connect-ai-dialog').getByTestId('welcome-ai-ways')
  await expect(ways.locator('button[data-way]')).toHaveText(['API 키로 연결', 'Claude 구독 연결', 'ChatGPT 구독 연결'])
  // "API 키로 연결": the same dialog with only the two keys to pick from
  await ways.getByTestId('welcome-ai-keys').click()
  await expect(page.getByTestId('kind-anthropic-api-key')).toBeVisible()
  await expect(page.getByTestId('kind-openai-api-key')).toBeVisible()
  await expect(page.getByTestId('kind-chatgpt')).toHaveCount(0)
  await page.getByRole('dialog').filter({ has: page.getByTestId('kind-anthropic-api-key') }).getByRole('button', { name: '취소' }).click()
  // "Claude 구독 연결"
  await ways.getByTestId('welcome-ai-claude').click()
  const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('credential-submit') })
  await expect(dialog.getByTestId('claude-login-how')).toBeVisible()
  await expect(dialog.getByTestId('credential-label')).toHaveCount(0)
  await expect(dialog.getByText('부서·사람 고르기')).toHaveCount(0)
  await expect(dialog.getByTestId('plan-notice')).toHaveText('이 계정·요금제를 이렇게 써도 되는지 제공사 약관을 확인했어요. Trina AX에서 그 허가를 줄 수는 없어요.')
  await expect(dialog.getByTestId('credential-password')).toHaveCount(0)
  await expect(dialog.getByTestId('credential-submit')).toBeDisabled()
  await dialog.getByTestId('plan-notice-ack').check()
  await expect(dialog.getByTestId('credential-submit')).toBeEnabled()
  // the bottom sheet on a phone: the button is reachable without leaving the dialog
  await dialog.getByTestId('credential-submit').scrollIntoViewIfNeeded()
  await expect(dialog.getByTestId('credential-submit')).toBeInViewport()
  expect(realErrors(errors)).toEqual([])
})

test('a member\'s Home without team AI: "아직 쓸 수 있는 AI가 없어요", one ask, their own connection beside it', async ({ page }) => {
  await reset(page)
  await noAi(page, 'connect_own')
  await signIn(page, BOB)
  const card = page.getByTestId('no-ai-card')
  await expect(card.getByTestId('no-ai-line')).toHaveText('아직 쓸 수 있는 AI가 없어요.')
  await expect(card.getByTestId('ai-access-button')).toHaveText('팀장·관리자에게 연결 요청하기')
  await page.getByTestId('composer-input').fill('견적서 만들어 줘')
  await expect(page.getByTestId('composer-blocked').locator('p')).toHaveText('AI가 연결되면 보낼 수 있어요. 쓴 글은 그대로 둘게요.')
  await page.getByTestId('composer-input').fill('')
  // nothing prepared and no AI: no block (its question would need the AI)
  await expect(page.getByTestId('team-prepared')).toHaveCount(0)
  await card.getByTestId('no-ai-own').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('kind-anthropic-oauth')).toBeVisible()
  await expect(dialog.getByTestId('credential-password')).toHaveCount(0)
})

test.describe('a phone (390×844)', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the AI step\'s 닫기 asks once more; 그래도 건너뛰기 goes on to 스킬 as on a computer (not out of the steps); the key help opens under its (?)', async ({ page }) => {
    const errors = watchConsole(page)
    await reset(page)
    await noAi(page, 'connect_team')
    await signIn(page)
    await page.goto('/welcome')
    await expect(page.getByTestId('welcome-ai')).toBeVisible()
    const help = page.getByTestId('welcome-ai-keys-help')
    await help.click()
    const bubble = page.getByTestId('welcome-ai-keys-help-text')
    await expect(bubble).toContainText('console.anthropic.com')
    // under the (?), never over the heading
    expect((await bubble.boundingBox())!.y).toBeGreaterThan((await help.boundingBox())!.y)
    await page.keyboard.press('Escape')
    await page.getByTestId('welcome-bar-later').click()
    await expect(page.getByTestId('welcome-ai-skip')).toBeVisible()
    await page.getByTestId('welcome-ai-skip-anyway').click()
    await expect(page.getByTestId('skills-step')).toBeVisible()
    await expect(page).toHaveURL(/\/welcome\?step=skills/)
    await expect(page.getByTestId('welcome-ai-later-note')).toBeVisible()
    expect(realErrors(errors)).toEqual([])
  })
})

test.describe('a computer (1440×900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the welcome steps without AI (launch QA 12-07): AI later says 회사 소개 waits for AI; 팀 파일 says you pick the files; the invite asks for no own AI account; the end is "거의 다 됐어요"; Home\'s no-AI notice is in view once typed', async ({ page }) => {
    const errors = watchConsole(page)
    await reset(page)
    await noAi(page, 'connect_team')
    await signIn(page)
    await page.goto('/welcome')
    await expect(page.getByTestId('welcome-ai')).toBeVisible()
    // where a key comes from: behind the (?) on the key button, shown on hover (owner 12-13), no paragraph under it
    const keysHelp = page.getByTestId('welcome-ai-keys-help')
    await expect(keysHelp).toHaveAccessibleDescription(/console\.anthropic\.com/)
    await keysHelp.hover()
    await expect(page.getByTestId('tooltip')).toContainText('console.anthropic.com')
    // 나중에 하기 asks once more and says what waits for AI; "지금 연결하기" stays here
    await page.getByTestId('welcome-later').click()
    const warn = page.getByRole('dialog', { name: 'AI 연결을 건너뛸까요?' })
    await expect(warn).toContainText('예약 작업')
    await warn.getByTestId('welcome-ai-skip-connect').click()
    await expect(warn).toHaveCount(0)
    await expect(page.getByTestId('welcome-ai')).toBeVisible()
    await page.getByTestId('welcome-later').click()
    await page.getByTestId('welcome-ai-skip-anyway').click()
    // on to 스킬, with one line on why 회사 소개 was passed; its bar is not filled as done
    await expect(page.getByTestId('skills-step')).toBeVisible()
    await expect(page.getByTestId('welcome-ai-later-note')).toHaveText('회사 소개는 AI가 있어야 해요. AI를 연결한 뒤에 할 수 있어요.')
    await expect(page.locator('[data-progress-step="profile"]')).toHaveAttribute('data-waits-ai', 'true')
    await page.getByTestId('skills-later').click()
    // 팀 파일: the person picks the files; never "AI가 … 골라 드려요"
    await expect(page.getByTestId('welcome-team-files')).toBeVisible()
    await expect(page.getByTestId('welcome-ai-later-note')).toHaveCount(0)
    await expect(page.getByTestId('welcome-team-files-desc')).toHaveText('회사 문서가 있는 폴더를 고르고, 팀에 넣을 파일을 직접 골라 주세요. AI를 연결하면 넣어 둔 파일을 바로 써요. 누르기 전에는 아무것도 올라가지 않아요.')
    await page.getByTestId('welcome-later').click()
    await expect(page.getByTestId('welcome-tools')).toBeVisible()
    // put off, or 다음 when the mock team's tools count as done already
    await page.getByTestId('welcome-tools-next').or(page.getByTestId('welcome-later')).click()
    // the invite: no "본인 AI 계정이 필요해요" while nothing is connected
    await expect(page.getByTestId('team-link-message')).toBeVisible()
    await expect(page.getByTestId('team-link-message')).not.toHaveValue(/본인 AI 계정이 필요해요/)
    await page.getByTestId('invite-step-done').click()
    const done = page.getByTestId('welcome-done')
    await expect(done.locator('h2')).toHaveText('거의 다 됐어요')
    await expect(done).toContainText('나머지는 홈에서 언제든 할 수 있어요.')
    const profile = page.locator('[data-testid="welcome-done-row"][data-step="profile"]')
    await expect(profile).toHaveAttribute('data-state', 'needs-ai')
    await expect(profile).toContainText('AI를 연결하면 할 수 있어요')
    await expect(profile.getByRole('button')).toHaveCount(0)
    await page.getByTestId('welcome-done-home').click()
    await expect(page).toHaveURL(/\/$/)
    // Home: typed without AI, the notice under the box is on screen at once
    await page.getByTestId('composer-input').fill('안녕하세요, 우리 팀이 뭘 할 수 있는지 알려줘')
    await expect(page.getByTestId('composer-blocked')).toBeInViewport({ ratio: 1 })
    expect(realErrors(errors)).toEqual([])
  })
})
