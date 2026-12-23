// A refusal for the admin step-up is never a dead end (lib/stepUpRefusal.ts, lib/api.ts, lib/stepUpDialog.ts; owner,
// 2026-12-23: "팀원 초대" showed it with only "다시 시도"):
// - isStepUpRefusal: 403 forbidden + step_up_required, outside Admin only;
// - ErrorNote with the error: "본인 확인하기" in place of "다시 시도"; it opens the dialog and runs the retry once the
//   sign-in is confirmed, never when the dialog closes unconfirmed; any other error keeps "다시 시도";
// - StepUpConfirm beside an inline line, stepUpToastAction for a toast;
// - a change the person asked for waits for the dialog and is sent once more after the confirm (the caller sees it
//   work); closed unconfirmed, the refusal comes back; a body that cannot be sent again, or a write nobody asked for,
//   is never sent twice;
// - two asks waiting on one dialog both go on.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { ApiError } from '@mycel/shared/api'
import { translate, useLocaleStore, type MessageKey } from '../../src/i18n'
import { api, API, markGesture, onStepUpActionRefused } from '../../src/lib/api'
import { MemoryRouter } from 'react-router-dom'
import { StepUpDialogHost } from '../../src/components/stepup/StepUpDialog'
import { confirmThenRetry, isStepUpRefusal, stepUpToastAction } from '../../src/lib/stepUpRefusal'
import { openStepUp, useStepUpDialog } from '../../src/lib/stepUpDialog'
import { ErrorNote } from '../../src/components/ui'
import { StepUpConfirm } from '../../src/components/stepup/StepUpConfirm'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

const tick = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const ko = (k: MessageKey) => translate('ko', k)
const stepUpError = () => new ApiError(403, { code: 'forbidden', message: '권한이 없어요.', params: { reason: 'step_up_required' } })
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
const refused = () => json({ error: { code: 'forbidden', message: 'Forbidden', params: { reason: 'step_up_required' } } }, 403)
const admin = (verified: boolean, id = 'ada') => ({ kind: 'signed-in', me: {
  user: { id, username: id, name: id, role: 'admin', prefs: {} }, team: { name: 'Acme' }, groups: [], server: { version: '0' },
  session: { id: `s-${id}`, client: 'web', stepUp: { verified, methods: { totp: true, google: false }, googleLinked: false, recoveryLeft: 10 } },
} }) as never

const realFetch = globalThis.fetch
const realLocation = (globalThis as { location?: unknown }).location
/** the page's path (lib/stepUpRefusal.ts reads location.pathname; the DOM here has no history) */
const at = (pathname: string) => { (globalThis as { location?: unknown }).location = { pathname } }
const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }) })
afterEach(() => { useStepUpDialog.getState().close(); globalThis.fetch = realFetch; useSession.setState({ status }); at('/') })
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }); (globalThis as { location?: unknown }).location = realLocation })

/** what the dialog does once the sign-in is confirmed in it (StepUpDialogHost `done`): close, then what waited */
const confirmInDialog = () => act(async () => {
  useSession.setState({ status: admin(true) })
  const { then } = useStepUpDialog.getState()
  useStepUpDialog.getState().close()
  then?.()
})

describe('isStepUpRefusal', () => {
  test('a 403 step_up_required outside Admin; not in Admin, not another 403, not another error', () => {
    at('/files')
    expect(isStepUpRefusal(stepUpError())).toBe(true)
    expect(isStepUpRefusal(new ApiError(403, { code: 'forbidden', message: 'x' }))).toBe(false)
    expect(isStepUpRefusal(new TypeError('Failed to fetch'))).toBe(false)
    expect(isStepUpRefusal(null)).toBe(false)
    at('/admin/members')
    expect(isStepUpRefusal(stepUpError())).toBe(false)
  })
})

describe('on screen: "본인 확인하기", then the same thing again', () => {
  test('ErrorNote with the error: the confirm button, the dialog, the retry only once confirmed', async () => {
    useSession.setState({ status: admin(false) })
    let retried = 0
    const m = await mount(<ErrorNote error={stepUpError()} onRetry={() => { retried++ }}>{ko('stepUp.requiredHere')}</ErrorNote>)
    try {
      expect(m.get('error-step-up').textContent).toBe(ko('stepUp.confirm'))
      expect(m.container.textContent).not.toContain(ko('common.retry'))
      await m.click('error-step-up')
      expect(useStepUpDialog.getState().why).toBe('action')
      // closed unconfirmed: nothing runs
      await act(async () => { useStepUpDialog.getState().close() })
      expect(retried).toBe(0)
      await m.click('error-step-up')
      await confirmInDialog()
      expect(retried).toBe(1)
    } finally { await m.unmount() }
  })

  test('any other error keeps "다시 시도"', async () => {
    const m = await mount(<ErrorNote error={new ApiError(500, { code: 'internal', message: 'x' })} onRetry={() => {}}>x</ErrorNote>)
    try {
      expect(m.find('error-step-up')).toBeNull()
      expect(m.container.textContent).toContain(ko('common.retry'))
    } finally { await m.unmount() }
  })

  test('StepUpConfirm beside an inline line: only for the step-up refusal', async () => {
    useSession.setState({ status: admin(false) })
    let ran = 0
    const m = await mount(<div><StepUpConfirm error={stepUpError()} onConfirmed={() => { ran++ }} /><StepUpConfirm error={new Error('x')} testId="other" /></div>)
    try {
      expect(m.find('other')).toBeNull()
      await m.click('step-up-confirm')
      await confirmInDialog()
      expect(ran).toBe(1)
    } finally { await m.unmount() }
  })

  test('confirmed elsewhere meanwhile (the dialog closes without running what waited): the retry still runs', async () => {
    useSession.setState({ status: admin(false) })
    let ran = 0
    confirmThenRetry(() => { ran++ })
    await act(async () => { useSession.setState({ status: admin(true) }); useStepUpDialog.getState().close() })
    await tick()
    expect(ran).toBe(1)
  })

  test('with a retry, it is the dialog\'s own next step (no "Try that again now." over it), and runs once', async () => {
    useSession.setState({ status: admin(false) })
    let ran = 0
    confirmThenRetry(() => { ran++ })
    expect(useStepUpDialog.getState().then).not.toBeNull()
    await confirmInDialog()
    await tick()
    expect(ran).toBe(1)
  })

  test('another person signed in meanwhile: the retry never runs', async () => {
    useSession.setState({ status: admin(false) })
    let ran = 0
    confirmThenRetry(() => { ran++ })
    await act(async () => { useSession.setState({ status: admin(true, 'bea') }); useStepUpDialog.getState().close() })
    await tick()
    expect(ran).toBe(0)
  })

  test('a toast\'s action for the refusal, nothing for another error', () => {
    const a = stepUpToastAction(stepUpError())
    expect('action' in a && a.action.label).toBe(ko('stepUp.confirm'))
    expect(stepUpToastAction(new Error('x'))).toEqual({})
  })

  test('two asks waiting on one dialog both go on', async () => {
    const ran: string[] = []
    openStepUp('action', () => ran.push('a'))
    openStepUp('action', () => ran.push('b'))
    openStepUp('password', () => ran.push('c'))
    expect(useStepUpDialog.getState().why).toBe('password')
    await confirmInDialog()
    expect(ran).toEqual(['a', 'b', 'c'])
  })
})

describe('a change the person asked for goes on after the confirm (lib/api.ts)', () => {
  /** the dialog's host as the app has it: open, then true once confirmed */
  const host = (answer: () => Promise<boolean> | void) => onStepUpActionRefused(answer)

  test('refused, confirmed in the dialog: sent once more, the same, and the caller gets that answer', async () => {
    const sent: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(`${init?.method} ${String(input)}`)
      return sent.length === 1 ? refused() : new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    let asked = 0
    const off = host(() => { asked++; return Promise.resolve(true) })
    try {
      markGesture()
      await api.call(API.revokeTeamLink)
      expect(asked).toBe(1)
      expect(sent).toHaveLength(2)
      expect(sent[1]).toBe(sent[0])
    } finally { off() }
  })

  test('the dialog closed unconfirmed: the refusal comes back, sent once', async () => {
    let n = 0
    globalThis.fetch = (async () => { n++; return refused() }) as unknown as typeof fetch
    const off = host(() => Promise.resolve(false))
    try {
      markGesture()
      const e = await api.call(API.updateSettings, { body: { recommendedTools: [] } }).then(() => null, (x: unknown) => x)
      expect(isStepUpRefusal(e)).toBe(true)
      expect(n).toBe(1)
    } finally { off() }
  })

  test('refused again after the confirm: back as it is, never a second dialog', async () => {
    let n = 0
    globalThis.fetch = (async () => { n++; return refused() }) as unknown as typeof fetch
    let asked = 0
    const off = host(() => { asked++; return Promise.resolve(true) })
    try {
      markGesture()
      const e = await api.call(API.updateSettings, { body: { recommendedTools: [] } }).then(() => null, (x: unknown) => x)
      expect(isStepUpRefusal(e)).toBe(true)
      expect(n).toBe(2)
      await new Promise((r) => setTimeout(r, 10))
      expect(asked).toBe(1)
    } finally { off() }
  })

  test('a read never waits or asks', async () => {
    let n = 0
    globalThis.fetch = (async () => { n++; return refused() }) as unknown as typeof fetch
    let asked = 0
    const off = host(() => { asked++; return Promise.resolve(true) })
    try {
      markGesture()
      await api.call(API.getTeamLink).catch(() => {})
      await new Promise((r) => setTimeout(r, 10))
      expect(n).toBe(1)
      expect(asked).toBe(0)
    } finally { off() }
  })
})

describe('a held change is the one the click made, under the sign-in it was refused under (security review of #1566)', () => {
  /** the app's dialog host; the change's answers: refused first, then `then` */
  async function withHost(answers: (n: number, url: string) => Response) {
    let n = 0
    const urls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      // the session reads /api/me again after a refusal: this tab's sign-in as it stands
      if (url.split('?')[0].endsWith('/api/me')) { const st = useSession.getState().status as { kind: string; me?: unknown }; return st.kind === 'signed-in' ? json(st.me) : json({ error: { code: 'unauthorized', message: 'x' } }, 401) }
      n++; urls.push(url); return answers(n, url)
    }) as unknown as typeof fetch
    useSession.setState({ status: admin(false) })
    const m = await mount(<MemoryRouter initialEntries={['/chats']}><StepUpDialogHost /></MemoryRouter>)
    return { m, sent: () => n, urls }
  }
  const outcome = (p: Promise<unknown>) => p.then(() => 'sent', (e: unknown) => (isStepUpRefusal(e) ? 'refused' : `other: ${String(e)}`))

  test('admin A refused, then another person signs in in the same tab and confirms: A\'s change is never sent again', async () => {
    const { m, sent } = await withHost((n) => (n === 1 ? refused() : new Response(null, { status: 204 })))
    try {
      markGesture()
      const call = outcome(api.call(API.revokeTeamLink))
      await m.until(() => useStepUpDialog.getState().why === 'action', 'the dialog')
      const waiting = useStepUpDialog.getState().then
      // A's sign-in ends; B signs in here: the dialog and what waited on it end
      await act(async () => { useSession.setState({ status: { kind: 'signed-out' } as never }) })
      await act(async () => { useSession.setState({ status: admin(true, 'bea') }) })
      expect(useStepUpDialog.getState().why).toBeNull()
      // even a stale "confirmed" from the old dialog sends nothing
      waiting?.()
      expect(await call).toBe('refused')
      expect(sent()).toBe(1)
    } finally { await m.unmount() }
  })

  test('a 401 while it waits: the change comes back refused and the dialog closes', async () => {
    const { m, sent } = await withHost((n) => (n === 1 ? refused() : json({ error: { code: 'unauthorized', message: 'Sign in again.' } }, 401)))
    try {
      markGesture()
      const call = outcome(api.call(API.revokeTeamLink))
      await m.until(() => useStepUpDialog.getState().why === 'action', 'the dialog')
      await api.call(API.getTeamLink).catch(() => {})
      expect(await call).toBe('refused')
      expect(useStepUpDialog.getState().why).toBeNull()
      expect(sent()).toBe(2)
    } finally { await m.unmount() }
  })

  test('one held change per dialog: a second one refused meanwhile gets its refusal at once; the confirm sends only the first', async () => {
    const { m, sent } = await withHost((n) => (n <= 2 ? refused() : new Response(null, { status: 204 })))
    try {
      markGesture()
      const first = outcome(api.call(API.revokeTeamLink))
      await m.until(() => useStepUpDialog.getState().why === 'action', 'the dialog')
      markGesture()
      expect(await outcome(api.call(API.revokeTeamLink))).toBe('refused')
      await confirmInDialog()
      expect(await first).toBe('sent')
      expect(sent()).toBe(3)
    } finally { await m.unmount() }
  })

  test('a write a timer sent seconds after the last click is not held: its refusal comes back at once', async () => {
    const { m, sent } = await withHost(() => refused())
    try {
      markGesture(Date.now() - 5_000)
      expect(await outcome(api.call(API.revokeTeamLink))).toBe('refused')
      expect(sent()).toBe(1)
    } finally { await m.unmount() }
  })
})
