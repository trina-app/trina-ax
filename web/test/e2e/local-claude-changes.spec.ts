// Local Claude Code's Changes card (docs/decisions/20261208-local-claude-checkpoints.md, plan
// docs/AGENTS/plan/20261208-1410-local-claude-checkpoints.md), against the mock team (its turn stands in for the desktop
// app's run and its summary: test/mock/server.ts runLocalClaude). In a desktop app with the checkpoints bridge (faked
// here: a diff and an Undo that first finds a file changed outside the answers), the answer ends with "Changes · 3 files
// +52 −21": View diff opens the diff per file, Undo asks, then asks again with the changed files, then the card says
// Undone. Dark and at phone width too. A plain browser lists the files only.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

test.use({ serviceWorkers: 'block' })

const SHOTS = 'test-results/local-claude'

function fakeDesktop() {
  const noop = () => {}
  const w = window as unknown as { undoCalls: unknown[]; mycelDesktop: unknown }
  w.undoCalls = []
  const patch = ['@@ -1,6 +1,15 @@', ' import { cart } from "./cart"', '-export function total(items) {', '+export function total(items: Item[]): number {', '+  // the discount comes off before the tax', '   return items.reduce((s, i) => s + i.price, 0)', ' }', ...Array.from({ length: 500 }, (_, i) => `+export const line${i} = ${i}`)].join('\n') + '\n'
  w.mycelDesktop = {
    bridgeVersion: 1,
    appVersion: '0.32.0',
    platform: 'darwin',
    browser: { version: 7, run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [], error: 'no pane' }), cancel: noop },
    pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
    connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: location.origin, fingerprintMismatch: false }), onChange: () => noop },
    notify: noop,
    openTeams: noop,
    setLocale: noop,
    terminalChat: { version: 1, composerBox: noop, openFolder: noop, chip: async () => ({ name: 'shop', dot: false, running: 0, canLink: true }), onChip: () => noop, output: async () => null, autoMode: async () => null },
    checkpoints: {
      version: 1,
      diff: async () => ({ ok: true, truncated: false, files: [
        { path: 'src/checkout.ts', status: 'M', add: 12, del: 3, patch },
        { path: 'tests/checkout.test.ts', status: 'A', add: 40, del: 0, patch: '@@ -0,0 +1,2 @@\n+import { test } from "bun:test"\n+test("total", () => {})\n' },
        { path: 'src/old-cart.ts', status: 'D', add: 0, del: 18, patch: '@@ -1,1 +0,0 @@\n-export const old = true\n' },
      ] }),
      // the first Undo finds a file the person changed after the answer; "Undo anyway" goes on
      undo: async (o: { chatId: string; before: number; force?: boolean }) => {
        w.undoCalls.push(o)
        return o.force ? { ok: true, tooLarge: ['assets/demo.mov'], submodules: ['vendor/ui'] } : { ok: false, code: 'changed', files: ['README.md', 'tests/checkout.test.ts'], removes: ['tests/checkout.test.ts'] }
      },
    },
  }
}

async function answeredChat(page: Page): Promise<string> {
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Checkout' } })
  const id = ((await r.json()) as { id: string }).id
  // Full access: the command runs without a card (the approval card has its own spec, local-claude.spec.ts)
  await page.goto(`/c/${id}`)
  // the picker's rail: Local Claude Code, then its first model (docs/decisions/20261208-engine-picker-t3-style.md)
  await page.getByTestId('engine-picker').click()
  await page.getByTestId('rail-local-claude').click()
  await page.getByTestId('model-list').getByTestId('model-option').first().click()
  await expect(page.getByTestId('engine-picker')).toHaveAttribute('data-engine', 'local-claude')
  await page.request.put(`/api/chats/${id}/dev-agent`, { headers: { [CSRF_HEADER]: '1' }, data: { mode: 'full', confirmFull: true } })
  await page.getByTestId('composer-input').fill('fix the checkout total')
  await page.getByTestId('send').click()
  await expect(page.getByText('The checkout tests pass (12 passed).')).toBeVisible()
  return id
}

test('desktop app: the Changes card, View diff and Undo (with Undo anyway); dark and phone width', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  await page.emulateMedia({ colorScheme: 'dark' })
  const id = await answeredChat(page)

  const card = page.getByTestId('dev-changes')
  await expect(card).toBeVisible()
  await expect(card).toContainText('변경 사항 · 파일 3개')
  await expect(card).toContainText('+52')
  await expect(card).toContainText('−21')
  await expect(card.getByTestId('dev-changes-file')).toHaveCount(3)
  await expect(card.getByTestId('dev-changes-file').first()).toContainText('src/checkout.ts')
  // the Changes step is the card, not a line in the step list
  await expect(page.getByTestId('steps')).not.toContainText('Changes')
  await card.scrollIntoViewIfNeeded()
  await card.screenshot({ path: `${SHOTS}/changes-card-dark.png` })

  // View diff: per file, collapsible, the big file cut with "Show more"
  await card.getByTestId('dev-changes-view').click()
  const diff = page.getByTestId('dev-diff')
  await expect(diff.getByTestId('dev-diff-file')).toHaveCount(3)
  const first = diff.getByTestId('dev-diff-file').first()
  await expect(first.getByTestId('dev-diff-patch')).toContainText('export function total(items: Item[]): number {')
  await expect(first.locator('[data-kind="add"]').first()).toBeVisible()
  await expect(first.locator('[data-kind="del"]').first()).toBeVisible()
  await expect(first.getByTestId('dev-diff-more')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/changes-diff-dark.png` })
  const before = await first.locator('[data-kind]').count()
  await first.getByTestId('dev-diff-more').click()
  expect(await first.locator('[data-kind]').count()).toBeGreaterThan(before)
  // a file folds away
  await diff.getByTestId('dev-diff-file').nth(1).getByRole('button').first().click()
  await expect(diff.getByTestId('dev-diff-file').nth(1).getByTestId('dev-diff-patch')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(diff).toHaveCount(0)

  // Undo: asked first (later answers too); the app finds a file changed outside the answers: listed on the card with
  // Undo anyway (the app's own dialog asks once more, faked here as a yes)
  await card.getByTestId('dev-changes-undo').click()
  await expect(page.getByRole('dialog')).toContainText('이후 답변이 바꾼 것도 함께 되돌리고')
  await page.getByRole('button', { name: '변경 되돌리기' }).click()
  await expect(card.getByTestId('dev-changes-held')).toContainText('README.md')
  await expect(card.getByTestId('dev-changes-held')).toContainText('tests/checkout.test.ts · 지움')
  await card.screenshot({ path: `${SHOTS}/changes-undo-anyway-dark.png` })
  await card.getByTestId('dev-changes-anyway').click()
  await expect(card.getByTestId('dev-changes-undone')).toHaveText('되돌림')
  await expect(card.getByTestId('dev-changes-too-large')).toContainText('assets/demo.mov')
  await expect(card.getByTestId('dev-changes-submodules')).toContainText('vendor/ui')
  await expect(card.getByTestId('dev-changes-undo')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { undoCalls: unknown[] }).undoCalls)).toEqual([
    { chatId: id, before: 0 },
    { chatId: id, before: 0, force: true },
  ])
  // after a reload too
  await page.reload()
  await expect(page.getByTestId('dev-changes-undone')).toHaveText('되돌림')

  // phone width: nothing runs off the screen, the buttons stack
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByTestId('dev-changes')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByTestId('dev-changes').screenshot({ path: `${SHOTS}/changes-card-phone-dark.png` })
})

test('light theme: the card reads; a plain browser lists the files without View diff or Undo', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop)
  await signIn(page)
  await page.request.post('/__test/local-claude', { data: { on: true } })
  const id = await answeredChat(page)
  await expect(page.getByTestId('dev-changes')).toBeVisible()
  await page.getByTestId('dev-changes').screenshot({ path: `${SHOTS}/changes-card-light.png` })

  // the same chat in a browser (no desktop bridge)
  const browser = await page.context().newPage()
  await browser.goto(`/c/${id}`)
  const card = browser.getByTestId('dev-changes')
  await expect(card).toBeVisible()
  await expect(card.getByTestId('dev-changes-file')).toHaveCount(3)
  await expect(card.getByTestId('dev-changes-view')).toHaveCount(0)
  await expect(card.getByTestId('dev-changes-undo')).toHaveCount(0)
  await expect(card).toContainText('데스크톱 앱')
})
