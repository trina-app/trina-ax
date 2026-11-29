// A custom connector's service icon (docs/decisions/20261129-connector-icons.md) against the mock: a connection saved
// while the mock holds a staged site icon (its stand-in for the server's look at the service's website) shows that icon
// in Settings › Connectors and on its page; one without shows its first letter; its page's ⋯ removes the icon (the
// letter again) and uploads one; a listed service keeps its own logo and has no icon items; Admin › Connected apps shows
// a team connection's icon. On a computer and at 390.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { makePng } from '../../../tests/lib/images'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const stage = async (page: Page, png: Uint8Array | null) =>
  expect((await page.request.post('/__test/connector-icon', { data: { png: png ? Buffer.from(png).toString('base64') : null } })).ok()).toBeTruthy()
const add = async (page: Page, name: string, url: string, team = false) => {
  const r = await page.request.post(team ? '/api/admin/integrations' : '/api/integrations', { headers: { [CSRF_HEADER]: '1' }, data: { kind: 'mcp', name, url, auth: 'none', writePolicy: 'ask', ...(team ? { access: { everyone: true, groups: [], users: [] } } : {}) } })
  expect(r.status()).toBe(201)
  return (await r.json()) as { id: string }
}
/** ⋯ is open: 아이콘 올리기/바꾸기, then the picture (a computer's file input; a phone's sheet › 파일) */
async function choose(page: Page, phone: boolean, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('integration-icon-upload').click()
  if (phone) await page.getByRole('menu').getByTestId('integration-icon-files').click()
  await (await chooser).setFiles(file)
}
const rowOf = (page: Page, id: string) => page.locator(`[data-testid="connected-app"][data-id="${id}"]`)

for (const phone of [false, true]) {
  test.describe(phone ? '390' : 'computer', () => {
    if (phone) test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

    test('Settings › Connectors: the found icon, the letter without one, a listed logo; the page removes and uploads', async ({ page }) => {
      const errors = watchConsole(page)
      await reset(page)
      await signIn(page)
      await stage(page, makePng(256, 256, [24, 92, 220]))
      const bright = await add(page, 'Bright Data', 'https://mcp.brightdata.example/mcp')
      await stage(page, null)
      const aipm = await add(page, 'AI PM', 'https://api.aipm.example/v1')
      await page.goto('/settings/connectors')
      // the found icon: our own address, edge to edge in its tile
      const logo = rowOf(page, bright.id).getByTestId('connector-logo')
      await expect(logo).toHaveAttribute('src', new RegExp(`^/api/integrations/${bright.id}/icon\\?v=[0-9a-f]{16}$`))
      await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(256)
      // none: the first letter
      await expect(rowOf(page, aipm.id).getByTestId('connector-logo')).toHaveCount(0)
      await expect(rowOf(page, aipm.id)).toContainText('A')
      // its page: the icon in the header; ⋯ › 아이콘 지우기 brings the letter back
      await rowOf(page, bright.id).getByTestId('connector-row-open').click()
      const detail = page.getByTestId('connector-detail')
      await expect(detail.getByTestId('connector-logo')).toHaveAttribute('src', new RegExp(`/api/integrations/${bright.id}/icon`))
      await detail.getByTestId('connection-menu').click()
      await expect(page.getByTestId('integration-icon-upload')).toHaveText('아이콘 바꾸기')
      await page.getByTestId('integration-icon-remove').click()
      await expect(page.getByText('아이콘을 지웠어요. 대신 첫 글자가 보여요.')).toBeVisible()
      await expect(detail.getByTestId('connector-logo')).toHaveCount(0)
      // 아이콘 올리기: a picture of the person's own
      await detail.getByTestId('connection-menu').click()
      await expect(page.getByTestId('integration-icon-upload')).toHaveText('아이콘 올리기')
      await expect(page.getByTestId('integration-icon-remove')).toHaveCount(0)
      // a computer: the file input; a phone: our sheet's device rows (never iOS's raw menu)
      await choose(page, phone, { name: 'mark.png', mimeType: 'image/png', buffer: Buffer.from(makePng(128, 128, [200, 40, 40])) })
      await expect(page.getByText('아이콘을 바꿨어요.')).toBeVisible()
      await expect(detail.getByTestId('connector-logo')).toHaveAttribute('src', new RegExp(`/api/integrations/${bright.id}/icon`))
      // a file that is no picture: the team logo's words, nothing changes
      await detail.getByTestId('connection-menu').click()
      await choose(page, phone, { name: 'mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') })
      await expect(page.getByText('PNG, JPEG, WebP 이미지만 올릴 수 있어요.')).toBeVisible()
      expect(realErrors(errors)).toEqual([])
    })

    test('a listed service keeps its own logo and has no icon items; Admin › Connected apps shows a team icon', async ({ page }) => {
      const errors = watchConsole(page)
      await reset(page)
      await signIn(page)
      await stage(page, makePng(256, 256, [14, 94, 78]))
      const notion = await add(page, 'Notion', 'https://mcp.notion.com/mcp')
      const team = await add(page, 'Team data', 'https://mcp.teamdata.example/mcp', true)
      await page.goto('/settings/connectors')
      await expect(rowOf(page, notion.id).getByTestId('connector-logo')).toHaveAttribute('src', '/icons/connectors/notion.svg')
      await rowOf(page, notion.id).getByTestId('connector-row-open').click()
      await page.getByTestId('connector-detail').getByTestId('connection-menu').click()
      await expect(page.getByTestId('integration-refresh')).toBeVisible()
      await expect(page.getByTestId('integration-icon-upload')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.goto('/admin/connectors')
      const line = page.locator(`[data-testid="team-connection"][data-id="${team.id}"]`)
      await expect(line.getByTestId('connector-logo')).toHaveAttribute('src', new RegExp(`/api/integrations/${team.id}/icon\\?v=`))
      expect(realErrors(errors)).toEqual([])
    })
  })
}
