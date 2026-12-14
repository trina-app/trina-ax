// An answer a server restart cut off, followed by the server's own continue (Message.resumed): one quiet line, the
// continue's ("서버가 다시 시작돼서 잠깐 멈췄다가 이어서 해요"), not the cut-off line above it too (QA 0.47.1-dev UI walk).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import { AssistantMessage } from '../../src/components/chat/Messages'
import { useSession } from '../../src/store/session'
import { useLocaleStore } from '../../src/i18n'
import { CHAT, msg } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const me = {
  user: { id: 'mina', username: 'mina', name: '김민아', email: null, role: 'member', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
} as unknown as Me

describe('the cut-off line of an answer the server continued', () => {
  const before = { status: useSession.getState().status, locale: useLocaleStore.getState().locale }
  beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }); useSession.setState({ status: { kind: 'signed-in', me } } as never) })
  afterAll(() => { useSession.setState({ status: before.status }); useLocaleStore.setState({ locale: before.locale }); removeDom() })
  const render = async (resumedAfter: boolean) => {
    const m = msg({ role: 'assistant', content: '절반', status: 'error', cutOff: 'restart' })
    const page = await mount(
      <MemoryRouter>
        <AssistantMessage m={m} chatId={CHAT} isLast={false} resumedAfter={resumedAfter} busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} />
      </MemoryRouter>,
    )
    const shown = !!page.find('answer-cut-off')
    await page.unmount()
    return shown
  }
  test('the continue follows: no cut-off line; nothing follows: the line stays', async () => {
    expect(await render(true)).toBe(false)
    expect(await render(false)).toBe(true)
  })
})
