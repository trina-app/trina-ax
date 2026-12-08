// The AI engine and model are the admin's choice (Admin › 제공자, and its team settings in Admin › 팀 설정): the composer's picker, "다른 모델로 다시 시도" and
// "내 기본 엔진/모델" only for the owner, admins and the people the admin allows; everyone else never sends a choice
// (the mock refuses it like the server). The admin screen sets who may pick and "다른 AI로 대신 답하기", with its
// warning that data also goes to the other AI's company, unavailable while Codex is off.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { OWNER, realErrors, reset, signIn, watchConsole } from './helpers'

const BOB = { username: 'bob', password: 'bob password 1' }
async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}
const lastAnswer = (page: Page) => page.getByTestId('assistant-message').last()
const engineRequests = async (page: Page) => (await (await page.request.post('/__test/engine-requests')).json()) as { name: string; user: string; engine?: string; model?: string }[]

test('a member who may not pick: no picker, plain retry only, no own default, and no engine is ever sent', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page, BOB)
  await expect(page.getByTestId('engine-picker')).toHaveCount(0)
  await ask(page, 'cause an error')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
  await expect(page.getByTestId('engine-picker')).toHaveCount(0)
  await expect(lastAnswer(page).getByTestId('retry')).toBeVisible()
  await expect(lastAnswer(page).getByTestId('retry-other-model')).toHaveCount(0)
  await lastAnswer(page).getByTestId('retry').click()
  await expect(page.getByTestId('assistant-message')).toHaveCount(1)
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
  await page.goto('/settings/profile')
  await expect(page.getByRole('heading', { name: '테마' })).toBeVisible()
  await expect(page.getByTestId('my-engine')).toHaveCount(0)
  await expect(page.getByText('새 채팅에 쓸 AI')).toHaveCount(0)
  expect((await engineRequests(page)).filter((r) => r.user === 'bob')).toEqual([])
  // (Home's ready question probes folders the member cannot see: those 404s are expected)
  expect(realErrors(errors).filter((e) => !/status of 404/.test(e))).toEqual([])
})

test('the owner picks: composer picker, "retry with another model", own default in Settings', async ({ page }) => {
  await reset(page)
  await signIn(page, OWNER)
  await expect(page.getByTestId('engine-picker')).toBeVisible()
  await page.getByTestId('engine-picker').click()
  // the engines are the picker's rail (docs/decisions/20261208-engine-picker-t3-style.md)
  await expect(page.getByTestId('rail-codex')).toHaveAttribute('aria-label', /ChatGPT/)
  await page.getByTestId('model-option').filter({ hasText: 'Opus' }).click()
  await expect(page.getByTestId('engine-picker')).toContainText('Opus · 보통')
  await ask(page, 'cause an error')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
  await expect(lastAnswer(page).getByTestId('retry')).toBeVisible()
  await lastAnswer(page).getByTestId('retry-other-model').click()
  await page.getByRole('listbox', { name: '다른 모델로 다시 시도' }).getByRole('option', { name: /ChatGPT/ }).click()
  await expect.poll(async () => (await engineRequests(page)).map((r) => [r.name, r.engine ?? null])).toContainEqual(['regenerate', 'codex'])
  // own default for new chats
  await page.goto('/settings/profile')
  await expect(page.getByTestId('my-engine')).toBeVisible()
  await page.getByTestId('my-engine-select').selectOption('codex')
  await expect(page.getByTestId('my-engine-select')).toHaveValue('codex')
  await page.getByTestId('my-engine-select').selectOption('')
  await expect(page.getByTestId('my-model-select')).toHaveCount(0)
})

test('one engine with two models: the picker lists the models only, and a pick is sent (AI parity QA AP-032)', async ({ page }) => {
  await reset(page)
  await signIn(page, OWNER)
  expect((await page.request.patch('/api/admin/engines', { headers: { [CSRF_HEADER]: '1' }, data: { enabled: { codex: false } } })).ok()).toBeTruthy()
  await page.reload()
  await expect(page.getByTestId('engine-picker')).toBeVisible()
  await page.getByTestId('engine-picker').click()
  const list = page.getByTestId('model-list')
  // "기본 모델" (ticked, nothing picked yet) and the models of Claude: no engine row, no ChatGPT
  // (each Claude model with its one-line hint; the depth row under them is not a model)
  await expect(page.getByTestId('engine-rail')).toHaveCount(0)
  await expect(list.locator('[role="option"]')).toHaveText([/^기본 모델/, /^Sonnet/, /^Opus/])
  await expect(list.getByTestId('engine-default-model')).toHaveAttribute('aria-selected', 'true')
  await list.getByRole('option', { name: 'Opus' }).click()
  await expect(page.getByTestId('engine-picker')).toContainText('Opus · 보통')
  // "기본 모델" takes the pick back (gap QA 2026-12-02: nothing went back), then Opus again for the send below
  await page.getByTestId('engine-picker').click()
  await expect(list.getByTestId('engine-default-model')).toHaveAttribute('aria-selected', 'false')
  await list.getByTestId('engine-default-model').click()
  await expect(page.getByTestId('engine-picker')).not.toContainText('Opus')
  await page.getByTestId('engine-picker').click()
  await list.getByRole('option', { name: 'Opus' }).click()
  await expect(page.getByTestId('engine-picker')).toContainText('Opus · 보통')
  await ask(page, 'hello')
  await expect.poll(async () => (await engineRequests(page)).map((r) => r.model ?? null)).toContain('claude-opus')
})

test('saving the AI defaults keeps ticks not saved yet under who picks the engine (QA TC-217)', async ({ page }) => {
  await reset(page)
  await signIn(page, OWNER)
  await page.goto('/admin/settings#ai')
  const card = page.getByTestId('engine-choice')
  await page.getByTestId('engine-choice-selected').click()
  await card.getByLabel('Bob').check()
  await expect(page.getByTestId('engine-choice-save-bar')).toBeVisible()
  // the defaults group saves on its own
  await page.locator('#ai-model').selectOption({ label: 'Opus' })
  await page.getByTestId('engine-defaults-save').click()
  await expect(page.getByTestId('engine-defaults-save-bar')).toHaveCount(0)
  await expect(page.locator('#ai-model')).toHaveValue('claude-opus')
  // the member choice is still as the admin left it, with its own Save
  await expect(page.getByTestId('engine-choice-selected')).toHaveAttribute('aria-checked', 'true')
  await expect(card.getByLabel('Bob')).toBeChecked()
  await expect(page.getByTestId('engine-choice-save-bar')).toBeVisible()
  await page.getByTestId('engine-choice-save').click()
  await expect(page.getByTestId('engine-choice-save-bar')).toHaveCount(0)
  await page.reload()
  await expect(card.getByLabel('Bob')).toBeChecked()
})

test('the admin lets a member pick; the member sees the picker without reloading; the fallback warns about OpenAI', async ({ page, browser }) => {
  await reset(page)
  await signIn(page, OWNER)
  // the member's window, signed in at the same time
  const ctx2 = await browser.newContext({ locale: 'ko-KR' })
  const bob = await ctx2.newPage()
  await signIn(bob, BOB)
  await expect(bob.getByTestId('engine-picker')).toHaveCount(0)

  // the old Team provider settings address: Team settings, at the team's AI settings
  await page.goto('/admin/providers?tab=team')
  await expect(page).toHaveURL(/\/admin\/settings#ai$/)
  const card = page.getByTestId('engine-choice')
  await expect(card).toContainText('팀원이 엔진 고르기 허용')
  await expect(page.getByTestId('engine-choice-off')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('engine-choice-selected').click()
  await card.getByLabel('Bob').check()
  // the fallback: off by default (a self-hosted server); turning it on shows the OpenAI / Anthropic warning before saving
  const fallback = card.getByLabel('다른 AI로 대신 답하기')
  await expect(fallback).not.toBeChecked()
  await expect(page.getByTestId('fallback-warning')).toHaveCount(0)
  await card.getByText('다른 AI로 대신 답하기').click()
  await expect(page.getByTestId('fallback-warning')).toContainText('OpenAI 또는 Anthropic')
  await page.getByTestId('engine-choice-save').click()

  // bob's open window switches to showing the picker (realtime notice -> /api/me again)
  await expect(bob.getByTestId('engine-picker')).toBeVisible()
  await bob.goto('/settings/profile')
  await expect(bob.getByTestId('my-engine')).toBeVisible()

  // Codex off: the fallback is off and cannot be turned on
  await page.reload()
  await expect(card.getByLabel('다른 AI로 대신 답하기')).toBeChecked()
  // the switch is on Admin › AI providers; back in Team settings the fallback follows it
  await page.goto('/admin/providers')
  await page.locator('[data-engine="codex"] label').filter({ has: page.getByTestId('engine-switch-codex') }).click()
  await expect(page.getByTestId('engine-switch-codex')).not.toBeChecked()
  await page.goto('/admin/settings#ai')
  await expect(card.getByLabel('다른 AI로 대신 답하기')).toBeDisabled()
  await expect(card.getByLabel('다른 AI로 대신 답하기')).not.toBeChecked()
  await expect(card).toContainText('Codex가 꺼져 있어 켤 수 없어요')
  // the AI defaults list only what is on, by the AI's own name (QA TC-182)
  await expect(page.locator('#ai-engine option')).toHaveText(['Claude'])
  await expect(page.getByTestId('default-engine-off')).toHaveCount(0)
  await ctx2.close()
})
