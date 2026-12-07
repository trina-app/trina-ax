// Continue a local Claude Code session (docs/AGENTS/plan/20261207-0954-continue-claude-session.md): in the desktop app
// (a faked bridge), a chat with no messages offers the folder's recent session; Continue opens the review, and Continue
// there sends one message with the reviewed text as `claude-code-session.txt`. A plain browser shows none of it.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

test.use({ serviceWorkers: 'block' })

function fakeDesktop(updatedAt: string) {
  const noop = () => {}
  ;(window as unknown as { mycelDesktop: unknown }).mycelDesktop = {
    bridgeVersion: 1,
    appVersion: '0.31.0',
    platform: 'darwin',
    browser: { run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [], error: 'no pane' }), cancel: noop },
    pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
    connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: location.origin, fingerprintMismatch: false }), onChange: () => noop },
    notify: noop,
    openTeams: noop,
    setLocale: noop,
    terminalChat: {
      version: 1,
      composerBox: noop,
      openFolder: noop,
      chip: async () => ({ name: 'shop', dot: false, running: 0, canLink: true }),
      onChip: () => noop,
      output: async () => null,
      claudeSessions: async () => ({ folder: '/Users/test/shop', sessions: [{ id: 's1', title: 'Fix the checkout form', firstPrompt: 'fix checkout', startedAt: updatedAt, updatedAt, branch: 'fix/checkout', source: 'cli', sizeBytes: 1200 }] }),
      claudeSummary: async (id: string) => ({ id, title: 'Fix the checkout form', goal: 'Make the checkout form accept a postcode', files: ['src/checkout.ts'], commands: ['bun test'], lastState: 'One test still fails.', branch: 'fix/checkout', startedAt: updatedAt, updatedAt, compactions: 0, truncated: false }),
    },
  }
}

async function emptyChat(page: Page): Promise<string> {
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Checkout' } })
  return ((await r.json()) as { id: string }).id
}

test('desktop app: the offer card, the review, and one message with the summary file', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop, new Date(Date.now() - 3600_000).toISOString())
  await signIn(page)
  await page.goto(`/c/${await emptyChat(page)}`)
  await expect(page.getByTestId('claude-session-picker')).toBeVisible()
  const offer = page.getByTestId('claude-session-offer')
  await expect(offer).toContainText('Fix the checkout form')
  await page.getByTestId('claude-session-continue').click()
  const text = page.getByTestId('claude-session-text')
  await expect(text).toHaveValue(/Make the checkout form accept a postcode/)
  await text.fill('목표: 우편번호 받기\n멈춘 곳: 테스트 하나 실패')
  await page.getByTestId('claude-session-send').click()
  await expect(page.getByTestId('claude-session-review')).toHaveCount(0)
  await expect(page.getByText('claude-code-session.txt')).toBeVisible()
  await expect(offer).toHaveCount(0)
})

test('Start fresh hides the card; a plain browser shows nothing', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const id = await emptyChat(page)
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await expect(page.getByTestId('claude-session-offer')).toHaveCount(0)
  await expect(page.getByTestId('claude-session-picker')).toHaveCount(0)
  await page.addInitScript(fakeDesktop, new Date().toISOString())
  await page.reload()
  await page.getByTestId('claude-session-fresh').click()
  await expect(page.getByTestId('claude-session-offer')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('claude-session-picker')).toBeVisible()
  await expect(page.getByTestId('claude-session-offer')).toHaveCount(0)
})
