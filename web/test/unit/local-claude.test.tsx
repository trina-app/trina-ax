// Local Claude Code on the page (docs/decisions/20261208-dev-mode-local-claude.md): the composer's mode request (Full
// access only after the second confirm, then with confirmFull), the approval card on a call's step (what it shows per
// tool, its answers and what it says once answered), where the engine is offered, and the desktop app's reasons in words.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Chat, Step } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { ApprovalTurn, approvalTarget, DevApprovalCard } from '../../src/components/chat/DevApproval'
import { changeDevMode } from '../../src/components/chat/DevModePicker'
import Steps from '../../src/components/chat/Steps'
import { localEngineErrorKey, localEngineHere, localEngineNew } from '../../src/lib/localEngine'
import { installDom, mount, removeDom } from './dom-host'

type Approval = NonNullable<Step['approval']>
const TURN = '01900000-0000-7000-8000-0000000000aa'
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })
const calls: { key: string; body: unknown }[] = []
const realFetch = globalThis.fetch
const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
  calls.push({ key, body })
  if (key.startsWith('PUT /api/chats/')) return json({ mode: (body as { mode: string }).mode, always: [] })
  if (key.includes('/answer')) return new Response(null, { status: 204 })
  return json({ error: { code: 'internal', message: `no route ${key}` } }, 500)
}) as unknown as typeof fetch

const card = (a: Partial<Approval>) => renderToStaticMarkup(<ApprovalTurn.Provider value={TURN}><DevApprovalCard approval={{ askId: 'a1', tool: 'Bash', input: 'Bash · bun test', state: 'pending', ...a }} /></ApprovalTurn.Provider>)

describe('the mode request', () => {
  beforeAll(() => { globalThis.fetch = fakeFetch })
  afterAll(() => { globalThis.fetch = realFetch })
  test('Ask and Auto-edit at once; Full access only after the confirm, then with confirmFull', async () => {
    calls.length = 0
    let asked = 0
    expect((await changeDevMode('c1', 'auto-edit', async () => { asked++; return true }))?.mode).toBe('auto-edit')
    expect(asked).toBe(0)
    expect(calls.at(-1)).toEqual({ key: 'PUT /api/chats/c1/dev-agent', body: { mode: 'auto-edit' } })
    // said no: nothing sent
    expect(await changeDevMode('c1', 'full', async () => { asked++; return false })).toBeNull()
    expect(asked).toBe(1)
    expect(calls.length).toBe(1)
    expect((await changeDevMode('c1', 'full', async () => true))?.mode).toBe('full')
    expect(calls.at(-1)).toEqual({ key: 'PUT /api/chats/c1/dev-agent', body: { mode: 'full', confirmFull: true } })
    await changeDevMode('c1', 'ask', async () => false)
    expect(calls.at(-1)!.body).toEqual({ mode: 'ask' })
  })
})

describe('the approval card', () => {
  const before = useLocaleStore.getState().locale
  beforeAll(() => useLocaleStore.setState({ locale: 'en' }))
  afterAll(() => useLocaleStore.setState({ locale: before }))

  test('a command: the question and the command in mono, three answers', () => {
    const html = card({})
    expect(html).toContain('Run this command?')
    expect(html).toMatch(/data-testid="devagent-approval-command"[^>]*>bun test</)
    expect(html).toContain('font-mono')
    for (const id of ['devagent-allow', 'devagent-always', 'devagent-deny']) expect(html).toContain(`data-testid="${id}"`)
    expect(html).toMatch(/data-testid="devagent-always"[^>]*>Always allow</)
    expect(html).not.toContain('in this chat')
    // one Always (docs/decisions/20261123-one-always-allow.md): none where the server cannot keep one
    const none = card({ tool: 'Edit', input: 'Edit · /p/a.ts', noAlways: true })
    expect(none).not.toContain('devagent-always')
    expect(none).toContain('data-testid="devagent-allow"')
    // a command of several lines: the whole of it (the detail), not the one line
    expect(card({ input: 'Bash · cd web && bun test', detail: 'cd web &&\nbun test' })).toContain('cd web &amp;&amp;\nbun test')
  })
  test('an edit: the path and the lines taken out and put in, coloured', () => {
    const html = card({ tool: 'Edit', input: 'Edit · /p/src/a.ts', detail: '- const a = 1\n+ const a = 2' })
    expect(html).toContain('Edit this file?')
    expect(html).toMatch(/data-testid="devagent-approval-path"[^>]*>\/p\/src\/a\.ts</)
    expect(html).toMatch(/text-danger">- const a = 1</)
    expect(html).toMatch(/text-ok">\+ const a = 2</)
  })
  test('a new file: its path and its first lines; another tool: its name and input', () => {
    const w = card({ tool: 'Write', input: 'Write · /p/README.md', detail: '# Shop\nA shop.' })
    expect(w).toContain('Write this file?')
    expect(w).toContain('# Shop\nA shop.')
    const o = card({ tool: 'WebFetch', input: 'WebFetch · https://example.com', detail: '{\n  "url": "https://example.com"\n}' })
    expect(o).toContain('Use WebFetch?')
    expect(o).toContain('data-testid="devagent-approval-input"')
    expect(o).toContain('&quot;url&quot;')
  })
  test('answered: one small line, no buttons', () => {
    const allowed = card({ state: 'allowed', always: true })
    expect(allowed).toContain('data-testid="devagent-approval-state"')
    expect(allowed).toContain('Allowed · always allowed')
    expect(allowed).not.toContain('devagent-allow')
    expect(card({ state: 'denied' })).toContain('Denied')
    expect(card({ state: 'expired' })).toContain('Not answered in time, so it didn&#x27;t run')
  })
  test('on its step in the list, never folded into a run of calls; the target from the one line', () => {
    const step = (id: string, approval?: Approval): Step => ({ id, kind: 'tool', tool: 'Bash', label: 'Run · bun test', status: 'running', startedAt: '2026-12-08T01:00:00.000Z', endedAt: null, ...(approval ? { approval } : {}) })
    const html = renderToStaticMarkup(<Steps streaming steps={[step('s1'), step('s2'), step('s3', { askId: 'a1', tool: 'Bash', input: 'Bash · bun test', state: 'pending' })]} />)
    expect(html).toContain('data-testid="devagent-approval"')
    expect(approvalTarget({ tool: 'Bash', input: 'Bash · bun test' })).toBe('bun test')
    expect(approvalTarget({ tool: 'Bash', input: 'Bash' })).toBe('')
  })
})

describe('the card answers', () => {
  beforeAll(() => { installDom(); globalThis.fetch = fakeFetch })
  afterAll(() => { globalThis.fetch = realFetch; removeDom() })
  for (const [id, body] of [['devagent-allow', { allow: true }], ['devagent-always', { allow: true, always: true }], ['devagent-deny', { allow: false }]] as const) {
    test(`${id}: POST the answer of this turn's ask`, async () => {
      calls.length = 0
      const m = await mount(<ApprovalTurn.Provider value={TURN}><DevApprovalCard approval={{ askId: 'ask-7', tool: 'Bash', input: 'Bash · ls', state: 'pending' }} /></ApprovalTurn.Provider>)
      try {
        await m.click(id)
        await m.until(() => calls.length > 0, 'the answer')
        expect(calls[0]).toEqual({ key: `POST /api/dev-agent/turns/${TURN}/asks/ask-7/answer`, body })
      } finally { await m.unmount() }
    })
  }
})

describe('where it is offered, and its reasons in words', () => {
  const chat = (o: Partial<Chat> = {}) => ({ deletedAt: null, confidential: false, ...o }) as Chat
  const here = (c: Chat | null, o: { guest?: boolean; all?: boolean; pane?: number } = {}) => localEngineHere({ chat: c, guest: !!o.guest, allConfidential: !!o.all, paneVersion: o.pane ?? 7 })
  test('my own private chat in an app of pane version 7 only', () => {
    expect(here(chat())).toBe(true)
    expect(here(chat(), { pane: 6 })).toBe(false)
    expect(here(chat(), { pane: 0 })).toBe(false)
    expect(here(chat(), { guest: true })).toBe(false)
    expect(here(chat(), { all: true })).toBe(false)
    expect(here(chat({ shared: {} as Chat['shared'] }))).toBe(false)
    expect(here(chat({ sideRoomId: '01900000-0000-7000-8000-0000000000bb' }))).toBe(false)
    expect(here(chat({ confidential: true }))).toBe(false)
    expect(here(null)).toBe(false)
  })
  test('a new chat (Home, a project\'s box): offered when it will be my own private chat, in an app of pane version 7', () => {
    const fresh = (o: { shared?: boolean; guest?: boolean; all?: boolean; pane?: number } = {}) => localEngineNew({ shared: !!o.shared, guest: !!o.guest, allConfidential: !!o.all, paneVersion: o.pane ?? 7 })
    expect(fresh()).toBe(true)
    expect(fresh({ shared: true })).toBe(false)
    expect(fresh({ guest: true })).toBe(false)
    expect(fresh({ all: true })).toBe(false)
    expect(fresh({ pane: 6 })).toBe(false)
    expect(fresh({ pane: 0 })).toBe(false)
  })
  test("the app's code says what to do; other errors keep the server's words", () => {
    const err = (params: Record<string, unknown>, message = 'x') => ({ code: 'conflict', message, params }) as never
    expect(localEngineErrorKey(err({ reason: 'local_engine_not_started', code: 'no_folder' }))).toBe('devAgent.error.no_folder')
    expect(localEngineErrorKey(err({ reason: 'local_engine_not_started', code: 'no_claude' }))).toBe('devAgent.error.no_claude')
    // an older server: the code at the start of the app's reason inside the message
    expect(localEngineErrorKey(err({ reason: 'local_engine_not_started' }, "Claude Code couldn't run on your computer: cli_too_old: Claude Code 2.0.1 is older"))).toBe('devAgent.error.cli_too_old')
    expect(localEngineErrorKey(err({ reason: 'local_engine_not_started', code: 'something_new' }))).toBeNull()
    expect(localEngineErrorKey(err({ reason: 'local_engine_off' }))).toBeNull()
    expect(localEngineErrorKey(null)).toBeNull()
    // with what to do, in the language on screen
    expect(translate('ko', 'devAgent.error.no_folder')).toContain('폴더를 연결한 뒤')
    expect(translate('en', 'devAgent.error.no_claude')).toContain('Install Claude Code')
  })
})
