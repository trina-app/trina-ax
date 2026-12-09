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
    terminalChat: {
      version: 1, composerBox: noop, openFolder: noop, chip: async () => ({ name: 'shop', dot: false, running: 0, canLink: true }), onChip: () => noop, output: async () => null,
      // the app's Auto sheet: what the pill opened it with (its box: the app places the sheet beside it)
      autoMode: async (o?: { at?: unknown }) => { (window as unknown as { autoAt: unknown }).autoAt = o?.at ?? null; return null },
    },
  }
}

async function emptyChat(page: Page): Promise<string> {
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Checkout' } })
  return ((await r.json()) as { id: string }).id
}

/** the picker's rail: Local Claude Code, then its first model (docs/decisions/20261208-engine-picker-t3-style.md) */
async function pickLocal(page: Page) {
  await page.getByTestId('engine-picker').click()
  await page.getByTestId('rail-local-claude').click()
  await page.getByTestId('model-list').getByTestId('model-option').first().click()
  await expect(page.getByTestId('engine-picker')).toHaveAttribute('data-engine', 'local-claude')
}
/** the picker's footer: the chat's permission mode (the picker opened for it) */
async function openMode(page: Page) {
  if (!(await page.getByTestId('engine-list').isVisible())) await page.getByTestId('engine-picker').click()
  return page.getByTestId('picker-footer').getByTestId('dev-mode-picker')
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

  // the mode, in the picker's footer: a new chat starts in Auto-edit (docs/decisions/20261209-coding-chat-local-claude.md);
  // Full access only after the second confirm (Cancel keeps it)
  const mode = await openMode(page)
  await expect(mode).toContainText('자동 수정')
  await expect(page.getByTestId('auto-mode-pill')).toHaveCount(0)
  await mode.click()
  await page.getByTestId('dev-mode-full').click()
  await expect(page.getByTestId('dev-mode-full-confirm')).toContainText('묻지 않고')
  await page.getByRole('button', { name: '취소' }).click()
  await expect(await openMode(page)).toContainText('자동 수정')
  await (await openMode(page)).click()
  await page.getByTestId('dev-mode-full').click()
  await page.getByRole('button', { name: '전체 허용 켜기' }).click()
  // the button's mark says Full access while it is on
  await expect(page.getByTestId('dev-mode-mark')).toHaveAttribute('data-mode', 'full')
  expect((await (await page.request.get(`/api/chats/${id}/dev-agent`)).json()).mode).toBe('full')
  await (await openMode(page)).click()
  await page.getByTestId('dev-mode-ask').click()
  await expect(page.getByTestId('dev-mode-mark')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // a send: the card on the command's step, the command in mono, three answers
  await page.getByTestId('composer-input').fill('run the checkout tests')
  await page.getByTestId('send').click()
  const card = page.getByTestId('devagent-approval')
  await expect(card).toBeVisible()
  await expect(card).toContainText('이 명령을 실행할까요?')
  await expect(page.getByTestId('devagent-approval-command')).toHaveText('bun test tests/checkout.test.ts')
  await expect(page.getByTestId('steps')).toContainText('파일 읽기 · /Users/test/shop/package.json')
  await expect(page.getByTestId('devagent-allow')).toBeVisible()
  await expect(page.getByTestId('devagent-always')).toHaveText('항상 허용')
  await expect(page.getByTestId('devagent-deny')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/approval-card.png` })
  // phone width, dark: the buttons stack, nothing runs off the screen
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(card).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // the picker's button stays inside the phone's width
  await expect.poll(async () => {
    const e = await page.getByTestId('engine-picker').boundingBox()
    return !!e && e.x >= 0 && e.x + e.width <= 390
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
  await expect(page.getByTestId('devagent-approval-state')).toContainText('허용했어요')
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
  await expect(page.getByTestId('rail-claude-code')).toBeVisible()
  await expect(page.getByTestId('rail-local-claude')).toHaveCount(0)
})

// a coding chat (docs/decisions/20261209-coding-chat-local-claude.md): the fake app's chip names a linked folder
test('desktop app, a coding chat: one Claude in the picker, and a chat on the server\'s Claude becomes Local Claude Code on its next send', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  const id = await emptyChat(page)
  expect((await (await page.request.get(`/api/chats/${id}`)).json()).engine).toBe('claude-code')
  await page.goto(`/c/${id}`)
  const picker = page.getByTestId('engine-picker')
  await expect(picker).toHaveAttribute('data-engine', 'local-claude')
  await picker.click()
  await expect(page.getByTestId('rail-local-claude')).toBeVisible()
  await expect(page.getByTestId('rail-claude-code')).toHaveCount(0)
  // Claude's own mark, no laptop badge: nothing to tell apart
  await expect(page.getByTestId('engine-rail').getByTestId('local-mark')).toHaveCount(0)
  // the current models first
  await expect(page.getByTestId('model-list').getByTestId('model-option')).toHaveCount(4)
  await page.keyboard.press('Escape')
  await page.getByTestId('composer-input').fill('hello from the folder')
  await page.getByTestId('send').click()
  await expect.poll(async () => (await (await page.request.get(`/api/chats/${id}`)).json()).engine).toBe('local-claude')
})

test('a plain browser: a Local Claude Code chat says where it goes on, stays readable and is not switched', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  const id = await emptyChat(page)
  await page.request.patch(`/api/chats/${id}`, { headers: { [CSRF_HEADER]: '1' }, data: { engine: 'local-claude', model: 'claude-opus-5-5' } })
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-hold')).toContainText('폴더가 있는 컴퓨터의 데스크톱 앱')
  await page.getByTestId('composer-input').fill('go on here')
  await expect(page.getByTestId('send')).toBeDisabled()
  expect((await (await page.request.get(`/api/chats/${id}`)).json()).engine).toBe('local-claude')
  await page.screenshot({ path: `${SHOTS}/elsewhere.png` })
})

/** a box whole inside the viewport */
const inside = (b: { x: number; y: number; width: number; height: number } | null, v: { width: number; height: number }) =>
  !!b && b.y >= 0 && b.x >= 0 && b.y + b.height <= v.height && b.x + b.width <= v.width

// Local Claude Code QA 12-08: on a tall Home the AI list's top was cut off by the window's top, the Auto pill's sheet
// floated far from the pill, and Local Claude Code could not be picked before the first message
test('desktop app, a short window: Home\'s menus stay inside it, the Auto sheet is asked beside its pill, Local Claude Code from Home', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop)
  const view = { width: 1360, height: 560 }
  await page.setViewportSize(view)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  await page.request.post('/__test/auto-mode', { data: { team: 'allowed' } })
  await page.goto('/')
  await expect(page.getByTestId('composer-input')).toBeVisible()

  // the Auto pill, in the picker's footer: the app's sheet is opened with the pill's own box
  await page.getByTestId('engine-picker').click()
  const pill = page.getByTestId('picker-footer').getByTestId('auto-mode-pill')
  await pill.click()
  const at = await page.waitForFunction(() => (window as unknown as { autoAt?: unknown }).autoAt).then((h) => h.jsonValue()) as { x: number; y: number; width: number; height: number }
  const pb = (await pill.boundingBox())!
  expect(Math.abs(at.x - pb.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(at.y - pb.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(at.width - pb.width)).toBeLessThanOrEqual(1)

  // the AI list: whole inside the window (it opens where it fits, its height capped with a scroll inside)
  const list = page.getByTestId('engine-list')
  await expect(list).toBeVisible()
  await expect.poll(async () => inside(await list.boundingBox(), view)).toBe(true)
  // its first model is not under the window's top: it can be clicked
  await expect(list.getByRole('option').first()).toBeInViewport()
  await page.screenshot({ path: `${SHOTS}/home-engine-list-short.png` })

  // Local Claude Code is offered in the new chat; picked, the terminal's Auto pill goes (its own mode is in the chat)
  await page.getByTestId('rail-local-claude').click()
  await list.getByTestId('model-option').first().click()
  await expect(page.getByTestId('engine-picker')).toHaveAttribute('data-engine', 'local-claude')
  await page.getByTestId('engine-picker').click()
  await expect(page.getByTestId('auto-mode-pill')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByTestId('composer-input').fill('run the checkout tests')
  await page.getByTestId('send').click()
  await expect(page).toHaveURL(/\/c\//)
  await expect(page.getByTestId('devagent-approval')).toBeVisible()

  // the chat's mode menu (the picker's footer): whole inside the window, next to its button
  const mode = await openMode(page)
  await mode.click()
  const menu = page.getByRole('menu').last()
  await expect(menu).toBeVisible()
  await expect.poll(async () => inside(await menu.boundingBox(), view)).toBe(true)
  const [mb, bb] = [(await menu.boundingBox())!, (await mode.boundingBox())!]
  expect(Math.min(Math.abs(mb.y + mb.height - bb.y), Math.abs(mb.y - (bb.y + bb.height)))).toBeLessThanOrEqual(12)
  await page.keyboard.press('Escape')
})

test('a plain browser\'s Home never offers Local Claude Code', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  await page.goto('/')
  await page.getByTestId('engine-picker').click()
  await expect(page.getByTestId('rail-claude-code')).toBeVisible()
  await expect(page.getByTestId('rail-local-claude')).toHaveCount(0)
})
