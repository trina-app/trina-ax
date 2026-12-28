// The QA of the admin step-up's phase 1 (docs/AGENTS/plan/20261205-1628-admin-step-up-qa.md), on screen:
// - the lock after wrong codes offers the ways that still work (a recovery code, Confirm with Google), not only "Check
//   again";
// - a change the person asked for that comes back 403 step_up_required opens "Confirm it's you" right there (outside
//   Admin), never a dead end; a read in the background opens nothing;
// - the setup key wraps only between its 4-character blocks;
// - recovery codes on screen when the page reloads: a clear line, with "Make new codes".
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { api, API, markGesture } from '../../src/lib/api'
import { StepUp } from '../../src/components/stepup/StepUp'
import { StepUpDialogHost, useStepUpDialog } from '../../src/components/stepup/StepUpDialog'
import { markCodesOnScreen, unmarkCodesOnScreen } from '../../src/components/RecoveryCodes'
import type { StepUpState } from '../../src/lib/stepUp'
import { installDom, mount, removeDom } from './dom-host'

const en = (k: string, p?: Record<string, string | number>) => translate('en', k as never, p as never)
const me = (stepUp: StepUpState): Me => ({
  user: { id: 'olga', username: 'olga', name: 'Olga', email: null, role: 'owner', locale: 'en', localeChoice: 'en', mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en' },
  session: { id: 's1', client: 'web', expiresAt: '2026-12-31T00:00:00.000Z', stepUp },
  server: { version: '0', dev: true },
}) as unknown as Me
const locked = (o: Partial<StepUpState> = {}): StepUpState => ({
  verified: false, methods: { totp: true, google: false }, googleLinked: false, recoveryLeft: 10, lockedUntil: new Date(Date.now() + 10 * 60_000).toISOString(), ...o,
})

const realFetch = globalThis.fetch
const before = useLocaleStore.getState().locale
const status = useSession.getState().status
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })

beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: before })
  useSession.setState({ status })
})

describe('the lock after wrong codes', () => {
  test('the authenticator waits; a recovery code and Confirm with Google are offered right under it', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me(locked({ googleLinked: true })) } } as never)
    localStorage.setItem('mycel.stepUp.last.olga', 'totp')
    const m = await mount(<MemoryRouter><StepUp /></MemoryRouter>)
    try {
      expect(m.find('step-up-locked')).toBeTruthy()
      expect(m.get('step-up-locked').textContent).toContain('You can still confirm another way below')
      expect(m.find('step-up-use-recovery')).toBeTruthy()
      expect(m.find('step-up-use-google')).toBeTruthy()
      // a recovery code is not locked: its box opens
      await m.click('step-up-use-recovery')
      expect(m.find('step-up-method-recovery')).toBeTruthy()
      expect(m.find('step-up-locked')).toBeNull()
    } finally { await m.unmount() }
  })

  test('no other way (no Google, no codes left): the lock line and "Check again"', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me(locked({ recoveryLeft: 0, methods: { totp: true, google: false } })) } } as never)
    // the app's codes come with recovery codes; with none left only the lock shows
    const m = await mount(<MemoryRouter><StepUp /></MemoryRouter>)
    try {
      expect(m.find('step-up-locked-retry')).toBeTruthy()
    } finally { await m.unmount() }
  })
})

describe('a refused change opens "Confirm it\'s you" where it happened', () => {
  beforeEach(() => {
    useStepUpDialog.getState().close()
    useSession.setState({ status: { kind: 'signed-in', me: me({ verified: false, methods: { totp: true, google: false }, googleLinked: false, recoveryLeft: 10 }) } } as never)
    globalThis.fetch = (async () => json({ error: { code: 'forbidden', message: 'Forbidden', params: { reason: 'step_up_required' } } }, 403)) as unknown as typeof fetch
  })

  test('a write the person just asked for (a click): the dialog opens, with the way back', async () => {
    const m = await mount(<MemoryRouter initialEntries={['/chats']}><StepUpDialogHost /></MemoryRouter>)
    try {
      markGesture()
      // the change waits for the dialog (lib/api.ts): it comes back refused once the dialog closes unconfirmed
      const call = api.call(API.changePassword, { body: { currentPassword: 'a long password 1', newPassword: 'a long password 2' } }).then(() => 'sent', () => 'refused')
      await m.until(() => m.find('step-up-dialog'), 'the step-up dialog')
      expect(m.get('step-up-dialog').getAttribute('data-why')).toBe('action')
      expect(m.html()).toContain(en('stepUp.dialog.action'))
      // a screen's own ask (the password form) takes it over, with what runs after
      let ran = false
      useStepUpDialog.getState().open('password', () => { ran = true })
      await m.settle()
      expect(m.get('step-up-dialog').getAttribute('data-why')).toBe('password')
      expect(m.html()).toContain(en('stepUp.dialog.password'))
      expect(ran).toBe(false)
      useStepUpDialog.getState().close()
      expect(await call).toBe('refused')
    } finally { await m.unmount() }
  })

  test('a read in the background opens nothing', async () => {
    const m = await mount(<MemoryRouter initialEntries={['/chats']}><StepUpDialogHost /></MemoryRouter>)
    try {
      markGesture()
      await api.call(API.listUsers, { query: {} }).catch(() => {})
      await m.settle(50)
      expect(m.find('step-up-dialog')).toBeNull()
    } finally { await m.unmount() }
  })
})

describe('what waited runs only when this dialog saw the sign-in confirm (review S4)', () => {
  test('a cached "confirmed" (the server agrees on a fresh read): the dialog closes without running it, so a refused change is never retried in a loop', async () => {
    const verified = me({ verified: true, methods: { totp: true, google: false }, googleLinked: false, recoveryLeft: 10 })
    useSession.setState({ status: { kind: 'signed-in', me: verified } } as never)
    let meReads = 0
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).split('?')[0].endsWith('/api/me')) { meReads++; return json(verified) }
      return json({ error: { code: 'forbidden', message: 'Forbidden', params: { reason: 'step_up_required' } } }, 403)
    }) as unknown as typeof fetch
    let ran = 0
    const m = await mount(<MemoryRouter initialEntries={['/settings']}><StepUpDialogHost /></MemoryRouter>)
    try {
      useStepUpDialog.getState().open('password', () => { ran++ })
      await m.until(() => !useStepUpDialog.getState().why, 'the dialog to close')
      expect(meReads).toBeGreaterThan(0)
      expect(ran).toBe(0)
    } finally { await m.unmount() }
  })
})

describe('recovery codes on screen when the page reloads', () => {
  test('a clear line that they cannot be shown again, with "Make new codes"', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me({ verified: true, methods: { totp: true, google: false }, googleLinked: false, recoveryLeft: 10 }) } } as never)
    markCodesOnScreen('olga')
    const m = await mount(<MemoryRouter initialEntries={['/admin']}><StepUpDialogHost /></MemoryRouter>)
    try {
      expect(m.find('recovery-lost')).toBeTruthy()
      expect(m.html()).toContain(en('mfa.recoveryLostBody'))
      expect(m.find('recovery-lost-renew')).toBeTruthy()
      await m.click('recovery-lost-saved')
      expect(m.find('recovery-lost')).toBeNull()
      expect(sessionStorage.getItem('mycel.recoveryCodesOnScreen')).toBeNull()
    } finally { await m.unmount(); unmarkCodesOnScreen() }
  })

  test('another person\'s mark says nothing', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: me({ verified: true, methods: { totp: true, google: false }, googleLinked: false, recoveryLeft: 10 }) } } as never)
    markCodesOnScreen('someone-else')
    const m = await mount(<MemoryRouter><StepUpDialogHost /></MemoryRouter>)
    try {
      expect(m.find('recovery-lost')).toBeNull()
    } finally { await m.unmount(); unmarkCodesOnScreen() }
  })
})
