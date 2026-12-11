// UX cuts in the chat (docs/decisions/20261212-ux-cuts-chat.md): a phone project chat's ⋯ in its one order without
// 상단에 고정 or 볼 수 있는 사람; 링크 복사 left to the who-sees dialog where the faces open it; "파일 N개 저장" left out
// when each file has its artifact card.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { Chat, type FileChangeSummary, type Me } from '@mycel/shared/api'
import { ChatTitleMenu } from '../../src/components/chat/ChatTitleMenu'
import { onlyCarded } from '../../src/components/chat/FileSummary'
import { translate, useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom, type FakeElement } from './dom-host'

const ID = '01900000-0000-7000-8000-0000000000c3'
const PROJECT = '01900000-0000-7000-8000-000000000001'
const me = {
  user: { id: 'alex', username: 'alex', name: 'Alex', email: null, role: 'member', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
} as unknown as Me
const chat = (o: Partial<Chat> = {}) => Chat.parse({
  id: ID, projectId: PROJECT, title: 'QA 주간 보고', engine: 'claude-code', model: null,
  createdAt: '2026-11-08T00:00:00.000Z', updatedAt: '2026-11-08T00:00:00.000Z', deletedAt: null, runState: 'idle',
  pinnedAt: '2026-11-09T00:00:00.000Z',
  shared: { by: { id: 'alex', name: 'Alex' }, audience: 4, answering: null, mine: true, canDelete: true },
  ...o,
})
const ko = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('ko', k, p)

const status = useSession.getState().status
const locale = useLocaleStore.getState().locale
beforeAll(() => installDom())
beforeEach(() => {
  useLocaleStore.setState({ locale: 'ko' })
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
})
afterEach(() => {
  useSession.setState({ status })
  useLocaleStore.setState({ locale })
})
afterAll(() => removeDom())

const menu = async (el: React.ReactElement) => {
  const m = await mount(<MemoryRouter>{el}</MemoryRouter>)
  try {
    await m.click('chat-menu')
    return (m.container.ownerDocument!.body.querySelectorAll('[role="menuitem"]') as unknown as FakeElement[]).map((e) => [e.getAttribute('data-testid'), e.textContent?.trim()])
  } finally {
    await m.unmount()
  }
}

test("a phone project chat's ⋯: comments, files, notifications, link, rename, project, its room, continue privately, delete", async () => {
  const noop = () => {}
  const got = await menu(<ChatTitleMenu chat={chat()} title="QA 주간 보고" onComments={noop} commentsCount={3} files={{ n: 2, onOpen: noop }} onNotify={noop}
    onRename={noop} project={{ name: 'QA', onOpen: noop }} onRoom={noop} onFork={noop} onDelete={noop} onHide={noop} onLeave={noop} />)
  expect(got).toEqual([
    ['chat-comments-all', ko('chat.comments.allCount', { n: 3 })],
    ['chat-files-all', ko('chat.workCard.filesCount', { n: 2 })],
    ['chat-notify', ko('rooms.menu.notify')],
    ['chat-copy-link', ko('rooms.menu.copyLink')],
    ['chat-rename', ko('chat.rename')],
    ['chat-open-project', ko('chat.project.open', { name: 'QA' })],
    ['chat-room-item', ko('projects.room.openTip')],
    ['chat-continue-privately', ko('chat.continuePrivately')],
    ['chat-delete', ko('common.delete')],
  ])
  // pinned, but no 고정 해제 here; and no 볼 수 있는 사람 (the header's faces open it)
  for (const [, label] of got) expect([ko('chat.pin'), ko('chat.unpin')]).not.toContain(label!)
})

test('a chat shared with people (one I only see too): 링크 복사 is in the who-sees dialog, not in ⋯', async () => {
  const people = { by: { id: 'ben', name: 'Ben' }, audience: 3, answering: null, mine: false, canDelete: false, kind: 'people' as const }
  const ids = (await menu(<ChatTitleMenu chat={chat({ projectId: null, shared: people } as Partial<Chat>)} title="Plan" linkInShare onHide={() => {}} />)).map((x) => x[0])
  expect(ids).not.toContain('chat-copy-link')
  expect(ids).toContain('chat-hide')
})

test('no faces in the header (every chat confidential): 볼 수 있는 사람 is in ⋯, and 링크 복사 stays', async () => {
  const people = { by: { id: 'ben', name: 'Ben' }, audience: 3, answering: null, mine: false, canDelete: false, kind: 'people' as const }
  let opened = 0
  const got = await menu(<ChatTitleMenu chat={chat({ projectId: null, shared: people } as Partial<Chat>)} title="Plan" whoSees={{ label: ko('chat.whoSeesMenu', { n: 3 }), onOpen: () => opened++ }} onHide={() => {}} />)
  expect(got).toContainEqual(['chat-who-sees-item', ko('chat.whoSeesMenu', { n: 3 })])
  expect(got.map((x) => x[0])).toContain('chat-copy-link')
  expect(opened).toBe(0)
})

const summary = (saved: FileChangeSummary['saved'], o: Partial<FileChangeSummary> = {}): FileChangeSummary => ({ saved, conflicts: [], rejected: [], ...o }) as FileChangeSummary
const P = 'users/alex/Artifacts/KPI 대시보드.tboard'
test('"파일 N개 저장": left out only when each file is new and has its card', () => {
  const carded = new Set([P])
  expect(onlyCarded(summary([{ path: P, action: 'create' } as never]), carded)).toBe(true)
  // an edit, a file without a card, a conflict, no cards: the note stays
  expect(onlyCarded(summary([{ path: P, action: 'update' } as never]), carded)).toBe(false)
  expect(onlyCarded(summary([{ path: P, action: 'create' } as never, { path: 'users/alex/notes.md', action: 'create' } as never]), carded)).toBe(false)
  expect(onlyCarded(summary([{ path: P, action: 'create' } as never], { conflicts: [{ path: 'a', copyPath: 'b' }] } as never), carded)).toBe(false)
  expect(onlyCarded(summary([{ path: P, action: 'create' } as never]), new Set())).toBe(false)
})
