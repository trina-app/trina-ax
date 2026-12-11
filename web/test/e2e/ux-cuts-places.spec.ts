// UX picks of 12-11 in rooms, Projects, the file panel and Drive (docs/decisions/20261212-ux-cuts-places.md), at 1440
// and 390, with axe on each screen:
// - a project's room: no folder mark at the left of its header (it did nothing on a tap); 프로젝트 열기 stays;
// - a computer's Projects page: one line to pick a project (no cards); the empty state when there are none; a phone's
//   프로젝트 tab keeps its list;
// - the file panel: ✦ · ✎ · ⋯ · ⤢ · ✕, the rest (채팅에 추가, 드라이브에서 열기, 공유, 내려받기, PDF로 저장) in the ⋯ at every width;
// - Drive's 팀 폴더: a phone has no ▸ and keeps it open, "팀 폴더 ›" stays; a computer keeps its ▸.
// SHOTS_DIR: where the screenshots go (none without it), named b-<width>-<what>.png.
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { DICTS } from '../../src/i18n'

const t = DICTS.ko
const H = { [CSRF_HEADER]: '1' }

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

const VIEWPORTS = [
  { name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } },
  { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } },
]

for (const vp of VIEWPORTS) {
  test.describe(`UX cuts: places at ${vp.name}`, () => {
    test.use(vp.use)
    const shot = async (page: Page, name: string) => { if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `b-${vp.name}-${name}.png`) }) }

    test("a project's room: no folder mark at the left of the header; 프로젝트 열기 goes to the project", async ({ page }) => {
      await reset(page)
      await signIn(page)
      const r = await page.request.post('/api/projects', { headers: H, data: { name: 'Launch site', scope: 'team', participants: [{ subjectType: 'user', subjectId: 'bob' }], instructions: '' } })
      const id = ((await r.json()) as { id: string }).id
      await page.goto(`/projects/${id}`)
      await page.getByTestId('project-room-open').click()
      await expect(page).toHaveURL(/\/rooms\/[0-9a-f-]{36}$/)
      const header = page.getByTestId('room-header')
      await expect(page.getByTestId('room-title')).toHaveText('Launch site')
      await expect(header.getByTestId('room-header-mark')).toHaveCount(0)
      await expect(header.getByTestId('room-header-icon')).toHaveCount(0)
      // the one folder in the header is 프로젝트 열기's own (an icon alone on a phone)
      await expect(header.locator('svg.lucide-folder')).toHaveCount(1)
      await expect(header.getByTestId('room-project').locator('svg.lucide-folder')).toHaveCount(1)
      await shot(page, 'project-room')
      await audit(page, 'project room')
      await page.getByTestId('room-project').click()
      await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
    })

    test('a channel keeps its mark beside its name', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const r = await page.request.post('/api/rooms', { headers: H, data: { kind: 'group', userIds: ['bob'], name: 'Design' } })
      expect(r.ok()).toBeTruthy()
      const id = ((await r.json()) as { id: string }).id
      await page.goto(`/rooms/${id}`)
      await expect(page.getByTestId('room-title')).toHaveText('Design')
      await expect(page.getByTestId(vp.phone ? 'room-header-icon' : 'room-header-mark')).toBeVisible()
    })

    test('Projects: a computer\'s page is one line to pick a project; the empty state with none; a phone keeps its list', async ({ page }) => {
      await reset(page)
      await signIn(page)
      await page.goto('/projects')
      if (!vp.phone) {
        await expect(page.getByText(t['projects.empty']).first()).toBeVisible()
        await expect(page.getByTestId('projects-pick')).toHaveCount(0)
        await shot(page, 'projects-empty')
      }
      expect((await page.request.post('/api/projects', { headers: H, data: { name: 'Launch', scope: 'team', instructions: 'Short answers.', participants: [{ subjectType: 'user', subjectId: 'bob' }] } })).status()).toBe(201)
      await page.reload()
      if (vp.phone) {
        await expect(page.getByTestId('phone-projects-list').getByTestId('projects-panel-row')).toHaveCount(1)
        await expect(page.getByTestId('projects-pick')).toHaveCount(0)
      } else {
        await expect(page.getByTestId('projects-pick')).toHaveText(t['projects.pick'])
        await expect(page.getByTestId('project-card')).toHaveCount(0)
        await expect(page.getByText('Short answers.')).toHaveCount(0)
        await expect(page.getByTestId('projects-panel-row')).toHaveCount(1)
        await expect(page.getByTestId('projects-panel-new')).toBeVisible()
      }
      await shot(page, 'projects')
      await audit(page, 'projects')
    })

    test('the file panel: ✦ · ✎ · ⋯ · ⤢ · ✕; 드라이브에서 열기, 공유, 내려받기 in the ⋯', async ({ page }) => {
      await reset(page)
      await signIn(page)
      await page.goto('/files?path=marketing')
      await page.getByTestId('file-row').filter({ hasText: 'plan.md' }).getByRole('button').first().click()
      const panel = page.getByTestId('file-panel')
      const header = panel.locator('header')
      await expect(panel.getByTestId('file-panel-title')).toBeVisible()
      // no paperclip, PDF, folder or download button of their own
      for (const id of ['file-add-to-chat', 'file-save-pdf']) await expect(header.getByTestId(id)).toHaveCount(0)
      for (const name of [t['preview.openInFiles'], t['common.download']]) await expect(header.getByRole('button', { name, exact: true })).toHaveCount(0)
      const shown = await header.getByRole('button').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => e.getAttribute('data-testid') ?? e.getAttribute('aria-label')))
      // a phone edits prose from the ⋯ and has no ⤢ (its panel is the whole screen)
      expect(shown).toEqual(vp.phone ? ['file-ask-ai', 'file-panel-more', t['common.close']] : ['file-ask-ai', 'file-edit', 'file-panel-more', 'panel-expand', t['common.close']])
      await shot(page, 'file-panel')
      await header.getByTestId('file-panel-more').click()
      await expect(page.getByRole('menuitem')).toContainText([t['preview.openInFiles'], t['folderAccess.menu'], t['common.download']])
      await shot(page, 'file-panel-more')
      await audit(page, 'file panel menu')
      await page.getByRole('menuitem', { name: t['preview.openInFiles'] }).click()
      await expect(page).toHaveURL(/select=plan\.md/)
    })

    test("Drive's 팀 폴더: a phone has no ▸ and keeps it open; a computer keeps its ▸", async ({ page }) => {
      await reset(page)
      await signIn(page)
      await page.goto('/files')
      const root = page.getByTestId('files-panel-root')
      await expect(root).toContainText(t['filesPanel.team'])
      const section = page.locator('section').filter({ has: root })
      await expect(section.getByTestId('files-panel-team').first()).toBeVisible()
      if (vp.phone) {
        await expect(section.getByTestId('panel-section-fold')).toHaveCount(0)
        await expect(root.locator('svg.lucide-chevron-right')).toHaveCount(1)
      } else {
        await expect(section.getByTestId('panel-section-fold')).toHaveCount(1)
        await section.getByTestId('panel-section-fold').click()
        await expect(section.getByTestId('files-panel-team')).toHaveCount(0)
        await section.getByTestId('panel-section-fold').click()
      }
      await shot(page, 'drive')
      await audit(page, 'drive')
    })
  })
}

// The list beside the Projects page hidden (below 1052 px, its own ⟨ button): the page never says "pick from the list"
// then; it offers 목록 보기 and 새 프로젝트 (review of #1419)
test.describe('Projects with the list hidden (1000 px)', () => {
  test.use({ viewport: { width: 1000, height: 800 }, reducedMotion: 'reduce' })
  test('목록 보기 and 새 프로젝트 in place of the hint; the hint is back with the list', async ({ page }) => {
    await reset(page)
    await signIn(page)
    expect((await page.request.post('/api/projects', { headers: H, data: { name: 'Launch', scope: 'team', instructions: '', participants: [] } })).status()).toBe(201)
    await page.goto('/projects')
    await expect(page.getByTestId('projects-pick')).toHaveText(t['projects.pick'])
    await page.getByTestId('panel-hide').click()
    await expect(page.getByTestId('projects-pick')).toHaveCount(0)
    await expect(page.getByTestId('projects-show-list')).toHaveText(t['rail.showList'])
    await expect(page.getByTestId('projects-new')).toHaveText(t['projects.new'])
    if (process.env.UXCUTS_SHOTS) await page.screenshot({ path: `${process.env.UXCUTS_SHOTS}/c-projects-no-list-1000.png` })
    await page.getByTestId('projects-new').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByTestId('projects-show-list').click()
    await expect(page.getByTestId('projects-panel-row')).toHaveCount(1)
    await expect(page.getByTestId('projects-pick')).toHaveText(t['projects.pick'])
  })
})
