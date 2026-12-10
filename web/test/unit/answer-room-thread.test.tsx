// An answer sent to a room starts a thread there (docs/decisions/20261210-answer-to-room-thread.md): the line under the
// answer in the chat (components/ThreadLine.tsx RoomThreadLine, drawn by Messages.tsx AssistantMessage) and the room
// card's "View in chat" (RoomMessages.tsx SharedAnswer). A member reads "Discussed in a conversation · N replies ›", quiet,
// and it opens the thread; no roomThread (anyone else: the server sends none): no line. The card links back only in the
// thread panel, and only when the server sent sharedFrom.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7 } from '@mycel/shared/api'
import { AssistantMessage } from '../../src/components/chat/Messages'
import { RoomMessages } from '../../src/components/rooms/RoomMessages'
import { useLocaleStore } from '../../src/i18n'
import { CHAT, msg } from './fixtures'
import { BEN, CY, ME, message } from './rooms-fixtures'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }) })
afterAll(() => { useLocaleStore.setState({ locale }); removeDom() })

const answer = async (roomThread?: { roomId: string; rootId: string; replyCount: number }) => {
  const page = await mount(<MemoryRouter><AssistantMessage m={msg({ role: 'assistant', content: 'B안이에요', status: 'done', ...(roomThread ? { roomThread } : {}) })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} /></MemoryRouter>)
  const html = page.html()
  await page.unmount()
  return html
}

test('a member: "대화방에서 이야기 중 · 답글 2개 ›" as a quiet button (the thread line\'s look, not the accent) that opens the thread', async () => {
  const h = await answer({ roomId: uuidv7(), rootId: uuidv7(), replyCount: 2 })
  expect(h).toMatch(/<button[^>]*class="[^"]*text-faint[^"]*"[^>]*data-testid="room-thread-line"/)
  expect(h).not.toMatch(/<button[^>]*class="[^"]*text-accent-text[^"]*"[^>]*data-testid="room-thread-line"/)
  expect(h).toContain('대화방에서 이야기 중')
  expect(h).toContain('답글 2개')
})

test('no replies yet: the line without a count', async () => {
  const h = await answer({ roomId: uuidv7(), rootId: uuidv7(), replyCount: 0 })
  expect(h).toContain('대화방에서 이야기 중')
  expect(h).not.toContain('답글')
})

test('no thread: no line', async () => {
  expect(await answer()).not.toContain('room-thread-line')
})

test('the room card: "채팅에서 보기" in the thread panel only, and only when the server sent where it came from', () => {
  const R = uuidv7()
  const chatId = uuidv7(), messageId = uuidv7()
  const shared = (o: object) => message({ roomId: R, seq: 1, author: ME, body: '봐 주세요\n\nB안이에요', sharedAnswer: { at: 6, cut: false }, ...o })
  const draw = (m: ReturnType<typeof message>, variant: 'timeline' | 'root' = 'root') => renderToStaticMarkup(<RoomMessages roomId={R} messages={[m]} pending={[]} meId={ME.id} members={[ME, BEN, CY]} onThread={() => {}} variant={variant} />)
  const withLink = draw(shared({ sharedFrom: { chatId, messageId } }))
  expect(withLink).toContain('data-testid="room-shared-answer-chat"')
  expect(withLink).toContain(`/c/${chatId}?answer=${messageId}`)
  expect(withLink).toMatch(/채팅에서 보기|View in chat/)
  expect(draw(shared({}))).not.toContain('room-shared-answer-chat')
  // the timeline's card: no link (the thread is where the answer's talk is)
  expect(draw(shared({ sharedFrom: { chatId, messageId } }), 'timeline')).not.toContain('room-shared-answer-chat')
})
