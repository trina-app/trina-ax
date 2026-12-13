// Pinning a chat is the chat list's (UX picks 12-11, docs/decisions/20261212-ux-cuts-chat.md): the row's "···" and long
// press have "상단에 고정" / "고정 해제" (components/chat/chatMenuItems.tsx), for anyone who sees the chat; the chat's own
// title menu no longer has it (it had since QA TC-422).
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { createRef } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { Chat, type Me } from '@mycel/shared/api'
import { ChatTitleMenu } from '../../src/components/chat/ChatTitleMenu'
import { menuBoxCls, menuRowCls } from '../../src/components/rooms/MenuButton'
import { useChatMenuItems } from '../../src/components/chat/chatMenuItems'
import { translate, useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom, type FakeElement } from './dom-host'

const ID = '01900000-0000-7000-8000-0000000000c2'
const me = {
  user: { id: 'alex', username: 'alex', name: 'Alex', email: null, role: 'member', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
} as unknown as Me
const chat = (o: { pinned?: boolean; shared?: boolean } = {}) => Chat.parse({
  id: ID, projectId: o.shared ? '01900000-0000-7000-8000-000000000001' : null, title: 'Acme board summary', engine: 'claude-code', model: null,
  createdAt: '2026-11-08T00:00:00.000Z', updatedAt: '2026-11-08T00:00:00.000Z', deletedAt: null, runState: 'idle',
  ...(o.pinned ? { pinnedAt: '2026-11-09T00:00:00.000Z' } : {}),
  // someone else's shared chat: I may neither rename, move nor delete it, but I may pin it
  ...(o.shared ? { shared: { by: { id: 'ben', name: 'Ben' }, audience: 3, answering: null, mine: false, canDelete: false } } : {}),
})
const ko = (k: Parameters<typeof translate>[1]) => translate('ko', k)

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

const items = (m: Awaited<ReturnType<typeof mount>>) => (m.container.ownerDocument!.body.querySelectorAll('[role="menuitem"]') as unknown as FakeElement[])
const iconOf = (e: FakeElement) => (e.querySelector('svg')?.getAttribute('class') ?? '').split(/\s+/).find((c) => c.startsWith('lucide-'))

/** the row menu's first item for this chat, as the Trina list's "···" has it */
function RowFirst({ c, out }: { c: Chat; out: { label?: string; icon?: string } }) {
  const [first] = useChatMenuItems(c, { testId: 'chat-row', more: createRef<HTMLButtonElement>() })
  out.label = first!.label
  return <span data-testid="row-first">{first!.icon}</span>
}

for (const pinned of [false, true]) {
  test(`pinning is the chat list's: the row menu has ${pinned ? '고정 해제' : '상단에 고정'} first, the title menu has none (UX picks 12-11)`, async () => {
    const c = chat({ pinned })
    const row: { label?: string } = {}
    const r = await mount(<MemoryRouter><RowFirst c={c} out={row} /></MemoryRouter>)
    const rowIcon = iconOf(r.get('row-first'))
    await r.unmount()
    expect(row.label).toBe(ko(pinned ? 'chat.unpin' : 'chat.pin'))
    expect(rowIcon).toBe(pinned ? 'lucide-pin-off' : 'lucide-pin')
    const m = await mount(<ChatTitleMenu chat={c} title={c.title} onRename={() => {}} onDelete={() => {}} />)
    try {
      await m.click('chat-menu')
      const list = items(m)
      expect(list.map((e) => e.getAttribute('data-testid'))).toEqual(['chat-copy-link', 'chat-rename', 'chat-delete'])
      expect(list.some((e) => [ko('chat.pin'), ko('chat.unpin')].includes(e.textContent?.trim() ?? ''))).toBe(false)
    } finally {
      await m.unmount()
    }
  })
}

test("someone else's shared project chat: only the link (nothing else is mine to change, no pin here)", async () => {
  const c = chat({ shared: true })
  const m = await mount(<ChatTitleMenu chat={c} title={c.title} />)
  try {
    await m.click('chat-menu')
    expect(items(m).map((e) => e.getAttribute('data-testid'))).toEqual(['chat-copy-link'])
  } finally {
    await m.unmount()
  }
})

test('no call from the page: no item but the link and Share (a chat of mine outside projects)', async () => {
  const c = chat()
  const m = await mount(<ChatTitleMenu chat={c} title={c.title} />)
  try {
    await m.click('chat-menu')
    expect(items(m).map((e) => e.getAttribute('data-testid'))).toEqual(['chat-copy-link'])
  } finally {
    await m.unmount()
  }
})

// QA TC-1083: the title menu is the app's menu box (rooms/MenuButton.tsx), as wide as its longest item, not a fixed
// 224px in which "Share with project members" wrapped; its rows the app's menu rows
test('the title menu uses the shared menu box and rows: its width fits the longest item', async () => {
  const c = chat({})
  const m = await mount(<ChatTitleMenu chat={c} title={c.title} onRename={() => {}} onDelete={() => {}} />)
  try {
    await m.click('chat-menu')
    const box = items(m)[0]!.parentElement!
    expect(box.getAttribute('role')).toBe('menu')
    for (const cls of menuBoxCls.split(' ')) expect(box.className).toContain(cls)
    expect(box.className).not.toMatch(/(^| )w-56( |$)/)
    for (const it of items(m)) for (const cls of menuRowCls.split(' ')) expect(it.className).toContain(cls)
  } finally {
    await m.unmount()
  }
})
