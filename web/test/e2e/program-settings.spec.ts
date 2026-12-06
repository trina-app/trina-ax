// Programs on the team server in Settings › Connectors and Admin › Connected apps (docs/decisions/20261206-paste-connect.md,
// plan docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md PR-6). Add custom connector › "On the team server":
// a pasted config is read in the browser and opens the same card as a chat's paste (the exact command with •••• for each
// secret, its field filled in from the paste, "Everyone" for an owner), and Connect sends each value sealed, never plain.
// The connection's page says where it runs and what runs, whether it runs now with Stop, and Delete removes it. A
// member reads a team program (name, tools, "On the team server", the command with ••••) with nothing to manage. One
// that needs a look shows the reason, Restart and its error log to an admin. At 1440 and 390, light and dark. The mock
// plays the server (test/mock/server.ts "programs on the team server").
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'
import { isPhone, openSettings } from './nav'

const MEMBER = { username: 'bob', password: 'bob password 1' }
const KEY = 'sk-live-9f8e7d6c5b4a39281706'
const PASTE = JSON.stringify({ mcpServers: { 'acme-files': { command: 'npx', args: ['-y', '@acme/files-mcp@2.4.1', '--workspace', 'marketing-team-shared-folder'], env: { ACME_API_KEY: KEY } } } }, null, 2)
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, el?: string) => {
  if (!SHOTS) return
  if (el) await page.getByTestId(el).first().screenshot({ path: path.join(SHOTS, name) })
  else await page.screenshot({ path: path.join(SHOTS, name) })
}
const seed = (page: Page, data: Record<string, unknown>) => page.request.post('/__test/program', { data }).then((r) => r.json() as Promise<{ id?: string }>)

async function openConnectors(page: Page) {
  await openSettings(page)
  if (isPhone(page)) await page.getByTestId('settings-row-connectors').click()
  else await page.getByTestId('settings-dialog').getByRole('link', { name: '커넥터', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connectors$/)
}

/** nothing on the page is wider than the screen */
const noOverflow = async (page: Page, width: number) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1)
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390] as const) {
    const tag = `${width}-${scheme}`
    test.describe(`${width} ${scheme}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await page.emulateMedia({ colorScheme: scheme })
      })

      test('owner: paste a config, the same card, Connect sends sealed values; the page, Stop and Delete', async ({ page }) => {
        await reset(page)
        await seed(page, { ready: true })
        const errors = watchConsole(page)
        await signIn(page)
        await openConnectors(page)
        await page.getByTestId('integration-add').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByTestId('integration-source-server')).toBeVisible()
        await dialog.getByTestId('integration-source-server').check()
        await expect(dialog.getByTestId('program-paste')).toBeVisible()
        await shot(page, `paste-box-owner-${tag}.png`)
        // nothing that reads as a program: said, and the box stays
        await dialog.getByTestId('program-paste').fill('hello there')
        await dialog.getByTestId('program-paste-next').click()
        await expect(dialog.getByText('붙여 넣은 내용에서 프로그램을 찾지 못했어요', { exact: false })).toBeVisible()
        await dialog.getByTestId('program-paste').fill(PASTE)
        await dialog.getByTestId('program-paste-next').click()
        const card = dialog.getByTestId('connect-card')
        await expect(card).toBeVisible()
        await expect(card.getByTestId('connect-title')).toContainText('acme-files')
        await expect(card.getByTestId('connect-program-command')).toHaveText('npx -y @acme/files-mcp@2.4.1 --workspace marketing-team-shared-folder')
        await expect(card.getByTestId('connect-program-caution')).toHaveCount(0)
        // the key from the paste is filled in (shown as dots), never as text on the page
        await expect(card.getByTestId('connect-program-field-ACME_API_KEY')).toHaveValue(KEY)
        await expect(card.getByTestId('connect-program-field-ACME_API_KEY')).toHaveAttribute('type', 'password')
        expect(await page.locator('body').innerText()).not.toContain(KEY)
        await expect(card.getByTestId('connect-access-everyone')).toBeVisible()
        await expect(card.getByTestId('connect-program-reach')).toBeVisible()
        expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
        await shot(page, `paste-card-owner-${tag}.png`)
        const sent = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/integrations/programs')
        await card.getByTestId('connect-submit').click()
        const req = await sent
        expect(req.postData() ?? '').not.toContain(KEY)
        expect(req.postDataJSON()).toMatchObject({ name: 'acme-files', scope: 'personal', spec: { adapter: 'mcp', command: 'npx', env: ['ACME_API_KEY'], runsOn: 'server' }, values: [{ name: 'ACME_API_KEY' }] })
        // its page: where it runs, what runs, running with Stop
        await expect(page).toHaveURL(/\/settings\/connectors\/mcp\//)
        const detail = page.getByTestId('connector-detail')
        await expect(detail).toContainText('팀 서버에서 실행')
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'connected')
        await expect(page.getByTestId('program-command')).toContainText('npx -y @acme/files-mcp@2.4.1')
        await expect(page.getByTestId('local-app-where')).toHaveCount(0)
        // program words, not an account's; the setting it reads by name with its value as •••• (QA 2026-12-07)
        await expect(detail).toContainText('나만 쓰는 프로그램')
        await expect(detail).not.toContainText('계정')
        await expect(page.getByTestId('program-values')).toContainText('ACME_API_KEY=••••')
        await expect(page.getByTestId('program-state').locator('[data-state]')).toHaveAttribute('data-state', 'running')
        // its row says Status (the line under its name already says where it runs)
        await expect(page.getByTestId('program-state')).toContainText('상태')
        await expect(page.getByTestId('program-state')).not.toContainText('팀 서버에서 실행')
        await noOverflow(page, width)
        await shot(page, `page-owner-${tag}.png`)
        // Stop: the row says Stopped at once (the mock, like the server, changes nothing of the connection on Stop)
        await page.getByTestId('program-stop').click()
        await expect(page.getByTestId('program-state').locator('[data-state]')).toHaveAttribute('data-state', 'stopped')
        await expect(page.getByTestId('program-stop')).toHaveCount(0)
        await shot(page, `page-owner-stopped-${tag}.png`)
        // Delete (⋯), confirmed: back to the list without it
        await page.getByTestId('connection-menu').click()
        await page.getByTestId('integration-delete').click()
        await expect(page.getByRole('dialog')).toContainText('acme-files')
        await page.getByTestId('dialog-confirm').click()
        await expect(page).toHaveURL(/\/settings\/connectors$/)
        await expect(page.getByTestId('connected-app').filter({ hasText: 'acme-files' })).toHaveCount(0)
        expect(realErrors(errors)).toEqual([])
      })

      test('member: a team program reads its name, tools, where it runs and the command with ••••, nothing to manage; own adds go to the team server', async ({ page }) => {
        await reset(page)
        await seed(page, { ready: true, name: 'Acme files', scope: 'team' })
        const errors = watchConsole(page)
        await signIn(page, MEMBER)
        await openConnectors(page)
        const row = page.getByTestId('connected-app').filter({ hasText: 'Acme files' })
        await expect(row).toBeVisible()
        await expect(row.getByTestId('connector-row-team')).toBeVisible()
        await expect(row.getByTestId('connector-row-status')).toBeVisible()
        await shot(page, `list-member-${tag}.png`)
        await row.getByTestId('connector-row-open').click()
        const detail = page.getByTestId('connector-detail')
        await expect(detail).toContainText('팀 서버에서 실행')
        await expect(page.getByTestId('program-command')).toContainText('npx -y @acme/files-mcp@2.4.1 --api-key ••••')
        await expect(page.getByTestId('program-values')).toContainText('ACME_REGION=••••')
        await expect(detail).toContainText('Search pages')
        // a team program's own words: no shared account, not "just for you", no "admins can't use your connection"
        await expect(detail).toContainText('팀이 함께 쓰는 프로그램')
        await expect(detail).not.toContainText('공유 계정')
        await expect(page.getByTestId('connector-privacy')).toContainText('누구에게도')
        await expect(page.getByTestId('connector-privacy')).not.toContainText('내 연결')
        if (!isPhone(page)) await expect(page.getByTestId('page-scope')).toHaveText('팀에서 설정했어요')
        await expect(page.getByTestId('program-state')).toHaveCount(0)
        await expect(page.getByTestId('connection-menu')).toHaveCount(0)
        await expect(page.getByTestId('program-stop')).toHaveCount(0)
        await noOverflow(page, width)
        await shot(page, `page-member-${tag}.png`)
        // a member's own: Add custom connector offers only the team server (an address is an admin's), and no Everyone
        if (isPhone(page)) await openConnectors(page)
        else await page.getByTestId('settings-dialog').getByRole('link', { name: '커넥터', exact: true }).first().click()
        await expect(page).toHaveURL(/\/settings\/connectors$/)
        await page.getByTestId('integration-add').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByTestId('program-paste')).toBeVisible()
        await expect(dialog.getByTestId('integration-source-internet')).toHaveCount(0)
        await expect(dialog.getByTestId('local-app-address-ask-admin')).toBeVisible()
        await dialog.getByTestId('program-paste').fill('npx -y @acme/notes-mcp')
        await dialog.getByTestId('program-paste-next').click()
        await expect(dialog.getByTestId('connect-card')).toBeVisible()
        await expect(dialog.getByTestId('connect-access-everyone')).toHaveCount(0)
        await shot(page, `paste-card-member-${tag}.png`)
        // Back: the box again with what was pasted
        await dialog.getByTestId('connect-skip').click()
        await expect(dialog.getByTestId('program-paste')).toHaveValue('npx -y @acme/notes-mcp')
        expect(realErrors(errors).filter((e) => !/status of 404/.test(e))).toEqual([])
      })

      test('owner in Settings › Connectors: a team program shows its status and Stop to whoever manages it, as in Admin', async ({ page }) => {
        await reset(page)
        await seed(page, { ready: true, name: 'Acme files', scope: 'team' })
        const errors = watchConsole(page)
        await signIn(page)
        await openConnectors(page)
        await page.getByTestId('connected-app').filter({ hasText: 'Acme files' }).getByTestId('connector-row-open').click()
        await expect(page.getByTestId('program-state').locator('[data-state]')).toHaveAttribute('data-state', 'running')
        await expect(page.getByTestId('program-state')).toContainText('상태')
        if (!isPhone(page)) await expect(page.getByTestId('page-scope')).toHaveText('팀에서 설정했어요')
        await noOverflow(page, width)
        await shot(page, `settings-team-owner-${tag}.png`)
        await page.getByTestId('program-stop').click()
        await expect(page.getByTestId('program-state').locator('[data-state]')).toHaveAttribute('data-state', 'stopped')
        // back on the list and to another page: "Just for you" again
        if (!isPhone(page)) {
          await page.getByTestId('settings-dialog').getByRole('link', { name: '커넥터', exact: true }).first().click()
          await expect(page.getByTestId('page-scope')).toHaveText('나에게만 적용')
        }
        expect(realErrors(errors)).toEqual([])
      })

      test('owner in Admin › Connected apps: a team program that needs a look shows why, its log and Restart', async ({ page }) => {
        await reset(page)
        const { id } = await seed(page, { ready: true, name: 'Acme files', scope: 'team', needsLook: true })
        const errors = watchConsole(page)
        await signIn(page)
        await page.goto('/admin/connectors')
        const row = page.getByTestId('team-connection').filter({ hasText: 'Acme files' })
        await expect(row.getByTestId('connector-row-status')).toBeVisible()
        await shot(page, `admin-list-${tag}.png`)
        await page.goto(`/admin/connectors/mcp/${id}`)
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'needs-look')
        await expect(page.getByTestId('connector-detail')).toContainText('팀이 함께 쓰는 프로그램')
        await expect(page.getByTestId('integration-error')).toContainText('10분 안에 세 번 멈췄어요')
        await expect(page.getByTestId('integration-error')).toContainText('다시 시작을 눌러')
        const log = page.getByTestId('program-log')
        await expect(log).toBeVisible()
        await log.locator('summary').click()
        await expect(log.locator('pre')).toContainText('[hidden]')
        await noOverflow(page, width)
        await shot(page, `admin-needs-look-${tag}.png`)
        await page.getByTestId('program-restart').click()
        await expect(page.getByTestId('connection-status')).toHaveAttribute('data-state', 'connected')
        await expect(page.getByTestId('program-log')).toHaveCount(0)
        await expect(page.getByTestId('program-state').locator('[data-state]')).toHaveAttribute('data-state', 'running')
        await shot(page, `admin-restarted-${tag}.png`)
        expect(realErrors(errors)).toEqual([])
      })
    })
  }
}

test('Team settings: the one switch reads "Programs as connectors"', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/admin/settings')
  const sw = page.getByTestId('team-local-apps')
  await sw.scrollIntoViewIfNeeded()
  await expect(page.getByText('프로그램을 커넥터로', { exact: true })).toBeVisible()
  await shot(page, 'team-switch.png', 'team-local-apps')
})
