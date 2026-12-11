// An answer sent to a room starts a thread there (docs/decisions/20261210-answer-to-room-thread.md) and, in a project
// chat's own room, that thread is the answer's comments (option D step 2, docs/decisions/20261211-answer-comments-room-
// thread.md): no line under the answer any more (the "댓글 N개" line covers the talk); the comment panel's "# room" chip
// for a member of the room (Message.roomThread); the room card's "View in chat" (RoomMessages.tsx SharedAnswer) in the
// thread panel only, when the server sent sharedFrom; a card whose comments I may not read: the room's thread says the
// talk is in the chat and has no box (ThreadPanel.tsx).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7 } from '@mycel/shared/api'
import { AssistantMessage } from '../../src/components/chat/Messages'
import { CommentsPanel } from '../../src/components/chat/Comments'
import { RoomMessages } from '../../src/components/rooms/RoomMessages'
import { useLocaleStore } from '../../src/i18n'
import { CHAT, msg } from './fixtures'
import { BEN, CY, ME, message } from './rooms-fixtures'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }) })
afterAll(() => { useLocaleStore.setState({ locale }); removeDom() })

const ROOM = { roomId: uuidv7(), rootId: uuidv7(), name: '런칭' }
const answer = async (roomThread?: typeof ROOM) => {
  const page = await mount(<MemoryRouter><AssistantMessage m={msg({ role: 'assistant', content: 'B안이에요', status: 'done', ...(roomThread ? { roomThread } : {}) })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} /></MemoryRouter>)
  const html = page.html()
  await page.unmount()
  return html
}
const panel = async (roomThread?: typeof ROOM) => {
  const page = await mount(<MemoryRouter><CommentsPanel chat={{ id: CHAT }} answer={msg({ role: 'assistant', content: 'B안이에요', status: 'done', ...(roomThread ? { roomThread } : {}) })} meId={ME.id} people={[]} writable={false} mentionedOf={() => []} onClose={() => {}} /></MemoryRouter>)
  const html = page.html()
  await page.unmount()
  return html
}

test('no line under the answer any more, room thread or not (the comments line covers it)', async () => {
  expect(await answer(ROOM)).not.toContain('room-thread-line')
  expect(await answer(ROOM)).not.toContain('대화방에서 이야기 중')
})

test('the comment panel: "# 런칭" chip for a member of the room, quiet (not the accent); none without', async () => {
  const h = await panel(ROOM)
  expect(h).toMatch(/<button[^>]*class="[^"]*text-muted[^"]*"[^>]*data-testid="comments-room-chip"/)
  expect(h).toContain('런칭')
  expect(h).toContain('대화방에도 보여요')
  expect(await panel()).not.toContain('comments-room-chip')
})

test('a room thread: its head and the card in place of the panel head', async () => {
  const page = await mount(<MemoryRouter><CommentsPanel chat={{ id: CHAT }} answer={null} answerId={uuidv7()} head={<div data-testid="room-head" />} top={<div data-testid="the-card" />} meId={ME.id} people={[]} writable={false} mentionedOf={() => []} onClose={() => {}} /></MemoryRouter>)
  const h = page.html()
  await page.unmount()
  expect(h).toContain('room-head')
  expect(h).toContain('the-card')
  expect(h).not.toContain('comments-panel-where')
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

test('one name for one thing (QA 12-11): an answer card whose thread is its comments says "댓글 N개" under it in the room; an ordinary message keeps "답글 N개"', () => {
  const R = uuidv7()
  const thread = { replyCount: 2, lastReplyAt: null, repliers: [], newReplies: false, followed: false, unread: 0 }
  const draw = (m: ReturnType<typeof message>) => renderToStaticMarkup(<RoomMessages roomId={R} messages={[m]} pending={[]} meId={ME.id} members={[ME, BEN, CY]} onThread={() => {}} variant="timeline" />)
  const card = draw(message({ roomId: R, seq: 1, author: ME, body: '봐 주세요\n\nB안이에요', sharedAnswer: { at: 6, cut: false }, answerComments: true, sharedFrom: { chatId: uuidv7(), messageId: uuidv7(), comments: 'write' }, thread } as Parameters<typeof message>[0]))
  // (a static render reads the default language: the same keys either way)
  expect(card).toMatch(/댓글 2개|2 comments/)
  expect(card).not.toMatch(/답글 2개|2 replies/)
  // its hover bar: 댓글 달기 with the comment icon, not 스레드에서 답장
  expect(card).toMatch(/aria-label="(댓글 달기|Comment)"[^>]*data-testid="message-thread" data-action="comment"/)
  const plain = draw(message({ roomId: R, seq: 2, author: ME, body: '그냥 메시지', thread } as Parameters<typeof message>[0]))
  expect(plain).toMatch(/답글 2개|2 replies/)
  expect(plain).toMatch(/data-testid="message-thread" data-action="thread"/)
})
