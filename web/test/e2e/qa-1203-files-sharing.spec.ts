// The 12-03 real-use re-QA, files / sharing / rooms (docs/AGENTS/plan/20261203-0457-qa-files-sharing-1203.md), walked
// in the browser: the Files root says what its places say (#29), a Share dialog's Copy link says who it works for (#31)
// and names a folder by its screen name (NEW-B-5), Shared with me has a search (#34), a message written offline in an
// AI chat waits with Cancel (#38), sign-ins that read the same are one device row with "sign out of all other devices"
// (#46), the lit rail item never breaks inside a word (NEW-B-1/2), Suggest edit names who reviews it (#32), and a
// guest sees no empty sections and no "Your files" (#36, NEW-B-6). QA1203_SHOTS names a folder: each surface at 1440
// and 390, light and dark, in English and Korean.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { DICTS, translate } from '../../src/i18n'
import { reset, signIn } from './helpers'

const SHOTS = process.env.QA1203_SHOTS
const t = DICTS.en
const tr = (key: keyof typeof t, params: Record<string, string | number> = {}) => translate('en', key, params)
const BOB = { username: 'bob', password: 'bob password 1' }
const post = (page: Page, url: string, data: unknown = {}) => page.request.post(url, { headers: { [CSRF_HEADER]: '1' }, data })

/** every surface at 1440 and 390, light and dark (only with QA1203_SHOTS) */
async function shots(page: Page, name: string, o: { phone?: () => Promise<void>; computer?: () => Promise<void> } = {}) {
  if (!SHOTS) return
  await page.mouse.move(0, 0)
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h })
    if (w === 390) await o.phone?.()
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme })
      await page.waitForTimeout(200)
      await page.screenshot({ path: `${SHOTS}/${name}-${w}-${theme}.png` })
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await o.computer?.()
}

async function windowOf(browser: Browser, page: Page, who: { username: string; password: string }) {
  const ctx = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'en-US', viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const p = await ctx.newPage()
  await signIn(p, who)
  return p
}

const fileRow = (page: Page, name: string) => page.getByTestId('file-row').filter({ hasText: name })
async function rowMenu(page: Page, name: string, item: string) {
  await fileRow(page, name).hover()
  await fileRow(page, name).getByTestId('file-menu').click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

test.describe.configure({ timeout: SHOTS ? 300_000 : 60_000 })
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1440, height: 900 }) })

for (const locale of ['en', 'ko'] as const) {
  test(`#29 the Files root names my folder and the project folders as the places do (${locale})`, async ({ page }) => {
    await reset(page, { teamLocale: locale, usersFollowTeam: true })
    expect((await post(page, '/__test/project', { name: 'Launch', by: 'olga' })).ok()).toBeTruthy()
    await signIn(page)
    await page.goto('/files?path=')
    const projects = translate(locale, 'filesPanel.projects')
    await expect(fileRow(page, projects)).toBeVisible()
    // no "Personal" / "개인" row: my own folder is the row, by the places' word ("My files" / "내 파일")
    await expect(page.getByTestId('file-row').filter({ hasText: locale === 'ko' ? '개인' : 'Personal' })).toHaveCount(0)
    const own = fileRow(page, locale === 'ko' ? '내 파일' : 'My files')
    await expect(own).toBeVisible()
    // mine to write in: no read-only lock on it (review: the users/ row's read access must not come along)
    await expect(own.getByLabel(translate(locale, 'files.readOnly'))).toHaveCount(0)
    await shots(page, `files-root-${locale}`)
    await own.getByText(locale === 'ko' ? '내 파일' : 'My files').click()
    await expect(page).toHaveURL(/path=users%2Folga/)
  })
}

test('#31 / NEW-B-5 Share dialog: Copy link says who it works for; a team folder by its screen name', async ({ page, browser }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
  await signIn(page)
  expect((await post(page, '/__test/file-shares', {})).ok()).toBeTruthy()
  expect((await post(page, '/__test/file', { path: 'shared/Price list.md', text: 'prices\n' })).ok()).toBeTruthy()
  const bob = await windowOf(browser, page, BOB)
  await bob.goto('/files?path=shared')
  await rowMenu(bob, 'Price list.md', t['folderAccess.menu'])
  await expect(bob.getByTestId('file-share-copy-link-who')).toHaveText(t['share.linkWho'])
  await expect(bob.getByTestId('file-share-folder-row')).toContainText(tr('fileShare.folderRow', { folder: 'Company-wide' }))
  await expect(bob.getByTestId('file-share-folder-row')).not.toContainText('“shared”')
  await shots(bob, 'share-dialog-team-file-en')
})

test('#34 Shared with me: a search by file name or by who shared it', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
  const year = new Date().getFullYear()
  expect((await post(page, '/__test/file-shares', { grants: [
    { path: 'users/olga/Hiring plan.md', to: 'bob', by: 'olga', at: `${year}-11-10T09:00:00.000Z` },
    { path: 'users/dana/Team offsite.md', to: 'bob', by: 'dana', at: `${year}-11-14T09:00:00.000Z` },
  ] })).ok()).toBeTruthy()
  await signIn(page, BOB)
  await page.goto('/files?view=shared')
  await expect(page.getByTestId('shared-file-name').filter({ hasText: 'Hiring plan.md' })).toBeVisible()
  expect(await page.getByTestId('shared-file').count()).toBeGreaterThan(1)
  await page.getByTestId('shared-files-search').fill('hiring')
  await expect(page.getByTestId('shared-file')).toHaveCount(1)
  await expect(page.getByTestId('shared-file-name')).toHaveText('Hiring plan.md')
  await page.getByTestId('shared-files-search').fill('dana')
  await expect(page.getByTestId('shared-file-name')).toHaveText('Team offsite.md')
  await shots(page, 'shared-with-me-search-en')
  await page.getByTestId('shared-files-search').fill('nothing like it')
  await expect(page.getByTestId('shared-files-empty')).toContainText(tr('filesPanel.sharedNoMatch', { q: 'nothing like it' }))
})

test('#38 an AI chat message written offline waits for the connection, with Cancel', async ({ page, context }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  let cut = false
  await page.route(/\/api\/chats\/[^/]+\/messages$/, (r) => (cut && r.request().method() === 'POST' ? r.abort('internetdisconnected') : r.fallback()))
  await page.getByTestId('composer-input').fill('first question')
  await page.getByTestId('send').click()
  await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
  await context.setOffline(true)
  cut = true
  await expect(page.getByTestId('conn-banner')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('composer-input').fill('written offline')
  await page.getByTestId('send').click()
  const waiting = page.getByTestId('send-waiting-connection')
  await expect(waiting).toContainText(t['rooms.sendWhenOnline'])
  await shots(page, 'ai-chat-offline-en')
  await page.getByTestId('send-cancel').click()
  await expect(page.getByTestId('user-text').filter({ hasText: 'written offline' })).toHaveCount(0)
  await context.setOffline(false)
  cut = false
})

test('#46 sign-ins that read the same are one row with a count; sign out of all other devices', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
  const s = (n: number, ua: string | null, h: number, current = false) => ({ id: `0192f0a0-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`, client: 'web', userAgent: ua, createdAt: at(h), lastSeenAt: at(h), expiresAt: at(-100), current })
  let list = [s(0, MAC, 0, true), ...Array.from({ length: 10 }, (_, i) => s(i + 1, null, i + 1)), s(20, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 30)]
  await page.route(/\/api\/me\/sessions$/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: list }) }))
  await page.route(/\/api\/me\/sessions\/[^/]+$/, (r) => { const id = r.request().url().split('/').pop(); list = list.filter((x) => x.id !== id); return r.fulfill({ status: 204, body: '' }) })
  await page.goto('/settings/security')
  const names = page.getByTestId('device-name')
  await expect(names).toHaveText([tr('settings.deviceOn', { app: 'Chrome', os: 'macOS' }), t['client.web'], tr('settings.deviceOn', { app: 'Safari', os: 'iPhone' })])
  await expect(page.getByTestId('device-meta').nth(1)).toContainText(tr('settings.deviceSignIns', { n: 10 }))
  await shots(page, 'devices-en', { phone: async () => { await page.goto('/settings/security/devices') }, computer: async () => { await page.goto('/settings/security') } })
  await page.getByTestId('devices-sign-out-others').click()
  await page.getByRole('dialog').getByRole('button', { name: t['settings.signOutDevice'] }).click()
  await expect(names).toHaveCount(1)
  expect(list.map((x) => x.current)).toEqual([true])
})

test('NEW-B-1/2 the lit rail item keeps its word on one line', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  for (const [to, item] of [['/projects', 'projects'], ['/activity', 'activity']] as const) {
    await page.goto(to)
    const label = page.getByTestId(`rail-${item}`).getByTestId('rail-label')
    await expect(page.getByTestId(`rail-${item}`)).toHaveAttribute('aria-current', 'page')
    const box = (await label.boundingBox())!
    const line = await label.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))
    expect(box.height, `${item}: one line`).toBeLessThan(line * 1.5)
  }
  await page.goto('/projects')
  await shots(page, 'rail-projects-lit-en')
})

test('#32 Suggest edit names who reviews it and starts at the first line of instructions', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
  const SKILL = 'skills/quote/SKILL.md'
  expect((await post(page, '/__test/skills', { files: [{ path: SKILL, name: 'quote', description: 'Writes a quote for a customer', title: 'Quote' }] })).ok()).toBeTruthy()
  await signIn(page, BOB)
  await page.goto('/skills')
  await page.locator(`[data-testid="skill-row"][data-path="${SKILL}"]`).getByTestId('skill-more').click()
  await page.getByTestId('skill-edit-open').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('skill-edit')).toHaveAttribute('data-mode', 'suggest')
  // the owner and admins by name (the mock's: two named, then how many more), never "someone who manages this skill"
  await expect(dialog.getByTestId('skill-edit-reviewers')).toHaveText(/^Your edit waits until .+ applies it\./)
  await expect(dialog.getByTestId('skill-edit-reviewers')).not.toHaveText(t['skillEdit.suggestDesc'])
  expect((await dialog.getByTestId('skill-edit-text').inputValue()).startsWith('\n')).toBe(false)
  await shots(page, 'suggest-edit-en')
})

const GROUP = uuidv7()
const roomBase = { canRename: false, managerId: null, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastSeq: 0, lastMessage: null, muted: false }
const hourAgo = new Date(Date.now() - 3600_000).toISOString()

for (const locale of ['en', 'ko'] as const) {
  test(`#36 / NEW-B-6 a guest in a private channel: no empty Direct messages, one line where they are, no "Your files" (${locale})`, async ({ page }) => {
    await reset(page, { teamLocale: locale, usersFollowTeam: true })
    const rooms = [{ ...roomBase, id: GROUP, kind: 'group', name: 'Quote prep', groupId: null, memberCount: 3, peers: [{ id: 'bob', name: 'Bob' }], createdAt: hourAgo, activityAt: hourAgo }]
    expect((await post(page, '/__test/rooms', { rooms })).ok()).toBeTruthy()
    expect((await post(page, '/__test/guest', { id: 'gina', name: 'Gina', place: { kind: 'room', id: GROUP } })).ok()).toBeTruthy()
    await page.goto('/login')
    await page.getByTestId('login-username').fill('gina')
    await page.getByTestId('login-password').fill('gina password 1')
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('login-submit')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/rooms/${GROUP}$`))
    await expect(page.getByTestId('rooms-guest-only').first()).toHaveText(translate(locale, 'rooms.guestOnly'))
    await expect(page.locator('#chats-panel-team')).toHaveCount(1)
    await expect(page.locator('#chats-panel-dm')).toHaveCount(0)
    await shots(page, `guest-chats-${locale}`, { phone: async () => { await page.goto('/rooms') }, computer: async () => { await page.goto(`/rooms/${GROUP}`) } })
    await page.goto('/settings/account/delete')
    const what = page.getByTestId('account-deletion-what')
    await expect(what).toBeVisible()
    await expect(what).not.toContainText(locale === 'ko' ? "'내 파일'" : 'Your files')
    await shots(page, `guest-delete-account-${locale}`)
  })
}
