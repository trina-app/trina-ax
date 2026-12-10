// Where a send from a chat's main box goes (shared/src/chat-send-route.ts; docs/decisions/20261210-group-chat-at-only.md):
// a private chat always asks Trina; in a shared chat only "@<Trina>" (anywhere in the text, as a word of its own) asks
// her, everything else goes to the people; an @person never decides anything.
import { expect, test } from 'bun:test'
import { AI_CALL_NAMES, callsAi, onlyCalls, sendRoute, withoutCalls } from '@mycel/shared'

const NAMES = ['Trina', '트리나']
const r = (text: string) => sendRoute({ shared: true, text, aiNames: NAMES })

test('a private chat: always Trina, the text as typed', () => {
  expect(sendRoute({ shared: false, text: '@bob hi', aiNames: NAMES })).toEqual({ to: 'trina', text: '@bob hi' })
  expect(sendRoute({ shared: false, text: 'hello', aiNames: NAMES })).toEqual({ to: 'trina', text: 'hello' })
})

test('a shared chat: people, unless "@Trina" is in the text', () => {
  expect(r('hello')).toEqual({ to: 'people', text: 'hello' })
  expect(r('@Trina what is new?')).toEqual({ to: 'trina', text: '@Trina what is new?' })
  expect(r('@trina, sum it up')).toEqual({ to: 'trina', text: '@trina, sum it up' })
  expect(r('@트리나 요약해 줘').to).toBe('trina')
  // anywhere in the text: kept as typed
  expect(r('이거 @트리나 정리해 줄래?')).toEqual({ to: 'trina', text: '이거 @트리나 정리해 줄래?' })
  expect(r('ask @Trina.')).toEqual({ to: 'trina', text: 'ask @Trina.' })
  expect(r('@bob @Trina look')).toEqual({ to: 'trina', text: '@bob @Trina look' })
  // an @person alone decides nothing
  expect(r('@bob look')).toEqual({ to: 'people', text: '@bob look' })
  // not a call: no "@", an address, a longer name
  expect(r('Trina will know')).toEqual({ to: 'people', text: 'Trina will know' })
  expect(r('mail me at x@trina.com')).toEqual({ to: 'people', text: 'mail me at x@trina.com' })
  expect(r('@트리나봇 이거')).toEqual({ to: 'people', text: '@트리나봇 이거' })
})

test('callsAi: the same test the box uses to show where it goes', () => {
  expect(callsAi('hi @Trina', NAMES)).toBe(true)
  expect(callsAi('hi Trina', NAMES)).toBe(false)
  expect(callsAi('@트리나', NAMES)).toBe(true)
})

test('her name in every language of the app counts, whatever the sender\'s language (review of #1342)', () => {
  expect(AI_CALL_NAMES).toEqual(expect.arrayContaining(['트리나', 'Trina', 'トリナ']))
  // no names passed: still all of them
  expect(callsAi('@트리나 요약해 줘')).toBe(true)
  expect(callsAi('@Trina sum it up')).toBe(true)
  expect(callsAi('@トリナ まとめて')).toBe(true)
  expect(sendRoute({ shared: true, text: '@トリナ まとめて', aiNames: ['Trina'] })).toEqual({ to: 'trina', text: '@トリナ まとめて' })
})

test('Korean: a particle or an honorific after the name still calls her; a longer word does not', () => {
  for (const t of ['@트리나야 이거 봐 줘', '@트리나에게 물어볼게요', '@트리나님 정리 부탁해요', '@트리나님께 여쭤봐요', '@트리나한테 맡기자', '@트리나는 어떻게 생각해?', '@트리나, 정리해 줘', '이건 @트리나가 알 거예요']) {
    expect({ t, calls: callsAi(t) }).toEqual({ t, calls: true })
  }
  for (const t of ['@트리나봇 켜 줘', '@트리나이것 저것', '@트리나봇이 답했어요']) {
    expect({ t, calls: callsAi(t) }).toEqual({ t, calls: false })
  }
})

test('not a call: inside inline code, a code block or a "> " quote; an address', () => {
  expect(callsAi('`@트리나` 라고 쓰면 불러요')).toBe(false)
  expect(callsAi('```\n@Trina run\n```')).toBe(false)
  expect(callsAi('```\n@Trina run')).toBe(false)
  expect(callsAi('> @트리나 정리해 줘\n이렇게 썼었죠')).toBe(false)
  expect(callsAi('> 인용\n@트리나 이건 정리해 줘')).toBe(true)
  expect(callsAi('`code` 다음에 @Trina')).toBe(true)
  expect(callsAi('see @Trina.com')).toBe(false)
  expect(callsAi('see @trina.app/x')).toBe(false)
  expect(callsAi('ask @Trina.')).toBe(true)
  expect(callsAi('ask @Trina-bot')).toBe(false)
  expect(r('> @Trina said this\nok')).toEqual({ to: 'people', text: '> @Trina said this\nok' })
})

test('one rule for the call\'s words (QA 12-10): the message keeps it; Trina\'s request loses it wherever it stands', () => {
  // start, middle, end: the same request
  expect(withoutCalls('@트리나 견적 정리해 줘')).toBe('견적 정리해 줘')
  expect(withoutCalls('견적 @트리나 정리해 줘')).toBe('견적 정리해 줘')
  expect(withoutCalls('견적 정리해 줘 @트리나')).toBe('견적 정리해 줘')
  // with a Korean particle or honorific, a comma
  expect(withoutCalls('@트리나야 견적 정리해 줘')).toBe('견적 정리해 줘')
  expect(withoutCalls('이거 @트리나에게 물어볼게')).toBe('이거 물어볼게')
  expect(withoutCalls('@트리나님, 견적 정리해 주세요')).toBe('견적 정리해 주세요')
  expect(withoutCalls('@Trina, sum it up')).toBe('sum it up')
  expect(withoutCalls('sum it up @Trina.')).toBe('sum it up.')
  // other mentions, code, quotes and addresses stay
  expect(withoutCalls('@Bob @트리나 같이 봐 줘')).toBe('@Bob 같이 봐 줘')
  expect(withoutCalls('`@트리나` 라고 쓰는 법 @트리나 알려 줘')).toBe('`@트리나` 라고 쓰는 법 알려 줘')
  expect(withoutCalls('> @트리나 예전 질문\n@트리나 이건 새 질문')).toBe('> @트리나 예전 질문\n이건 새 질문')
  expect(withoutCalls('see @Trina.com')).toBe('see @Trina.com')
  // nothing but the call: the text as is
  expect(withoutCalls('@트리나')).toBe('@트리나')
})

test('no call, no change: commands and plain text reach Trina byte for byte (review of #1356)', () => {
  for (const t of ['cd .. 하고 ls 해 줘', 'rm -rf ./build', 'a  b , c .', '  indented\n  lines ', 'echo "hi" . ; ls ..']) {
    expect(withoutCalls(t)).toBe(t)
  }
  // a private chat's text (no call): as typed
  expect(withoutCalls('정리해 줘 .')).toBe('정리해 줘 .')
  // with a call: only its spot is tidied, the rest as typed
  expect(withoutCalls('@트리나 cd .. 하고 ls 해 줘')).toBe('cd .. 하고 ls 해 줘')
  expect(withoutCalls('rm -rf ./build @트리나')).toBe('rm -rf ./build')
})

test('a decomposed (NFD) "@트리나" pasted from a Mac is a call and is taken out', () => {
  const nfd = '@트리나 견적 정리해 줘'.normalize('NFD')
  expect(nfd).not.toBe('@트리나 견적 정리해 줘')
  expect(callsAi(nfd)).toBe(true)
  // only the call's spot is touched: the rest stays as typed (NFD here)
  expect(withoutCalls(nfd)).toBe('견적 정리해 줘'.normalize('NFD'))
  expect(onlyCalls('@트리나야'.normalize('NFD'))).toBe(true)
})

test('nothing but the call (QA 12-10: a reply of just "@트리나"): a send to her, never an empty request', () => {
  for (const t of ['@트리나', ' @트리나야 ', '@트리나님,', '@Trina', '@트리나 @Trina']) expect({ t, only: onlyCalls(t) }).toEqual({ t, only: true })
  for (const t of ['@트리나 정리해 줘', '정리해 줘', '@Bob', '`@트리나`']) expect({ t, only: onlyCalls(t) }).toEqual({ t, only: false })
  // it goes to her (the box sends it as typed; the server gives her the quote or the chat as the request)
  expect(sendRoute({ shared: true, text: '@트리나', aiNames: NAMES })).toEqual({ to: 'trina', text: '@트리나' })
})

test('code and quotes keep their "@트리나" (review of #1356): a fenced block, an unclosed fence, inline code, a quote line', () => {
  expect(withoutCalls('```\necho @트리나\n```\n@트리나 위 코드 봐')).toBe('```\necho @트리나\n```\n위 코드 봐')
  expect(withoutCalls('@트리나 이거 봐\n```\necho @트리나\nls')).toBe('이거 봐\n```\necho @트리나\nls')
  expect(callsAi('```\necho @트리나\nls')).toBe(false)
  expect(withoutCalls('`@트리나` 쓰는 법 @트리나 알려 줘')).toBe('`@트리나` 쓰는 법 알려 줘')
  expect(withoutCalls('> @트리나 예전 질문\n@트리나 새 질문')).toBe('> @트리나 예전 질문\n새 질문')
  // around the call only: other spaces and lines as typed
  expect(withoutCalls('  들여쓴 줄\n견적 정리해 줘 @트리나  ')).toBe('  들여쓴 줄\n견적 정리해 줘')
})
