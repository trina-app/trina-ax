// Device facts, Phase 0 (docs/decisions/20261201-device-facts-phase0.md), the web half against the mock server: in the
// desktop app on a Mac, an app on the computer's page shows this computer's own state and one line per computer only
// for a person with two or more computers; Settings › AI browser names each profile's computer only when the profiles are
// on two or more computers. T0: a person with one computer sees nothing new. 1440 and 390 wide, Korean and English;
// screenshots when DEVICE_SHOTS names a folder.
import { expect, test, type Page } from '@playwright/test'
import { OWNER, realErrors, reset, signIn, watchConsole } from './helpers'

const dir = process.env.DEVICE_SHOTS
const MAC_ID = 'a'.repeat(32)
const WIN_ID = 'c'.repeat(32)
const now = new Date().toISOString()
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const ASIDE = '019a5f00-0000-7000-8000-00000000d001'

/** the desktop app on a Mac (MacBook Pro, its computer id): the bridge parts these pages read */
function fakeMacApp(computer: string) {
  const noop = () => {}
  ;(window as unknown as { mycelDesktop: unknown }).mycelDesktop = {
    bridgeVersion: 1,
    appVersion: '0.31.0',
    platform: 'darwin',
    device: { name: 'MacBook Pro', osVersion: 'macOS 15.1', computer },
    browser: { run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [{ type: 'text', text: 'no pane' }], error: 'no pane' }), cancel: noop },
    pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
    connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: location.origin, fingerprintMismatch: false }), onChange: () => noop },
    notify: noop,
    openTeams: noop,
    setLocale: noop,
    localApps: {
      version: 1,
      run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, failure: 'failed', error: 'test' }),
      cancel: noop, stop: noop, running: async () => [], onRunning: () => noop, onConfirmed: () => noop, onAsking: () => noop,
      setSettings: async () => 'saved', settingNames: async () => [], connected: async () => [ASIDE],
    },
  }
}

/** Aside, connected on the Mac; `windows`: also checked on a Windows PC, where it isn't installed */
const aside = (windows: boolean) => ({
  id: ASIDE, scope: 'personal', kind: 'local', name: 'Aside', slug: 'aside', url: '', auth: 'none', authHeader: null, hasSecret: false, account: null, notes: null,
  writePolicy: 'ask', status: 'connected', lastError: null, lastErrorReason: null,
  tools: [{ name: 'browser_profiles', title: 'Browser profiles', description: 'Lists the profiles', readOnly: true, enabled: true }], toolsUpdatedAt: now,
  access: null, createdBy: null, createdAt: now, updatedAt: now, lastUsedAt: null, canManage: true,
  local: { adapter: 'mcp', command: 'aside', args: ['mcp'], env: [] },
  devices: [
    ...(windows ? [{ key: `c:${WIN_ID}`, name: 'Windows PC', os: 'windows', status: 'error', reason: 'local_missing', error: 'Aside isn’t installed on this computer. Install it, then press Check again.', checkedAt: ago(5) }] : []),
    { key: `c:${MAC_ID}`, name: 'MacBook Pro', os: 'mac', status: 'connected', reason: null, error: null, checkedAt: ago(30) },
  ],
})

async function withAside(page: Page, windows: boolean) {
  await page.route(/\/api\/integrations(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const res = await route.fetch()
    const body = await res.json()
    return route.fulfill({ response: res, json: { ...body, items: [...(body.items ?? []), aside(windows)] } })
  })
}

const links = (two: boolean) => [
  { label: 'Work (dion@acme.example)', email: 'dion@acme.example', browser: 'Chrome on Mac', appProfile: `${MAC_ID}:chrome/Default`, online: true },
  // two: a Windows PC too; else one more profile of this Mac linked from the extension's own icon (no app key: still one computer)
  ...(two ? [{ label: 'Home', browser: 'Edge on Windows', appProfile: `${WIN_ID}:edge/Default`, lastSeenAt: ago(90) }] : [{ label: 'Personal', browser: 'Chrome on Mac', online: true }]),
]

const VIEWPORTS = [{ name: '1440', size: { width: 1440, height: 900 } }, { name: '390', size: { width: 390, height: 844 } }]
const LOCALES = [{ id: 'ko' as const, here: '(이 컴퓨터)', missing: '설치 안 됨', connected: '연결됨' }, { id: 'en' as const, here: '(this computer)', missing: 'Not installed', connected: 'Connected' }]

for (const L of LOCALES) {
  for (const vp of VIEWPORTS) {
    test(`two computers (${L.id}, ${vp.name}): Aside per computer, browser profiles name their computer`, async ({ page }) => {
      const errors = watchConsole(page)
      await page.setViewportSize(vp.size)
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      await reset(page, { teamLocale: L.id, usersFollowTeam: true })
      await page.addInitScript(fakeMacApp, MAC_ID)
      await withAside(page, true)
      expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: links(true) } })).ok()).toBe(true)
      await signIn(page)
      // Aside on this Mac: connected here, and the one line per computer (the Windows PC's "not installed" stays its own)
      await page.goto(`/settings/connectors/mcp/${ASIDE}`)
      await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'connected')
      const line = page.getByTestId('local-app-devices')
      await expect(line).toContainText(`MacBook Pro ${L.here}: ${L.connected}`)
      await expect(line).toContainText(`Windows PC: ${L.missing}`)
      if (dir) await page.screenshot({ path: `${dir}/aside-two-computers-${L.id}-${vp.name}.png`, fullPage: true })
      // Settings › AI browser: each profile's computer, this one marked (a phone-width window has no Browser page: browser
      // profiles are a computer's, SettingsDialog.tsx chromeLinkHere)
      if (vp.name === '390') { expect(realErrors(errors)).toEqual([]); return }
      await page.goto('/settings/browser')
      const rows = page.getByTestId('chrome-link-row')
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0).getByTestId('chrome-link-account')).toContainText(`Chrome · MacBook Pro ${L.here}`)
      await expect(rows.nth(1).getByTestId('chrome-link-account')).toContainText('Edge · Windows PC')
      if (dir) await page.screenshot({ path: `${dir}/browser-two-computers-${L.id}-${vp.name}.png`, fullPage: true })
      expect(realErrors(errors)).toEqual([])
    })

    test(`T0, one computer (${L.id}, ${vp.name}): nothing new`, async ({ page }) => {
      const errors = watchConsole(page)
      await page.setViewportSize(vp.size)
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      await reset(page, { teamLocale: L.id, usersFollowTeam: true })
      await page.addInitScript(fakeMacApp, MAC_ID)
      await withAside(page, false)
      expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: links(false) } })).ok()).toBe(true)
      await signIn(page)
      await page.goto(`/settings/connectors/mcp/${ASIDE}`)
      await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'connected')
      await expect(page.getByTestId('local-app-where')).toBeVisible()
      await expect(page.getByTestId('local-app-devices')).toHaveCount(0)
      if (dir) await page.screenshot({ path: `${dir}/aside-one-computer-${L.id}-${vp.name}.png`, fullPage: true })
      if (vp.name === '390') { expect(realErrors(errors)).toEqual([]); return }
      await page.goto('/settings/browser')
      await expect(page.getByTestId('chrome-link-row')).toHaveCount(2)
      const extra = page.getByTestId('chrome-link-account')
      await expect(extra.first()).toContainText('Chrome on Mac')
      for (const e of await extra.all()) await expect(e).not.toContainText('MacBook Pro')
      if (dir) await page.screenshot({ path: `${dir}/browser-one-computer-${L.id}-${vp.name}.png`, fullPage: true })
      expect(realErrors(errors)).toEqual([])
    })
  }
}

test('the Windows PC itself: its own "not installed" shows there, the Mac\'s "Connected" stays the Mac\'s', async ({ page }) => {
  await reset(page)
  await page.addInitScript(fakeMacApp, WIN_ID)
  // the same bridge as on Windows: only the platform and the computer differ for this page
  await page.addInitScript(() => { const w = window as unknown as { mycelDesktop: { platform: string; device: { name: string; osVersion: string } } }; w.mycelDesktop.platform = 'win32'; w.mycelDesktop.device = { ...w.mycelDesktop.device, name: 'Windows PC', osVersion: 'Windows 11' } })
  await withAside(page, true)
  await signIn(page)
  await page.goto(`/settings/connectors/mcp/${ASIDE}`)
  await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'error')
  await expect(page.getByTestId('integration-error')).toContainText('Aside')
  await expect(page.getByTestId('local-app-devices')).toContainText('Windows PC (이 컴퓨터): 설치 안 됨')
  await expect(page.getByTestId('local-app-devices')).toContainText('MacBook Pro: 연결됨')
})
