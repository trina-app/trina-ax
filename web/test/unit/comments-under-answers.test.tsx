// Comments under Trina's answers (docs/decisions/20261211-comments-under-answers.md; components/chat/Comments.tsx): the
// line under an answer (grey; orange with "N new" only while some are unread; nothing with no comment), the chatter hint
// (a short line that reads like talk to people), the comments of one answer (commentsOf), and an answer of a shared
// chat with 댓글 달기 on its hover bar where a private chat's has none. QA 12-11 (fix/comments-polish): 댓글 달기 always in
// sight beside the line, the faces' photos, the hint's mockup words, and previews read as the panel reads them
// (lib/groupChat.ts commentPreview, quotePlain).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7, type PeopleMessage } from '@mycel/shared/api'
import { chatterHint, CommentLine, CommentPreview, ChatterHint } from '../../src/components/chat/Comments'
import { commentPreview, quotePlain } from '../../src/lib/groupChat'
import { usePeople } from '../../src/store/people'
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
  test('댓글 달기: quiet grey text, always there (no hover-only opacity), beside "댓글 N개" and alone with none; a computer only', async () => {
    for (const summary of [undefined, { count: 2, unread: 0, people: [BEN] }]) {
      const h = await html(<CommentLine summary={summary} onOpen={() => {}} />)
      const add = h.match(/<button[^>]*data-testid="comment-add"[^>]*>/)![0]
      expect(add).toContain('text-faint')
      expect(add).toContain('text-xs')
      expect(add).toContain('max-md:hidden')
      expect(add).not.toContain('opacity-0')
      expect(h).toContain('댓글 달기')
    }
  })
  test('the faces are the people\'s photos where they have one (QA 12-11: "Q Q" for a photo)', async () => {
    const was = usePeople.getState()
    usePeople.setState({ loaded: true, people: [], byId: { [BEN.id]: { id: BEN.id, name: BEN.name, avatarVersion: 3 } as never }, load: async () => {} })
    try {
      const h = await html(<CommentLine summary={{ count: 1, unread: 0, people: [BEN] }} onOpen={() => {}} />)
      expect(h).toMatch(/<img[^>]*src="[^"]*minjun[^"]*"/)
    } finally { usePeople.setState({ loaded: was.loaded, people: was.people, byId: was.byId, load: was.load }) }
  })
  test('a shared chat\'s answer: its line under it (댓글 달기 as text there with none, never on the hover bar); a private chat\'s: neither', async () => {
    const shared = await html(<AssistantMessage m={msg({ role: 'assistant', content: '세 가지예요', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} comments={{ onComment: () => {}, summary: { count: 2, unread: 1, people: [BEN] } }} />)
    expect(shared).not.toContain('data-testid="answer-comment"')
    expect(shared).toContain('data-testid="comment-line"')
    const none = await html(<AssistantMessage m={msg({ role: 'assistant', content: '세 가지예요', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} comments={{ onComment: () => {} }} />)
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
  test('its words: the mockup\'s one button "댓글로 남길까요?"', async () => {
    const h = await html(<ChatterHint onComment={() => {}} />)
    expect(h).toContain('댓글로 남길까요?')
    expect(h).not.toContain('사람들에게 하는 말인가요?')
    expect(h).not.toContain('Enter')
    expect(h.match(/<button/g)).toHaveLength(1)
  })
})

test('commentsOf: one answer\'s comments, or the chat\'s own (no answer; an older server\'s message counts as the chat\'s)', () => {
  const a = uuidv7()
  const p = (answerId: string | null | undefined): PeopleMessage => ({ id: uuidv7(), chatId: CHAT, author: BEN, content: 'x', mentions: [], createdAt: new Date().toISOString(), editedAt: null, canEdit: false, canDelete: false, ...(answerId !== undefined ? { answerId } : {}) })
  const items = [p(a), p(null), p(undefined), p(a)]
  expect(commentsOf(items, a)).toHaveLength(2)
  expect(commentsOf(items, null)).toHaveLength(2)
})

describe('previews read as the comment panel reads them (QA 12-11)', () => {
  const two = { id: 'u2', name: 'QA Member Two' }
  const files = (f: { n: number; photos: boolean }) => (f.photos ? `photo ${f.n}` : `files ${f.n}`)
  const text = (parts: { text: string }[]) => parts.map((x) => x.text).join('')
  test('a leftover "@트리나" call of a migrated comment is gone; "@name" is a name token; the words stay one line', () => {
    expect(commentPreview({ content: '@트리나@QA Member Two 점심 같이' }, [two], ['트리나'], files)).toEqual([{ text: '@QA Member Two', userId: 'u2' }, { text: ' 점심 같이' }])
    expect(text(commentPreview({ content: '@트리나야 요약해 줘' }, [two], ['트리나'], files))).toBe('요약해 줘')
    expect(text(commentPreview({ content: '@트리나점심 같이 먹을래요?' }, [two], ['트리나'], files))).toBe('점심 같이 먹을래요?')
    expect(text(commentPreview({ content: '이거 @트리나 봐 줘\n내일까지' }, [two], ['트리나'], files))).toBe('이거 봐 줘 내일까지')
    // a mention of someone named like Trina is never a person token
    expect(commentPreview({ content: '@QA Member Two B안 어때요?' }, [two, { id: 'x', name: '트리나' }], ['트리나'], files)[0]).toEqual({ text: '@QA Member Two', userId: 'u2' })
  })
  test('a photo or a file sent alone (or with only a call): "Sent a photo" / "Sent N files"; nothing: no parts', () => {
    expect(text(commentPreview({ content: '', attachments: [{ kind: 'image' }] }, [], ['트리나'], files))).toBe('photo 1')
    expect(text(commentPreview({ content: '@트리나', attachments: [{ kind: 'pdf' }, { kind: 'image' }] }, [], ['트리나'], files))).toBe('files 2')
    expect(commentPreview({ content: '  ' }, [], ['트리나'], files)).toEqual([])
  })
  test('CommentPreview: the i18n words for files, the name as the mention look', async () => {
    expect(await html(<CommentPreview p={{ content: '', attachments: [{ kind: 'image' } as never] }} mentioned={[]} meId="olga" />)).toContain('사진을 보냈어요')
    expect(await html(<CommentPreview p={{ content: '', attachments: [{ kind: 'pdf' } as never, { kind: 'text' } as never] }} mentioned={[]} meId="olga" />)).toContain('파일 2개를 보냈어요')
    const h = await html(<CommentPreview p={{ content: '@트리나@QA Member Two 확인' }} mentioned={[two]} meId="olga" />)
    expect(h).not.toContain('트리나')
    expect(h).toMatch(/text-accent-text[^>]*>@QA Member Two</)
  })
  test('an answer\'s first line for the panel\'s head: no Markdown spacing ("**B안**으로" reads "B안으로")', () => {
    expect(quotePlain('댓글에서는 **B안**으로 정했어요.')).toBe('댓글에서는 B안으로 정했어요.')
    expect(quotePlain('- **처음 대화**: "pong"')).toBe('처음 대화: "pong"')
  })
})
