// New message names a group chat while making it (docs/decisions/20261212-group-dm-name-on-create.md), at 1440 and 390
// (phone), each light and dark, in Korean, against the mock server (test/mock/server.ts createRoom):
// - one person: no name field (a 1:1 has none);
// - two or more: one optional field, "이름 (선택)", the people's names as its placeholder;
// - a name typed: the room opens with it at once, its lines "invited" then the rename's line;
// - left empty: the usual group chat, titled by its people, no name sent.
// SHOTS_DIR: the dialog and the room's screenshots go there (none without it).
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { DICTS } from '../../src/i18n'
import { reset, signIn } from './helpers'

const t = DICTS.ko
const H = { [CSRF_HEADER]: '1' }
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
// a DM with Bob, so the phone's Chats list shows its sections at all
const DM = { canRename: false, managerId: null, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastSeq: 0, lastMessage: null, muted: false,
  id: uuidv7(), kind: 'dm', name: null, groupId: null, memberCount: 2, peers: [{ id: 'bob', name: 'Bob' }], createdAt: ago(600), activityAt: ago(10) }

const VIEWPORTS = [
  { name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } },
  { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } },
]

for (const vp of VIEWPORTS) {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`New message names a group chat at ${vp.name} (${scheme})`, () => {
      test.use({ ...vp.use, locale: 'ko-KR', colorScheme: scheme })
      const dialog = (page: Page) => page.getByRole('dialog')
      const tick = (page: Page, name: string) => dialog(page).getByTestId('people-row').filter({ hasText: name }).getByTestId('picker-tick').check()
      const shot = async (page: Page, what: string) => {
        if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `group-dm-name-${what}-${vp.name}-${scheme}.png`) })
      }

      /** New message: the Direct messages "+" on a computer, the phone's /rooms?new=1 (its top bar's button) */
      async function openDialog(page: Page) {
        if (vp.phone) await page.goto('/rooms?new=1')
        else {
          await page.getByTestId('rail-chats').click()
          await page.getByTestId('rooms-new-message').click()
        }
        await expect(dialog(page).getByRole('heading')).toHaveText(t['rooms.newChat'])
      }

      test.beforeEach(async ({ page }) => {
        await reset(page, { teamLocale: 'ko', usersFollowTeam: true, withAdmin: true })
        await signIn(page)
        expect((await page.request.post('/__test/rooms', { data: { rooms: [DM] } })).ok()).toBeTruthy()
      })

      test('a name typed: the room opens named, with the rename line; one person has no name field', async ({ page }) => {
        const sent: unknown[] = []
        page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/rooms') sent.push(r.postDataJSON()) })
        await openDialog(page)
        await tick(page, 'Bob')
        // a 1:1: no name field
        await expect(dialog(page).getByTestId('picker-name')).toHaveCount(0)
        await tick(page, 'Dana')
        const field = dialog(page).getByTestId('picker-group-name')
        await expect(field).toBeVisible()
        await expect(field).toContainText(t['rooms.picker.nameOptional'])
        await expect(dialog(page).getByTestId('picker-name')).toHaveAttribute('placeholder', `Bob${t['rooms.nameSep']}Dana`)
        // the field and the button are in sight together, inside the dialog (the phone's sheet too)
        await expect(dialog(page).getByTestId('picker-go')).toBeInViewport()
        await expect(dialog(page).getByTestId('picker-name')).toBeInViewport()
        await shot(page, 'dialog-empty')
        await dialog(page).getByTestId('picker-name').fill('주간 회의')
        await shot(page, 'dialog-named')
        // Enter starts it
        await dialog(page).getByTestId('picker-name').press('Enter')
        await expect(dialog(page)).toHaveCount(0)
        await expect(page).toHaveURL(/\/rooms\/[0-9a-f-]+$/)
        await expect(page.getByTestId('room-title')).toHaveText('주간 회의')
        expect(sent).toEqual([{ kind: 'group', userIds: ['bob', 'dana'], name: '주간 회의' }])
        // its lines: who made it with whom, then the name, as a rename writes it
        const events = page.getByTestId('room-event')
        await expect(events).toHaveCount(2)
        await expect(events.nth(1)).toHaveText(t['rooms.event.renamed'].replace('{actor}', 'Olga').replace('{name}', t['rooms.event.quoted'].replace('{name}', '주간 회의')))
        await shot(page, 'room')
        // the room is named for everyone in it from the start (the room as the server keeps it)
        const rooms = (await (await page.request.get('/api/rooms', { headers: H })).json()) as { items: { name: string | null; kind: string }[] }
        expect(rooms.items.filter((r) => r.kind === 'group').map((r) => r.name)).toEqual(['주간 회의'])
      })

      test('left empty: the usual group chat, titled by its people, no name sent', async ({ page }) => {
        const sent: unknown[] = []
        page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/rooms') sent.push(r.postDataJSON()) })
        await openDialog(page)
        await tick(page, 'Bob')
        await tick(page, 'Eve')
        await dialog(page).getByTestId('picker-go').click()
        await expect(dialog(page)).toHaveCount(0)
        await expect(page.getByTestId('room-title')).toContainText('Bob')
        await expect(page.getByTestId('room-title')).toContainText('Eve')
        expect(sent).toEqual([{ kind: 'group', userIds: ['bob', 'eve'] }])
        await expect(page.getByTestId('room-event')).toHaveCount(1)
      })
    })
  }
}
