// The AI picker like T3 Code's (docs/decisions/20261208-engine-picker-t3-style.md), against the mock team, in a desktop
// app that runs Local Claude Code (a faked bridge of pane version 8): the rail › Local Claude Code › a model › Max ›
// Full access (with its second confirm), and the chat's request carries them; then Local Claude Code's AskUserQuestion
// as a question card whose answers go back. SHOTS_DIR=<folder>: the open picker (wide and phone, dark) and the card.
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

test.use({ serviceWorkers: 'block' })

function fakeDesktop() {
  const noop = () => {}
  ;(window as unknown as { mycelDesktop: unknown }).mycelDesktop = {
    bridgeVersion: 1, appVersion: '0.40.0', platform: 'darwin',
    browser: { version: 8, run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [], error: 'no pane' }), cancel: noop },
    pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
    connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: location.origin, fingerprintMismatch: false }), onChange: () => noop },
    notify: noop, openTeams: noop, setLocale: noop,
    terminalChat: { version: 1, composerBox: noop, openFolder: noop, chip: async () => ({ name: 'shop', dot: false, running: 0, canLink: true }), onChip: () => noop, output: async () => null, autoMode: async () => null },
  }
}

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS_DIR) return
  fs.mkdirSync(process.env.SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: path.join(process.env.SHOTS_DIR, name) })
}

async function localChat(page: Page): Promise<string> {
  await reset(page)
  await page.addInitScript(fakeDesktop)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Checkout' } })
  const id = ((await r.json()) as { id: string }).id
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  return id
}

const engineRequests = async (page: Page) => (await (await page.request.post('/__test/engine-requests')).json()) as { name: string; engine?: string; model?: string; effort?: string }[]

test('Local Claude Code › a model › Max › Full access (with its confirm): the chat\'s request carries them', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const id = await localChat(page)
  const picker = page.getByTestId('engine-picker')
  await picker.click()
  const panel = page.getByTestId('engine-list')
  await expect(panel).toHaveAttribute('data-layout', 'panel')
  // the rail: favourites, the server's Claude and Local Claude Code, each saying where it runs
  await expect(page.getByTestId('rail-fav')).toBeVisible()
  await expect(page.getByTestId('rail-local-claude')).toHaveAttribute('aria-label', /이 컴퓨터에서 실행돼요/)
  await page.getByTestId('rail-local-claude').click()
  await expect(page.getByTestId('engine-where')).toContainText('Local Claude Code')
  // every Claude model the account serves: the current four, then the older ones under "더 보기"
  // (docs/decisions/20261209-coding-chat-local-claude.md)
  const list = page.getByTestId('model-list')
  await expect(list.getByTestId('model-option')).toHaveCount(4)
  await page.getByTestId('model-more').click()
  await expect(list.getByTestId('model-option').filter({ hasText: 'Claude Haiku 4.5' })).toBeVisible()
  await page.getByTestId('model-search').fill('fable')
  await expect(list.getByTestId('model-option')).toHaveCount(2)
  await shot(page, 'picker-wide-dark.png')
  await list.getByTestId('model-option').filter({ hasText: 'Claude Fable 5.2' }).click()
  await expect(picker).toHaveAttribute('data-engine', 'local-claude')
  await expect(picker).toContainText('Fable 5.2')

  // the level: Max (five levels for this model)
  await picker.click()
  const levels = page.getByTestId('effort-row')
  await expect(levels.getByRole('option')).toHaveCount(5)
  await levels.getByTestId('effort-max').click()
  await expect(levels.getByTestId('effort-max')).toHaveAttribute('aria-selected', 'true')
  await expect(picker).toContainText('Fable 5.2 · 최대')

  // Full access in the footer, only after its second confirm
  const mode = page.getByTestId('picker-footer').getByTestId('dev-mode-picker')
  // a new Local Claude Code chat starts in Auto-edit
  await expect(mode).toContainText('자동 수정')
  await mode.click()
  await page.getByTestId('dev-mode-full').click()
  await expect(page.getByTestId('dev-mode-full-confirm')).toBeVisible()
  await page.getByRole('button', { name: '전체 허용 켜기' }).click()
  await expect(page.getByTestId('dev-mode-mark')).toHaveAttribute('data-mode', 'full')
  await shot(page, 'picker-wide-full-dark.png')
  await page.keyboard.press('Escape')
  expect((await (await page.request.get(`/api/chats/${id}/dev-agent`)).json()).mode).toBe('full')
  // the chat's own choice went to the server: the engine, the model and the level
  await expect.poll(async () => (await engineRequests(page)).some((r) => r.engine === 'local-claude' && r.model === 'claude-fable-5-2')).toBe(true)
  await expect.poll(async () => (await engineRequests(page)).some((r) => r.effort === 'max')).toBe(true)
  // no separate mode pill in the box's row
  await expect(page.getByTestId('composer-tools').getByTestId('dev-mode-picker')).toHaveCount(0)

  // a phone: the same parts as a sheet
  await page.setViewportSize({ width: 390, height: 844 })
  await picker.click()
  await expect(page.getByTestId('engine-list')).toHaveAttribute('data-layout', 'sheet')
  await expect(page.getByTestId('engine-rail')).toBeVisible()
  await expect(page.getByTestId('effort-row')).toBeVisible()
  await expect(page.getByTestId('picker-footer')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await shot(page, 'picker-phone-dark.png')
})

test('Local Claude Code asks a question: the card, the options, Other, and the answers go back', async ({ page }) => {
  await localChat(page)
  await page.getByTestId('engine-picker').click()
  await page.getByTestId('rail-local-claude').click()
  await page.getByTestId('model-list').getByTestId('model-option').first().click()
  await page.getByTestId('composer-input').fill('local-ask which stack')
  await page.getByTestId('send').click()
  const card = page.getByTestId('devagent-question')
  await expect(card).toBeVisible()
  // no raw JSON, no Allow / Deny: the questions with their headers and options
  await expect(page.getByTestId('devagent-allow')).toHaveCount(0)
  await expect(card).toContainText('Which database?')
  await expect(card.getByTestId('devagent-question-header').first()).toHaveText('DB')
  await expect(card).toContainText('One file next to the app')
  const [db, extras] = [card.getByTestId('devagent-question-item').nth(0), card.getByTestId('devagent-question-item').nth(1)]
  // send waits until every question has an answer
  await expect(page.getByTestId('devagent-question-send')).toBeDisabled()
  await db.getByRole('radio', { name: /SQLite/ }).click()
  await extras.getByRole('checkbox', { name: /Auth/ }).click()
  await extras.getByTestId('devagent-question-other').click()
  await extras.getByTestId('devagent-question-text').fill('Rate limits')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'question-card-dark.png')
  await page.getByTestId('devagent-question-send').click()
  await expect(page.getByText('Going with SQLite and Auth, Rate limits.')).toBeVisible()
  expect((await (await page.request.get('/__test/dev-answers')).json()).answers).toEqual({ 'Which database?': 'SQLite', 'Which extras?': 'Auth, Rate limits' })
  // the card then says what was answered
  await page.getByTestId('steps').getByRole('button').first().click()
  await expect(page.getByTestId('devagent-question-state')).toContainText('SQLite')
})
