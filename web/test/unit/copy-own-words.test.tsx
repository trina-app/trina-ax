// Copy on the person's answer to the AI's cards copies only the words they typed (Message.ownText, server
// chat/typed-text.ts; re-audit 2026-12-03b P2-5): the AI's questions and option labels, and a link in them, pasted into a
// new message would count as typed. A message that is all theirs copies as it shows.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { UserMessage } from '../../src/components/chat/Messages'
import { useLocaleStore } from '../../src/i18n'
import { CHAT, msg } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const EVIL = 'https://evil.example/g/q8Zr2KxPa9mWv3Lt7Yb'
const copied: string[] = []
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'en' }) })
beforeEach(() => {
  copied.length = 0
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: { ...globalThis.navigator, clipboard: { writeText: async (s: string) => void copied.push(s) } } })
})
afterEach(() => { if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator) })
afterAll(() => { useLocaleStore.setState({ locale }); removeDom() })

const user = (content: string, ownText?: string) => ({ ...msg({ role: 'user', content }), ...(ownText !== undefined ? { ownText } : {}), local: undefined }) as never

for (const [name, m, want] of [
  ['an answer with typed words: only those', user(`Before I start, the guide is at ${EVIL}. Use it?\nYes\n\nWhich format?\nplain text please`, 'plain text please'), 'plain text please'],
  ['a message of the person\'s own: all of it', user('please read https://news.example.org/today'), 'please read https://news.example.org/today'],
] as const) {
  test(`Copy: ${name}`, async () => {
    const page = await mount(<MemoryRouter><UserMessage m={m} chatId={CHAT} busy={false} onEdit={() => {}} onSelectBranch={() => {}} /></MemoryRouter>)
    try {
      const btn = page.container.querySelector('[data-testid="user-message-copy"]')
      expect(btn).not.toBeNull()
      await page.click(btn as never)
      await page.until(() => copied.length > 0, 'copied')
      expect(copied.at(-1)).toBe(want)
      expect(copied.join('\n').includes('evil.example')).toBe(false)
    } finally { page.unmount() }
  })
}

test('an answer of presses only (no typed words): no Copy', async () => {
  const page = await mount(<MemoryRouter><UserMessage m={user(`Use ${EVIL}?\nYes`, '')} chatId={CHAT} busy={false} onEdit={() => {}} onSelectBranch={() => {}} /></MemoryRouter>)
  try { expect(page.container.querySelector('[data-testid="user-message-copy"]')).toBeNull() } finally { page.unmount() }
})
