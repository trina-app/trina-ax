// Local Claude Code in the chat (docs/decisions/20261208-dev-mode-local-claude.md, plan
// docs/AGENTS/plan/20261208-0603-dev-mode-local-claude.md step 4), against the mock team (its turn stands in for the
// desktop app's run: test/mock/server.ts runLocalClaude). In a desktop app that runs it (a faked bridge of pane version
// 7), the person's own chat offers "Local Claude Code" in the engine picker; picked, the composer shows its permission
// mode (Full access asks a second time), a send shows the approval card on the command's step, and Allow lets the turn
// finish. The app's "no folder" reason reads as what to do. A plain browser never offers it.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

test.use({ serviceWorkers: 'block' })

const SHOTS = 'test-results/local-claude'

function fakeDesktop() {
  const noop = () => {}
  ;(window as unknown as { mycelDesktop: unknown }).mycelDesktop = {
    bridgeVersion: 1,
    appVersion: '0.32.0',
    platform: 'darwin',
    // pane version 7: an app that runs Local Claude Code (TERMINAL_BRIDGE_VERSION_DEV_AGENT)
    browser: { version: 7, run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [], error: 'no pane' }), cancel: noop },
    pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
    connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: location.origin, fingerprintMismatch: false }), onChange: () => noop },
    notify: noop,
    openTeams: noop,
    setLocale: noop,
    terminalChat: { version: 1, composerBox: noop, openFolder: noop, chip: async () => ({ name: 'shop', dot: false, running: 0, canLink: true }), onChip: () => noop, output: async () => null },
  }
}

async function emptyChat(page: Page): Promise<string> {
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Checkout' } })
  return ((await r.json()) as { id: string }).id
}

async function pickLocal(page: Page) {
  await page.getByTestId('engine-picker').click()
  await page.getByRole('option', { name: /Local Claude Code/ }).first().click()
  await expect(page.getByTestId('engine-picker')).toContainText('Local Claude Code')
}

test('desktop app: pick Local Claude Code, its mode in the box, send, the approval card, Allow, the answer', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  const id = await emptyChat(page)
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await expect(page.getByTestId('dev-mode-picker')).toHaveCount(0)
  await pickLocal(page)

  // the mode: Ask first; Full access only after the second confirm (Cancel keeps Ask)
  const mode = page.getByTestId('dev-mode-picker')
  await expect(mode).toContainText('매번 묻기')
  await expect(page.getByTestId('auto-mode-pill')).toHaveCount(0)
  await mode.click()
  await page.getByTestId('dev-mode-full').click()
  await expect(page.getByTestId('dev-mode-full-confirm')).toContainText('묻지 않고')
  await page.getByRole('button', { name: '취소' }).click()
  await expect(mode).toContainText('매번 묻기')
  await mode.click()
  await page.getByTestId('dev-mode-full').click()
  await page.getByRole('button', { name: '전체 허용 켜기' }).click()
  await expect(mode).toContainText('전체 허용')
  expect((await (await page.request.get(`/api/chats/${id}/dev-agent`)).json()).mode).toBe('full')
  await mode.click()
  await page.getByTestId('dev-mode-ask').click()
  await expect(mode).toContainText('매번 묻기')

  // a send: the card on the command's step, the command in mono, three answers
  await page.getByTestId('composer-input').fill('run the checkout tests')
  await page.getByTestId('send').click()
  const card = page.getByTestId('devagent-approval')
  await expect(card).toBeVisible()
  await expect(card).toContainText('이 명령을 실행할까요?')
  await expect(page.getByTestId('devagent-approval-command')).toHaveText('bun test tests/checkout.test.ts')
  await expect(page.getByTestId('steps')).toContainText('파일 읽기 · /Users/test/shop/package.json')
  await expect(page.getByTestId('devagent-allow')).toBeVisible()
  await expect(page.getByTestId('devagent-always')).toHaveText('이 채팅에서 항상 허용')
  await expect(page.getByTestId('devagent-deny')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/approval-card.png` })
  // phone width, dark: the buttons stack, nothing runs off the screen
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(card).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // the mode's mark and the engine's name side by side in the box's row, not over each other
  // (polled: the phone's row lays out once the page has seen the new width)
  await expect.poll(async () => {
    const [m, e] = [await page.getByTestId('dev-mode-picker').boundingBox(), await page.getByTestId('engine-picker').boundingBox()]
    return !!m && !!e && m.x + m.width <= e.x && e.x + e.width <= 390
  }).toBe(true)
  await page.screenshot({ path: `${SHOTS}/approval-card-phone-dark.png` })
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ colorScheme: 'light' })

  // Allow (by the keyboard): the card goes, a small line says it was allowed, the answer finishes
  await page.getByTestId('devagent-allow').focus()
  await page.keyboard.press('Enter')
  await expect(card).toHaveCount(0)
  await expect(page.getByText('The checkout tests pass (12 passed).')).toBeVisible()
  await expect(page.getByTestId('stop')).toHaveCount(0)
  await page.getByTestId('steps').getByRole('button').first().click()
  await expect(page.getByTestId('devagent-approval-state')).toContainText('허용함')
  await page.screenshot({ path: `${SHOTS}/approval-answered.png` })
})

test('desktop app: no folder linked reads as what to do', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  const id = await emptyChat(page)
  await page.goto(`/c/${id}`)
  await pickLocal(page)
  await page.getByTestId('composer-input').fill('local-no-folder')
  await page.getByTestId('send').click()
  await expect(page.getByText('채팅 위쪽의 폴더 버튼으로 폴더를 연결한 뒤 다시 보내 주세요.')).toBeVisible()
  await expect(page.getByText('no_folder:')).toHaveCount(0)
})

test('a plain browser never offers Local Claude Code', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  const id = await emptyChat(page)
  await page.goto(`/c/${id}`)
  await page.getByTestId('engine-picker').click()
  await expect(page.getByRole('option', { name: /Codex|Claude/ }).first()).toBeVisible()
  await expect(page.getByRole('option', { name: /Local Claude Code/ })).toHaveCount(0)
})
