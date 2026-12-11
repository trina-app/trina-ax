// The 12-04 final real-use QA, files / sharing / rooms lane (docs/AGENTS/plan/20261203-1937-final-qa-b-1204.md):
// - NEW-B-7: a project row's second line keeps who, when and how many chats, each a whole part (list/List.tsx
//   MetaParts); before, "3 people" was cut to nothing and the line read "· 6 days ago · 14 chats";
// - NEW-B-8: Files › Trash has the same actions on a phone as on a computer: Delete for good for my own private file
//   (and each copy of it), never for a team file;
// - NEW-B-9: a link's end is one wording in one zone on every screen (lib/format.ts formatUntil), the pending-links list
//   included (it showed the day only, in another zone than the invite card);
// - #66: a folding header with a link names its ▸ "Show/Hide Team folders", not a second "Team folders";
// - #62: the Korean trash tab says whose deletions it lists.
// NEW-B-10 (a guest in a project only joins a group chat) is in room-picker.test.tsx.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import type { Me, PendingGuestLink, Project, TrashItem } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { formatUntil } from '../../src/lib/format'
import Files from '../../src/pages/Files'
import { GuestLinks } from '../../src/components/GuestLinks'
import { ListRow, ListSection } from '../../src/components/list/List'
import { projectRowMeta } from '../../src/components/panels/ProjectsPanel'
import { DialogHost } from '../../src/components/ui'
import { useSession } from '../../src/store/session'
import { useTeamFiles } from '../../src/store/teamFiles'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom, type Mounted } from './dom-host'

setDefaultTimeout(30_000)
const en = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('en', k, p)
const g = globalThis as Record<string, unknown>
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const me = {
  user: { id: 'mia', username: 'mia', name: 'Mia', email: null, role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} }, groups: [],
  team: { name: 'Acme', defaultLocale: 'en', projectCreators: 'members', chatTrashRetentionDays: 14 },
  session: { id: '01900000-0000-7000-8000-000000000099', client: 'web', expiresAt: '2026-12-24T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted', timeZone: 'Asia/Seoul' },
} as unknown as Me
const item = (id: string, originalPath: string, o: Partial<TrashItem> = {}): TrashItem =>
  ({ id, originalPath, size: 5, deletedBy: { id: 'mia', name: 'Mia' }, turnId: null, deletedAt: '2026-12-01T00:00:00.000Z', purgeAt: '2026-12-31T00:00:00.000Z', type: 'file', ...o }) as TrashItem
const LINK: PendingGuestLink = { id: '01900000-0000-7000-8000-0000000000c1', guestName: 'Rhea', createdBy: { id: 'mia', name: 'Mia' }, createdAt: '2026-12-03T18:04:00.000Z', expiresAt: '2026-12-10T18:04:00.000Z', mine: true, ai: 'none' } as PendingGuestLink

let trash: TrashItem[] = []
const sent: string[] = []
const realFetch = globalThis.fetch
const localeBefore = useLocaleStore.getState().locale
const statusBefore = useSession.getState().status
const phoneWidth = (on: boolean) => { g.matchMedia = (q: string) => ({ matches: on && q.includes('767.98'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) }
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x')
    const key = `${init?.method ?? 'GET'} ${url.pathname}`
    sent.push(key)
    if (url.pathname === '/api/files/trash') return json(200, { items: trash, nextCursor: null })
    if (url.pathname === '/api/guest-invites') return json(200, { items: [LINK] })
    if (url.pathname === '/api/files/tree') return json(200, { path: '', access: 'read', entries: [], nextCursor: null })
    if (url.pathname === '/api/projects') return json(200, { items: [] })
    return json(404, { error: { code: 'not_found', message: `no route ${key}` } })
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: statusBefore })
})
beforeEach(() => {
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
  trash = []
  sent.length = 0
})
afterEach(() => {
  useTeamFiles.getState().reset()
  useUi.setState({ toasts: [] } as never)
  phoneWidth(false)
})

describe('NEW-B-7: a project row keeps every part of its second line', () => {
  const project = { id: '01900000-0000-7000-8000-0000000000e1', name: 'ForkQA 1127', folderPath: 'projects/ForkQA 1127', instructions: '', createdBy: { id: 'ben', name: 'Ben' }, createdAt: '2026-11-27T00:00:00.000Z', canEdit: true, audience: 3 } as unknown as Project
  test('who, when, how many chats as separate whole parts; none cut, no dot as text', async () => {
    const t = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('en', k, p)
    const a = { lastActivityAt: new Date(Date.now() - 6 * 86400_000).toISOString(), count: 14 }
    const { meta, metaKeep } = projectRowMeta(t as never, 'en', project, a, false)
    expect(Array.isArray(metaKeep)).toBe(true)
    expect(metaKeep).toEqual(['6 days ago', en('projectsPanel.chats', { n: 14 })])
    // a guest with no AI: who only
    expect(projectRowMeta(t as never, 'en', project, a, true).metaKeep).toBeUndefined()
    const m = await mount(<MemoryRouter><ul><ListRow to="/projects/x" name={project.name} meta={meta} metaKeep={metaKeep} metaTestId="meta" /></ul></MemoryRouter>)
    try {
      const parts = Array.from(m.get('meta').querySelector('[data-meta-parts]')!.children)
      expect(parts.map((p) => p.textContent)).toEqual([en('projects.whoMembers', { n: 3 }), '6 days ago', '14 chats'])
      // the dots are drawn before each part (clipped where a part starts a line), never typed into the text
      expect(m.get('meta').textContent).not.toContain('·')
    } finally { await m.unmount() }
  })
})

describe('NEW-B-8: Files › Trash, the same actions on a phone and a computer', () => {
  const OWN = '01900000-0000-7000-8000-0000000000a1'
  const TEAM = '01900000-0000-7000-8000-0000000000a2'
  const COPY1 = '01900000-0000-7000-8000-0000000000a3'
  const COPY2 = '01900000-0000-7000-8000-0000000000a4'
  const page = () => mount(<MemoryRouter initialEntries={['/files?view=trash']}><Files /><DialogHost /></MemoryRouter>)
  const rowOf = (m: Mounted, path: string) => m.container.querySelectorAll('[data-testid="trash-item"]').find((r) => r.getAttribute('data-path') === path)!
  for (const phone of [false, true]) {
    test(`${phone ? 'a phone' : 'a computer'}: my own private file has Delete for good and Restore; a team file Restore only; each copy of mine both`, async () => {
      phoneWidth(phone)
      trash = [
        item(OWN, 'users/mia/notes.md', { canPurge: true }),
        item(TEAM, 'shared/acme/plan.md'),
        item(COPY1, 'users/mia/draft.md', { canPurge: true, deletedAt: '2026-12-02T00:00:00.000Z' }),
        item(COPY2, 'users/mia/draft.md', { canPurge: true }),
      ]
      const m = await page()
      try {
        await m.until(() => m.container.querySelectorAll('[data-testid="trash-item"]').length === 3, 'the trash')
        const own = rowOf(m, 'users/mia/notes.md')
        expect(own.querySelector('[data-testid="trash-purge-now"]')).not.toBeNull()
        expect(own.querySelector('[data-testid="trash-restore"]')).not.toBeNull()
        // a phone: an icon with the action and the name as its name
        if (phone) expect(own.querySelector('[data-testid="trash-purge-now"]')!.getAttribute('aria-label')).toBe(en('files.purgeNamed', { name: 'notes.md' }))
        const team = rowOf(m, 'shared/acme/plan.md')
        expect(team.querySelector('[data-testid="trash-purge-now"]')).toBeNull()
        expect(team.querySelector('[data-testid="trash-restore"]')).not.toBeNull()
        // two copies of my draft: open them, each has both
        await m.click(rowOf(m, 'users/mia/draft.md').querySelector('[data-testid="trash-copies-toggle"]')!)
        const copies = m.container.querySelectorAll('[data-testid="trash-copy"]')
        expect(copies.length).toBe(2)
        for (const c of copies) {
          expect(c.querySelector('[data-testid="trash-copy-purge"]')).not.toBeNull()
          expect(c.querySelector('[data-testid="trash-copy-restore"]')).not.toBeNull()
        }
        // it asks first, then deletes that one copy for good
        await m.click(copies[0]!.querySelector('[data-testid="trash-copy-purge"]')!)
        const body = m.container.ownerDocument!.body
        await m.until(() => body.querySelectorAll('button').find((b) => b.textContent?.trim() === en('projects.deleteForGood') && !b.closest('[data-testid="trash-list"]')), 'the confirm')
        await m.click(body.querySelectorAll('button').find((b) => b.textContent?.trim() === en('projects.deleteForGood') && !b.closest('[data-testid="trash-list"]'))!)
        await m.until(() => sent.some((s) => s.startsWith('DELETE /api/files/trash/')), 'the purge sent')
        expect(sent.filter((s) => s.startsWith('DELETE /api/files/trash/'))).toEqual([`DELETE /api/files/trash/${copies[0]!.getAttribute('data-id')}`])
      } finally { await m.unmount() }
    })
  }

  test('#62: the trash tabs say whose deletions they list in every language (not just "all")', () => {
    for (const l of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) {
      expect(translate(l, 'files.trashEveryone')).not.toBe(translate(l, 'rooms.all'))
      expect(translate(l, 'files.trashEveryone').length).toBeGreaterThan(3)
    }
    expect(translate('ko', 'files.trashEveryone')).toBe('모든 사람이 지운 것')
  })
})

describe('NEW-B-9: a link\'s end, one wording and one zone everywhere', () => {
  test('formatUntil: day and time in this device\'s zone; another year adds it', () => {
    const now = new Date('2026-12-04T00:00:00.000Z')
    const at = '2026-12-10T18:04:00.000Z'
    const d = new Date(at)
    const want = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
    expect(formatUntil(at, 'en', now)).toBe(want)
    expect(formatUntil('2027-01-02T00:00:00.000Z', 'en', now)).toMatch(/2027/)
    expect(formatUntil(null, 'en')).toBe('')
  })

  test('the pending links list shows the same words as the invite card (not the day only)', async () => {
    const m = await mount(<MemoryRouter><GuestLinks place={{ kind: 'project', id: '01900000-0000-7000-8000-0000000000e1' }} /></MemoryRouter>)
    try {
      await m.until(() => m.find('guest-link-row'), 'the link row')
      expect(m.get('guest-link-row').textContent).toContain(en('guest.links.until', { date: formatUntil(LINK.expiresAt, 'en') }))
    } finally { await m.unmount() }
  })

  test('no invite or link screen formats a link\'s end any other way (one source: formatUntil)', () => {
    const src = join(import.meta.dir, '../../src')
    const files = ['components/GuestInvite.tsx', 'components/GuestLinks.tsx', 'components/handover/LeadInvite.tsx', 'components/onboarding/TeamLinkPanel.tsx',
      'components/onboarding/GoalCard.tsx', 'pages/Auth.tsx', 'pages/admin/Members.tsx']
    const bad = files.flatMap((f) => readFileSync(join(src, f), 'utf8').split('\n').map((line, i) => ({ f, i, line })))
      .filter(({ line }) => /format(DateTime|ShortDate|ShortDateTime|Date|MonthDay)\([^)]*expiresAt/.test(line))
    expect(bad.map(({ f, i, line }) => `${f}:${i + 1}: ${line.trim()}`)).toEqual([])
    for (const f of files) expect(readFileSync(join(src, f), 'utf8'), f).toContain('formatUntil(')
    // the invite card no longer reads the team's zone
    expect(readFileSync(join(src, 'components/GuestInvite.tsx'), 'utf8')).not.toMatch(/server\.timeZone/)
  })
})

describe('#66: a folding header with a link', () => {
  test('its ▸ says Show/Hide with the name, so the link and the button are not both "Team folders"', async () => {
    const m = await mount(
      <MemoryRouter>
        <ListSection id="s" foldKey="t66" label={en('filesPanel.team')} labelTestId="head" link={<a href="/files">{en('filesPanel.team')}</a>}>
          <ul><li>x</li></ul>
        </ListSection>
      </MemoryRouter>,
    )
    try {
      expect(m.get('panel-section-fold').getAttribute('aria-label')).toBe(en('list.section.hide', { name: en('filesPanel.team') }))
      await m.click('panel-section-fold')
      expect(m.get('panel-section-fold').getAttribute('aria-label')).toBe(en('list.section.show', { name: en('filesPanel.team') }))
    } finally { await m.unmount() }
  })
})

// UX picks 12-11 (docs/decisions/20261212-ux-cuts-places.md)
describe('UX cuts: places', () => {
  test("a header that does not fold (a phone's 팀 폴더): no ▸, its rows in sight though its fold was saved folded", async () => {
    const m = await mount(
      <MemoryRouter>
        <ListSection id="s" foldKey="t-ux" label={en('filesPanel.team')} labelTestId="head" foldable={false} folded link={<a href="/files" data-testid="root">{en('filesPanel.team')}</a>}>
          <ul><li data-testid="row">x</li></ul>
        </ListSection>
      </MemoryRouter>,
    )
    try {
      expect(m.find('panel-section-fold')).toBeNull()
      expect(m.find('row')).not.toBeNull()
      expect(m.get('root').textContent).toBe(en('filesPanel.team'))
    } finally { await m.unmount() }
  })

  test('a project I only manage (다른 팀 프로젝트): its row says "Members only" in place of when and how many chats', () => {
    const t = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('en', k, p)
    const p = { id: '01900000-0000-7000-8000-0000000000e2', name: 'Legal', folderPath: 'projects/legal', instructions: '', createdBy: null, createdAt: '2026-11-27T00:00:00.000Z', canEdit: false, member: false, audience: 2 } as unknown as Project
    expect(projectRowMeta(t as never, 'en', p, { lastActivityAt: new Date().toISOString(), count: 4 }, false).metaKeep).toBe(en('accessTree.membersOnly'))
  })

  test('the Projects page line is in every language', () => {
    for (const l of ['en', 'ko', 'ja', 'zh', 'es', 'id'] as const) {
      expect(translate(l, 'projects.pick')).not.toBe('projects.pick')
      expect(translate(l, 'projects.pickOnly')).not.toBe('projects.pickOnly')
    }
    expect(translate('ko', 'projects.pick')).toBe('목록에서 프로젝트를 고르거나 새 프로젝트를 만드세요.')
  })
})
