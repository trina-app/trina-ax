// Screenshots of the welcome steps' Company step (docs/decisions/20261213-company-profile-card.md), 1440 and 390 wide,
// light and dark, for reviewing by eye: a company whose website reading found a logo and photos, and one with no logo.
// Only when COMPANY_CARD_SHOTS names a folder to write them to; COMPANY_CARD_ASSETS may name a folder with icon.png and
// p1..p4 (.png/.jpg) as a website reading kept them (not in the repository). Nothing is asserted about the card, so the
// same file shoots a build from before it.
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const dir = process.env.COMPANY_CARD_SHOTS
const assets = process.env.COMPANY_CARD_ASSETS
test.skip(!dir, 'COMPANY_CARD_SHOTS is not set')
test.use({ locale: 'en-US' })

const b64 = (f: string) => fs.readFileSync(f).toString('base64')
const companies = [
  { name: 'found', website: 'https://treesoop.com/', company: 'TreeSoop', oneLine: 'TreeSoop is an AI development and AX partner that builds AI workflows, R&D projects, and web/app products for companies.', withAssets: true },
  { name: 'no-logo', website: 'https://bakery.example/', company: 'Northside Bakery', oneLine: 'Northside Bakery bakes sourdough and pastries for cafés in the city every morning.', withAssets: false },
]

async function open(page: Page, c: (typeof companies)[number]) {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  if (c.withAssets && assets) {
    const files = fs.readdirSync(assets)
    await page.request.post('/__test/site-icon', { data: { png: b64(path.join(assets, 'icon.png')) } })
    const photos = ['p1', 'p2', 'p3', 'p4'].flatMap((p) => files.filter((f) => f.startsWith(`${p}.`))).map((f) => b64(path.join(assets, f)))
    await page.request.post('/__test/brand-photos', { data: { photos } })
  }
  expect((await page.request.put('/api/onboarding/profile', { headers: { [CSRF_HEADER]: '1' }, data: { website: c.website, name: c.company, oneLine: c.oneLine, products: '', audience: '', tone: [], avoid: '', sources: [] } })).ok()).toBeTruthy()
  await page.goto('/welcome')
  await expect(page.locator('[data-testid="welcome-profile"][data-state="saved"]')).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(1000)
}

for (const vp of [{ name: '1440', size: { width: 1440, height: 900 } }, { name: '390', size: { width: 390, height: 844 } }]) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const c of companies) {
      test(`company card screenshot (${c.name}, ${vp.name}, ${scheme})`, async ({ page }) => {
        await page.setViewportSize(vp.size)
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
        await open(page, c)
        await page.screenshot({ path: `${dir}/${c.name}-${vp.name}-${scheme}.png` })
      })
    }
  }
}
