// The paste card's "Everyone" for an owner or admin whose sign-in has not confirmed it's them yet (QA 2026-12-07: it was
// silently left out, only "Just me" showed): it is offered, and choosing it says to confirm first, with the button that
// opens "Confirm it's you". Once confirmed, the line is gone. A member never sees "Everyone".
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { ConnectProgram, Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { ProgramCard } from '../../src/components/chat/ProgramConnectCard'
import { useStepUpDialog } from '../../src/components/stepup/StepUpDialog'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const me = (role: 'admin' | 'member', verified: boolean) => ({
  user: { id: 'ada', username: 'ada', name: 'Ada', role, prefs: {} }, team: { name: 'Acme', defaultLocale: 'en' }, groups: [], server: { version: '0', dev: true },
  session: { id: 's', client: 'web', stepUp: role === 'member' ? undefined : { verified, methods: { totp: true, google: false }, googleLinked: false, recoveryLeft: 10 } },
}) as unknown as Me
const program = (everyone: boolean): ConnectProgram => ({ items: [{ name: 'files', line: 'npx -y @acme/files-mcp', fields: [], caution: false }], places: ['server'], everyone })
const card = (everyone: boolean) => (
  <MemoryRouter><ProgramCard program={program(everyone)} team={false} onConnect={async () => false} onSkip={async () => {}} /></MemoryRouter>
)
const pick = async (m: Awaited<ReturnType<typeof mount>>, id: string) => {
  const radio = m.get(id)
  // a browser checks a radio before its click handlers run (React reads the change there); the fake DOM does not
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(radio), 'checked')!.set!.call(radio, true)
  await m.click(radio)
}

beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'en' }) })
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }); useSession.setState({ status }); useStepUpDialog.getState().close() })

test('an admin not confirmed yet: "Everyone" is there; choosing it says to confirm first, and the button opens the step', async () => {
  useSession.setState({ status: { kind: 'signed-in', me: me('admin', false) } })
  const m = await mount(card(true))
  try {
    expect(m.find('connect-access-everyone')).not.toBeNull()
    expect(m.find('connect-access-step-up')).toBeNull()
    await pick(m, 'connect-access-everyone')
    await m.until(() => m.find('connect-access-step-up'), 'the line to confirm first')
    expect(m.get('connect-access-step-up').textContent).toContain(translate('en', 'programs.everyoneStepUp'))
    await m.click(m.get('connect-access-step-up-open'))
    expect(useStepUpDialog.getState().why).toBe('action')
  } finally { useStepUpDialog.getState().close(); await m.unmount() }
})

test('an admin already confirmed: "Everyone" with no line to confirm', async () => {
  useSession.setState({ status: { kind: 'signed-in', me: me('admin', true) } })
  const m = await mount(card(true))
  try {
    await pick(m, 'connect-access-everyone')
    expect(m.find('connect-access-step-up')).toBeNull()
  } finally { await m.unmount() }
})

test('a member: no "Everyone" at all', async () => {
  useSession.setState({ status: { kind: 'signed-in', me: me('member', true) } })
  const m = await mount(card(false))
  try {
    expect(m.find('connect-access-everyone')).toBeNull()
    expect(m.find('connect-access-step-up')).toBeNull()
  } finally { await m.unmount() }
})
