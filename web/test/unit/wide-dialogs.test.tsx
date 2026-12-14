// Wide, short list dialogs (docs/decisions/20261212-wide-dialogs-1212.md; owner 12-12: "여전히 세로로 엄청 길고 폭이
// 좁네"). On a computer a dialog whose body is a long list or a catalog is never a tall narrow column: it is Modal
// size="list" (760 px, at most 40rem high) or size="catalog" (880 px: CatalogPicker's four columns), and "이 채팅의 댓글"
// is the chat's right column with one-line rows, never a modal of bordered cards. The guards below fail when a list
// dialog drops back to a narrow width of its own, when the presets shrink, or when the comments list goes back to cards.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AllComments } from '../../src/components/chat/Comments'
import { Modal, MODAL_LIST_MAX_H, MODAL_SIZES } from '../../src/components/ui'
import { ParticipantPicker, type ParticipantOption } from '../../src/components/ProjectParticipants'
import type { ProjectParticipant } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { usePeopleMessages, type ViewPeople } from '../../src/store/peopleMessages'
import type { ViewMessage } from '../../src/store/thread'
import { installDom, mount, removeDom, type FakeElement } from './dom-host'

/** Every dialog whose body is a long list or a catalog: its file and the text its <Modal …> starts with (or a unique
 * part of that call). A new list or catalog dialog is added here. */
export const LIST_DIALOGS: readonly { file: string; at: string; size: 'list' | 'catalog' }[] = [
  // 앱 추가 (the picker; the guide and settings keep a form's width)
  { file: 'components/rooms/apps/AppsDialog.tsx', at: '<Modal', size: 'catalog' },
  // Admin › Connectors › Add: the list of apps
  { file: 'components/integrations/IntegrationDialog.tsx', at: "title={team ? t('integrations.addTeamTitle')", size: 'catalog' },
  // 이 채팅의 파일 (N)
  { file: 'components/chat/WorkCard.tsx', at: "title={t('chat.workCard.filesCount'", size: 'list' },
  // a room's members
  { file: 'components/rooms/MembersDialog.tsx', at: "t('rooms.membersTitle')} size=", size: 'list' },
  // 대화에 보내기: the rooms
  { file: 'components/chat/ShareToRoom.tsx', at: 'key="pick"', size: 'list' },
  // 이 채팅의 댓글 on a phone (a computer: the right column)
  { file: 'components/chat/Comments.tsx', at: "title={t('chat.comments.all')}", size: 'list' },
  // a synced folder's version history
  { file: 'components/FolderHistory.tsx', at: "title={t('files.historyOf'", size: 'list' },
  // a skill's versions
  { file: 'components/skills/SkillVersionsDialog.tsx', at: "title={t('skillVersions.title'", size: 'list' },
  // a project's members (the list in two columns: ParticipantPicker `columns`)
  { file: 'components/ProjectMembersDialog.tsx', at: "t('projects.membersTitle', { name: project.name })}", size: 'list' },
  // the projects' trash
  { file: 'components/panels/ProjectsTrash.tsx', at: "title={t('projectsPanel.trashTitle')}", size: 'list' },
  // attach team files
  { file: 'components/chat/TeamFilePicker.tsx', at: "title={t(guest ? 'picker.guestTitle' : 'picker.title')}", size: 'list' },
  // pick a folder (move, save to)
  { file: 'components/FolderPicker.tsx', at: 'title={title}', size: 'list' },
  // new message, new channel, add people
  { file: 'components/rooms/PeoplePicker.tsx', at: "t('rooms.section.newChannel') : t('rooms.newChat')}", size: 'list' },
  // who connected a template
  { file: 'components/integrations/TemplatesView.tsx', at: "title={t('integrations.template.membersTitle'", size: 'list' },
]

const src = (f: string) => readFileSync(join(import.meta.dir, '../../src', f), 'utf8')
/** the <Modal …> call around `at`: from the "<Modal" before it, its props (the next 700 characters) */
function modalCall(s: string, at: string): string {
  const i = s.indexOf(at)
  expect(i).toBeGreaterThan(-1)
  const start = s.lastIndexOf('<Modal', i)
  expect(start).toBeGreaterThan(-1)
  return s.slice(start, start + 700)
}

test('every list or catalog dialog passes its Modal size, never a narrow width of its own', () => {
  for (const { file, at, size } of LIST_DIALOGS) {
    const call = modalCall(src(file), at)
    expect({ file, size: call.includes(`size="${size}"`) || call.includes(`size: '${size}'`) }).toEqual({ file, size: true })
    // no fixed narrow width beside it (AppsDialog's other views keep 560: only with the catalog size beside it)
    for (const w of ['width={400}', 'width={420}', 'width={440}', 'width={480}', 'width={520}', 'width={600}', 'width={640}', 'width={680}']) expect({ file, w, found: call.includes(w) }).toEqual({ file, w, found: false })
  }
})

test('the presets: a list is wide and never taller than wide; a catalog has room for four columns', () => {
  expect(MODAL_SIZES.list).toBeGreaterThanOrEqual(720)
  // 40rem (640 px) at most: under the list's width
  expect(MODAL_LIST_MAX_H).toContain('40rem')
  expect(40 * 16).toBeLessThan(MODAL_SIZES.list)
  // CatalogPicker's four columns start at a 42rem (672 px) container (@2xl); the dialog's body has 20 px each side
  expect(MODAL_SIZES.catalog - 2 * 20).toBeGreaterThanOrEqual(672)
  expect(src('components/catalog/CatalogPicker.tsx')).toContain('@2xl:grid-cols-4')
})

const locale = useLocaleStore.getState().locale
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
})
afterAll(() => {
  useLocaleStore.setState({ locale })
  usePeopleMessages.setState({ byChat: {} } as never)
  removeDom()
})

const body = () => (globalThis.document as unknown as { body: FakeElement }).body
const dialogs = () => body().querySelectorAll('[role="dialog"]')

test('a list Modal, rendered: as wide as its preset, capped in height, marked with its size', async () => {
  for (const size of ['list', 'catalog'] as const) {
    const m = await mount(<Modal open onClose={() => {}} title="T" size={size}><p>x</p></Modal>)
    const d = dialogs()[0]!
    expect(d.getAttribute('data-size')).toBe(size)
    expect((d as unknown as { style: Record<string, unknown> }).style.maxWidth).toBe(`${MODAL_SIZES[size]}px`)
    expect(d.getAttribute('class')).toContain(MODAL_LIST_MAX_H)
    await m.unmount()
  }
  // a form keeps its width and the usual height
  const m = await mount(<Modal open onClose={() => {}} title="T"><p>x</p></Modal>)
  expect((dialogs()[0]! as unknown as { style: Record<string, unknown> }).style.maxWidth).toBe('480px')
  expect(dialogs()[0]!.getAttribute('data-size')).toBeNull()
  await m.unmount()
})

const CHAT = '01900000-0000-7000-8000-00000000c0c1'
const A1 = '01900000-0000-7000-8000-00000000a001'
const comment = (i: number, answerId: string | null): ViewPeople => ({
  id: `01900000-0000-7000-8000-0000000c${String(i).padStart(4, '0')}`, chatId: CHAT, author: { id: 'bob', name: '박지훈 (디자인팀 리드)' }, content: `견적서 도장은 법인 인감으로 찍어 주세요 ${i}`,
  mentions: [], answerId, createdAt: new Date(Date.UTC(2026, 11, 12, 1, i)).toISOString(),
} as unknown as ViewPeople)
const answers = [{ id: A1, role: 'assistant', content: '거래처 목록을 표로 정리했어요', withheld: false }] as unknown as ViewMessage[]

test('이 채팅의 댓글, rendered: on a computer a column (no dialog); threads are blocks between dividers, never bordered cards', async () => {
  usePeopleMessages.setState({ byChat: { [CHAT]: { items: [...Array.from({ length: 20 }, (_, i) => comment(i, i % 2 ? A1 : null))], nextCursor: null, loaded: true, loading: false, error: null } } } as never)
  for (const panel of [true, false]) {
    const m = await mount(<AllComments panel={panel} chatId={CHAT} answers={answers} meId="olga" mentionedOf={() => []} onPick={() => {}} onClose={() => {}} />)
    expect(dialogs().length).toBe(panel ? 0 : 1)
    if (!panel) expect(dialogs()[0]!.getAttribute('data-size')).toBe('list')
    if (panel) expect(m.find('all-comments-close')).toBeTruthy()
    const groups = body().querySelectorAll('[data-testid="all-comments-group"]')
    expect(groups.length).toBe(2)
    for (const g of groups) {
      const cls = g.getAttribute('class') ?? ''
      expect({ panel, bordered: /(^|\s)(border|rounded-lg|rounded-xl)(\s|$)/.test(cls) }).toEqual({ panel, bordered: false })
    }
    expect(m.get('all-comments-list').getAttribute('class')).toContain('divide-y')
    // the two newest of each thread, one line each, the rest behind "N개 더 보기"
    expect(body().querySelectorAll('[data-testid="all-comments-more"]').map((e) => e.textContent)).toEqual(['댓글 8개 더 보기', '댓글 8개 더 보기'])
    await m.unmount()
  }
})

test('a project\'s members in two columns: an opened group\'s people span both columns (its <li>, not the list inside)', async () => {
  const options = [
    { subjectType: 'group', subjectId: 'g1', name: '디자인팀 (서울 본사)' },
    ...Array.from({ length: 6 }, (_, i) => ({ subjectType: 'user', subjectId: `u${i}`, name: `박지훈 ${i}` })),
  ] as ParticipantOption[]
  const value = options.map((o) => ({ subjectType: o.subjectType, subjectId: o.subjectId })) as ProjectParticipant[]
  const groupPeople = new Map([['g1', [{ id: 'u0', name: '박지훈 0' }, { id: 'u1', name: '박지훈 1' }]]]) as never
  const m = await mount(<ParticipantPicker columns options={options} value={value} onChange={() => {}} groupPeople={groupPeople} />)
  const list = body().querySelector('[aria-label]') as FakeElement
  expect(list).toBeTruthy()
  const grid = body().querySelectorAll('ul').find((u) => (u.getAttribute('class') ?? '').includes('sm:grid-cols-2'))!
  expect(grid.getAttribute('class')).toContain('sm:gap-x-8')
  // no inner scroll box of its own in two columns: the dialog's cap scrolls it
  expect(grid.getAttribute('class')).not.toContain('sm:max-h-72')
  await m.click('participant-group-toggle-g1')
  const row = m.get('participant-group-people-row-g1')
  expect(row.nodeName).toBe('LI')
  expect(row.getAttribute('class')).toContain('sm:col-span-2')
  expect(row.parentElement).toBe(grid)
  expect(m.get('participant-group-people-g1').getAttribute('class') ?? '').not.toContain('col-span')
  expect(m.get('participant-group-people-g1').textContent).toContain('박지훈 1')
  await m.unmount()
})

test('이 채팅의 댓글 as a column: × always; ← (to the work card) only when given', async () => {
  usePeopleMessages.setState({ byChat: { [CHAT]: { items: [comment(1, null)], nextCursor: null, loaded: true, loading: false, error: null } } } as never)
  for (const back of [true, false]) {
    const m = await mount(<AllComments panel chatId={CHAT} answers={answers} meId="olga" mentionedOf={() => []} onPick={() => {}} onClose={() => {}} onBack={back ? () => {} : undefined} />)
    expect(!!m.find('all-comments-close')).toBe(true)
    expect(!!m.find('all-comments-back')).toBe(back)
    if (back) expect(m.get('all-comments-back').getAttribute('aria-label')).toBe('작업 카드로')
    await m.unmount()
  }
})
