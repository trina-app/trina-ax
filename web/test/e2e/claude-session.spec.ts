// Continue a local Claude Code session (docs/AGENTS/plan/20261207-0954-continue-claude-session.md,
// 20261208-0220-claude-session-home.md): in the desktop app (a faked bridge), 더보기 lists recent sessions (they left Home:
// docs/decisions/20261209-simple-member-ui.md); one opens the
// review, and Continue there makes a new chat, links the session's folder to it before anything is sent, then sends one
// message with the reviewed text as `claude-code-session.txt`. In a chat, the folder panel's ask (onClaudeSessionOpen)
// opens the review there. A plain browser shows none of it.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

test.use({ serviceWorkers: 'block' })

type Log = { log: string[]; open?: (id: string) => void }

function fakeDesktop(updatedAt: string) {
  const noop = () => {}
  const w = window as unknown as { mycelDesktop: unknown; __claude: Log }
  w.__claude = { log: [] }
  // the order of the folder link and the message: every message POST is logged too
  const fetch0 = window.fetch.bind(window)
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if ((init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase() === 'POST' && /\/api\/chats\/[^/]+\/messages/.test(url)) w.__claude.log.push('send')
    return fetch0(input, init)
  }) as typeof fetch
  const summary = (id: string) => ({ id, title: 'Fix the checkout form', goal: 'Make the checkout form accept a postcode', files: ['src/checkout.ts'], commands: ['bun test'], lastState: 'One test still fails.', branch: 'fix/checkout', startedAt: updatedAt, updatedAt, compactions: 0, truncated: false })
  w.mycelDesktop = {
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
      claudeSessions: async () => ({ folder: '/Users/test/shop', sessions: [] }),
      claudeSummary: async (id: string) => summary(id),
      recentClaudeSessions: async () => [{ id: 's1', title: 'Fix the checkout form', firstPrompt: 'fix checkout', startedAt: updatedAt, updatedAt, branch: 'fix/checkout', source: 'cli', sizeBytes: 1200, folderName: 'shop', folderPath: '/Users/test/shop' }],
      claudeSummaryById: async (id: string) => summary(id),
      linkClaudeSessionFolder: async (chatId: string, id: string) => { w.__claude.log.push(`link:${chatId}:${id}`); return true },
      onClaudeSessionOpen: (cb: (id: string) => void) => { w.__claude.open = cb; return () => { if (w.__claude.open === cb) w.__claude.open = undefined } },
    },
  }
}

const log = (page: Page) => page.evaluate(() => (window as unknown as { __claude: Log }).__claude.log)

async function emptyChat(page: Page): Promise<string> {
  const r = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Checkout' } })
  return ((await r.json()) as { id: string }).id
}

test('desktop app: 더보기 lists the session; Continue makes the chat, links its folder, then sends the summary file', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop, new Date(Date.now() - 3600_000).toISOString())
  await signIn(page)
  await page.goto('/')
  // not on Home any more: the rail's 더보기 opens it (docs/decisions/20261209-simple-member-ui.md)
  await expect(page.getByTestId('home-dock')).toBeVisible()
  await expect(page.getByTestId('home-claude-sessions')).toHaveCount(0)
  await page.getByTestId('rail-more').click()
  await expect(page).toHaveURL(/\/more$/)
  await expect(page.getByTestId('more-panel').getByTestId('more-claude')).toBeVisible()
  const list = page.getByTestId('more-page').getByTestId('home-claude-sessions')
  await expect(list).toContainText('Fix the checkout form')
  await expect(list).toContainText('shop')
  await page.getByTestId('home-claude-session').click()
  const text = page.getByTestId('claude-session-text')
  await expect(text).toHaveValue(/Make the checkout form accept a postcode/)
  await text.fill('목표: 우편번호 받기\n멈춘 곳: 테스트 하나 실패')
  await page.getByTestId('claude-session-send').click()
  await expect(page).toHaveURL(/\/c\/[^/?]+/)
  await expect(page.getByTestId('claude-session-review')).toHaveCount(0)
  await expect(page.getByText('claude-code-session.txt')).toBeVisible()
  const chatId = new URL(page.url()).pathname.split('/')[2]
  await expect.poll(() => log(page)).toContain('send')
  const order = await log(page)
  expect(order[0]).toBe(`link:${chatId}:s1`)
  expect(order.indexOf('send')).toBeGreaterThan(0)
})

test('desktop app: the folder panel asks, and the review opens in the chat and sends there', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeDesktop, new Date().toISOString())
  await signIn(page)
  const id = await emptyChat(page)
  await page.goto(`/c/${id}`)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { __claude: Log }).__claude.open)).toBe(true)
  await page.evaluate(() => (window as unknown as { __claude: Log }).__claude.open!('s1'))
  await expect(page.getByTestId('claude-session-text')).toHaveValue(/Make the checkout form accept a postcode/)
  await page.getByTestId('claude-session-send').click()
  await expect(page.getByTestId('claude-session-review')).toHaveCount(0)
  await expect(page.getByText('claude-code-session.txt')).toBeVisible()
  expect(page.url()).toContain(`/c/${id}`)
  expect((await log(page)).some((l) => l.startsWith('link:'))).toBe(false)
})

test('a plain browser shows nothing', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/')
  await expect(page.getByTestId('home-dock')).toBeVisible()
  await expect(page.getByTestId('home-claude-sessions')).toHaveCount(0)
  // nor in 더보기: no Claude Code row, the page asks to pick a row
  await page.goto('/more')
  await expect(page.getByTestId('more-panel')).toBeVisible()
  await expect(page.getByTestId('more-claude')).toHaveCount(0)
  await expect(page.getByTestId('more-pick')).toBeVisible()
  await expect(page.getByTestId('home-claude-sessions')).toHaveCount(0)
})
