// The person's chat width (lib/chatWidth.ts, Settings > 화면 > 채팅 너비; docs/decisions/20261211-settings-groups-appearance.md):
// two steps in rem matching index.css, shown as <html data-chat-width>, kept in the account's prefs (an unknown value
// reads as absent), and the work card's room check taking the column it is given.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { UpdateMeBody, UserPrefs, type ChatWidth, type Me } from '@mycel/shared/api'
import { installDom, removeDom } from './dom-host'
import { applyTheme } from '../../src/lib/theme'
import { applyTextSize } from '../../src/lib/textSize'
import { applyChatWidth, CHAT_WIDTH_REM, CHAT_WIDTHS, chatColumnPx } from '../../src/lib/chatWidth'
import { CHAT_COLUMN, WORK_CARD_GAP, WORK_CARD_W, workCardRoom } from '../../src/lib/workCard'
import { useSession } from '../../src/store/session'

describe('the steps', () => {
  test('기본 46rem and 넓게 64rem, no full width; index.css has the same values', () => {
    expect([...CHAT_WIDTHS]).toEqual(['default', 'wide'])
    expect(CHAT_WIDTH_REM).toEqual({ default: 46, wide: 64 })
    const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8')
    expect(css).toContain('--chat-max: 46rem;')
    expect(css).toContain(':root[data-chat-width="wide"] { --chat-max: 64rem; }')
    expect(css).toContain('--chat-col: calc(var(--chat-max) + 2rem)')
  })

  test('the column with its padding, scaled by the text size', () => {
    expect(chatColumnPx('default')).toBe(768)
    expect(chatColumnPx('wide')).toBe(1056)
    expect(chatColumnPx('default', 20)).toBe(960)
    // the work card's default column is the default chat width at 기본
    expect(CHAT_COLUMN).toBe(chatColumnPx('default'))
  })

  test('the work card floats beside the column it is given: a wide column needs a wider area', () => {
    const reserve = WORK_CARD_W + 2 * WORK_CARD_GAP
    const wide = chatColumnPx('wide')
    expect(workCardRoom(CHAT_COLUMN + reserve).floats).toBe(true)
    expect(workCardRoom(CHAT_COLUMN + reserve, wide).floats).toBe(false)
    expect(workCardRoom(wide + reserve, wide)).toEqual({ floats: true, shift: reserve })
    expect(workCardRoom(wide + 2 * reserve, wide).shift).toBe(0)
  })
})

describe('in the account', () => {
  test('an optional pref; a value this version does not know reads as absent and keeps the other prefs', () => {
    expect(UserPrefs.parse({ chatWidth: 'wide', theme: 'dark' })).toEqual({ chatWidth: 'wide', theme: 'dark' })
    expect(UserPrefs.parse({ chatWidth: 'full', theme: 'dark' })).toEqual({ theme: 'dark' })
    expect(UpdateMeBody.parse({ prefs: { chatWidth: 'default' } }).prefs).toEqual({ chatWidth: 'default' })
    expect(() => UpdateMeBody.parse({ prefs: { chatWidth: 'full' } })).toThrow()
  })
})

describe('on the page', () => {
  const me = (chatWidth?: ChatWidth): Me => ({
    user: { id: 'alice', username: 'alice', name: 'Alice', email: null, role: 'member', locale: 'en', localeChoice: 'en', mustChangePassword: false, prefs: chatWidth ? { chatWidth } : {} },
    team: { name: 'Acme', defaultLocale: 'en' }, groups: [],
    session: { id: '0192f0a0-0000-7000-8000-000000000000', client: 'web', expiresAt: '2030-01-01T00:00:00.000Z' },
    server: { version: 'test', dev: true },
  } as Me)
  const attr = () => document.documentElement.dataset.chatWidth
  const originalFetch = globalThis.fetch
  let refuse = false

  beforeEach(() => {
    installDom()
    const html = document.documentElement as unknown as { classList?: unknown; dataset?: Record<string, string> }
    html.classList ??= { toggle() {} }
    html.dataset ??= {}
    refuse = false
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (refuse) return Response.json({ error: { code: 'internal', message: 'no' } }, { status: 500 })
      const body = JSON.parse(String(init?.body ?? '{}')) as { prefs?: { chatWidth?: ChatWidth } }
      return Response.json(me(body.prefs?.chatWidth))
    }) as typeof fetch
  })
  afterEach(() => {
    useSession.setState({ status: { kind: 'loading' } })
    applyTextSize('default')
    applyTheme('system')
    applyChatWidth(undefined)
    globalThis.fetch = originalFetch
    removeDom()
  })

  test('the attribute only for 넓게', () => {
    applyChatWidth('wide')
    expect(attr()).toBe('wide')
    applyChatWidth('default')
    expect(attr()).toBeUndefined()
  })

  test('follows the account: on sign-in, at once on a pick, back on a refusal, gone on sign-out', async () => {
    useSession.getState().signedIn(me('wide'))
    expect(attr()).toBe('wide')
    const saving = useSession.getState().updatePrefs({ chatWidth: 'default' })
    expect(attr()).toBeUndefined()
    await saving
    expect(attr()).toBeUndefined()
    refuse = true
    const refused = useSession.getState().updatePrefs({ chatWidth: 'wide' })
    expect(attr()).toBe('wide')
    await refused.catch(() => {})
    expect(attr()).toBeUndefined()
    useSession.getState().signedIn(me('wide'))
    expect(attr()).toBe('wide')
    useSession.setState({ status: { kind: 'signed-out' } })
    expect(attr()).toBeUndefined()
  })
})
