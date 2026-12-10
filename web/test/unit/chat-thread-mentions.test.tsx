// @mentions in the thread under an AI answer of a shared chat (docs/decisions/20261118-chat-thread-mentions.md;
// components/chat/ChatThreadPanel.tsx): a reply shows its mentions as names in the rooms' mention look (mine on the
// soft background). The thread is read-only since the group chat (docs/decisions/20261210-shared-chat-group-chat.md):
// no box, so no "@" list there (the chat's own box has one: components/chat/ChatMentionMenu.tsx).
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Chat, ChatThreadPage, Me, UserRef } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { ChatThreadPanel } from '../../src/components/chat/ChatThreadPanel'
import { useChatThreads } from '../../src/store/chatThreads'
import { useSession } from '../../src/store/session'
import { CHAT, msg } from './fixtures'
import { installDom, mount, removeDom, type Mounted } from './dom-host'

const ME = { id: 'ada', name: 'Ada' }
const BEN = { id: 'ben', name: 'Ben' }
const CY = { id: 'cy', name: 'Cy Park' }
const WAIT = 4000
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const realFetch = globalThis.fetch
let live: Mounted | null = null

beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'en' }) })
afterEach(async () => {
  await live?.unmount()
  live = null
  globalThis.fetch = realFetch
  useSession.setState({ status })
  useChatThreads.getState().reset()
})
afterAll(() => { useLocaleStore.setState({ locale }); removeDom() })

const chat = { id: CHAT, projectId: null, title: 'Quote', engine: 'claude-code', model: null, createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z', deletedAt: null, runState: 'idle' } as unknown as Chat
const root = msg({ role: 'assistant', content: 'Use the corporate seal.', status: 'done' })
const reply = (o: { text: string; mentions?: string[]; author?: UserRef }) => ({ id: `019a9000-0000-7000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`, chatId: CHAT, rootId: root.id, author: o.author ?? BEN, content: o.text, mentions: o.mentions ?? [], createdAt: '2026-11-18T01:00:00.000Z', canDelete: false })

async function open(o: { people?: UserRef[]; replies?: ReturnType<typeof reply>[] } = {}) {
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: ME.id, name: ME.name, role: 'member' }, server: {} } as unknown as Me } })
  const page = { root, replies: o.replies ?? [], nextCursor: null, canReply: true, version: { index: 1, count: 1 }, onShownBranch: true, full: false, ...(o.people ? { people: o.people } : {}) } as ChatThreadPage
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://team.localhost').pathname
    const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
    if (path === `/api/chats/${CHAT}/messages/${root.id}/thread`) return json(page)
    return json({ error: { code: 'not_found', message: 'no' } }, 404)
  }) as typeof fetch
  const m = await mount(<MemoryRouter><ChatThreadPanel chat={chat} rootId={root.id} meId={ME.id} onClose={() => {}} onShownBranch /></MemoryRouter>)
  live = m
  // read-only since the group chat (docs/decisions/20261210-shared-chat-group-chat.md): a line, no box
  await m.until(() => m.find('chat-thread-closed'), 'the closed line', WAIT)
  expect(m.find('chat-thread-input')).toBeNull()
  return { m }
}

test('a reply shows its mentions as names in the mention look; mine on the soft background; typed "@names" stay text', async () => {
  const { m } = await open({ people: [BEN, CY], replies: [reply({ text: '@Ada and @Cy Park, see this. @Nobody', mentions: [ME.id, CY.id] })] })
  await m.until(() => m.get('chat-thread-reply-text').querySelectorAll('span').length === 2, 'the mentions in the reply', WAIT)
  // (a person the directory does not list is a plain span in the same look: PersonButton)
  const names = m.get('chat-thread-reply-text').querySelectorAll('span')
  expect(names.map((n) => n.textContent)).toEqual(['@Ada', '@Cy Park'])
  // me: the soft background; someone else: the accent colour only
  expect(names[0]!.getAttribute('class')).toContain('bg-accent-soft')
  expect(names[1]!.getAttribute('class')).toContain('text-accent-text')
  expect(names[1]!.getAttribute('class')).not.toContain('bg-accent-soft')
  expect(m.get('chat-thread-reply-text').textContent).toBe('@Ada and @Cy Park, see this. @Nobody')
})

test('the people come with the first page only: reading older replies keeps them (TC-4853)', async () => {
  const older = reply({ text: 'older one' })
  globalThis.fetch = (async () => new Response(JSON.stringify({ root, replies: [older], nextCursor: null, canReply: true, version: { index: 1, count: 1 }, onShownBranch: true, full: false }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
  const { threadKey } = await import('../../src/store/chatThreads')
  useChatThreads.setState({ views: { [threadKey(CHAT, root.id)]: { root, replies: [], nextCursor: 'c1', people: [BEN, CY], loading: false, error: null } } })
  await useChatThreads.getState().loadOlder(CHAT, root.id)
  const v = useChatThreads.getState().views[threadKey(CHAT, root.id)]!
  expect(v.replies.map((r) => r.content)).toEqual(['older one'])
  expect(v.people).toEqual([BEN, CY])
})
