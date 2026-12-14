// A page's title row stays at the top while the page scrolls (components/ui.tsx StickyHeader, PageHeader): MCP in
// Admin and Settings, Team skills and a project's page; the Settings dialog keeps its title while only the
// section beside its list scrolls. A title row gets its hairline once the page has scrolled, and the scrolling area
// keeps the row's height free for the keyboard, so a control that gets focus never hides under it.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { navTop } from './nav'

const WIDE = { width: 1360, height: 560 }
const PHONE = { width: 390, height: 640 }

async function start(page: Page) {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
}

/** The area that scrolls `el`. */
const scroller = (el: Locator) => el.locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " overflow-y-auto ")][1]')

/** Scrolls the page under `header` to its end: the row is still at the area's top and in view. `line`: it shows its
 * hairline then (a title row; a full-width bar has its own line all along). */
async function staysPut(header: Locator, line = true) {
  await expect(header).toBeVisible()
  const box = scroller(header)
  expect(await box.evaluate((el) => el.scrollHeight > el.clientHeight + 40)).toBe(true)
  if (line) await expect(header).not.toHaveAttribute('data-scrolled')
  await box.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect.poll(() => box.evaluate((el) => el.scrollTop)).toBeGreaterThan(40)
  await expect.poll(async () => Math.abs((await header.boundingBox())!.y - (await box.boundingBox())!.y)).toBeLessThanOrEqual(1)
  await expect(header).toBeInViewport()
  if (line) await expect(header).toHaveAttribute('data-scrolled', 'true')
  // the row's height is kept free at the top for the keyboard
  expect(await box.evaluate((el) => parseFloat(el.style.scrollPaddingTop))).toBeGreaterThanOrEqual((await header.boundingBox())!.height)
}

for (const [name, size] of [['wide', WIDE], ['phone', PHONE]] as const) {
  test(`Connectors keeps its title row at the top in Admin (${name})`, async ({ page }) => {
    await page.setViewportSize(size)
    await start(page)
    // the person's Connectors is a section of Settings (QA TC-400): its top scrolls with Settings' column like every
    // section's (a phone: the test below); Admin keeps its row
    for (const path of ['/admin/connectors']) {
      await page.goto(path)
      const header = page.getByTestId('connectors-header')
      // Admin keeps its own name (Connected apps); the page is Connectors (a phone's top bar says it there); the cards are under it
      await expect(header.getByRole('heading', { name: path.startsWith('/admin') ? /^(연결한 서비스|Connected apps)$/ : /^(커넥터|Connectors)$/ })).toBeAttached()
      await expect(page.getByTestId('connector-card').first()).toBeVisible()
      // every Discover row, so the page is long enough to scroll
      if (await page.getByTestId('connector-show-all').count()) await page.getByTestId('connector-show-all').click()
      // Admin's title row gets its hairline once scrolled; the page's own full-width bar has its line all along
      await staysPut(header, path.startsWith('/admin'))
      await expect(header.getByTestId('connector-search')).toBeInViewport()
      // it looks transparent: filled with exactly the surface it sits on (the page)
      const surface = page.locator('body')
      expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await surface.evaluate((el) => getComputedStyle(el).backgroundColor))
      // a control that gets focus near the top scrolls into view below the row, not under it
      // (a phone's Discover tiles have no + of their own: the tile itself; docs/decisions/20261212-catalog-picker-grid.md)
      const first = page.getByTestId(name === 'phone' ? 'connector-open' : 'connector-add').first()
      await first.evaluate((el) => (el as HTMLElement).focus())
      await expect(first).toBeFocused()
      await expect.poll(async () => (await first.boundingBox())!.y - ((await header.boundingBox())!.y + (await header.boundingBox())!.height)).toBeGreaterThanOrEqual(0)
    }
  })
}

test("a phone's Settings › Connectors scrolls its description, search and 'Add custom connector' away with the list (TC-262)", async ({ page }) => {
  await page.setViewportSize(PHONE)
  await start(page)
  await page.goto('/settings/connectors')
  const header = page.getByTestId('connectors-header')
  await expect(page.getByTestId('connector-card').first()).toBeVisible()
  // every Discover tile, so the page is long enough to scroll (two tiles a row on a phone)
  if (await page.getByTestId('connector-show-all').count()) await page.getByTestId('connector-show-all').click()
  const box = scroller(page.getByTestId('connector-card').first())
  await box.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect.poll(() => box.evaluate((el) => el.scrollTop)).toBeGreaterThan(40)
  await expect(header.getByTestId('connector-search')).not.toBeInViewport()
})

test('Team skills keeps its title, tabs and search at the top while the list scrolls', async ({ page }) => {
  await start(page)
  for (const size of [{ width: 1360, height: 260 }, { width: 390, height: 420 }]) {
    await page.setViewportSize(size)
    await page.goto('/skills')
    const header = page.getByTestId('skills-header')
    await expect(header.getByTestId('skill-search')).toBeVisible()
    await staysPut(header)
    await expect(header.getByTestId('skill-search')).toBeInViewport()
  }
})

test("Projects and a project's page keep their top bar while the page scrolls", async ({ page }) => {
  await start(page)
  const post = (path: string, data: object) => page.request.post(path, { headers: { [CSRF_HEADER]: '1' }, data })
  let id = ''
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const r = await post('/api/projects', { name: `Project ${n}`, scope: 'team', folderPath: `p${n}`, instructions: 'Short answers.' })
    expect(r.status()).toBe(201)
    id ||= ((await r.json()) as { id: string }).id
  }
  await page.setViewportSize({ width: 1360, height: 300 })
  // (the Projects page itself is one line since the UX picks of 12-11: no header bar there)
  await page.goto(`/projects/${id}`)
  const top = page.getByTestId('project-topline')
  await expect(top.getByTestId('project-menu')).toBeVisible()
  await staysPut(top, false)
  await expect(top.getByTestId('project-menu')).toBeInViewport()
  // a phone: the top bar (프로젝트's title; a project's "···", QA TC-254) stays while the page scrolls under it
  await page.setViewportSize({ width: 390, height: 480 })
  for (const [to, action, inPage] of [['/projects', 'topbar-title', 'projects-panel-row'], [`/projects/${id}`, 'project-menu', 'project-chats']] as const) {
    await page.goto(to)
    const button = page.getByTestId('phone-page-bar').getByTestId(action)
    await expect(button).toBeVisible()
    const area = scroller(page.getByTestId(inPage).first())
    expect(await area.evaluate((el) => el.scrollHeight > el.clientHeight + 40)).toBe(true)
    await area.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect.poll(() => area.evaluate((el) => el.scrollTop)).toBeGreaterThan(40)
    await expect(button).toBeInViewport()
  }
})

test('the page itself never scrolls: a long page scrolls inside, the sidebar and the Admin menu stay put', async ({ page }) => {
  await start(page)
  for (const size of [{ width: 1468, height: 700 }, { width: 390, height: 700 }]) {
    await page.setViewportSize(size)
    // a phone: Team settings is a list of its groups; its AI engine group is the long page there
    for (const path of [size.width < 768 ? '/admin/settings/ai' : '/admin/settings', '/admin/connectors']) {
      await page.goto(path)
      await expect(page.getByTestId('admin-content')).toBeVisible()
      if (path === '/admin/connectors') await page.getByTestId('connector-show-all').click()
      const content = page.getByTestId('admin-content')
      const box = (await content.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 800)
      await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0)
      // nothing is taller than the window, so there is nothing for the page to scroll
      expect(await page.evaluate(() => document.scrollingElement!.scrollHeight)).toBeLessThanOrEqual(size.height)
      // what stays put is still whole: the sidebar's first item (wide) or the phone's top bar, and the Admin menu
      if (size.width >= 768) {
        const first = (await navTop(page).boundingBox())!
        expect(first.y).toBeGreaterThanOrEqual(0)
        expect((await page.getByTestId('admin-menu').boundingBox())!.y).toBeGreaterThanOrEqual(0)
      } else {
        // a phone: Admin's page has its own bar with ‹ (no ☰, no menu: the list is a step back)
        expect((await page.getByTestId('admin-back').boundingBox())!.y).toBeGreaterThanOrEqual(0)
      }
    }
  }
})
