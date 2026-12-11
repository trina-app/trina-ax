// Admin › Connected apps › CLI tools (components/integrations/TeamCliAdmin.tsx) and Settings › Connectors' read-only
// Team CLI tools (components/settings/TeamCliTools.tsx), on the mock server (POST /__test/team-cli sets the state).
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { reset, signIn } from './helpers'

const BOB = { username: 'bob', password: 'bob password 1' }

test('an admin adds a tool with its recipe and token; its page tests it, replaces the token and removes it', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await page.goto('/admin/connectors')
  const section = page.getByTestId('team-cli')
  await expect(section).toBeVisible()
  await section.getByTestId('team-cli-add').click()
  await expect(page).toHaveURL(/\/admin\/connectors\/cli\/add$/)
  const add = page.getByTestId('team-cli-add-page')
  // the list's search box does nothing here: not shown
  await expect(page.getByTestId('connector-search')).toHaveCount(0)
  // vercel is never offered
  await expect(add.getByTestId('team-cli-pick-item')).toHaveCount(3)
  await add.locator('[data-testid="team-cli-pick-item"][data-id="wrangler"]').click()
  await expect(add.getByTestId('team-cli-recipe')).toContainText('Workers Scripts Read')
  await expect(add.getByTestId('team-cli-recipe-link')).toHaveAttribute('href', /dash\.cloudflare\.com/)
  await expect(add.getByTestId('team-cli-submit')).toBeDisabled()
  await add.getByTestId('team-cli-token').fill('cf-test-token-123')
  await add.locator('[data-testid="team-cli-plain"][data-name="CLOUDFLARE_ACCOUNT_ID"]').fill('0123abcd')
  // the token field never shows the value; the "runs as" line is under it
  await expect(add.getByTestId('team-cli-token')).toHaveAttribute('type', 'password')
  await expect(add).toContainText('Everyone you allow acts as this token')
  const axe = await new AxeBuilder({ page }).include('[data-testid="team-cli-add-page"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([])
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/admin/team-cli-tools') && r.method() === 'POST')
  await add.getByTestId('team-cli-submit').click()
  const body = (await sent).postDataJSON() as Record<string, unknown>
  expect(body).toMatchObject({ tool: 'wrangler', plain: { CLOUDFLARE_ACCOUNT_ID: '0123abcd' }, access: { everyone: true } })
  // sealed in the browser: the token is not in the request
  expect(JSON.stringify(body)).not.toContain('cf-test-token-123')
  await expect(page).toHaveURL(/\/admin\/connectors\/cli\/wrangler$/)
  const tool = page.getByTestId('team-cli-page')
  await expect(tool).toHaveAttribute('data-state', 'installing')
  // installed, then its token tried once: the page shows what the check printed
  await page.request.post('/__test/team-cli', { data: { tools: [{ id: 'wrangler', addCheck: { ok: true, output: 'Logged in with an API token.', refused: null } }] } })
  await expect(tool).toHaveAttribute('data-state', 'ready', { timeout: 6000 })
  const result = tool.getByTestId('team-cli-result')
  await expect(result).toHaveAttribute('data-kind', 'add', { timeout: 12000 })
  await expect(result).toContainText('right after it was added')
  await expect(result).toContainText('Logged in with an API token.')
  await tool.getByTestId('team-cli-test').click()
  await expect(tool.getByTestId('team-cli-check')).toHaveAttribute('data-ok', 'true')
  // the heading says what this result is: a Test press now, no longer "right after it was added"
  await expect(result).toHaveAttribute('data-kind', 'test')
  await expect(result).not.toContainText('right after it was added')
  // a token that does not work is not saved
  await tool.getByTestId('team-cli-replace').click()
  await tool.getByTestId('team-cli-replace-token').fill('bad-token')
  await tool.getByTestId('team-cli-replace-save').click()
  await expect(tool.getByTestId('team-cli-replace-kept')).toBeVisible()
  await tool.getByTestId('team-cli-replace-token').fill('good-token')
  await tool.getByTestId('team-cli-replace-save').click()
  await expect(tool.getByTestId('team-cli-replace-form')).toHaveCount(0)
  await expect(result).toHaveAttribute('data-kind', 'replace')
  // Remove asks first
  await tool.getByTestId('team-cli-remove').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page).toHaveURL(/\/admin\/connectors$/)
  await expect(page.getByTestId('team-cli-row')).toHaveCount(0)
})

test('a server that cannot run tools says why and offers no Add; Update shows when the catalog differs', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await page.request.post('/__test/team-cli', { data: { unavailable: 'off', tools: [{ id: 'gh', version: '2.80.0' }] } })
  await signIn(page)
  await page.goto('/admin/connectors')
  const section = page.getByTestId('team-cli')
  await expect(section).toHaveAttribute('data-unavailable', 'off')
  await expect(section.getByTestId('team-cli-desc')).toContainText("dev environment is off")
  await expect(section.getByTestId('team-cli-add')).toHaveCount(0)
  await page.request.post('/__test/team-cli', { data: { unavailable: null } })
  await page.goto('/admin/connectors/cli/gh')
  await expect(page.getByTestId('team-cli-install')).toContainText('Update to 2.83.2')
})

test('members see the tools they may use, read-only; nothing when there are none', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await page.request.post('/__test/team-cli', { data: { tools: [{ id: 'gh' }, { id: 'supabase', access: { everyone: false, groups: [], users: ['nobody'] } }] } })
  await signIn(page, BOB)
  await page.goto('/settings/connectors')
  const list = page.getByTestId('team-cli-tools')
  await expect(list.getByTestId('team-cli-tool')).toHaveCount(1)
  await expect(list.getByTestId('team-cli-tool-runs-as')).toContainText("Runs as the team's GitHub token added by")
  await page.request.post('/__test/team-cli', { data: { tools: [] } })
  await page.reload()
  await expect(page.getByTestId('integrations')).toBeVisible()
  await expect(page.getByTestId('team-cli-tools')).toHaveCount(0)
})
