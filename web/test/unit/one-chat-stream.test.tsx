// One chat stream in every chat (docs/decisions/20261211-one-chat-stream.md): a private, a shared and a project chat
// draw their questions and Trina's answers with the same components and the same classes. A shared chat adds only the
// comments under an answer and someone else's name and face above their question. The rooms' runs stay in rooms, room
// threads and the comments panel; the chat stream never uses them. This guard fails when a group-chat-only branch
// comes back.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import { AssistantMessage, UserMessage } from '../../src/components/chat/Messages'
import { questionRowProps } from '../../src/lib/chatStream'
import { useLocaleStore } from '../../src/i18n'
import { CHAT, msg } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }) })
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }) })

const ME = { id: 'seoyeon', name: '서연' }
const BEN = { id: 'minjun', name: '민준' }

const html = async (ui: React.ReactElement) => {
  const page = await mount(<MemoryRouter>{ui}</MemoryRouter>)
  const out = page.html()
  await page.unmount()
  return out
}
/** the class of the element with this test id */
const classOf = (h: string, testId: string) => h.match(new RegExp(`<[a-z]+ class="([^"]*)"[^>]*data-testid="${testId}"`))?.[1]

const question = msg({ role: 'user', content: '세 가지 제목 뽑아 줘', author: ME })
const answer = msg({ role: 'assistant', content: '세 가지예요', status: 'done', parentId: question.id })
const noop = () => {}

/** the props pages/Chat.tsx gives a question (lib/chatStream.ts questionRowProps) in a private and in a shared chat */
const theirQuestion = msg({ role: 'user', content: '안내 문구도 써 줘', author: BEN })
const privateChat = { meId: ME.id, shared: false, readOnly: false, sideChat: false, messages: [question, answer] }
const sharedChat = { meId: ME.id, shared: true, readOnly: false, sideChat: false, messages: [question, answer, theirQuestion] }
const row = (m: typeof question, c: typeof privateChat) => <UserMessage m={m} chatId={CHAT} busy={false} onEdit={noop} onSelectBranch={noop} onJump={noop} {...questionRowProps(m, c)} />

test('the props differ by chat: a shared chat\'s question of someone else gets their name and is not mine to edit', () => {
  expect(questionRowProps(question, privateChat)).toEqual({ showAuthor: false, canEdit: true, sideChat: false })
  expect(questionRowProps(question, sharedChat)).toEqual({ showAuthor: false, canEdit: true, sideChat: false })
  expect(questionRowProps(theirQuestion, sharedChat)).toEqual({ showAuthor: true, canEdit: false, sideChat: false })
  // a fork of a shared chat (not shared any more) keeps the others' names, never mine
  const fork = { ...privateChat, messages: [question, theirQuestion] }
  expect(questionRowProps(theirQuestion, fork).showAuthor).toBe(true)
  expect(questionRowProps(question, fork).showAuthor).toBe(false)
})

test('my question: the same bubble and classes in a private and a shared chat, with the props each really gets', async () => {
  const priv = await html(row(question, privateChat))
  const shared = await html(row(question, sharedChat))
  for (const id of ['user-message', 'user-text']) {
    expect(classOf(priv, id)).toBeTruthy()
    expect(classOf(shared, id)).toBe(classOf(priv, id))
  }
  expect(classOf(priv, 'user-message')).toContain('items-end')
  expect(classOf(priv, 'user-text')).toContain('bg-bubble')
  for (const h of [priv, shared]) {
    expect(h).not.toContain('data-testid="message-author"')
    expect(h).not.toContain('data-run-row')
    expect(h).not.toContain('room-run')
  }
})

test('someone else\'s question in a shared chat: the same bubble on the right as my private one, their name and face above it', async () => {
  const mine = await html(row(question, privateChat))
  const theirs = await html(row(theirQuestion, sharedChat))
  expect(classOf(theirs, 'user-message')).toBe(classOf(mine, 'user-message'))
  expect(classOf(theirs, 'user-text')).toBe(classOf(mine, 'user-text'))
  expect(theirs).toContain('data-testid="message-author"')
  expect(theirs).toContain('민준')
  expect(theirs).not.toContain('data-run-row')
  // not mine: no edit
  expect(mine).toContain('data-testid="edit-message"')
  expect(theirs).not.toContain('data-testid="edit-message"')
})

test('an answer: the same box, words and action row in a private and a shared chat; a shared one adds its comment line', async () => {
  const props = { m: answer, chatId: CHAT, isLast: true, busy: false, switchedFrom: null, onRegenerate: noop, onSelectBranch: noop, onAskOwnFolder: noop }
  const priv = await html(<AssistantMessage {...props} />)
  const shared = await html(<AssistantMessage {...props} onThread={noop} comments={{ onComment: noop, summary: { count: 2, unread: 0, people: [BEN] } }} onNewChat={noop} />)
  for (const id of ['assistant-message', 'answer-actions', 'answer-actions-tap', 'answer-actions-tap-more']) {
    expect(classOf(priv, id)).toBeTruthy()
    expect(classOf(shared, id)).toBe(classOf(priv, id))
  }
  // the words' box is the same (no rooms WORDS selection class)
  const words = (h: string) => h.match(/data-testid="assistant-message"[^>]*>(?:<[^>]*>)*?<div class="([^"]*)"/)?.[1]
  expect(words(shared)).toBe(words(priv))
  for (const h of [priv, shared]) {
    expect(h).not.toContain('data-run-row')
    expect(h).not.toContain('message-hover-bar')
    expect(h).not.toContain('answer-more')
  }
  expect(shared).toContain('data-testid="comment-line"')
  expect(priv).not.toContain('comment-')
})

test('no group-chat-only stream branch: the chat page and its messages never draw the rooms\' runs', () => {
  const src = (p: string) => readFileSync(join(import.meta.dir, '../../src', p), 'utf8')
  const page = src('pages/Chat.tsx')
  expect(page).not.toMatch(/MessageRuns|groupRunItems|group-runs/)
  const messages = src('components/chat/Messages.tsx')
  expect(messages).not.toMatch(/rooms\/MessageRun|messageRowClass|data-run-row/)
  expect(messages).not.toMatch(/\bgroup\?: \{/)
})
