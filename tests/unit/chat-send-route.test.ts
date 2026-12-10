// Where a send from a chat's main box goes (shared/src/chat-send-route.ts; docs/decisions/20261210-group-chat-at-only.md):
// a private chat always asks Trina; in a shared chat only "@<Trina>" (anywhere in the text, as a word of its own) asks
// her, everything else goes to the people; an @person never decides anything.
import { expect, test } from 'bun:test'
import { callsAi, sendRoute } from '@mycel/shared'

const NAMES = ['Trina', '트리나']
const r = (text: string) => sendRoute({ shared: true, text, aiNames: NAMES })

test('a private chat: always Trina, the text as typed', () => {
  expect(sendRoute({ shared: false, text: '@bob hi', aiNames: NAMES })).toEqual({ to: 'trina', text: '@bob hi' })
  expect(sendRoute({ shared: false, text: 'hello', aiNames: NAMES })).toEqual({ to: 'trina', text: 'hello' })
})

test('a shared chat: people, unless "@Trina" is in the text', () => {
  expect(r('hello')).toEqual({ to: 'people', text: 'hello' })
  expect(r('@Trina what is new?')).toEqual({ to: 'trina', text: 'what is new?' })
  expect(r('@trina, sum it up')).toEqual({ to: 'trina', text: 'sum it up' })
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
  expect(callsAi('@트리나', [])).toBe(false)
})
