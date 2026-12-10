// Comments under Trina's answers (docs/decisions/20261211-comments-under-answers.md; components/chat/Comments.tsx): the
// line under an answer (grey; orange with "N new" only while some are unread; nothing with no comment), the chatter hint
// (a short line that reads like talk to people), the comments of one answer (commentsOf), and an answer of a shared
// chat with 댓글 달기 on its hover bar where a private chat's has none.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7, type PeopleMessage } from '@mycel/shared/api'
import { chatterHint, CommentLine, ChatterHint } from '../../src/components/chat/Comments'
import { AssistantMessage } from '../../src/components/chat/Messages'
import { commentsOf } from '../../src/store/peopleMessages'
import { useLocaleStore } from '../../src/i18n'
import { CHAT, msg } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }) })
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }) })
const html = async (ui: React.ReactElement) => { const p = await mount(<MemoryRouter>{ui}</MemoryRouter>); const out = p.html(); await p.unmount(); return out }
const BEN = { id: 'minjun', name: '민준' }

describe('the line under an answer', () => {
  test('grey "댓글 N개" with the faces; orange with "새 댓글 N" only while some are unread; nothing with none', async () => {
    const read = await html(<CommentLine summary={{ count: 3, unread: 0, people: [BEN] }} onOpen={() => {}} />)
    expect(read).toContain('댓글 3개')
    expect(read).toContain('text-faint')
    expect(read).not.toContain('comment-new')
    expect(read).not.toContain('data-unread')
    const fresh = await html(<CommentLine summary={{ count: 5, unread: 2, people: [BEN] }} onOpen={() => {}} />)
    expect(fresh).toContain('text-accent-text')
    expect(fresh).toContain('새 댓글 2')
    expect(fresh).toContain('data-unread=""')
    expect(await html(<CommentLine summary={undefined} onOpen={() => {}} />)).not.toContain('comment-line')
  })
  test('a shared chat\'s answer: its line under it (댓글 달기 as text there with none, never on the hover bar); a private chat\'s: neither', async () => {
    const shared = await html(<AssistantMessage m={msg({ role: 'assistant', content: '세 가지예요', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} group={{ onComment: () => {}, comments: { count: 2, unread: 1, people: [BEN] } }} />)
    expect(shared).not.toContain('data-testid="answer-comment"')
    expect(shared).toContain('data-testid="comment-line"')
    const none = await html(<AssistantMessage m={msg({ role: 'assistant', content: '세 가지예요', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} group={{ onComment: () => {} }} />)
    expect(none).toContain('data-testid="comment-add"')
    expect(none).not.toContain('data-testid="comment-line"')
    const own = await html(<AssistantMessage m={msg({ role: 'assistant', content: '세 가지예요', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} />)
    expect(own).not.toContain('comment-add')
    expect(own).not.toContain('comment-line')
  })
})

describe('the chatter hint', () => {
  test('a short line that reads like talk to people; a request to Trina, a long text or a "/" skill does not', () => {
    for (const s of ['회의 언제?', '점심 어디서 먹어요?', 'ㅋㅋ 좋네요', 'lunch at 1?']) expect(chatterHint(s)).toBe(true)
    for (const s of ['', '이 표를 요약해 줘', '/회의록 정리', '내일 회의 안건을 세 줄로 정리하고 참석자에게 보낼 메일 초안도 써 줘']) expect(chatterHint(s)).toBe(false)
  })
  test('its words: "사람들에게 하는 말인가요? 댓글로 남기기 · Enter는 트리나에게"', async () => {
    const h = await html(<ChatterHint onComment={() => {}} />)
    expect(h).toContain('사람들에게 하는 말인가요?')
    expect(h).toContain('댓글로 남기기')
    expect(h).toContain('Enter는 트리나에게')
  })
})

test('commentsOf: one answer\'s comments, or the chat\'s own (no answer; an older server\'s message counts as the chat\'s)', () => {
  const a = uuidv7()
  const p = (answerId: string | null | undefined): PeopleMessage => ({ id: uuidv7(), chatId: CHAT, author: BEN, content: 'x', mentions: [], createdAt: new Date().toISOString(), editedAt: null, canEdit: false, canDelete: false, ...(answerId !== undefined ? { answerId } : {}) })
  const items = [p(a), p(null), p(undefined), p(a)]
  expect(commentsOf(items, a)).toHaveLength(2)
  expect(commentsOf(items, null)).toHaveLength(2)
})
