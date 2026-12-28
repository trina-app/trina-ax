/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The side panel's local engine, the extension's side (chrome-extension/src/panel-local.ts,
// docs/decisions/20261129-chrome-local-engines.md): the desktop app's status as plain steps, an answer streamed from
// its port, the CLI's session kept for the chat's next message, Stop, Trina's approval link, and the words in every
// language. A stand-in for the native port and the profile's storage.
import { beforeAll, describe, expect, test } from 'bun:test'
import { LOCALES } from '../../chrome-extension/src/messages'
import { LOCAL_MESSAGES } from '../../chrome-extension/src/local-messages'
import type { LocalDeps, LocalEvent, NativePort } from '../../chrome-extension/src/panel-local'

// (other test files of the same run may have put their own stand-in there: only what is missing is added)
const g = globalThis as unknown as { chrome?: Record<string, any> }
g.chrome ??= {}
g.chrome.i18n ??= { getUILanguage: () => 'en-US', getMessage: () => '' }
g.chrome.runtime ??= { getManifest: () => ({ version: '0.0.0' }) }
g.chrome.action ??= { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} }
let mod: typeof import('../../chrome-extension/src/panel-local')
beforeAll(async () => { mod = await import('../../chrome-extension/src/panel-local') })

const SID = '2bad7934-7027-4bb2-8b15-cc4cd9c06614'
const TEAM = 'https://acme.trina.test'
class FakePort implements NativePort {
  sent: unknown[] = []
  closed = false
  private msg: ((m: unknown) => void)[] = []
  private disc: (() => void)[] = []
  onMessage = { addListener: (f: (m: unknown) => void) => { this.msg.push(f) } }
  onDisconnect = { addListener: (f: () => void) => { this.disc.push(f) } }
  postMessage(m: unknown) { this.sent.push(m) }
  disconnect() { this.closed = true }
  emit(m: unknown) { for (const f of this.msg) f(m) }
  drop() { for (const f of this.disc) f() }
}
function deps(status: unknown) {
  const store = new Map<string, unknown>()
  const ports: FakePort[] = []
  const asked: unknown[] = []
  const d: LocalDeps = {
    sendNative: async (m) => { asked.push(m); if (status instanceof Error) throw status; return status },
    connectNative: () => { const p = new FakePort(); ports.push(p); return p },
    store: { get: async (k) => (store.has(k) ? { [k]: store.get(k) } : {}), set: async (o) => { for (const [k, v] of Object.entries(o)) store.set(k, structuredClone(v)) } },
    link: async () => ({ origin: TEAM, label: 'Work', locale: 'en' }),
  }
  return { d, store, ports, asked }
}
const ready = { type: 'engine.status', engine: 'claude-code', ready: true, version: '2.1.0', mcp: { state: 'ready', name: 'trina-ax' } }
const tick = () => new Promise((r) => setTimeout(r, 5))

describe('the tab in front (a panel key)', () => {
  test('asked per send only from an app that takes it and with the browser tools; sent with the run; ended with it', async () => {
    const keys: string[] = [], ended: string[] = []
    const make = (status: unknown) => {
      const f = deps(status)
      f.d.panelKey = async (chatId, windowId) => { const k = `${String(keys.length).padStart(2, '0')}${'b'.repeat(30)}`; keys.push(`${chatId}@${windowId}`); return k }
      f.d.panelKeyEnd = (k) => { ended.push(k) }
      return f
    }
    const f = make({ ...ready, panelKey: true })
    const e = new mod.LocalEngine('claude-code', f.d)
    await e.start()
    await e.send(null, { text: 'can I add one here?', page: { title: 'Settings', url: 'https://app.example/settings' }, windowId: 7 })
    const port = f.ports[0]!
    const run = port.sent[0] as { runId: string; panelKey?: string }
    expect(run.panelKey).toBe(`00${'b'.repeat(30)}`)
    // asked with the panel's window: the worker notes that window's tab and makes the key in one step
    expect(keys[0]).toMatch(/^local-[0-9a-f]{32}@7$/)
    port.emit({ type: 'engine.end', runId: run.runId, status: 'done', sessionId: SID })
    await tick()
    expect(ended).toEqual([run.panelKey!])
    // an older app (no panelKey in its status) or no browser tools: no key asked, none sent
    for (const status of [ready, { ...ready, panelKey: true, mcp: { state: 'missing' } }]) {
      const g = make(status)
      const o = new mod.LocalEngine('claude-code', g.d)
      await o.start()
      const before = keys.length
      await o.send(null, { text: 'hi', windowId: 7 })
      expect(keys.length).toBe(before)
      expect((g.ports[0]!.sent[0] as { panelKey?: string }).panelKey).toBeUndefined()
    }
    // no window (a send not from a panel window): no key
    const n = make({ ...ready, panelKey: true })
    const ne = new mod.LocalEngine('claude-code', n.d)
    await ne.start()
    const before = keys.length
    await ne.send(null, { text: 'hi' })
    expect(keys.length).toBe(before)
  })
})

describe('state', () => {
  test('ready, and the status asked with the team address', async () => {
    const f = deps(ready)
    const e = new mod.LocalEngine('claude-code', f.d)
    expect(e.state().ready).toBe(false)
    await e.start()
    expect(e.state()).toEqual({ ready: true })
    expect(e.label()).toBe('Claude Code')
    expect(f.asked).toEqual([{ type: 'engine.status', engine: 'claude-code', origin: TEAM }])
    expect(e.note()).toBeNull()
  })
  test('no desktop app, an old app, not installed, signed out: plain steps with Retry', async () => {
    const noApp = new mod.LocalEngine('claude-code', deps(new Error('Specified native messaging host not found.')).d)
    await noApp.start()
    expect(noApp.state()).toMatchObject({ ready: false, title: 'Open the Trina AX desktop app', retry: true })
    const old = new mod.LocalEngine('codex', deps({ type: 'error', reason: 'refused' }).d)
    await old.start()
    expect(old.state()).toMatchObject({ ready: false, title: 'Update the Trina AX desktop app' })
    const missing = new mod.LocalEngine('codex', deps({ type: 'engine.status', engine: 'codex', ready: false, block: 'not_installed' }).d)
    await missing.start()
    expect(missing.state()).toMatchObject({ ready: false, title: 'Install Codex on this computer', steps: ['Install Codex: https://developers.openai.com/codex/cli', 'Open Terminal, run codex once and sign in.', 'Press Retry.'] })
    const out = deps({ type: 'engine.status', engine: 'claude-code', ready: false, block: 'signed_out' })
    const so = new mod.LocalEngine('claude-code', out.d)
    await so.start()
    expect(so.state()).toMatchObject({ ready: false, title: 'Sign in to Claude Code', steps: ['Open Terminal and run: claude', 'Sign in with your own account, then press Retry.'] })
    // Retry asks the CLI again, not the app's cache
    await so.start()
    expect(out.asked.at(-1)).toEqual({ type: 'engine.status', engine: 'claude-code', origin: TEAM, fresh: true })
  })
  test('no Trina AX MCP in the CLI: ready, plain words and one Set up button, no command', async () => {
    const e = new mod.LocalEngine('claude-code', deps({ ...ready, mcp: { state: 'missing' } }).d)
    await e.start()
    expect(e.state()).toEqual({ ready: true })
    expect(e.note()).toEqual({ text: 'To use this browser, connect Claude Code to Trina AX.', action: 'Set up' })
    const c = new mod.LocalEngine('codex', deps({ ...ready, engine: 'codex', mcp: { state: 'signin', name: 'trina-ax' } }).d)
    await c.start()
    expect(c.note()).toEqual({ text: 'To use this browser, Codex needs to sign in to Trina AX.', action: 'Set up' })
    // no terminal command, no MCP jargon in any language
    for (const k of ['localMcpMissing', 'localMcpSignin', 'localSetupRunning'] as const) {
      for (const l of LOCALES) expect(LOCAL_MESSAGES[l][k]).not.toMatch(/mcp add|mcp login|Terminal|터미널|MCP/)
    }
  })
})

describe('Set up', () => {
  test('one request to the app on its own port; while it runs, the sign-in words and no button; connected: the note goes', async () => {
    let status: unknown = { ...ready, mcp: { state: 'missing' } }
    const f = deps(null)
    f.d.sendNative = async (m) => { f.asked.push(m); return status }
    const e = new mod.LocalEngine('claude-code', f.d)
    await e.start()
    const states: (ReturnType<typeof e.note>)[] = []
    e.subscribe((x) => { if (x.type === 'state') states.push(e.note()) })
    const done = e.setup()
    expect(e.note()).toEqual({ text: 'Connecting… A sign-in page opens in your browser: finish it there.', running: true })
    const port = f.ports[0]!
    expect(port.sent).toEqual([{ type: 'engine.setup', engine: 'claude-code', origin: TEAM }])
    // a second press while it runs: nothing new
    await e.setup()
    expect(f.ports).toHaveLength(1)
    status = ready
    port.emit({ type: 'engine.setup.done', engine: 'claude-code', ok: true, status: ready })
    await done
    expect(port.closed).toBe(true)
    expect(f.asked.at(-1)).toMatchObject({ type: 'engine.status', engine: 'claude-code', origin: TEAM })
    expect(e.note()).toBeNull()
    expect(states[0]).toMatchObject({ running: true })
  })
  test('not connected: a plain line and the button again; an older app: update it; no app: open it', async () => {
    const f = deps({ ...ready, engine: 'codex', mcp: { state: 'signin', name: 'trina-ax' } })
    const e = new mod.LocalEngine('codex', f.d)
    await e.start()
    let p = e.setup()
    f.ports[0]!.emit({ type: 'engine.setup.done', engine: 'codex', ok: false, error: 'timeout' })
    await p
    expect(e.note()).toEqual({ text: 'To use this browser, Codex needs to sign in to Trina AX.', action: 'Set up', result: 'The sign-in was not finished in time. Press Set up to try again.' })
    p = e.setup()
    expect(e.note()?.result).toBeUndefined()
    f.ports[1]!.emit({ type: 'engine.setup.done', engine: 'codex', ok: false, error: 'signin_failed', detail: 'x' })
    await p
    expect(e.note()?.result).toBe('Codex could not be connected to Trina AX. Press Set up to try again.')
    p = e.setup()
    f.ports[2]!.emit({ type: 'error', reason: 'refused' })
    await p
    expect(e.note()?.result).toBe('Update the Trina AX desktop app to set this up from here (its menu › Check for updates).')
    p = e.setup()
    f.ports[3]!.drop()
    await p
    expect(e.note()).toMatchObject({ action: 'Set up', result: 'The Trina AX desktop app did not answer. Open it, then press Set up again.' })
  })
})

describe('an answer', () => {
  test('streams, keeps the session for the next message, and is saved in this profile only', async () => {
    const f = deps(ready)
    const e = new mod.LocalEngine('claude-code', f.d)
    await e.start()
    const seen: LocalEvent[] = []
    e.subscribe((x) => seen.push(x))
    const r = await e.send(null, { text: 'What is on this page?', page: { title: 'Shop', url: 'https://shop.example/', selection: 'a deal' } })
    expect(r.messages.map((m) => [m.role, m.status])).toEqual([['user', 'done'], ['assistant', 'streaming']])
    const port = f.ports[0]!
    const req = port.sent[0] as Record<string, unknown>
    expect(req).toMatchObject({ type: 'engine.run', engine: 'claude-code', origin: TEAM, text: 'What is on this page?', page: { title: 'Shop', url: 'https://shop.example/', selection: 'a deal' }, profile: 'Work', locale: 'en' })
    expect(req.resume).toBeUndefined()
    const runId = req.runId as string
    port.emit({ type: 'engine.text', runId, text: 'It sells ' })
    port.emit({ type: 'engine.step', runId, step: { id: 't1', label: 'read page', status: 'running' } })
    port.emit({ type: 'engine.text', runId: 'someone-else', text: 'ignored' })
    port.emit({ type: 'engine.text', runId, text: 'shoes.' })
    port.emit({ type: 'engine.ask', runId, url: `${TEAM}/browser-ask/abc12345` })
    port.emit({ type: 'engine.end', runId, status: 'done', sessionId: SID })
    await tick()
    const done = seen.find((x) => x.type === 'done') as Extract<LocalEvent, { type: 'done' }>
    expect(done.message.status).toBe('done')
    expect(done.message.content).toBe(`It sells shoes.\n\n[Allow in Trina AX](${TEAM}/browser-ask/abc12345)\n\n`)
    expect(done.message.steps).toEqual([{ id: 't1', label: 'read page', status: 'ok' }])
    expect(seen.filter((x) => x.type === 'delta').map((x) => (x as { offset: number }).offset)).toEqual([0, 9, 15])
    expect(port.closed).toBe(true)
    const chats = await e.recentChats()
    expect(chats).toHaveLength(1)
    expect(chats[0]).toMatchObject({ title: 'What is on this page?', runState: 'idle', shared: false })
    expect((f.store.get('localChats:claude-code') as { sessionId: string }[])[0]!.sessionId).toBe(SID)
    // the chat's next message resumes the CLI's session
    await e.send(chats[0]!.id, { text: 'And the price?' })
    expect((f.ports[1]!.sent[0] as { resume?: string }).resume).toBe(SID)
    const open = await e.openChat(chats[0]!.id)
    expect(open.messages.map((m) => m.content.slice(0, 8))).toEqual(['What is ', 'It sells', 'And the ', ''])
  })
  test('Stop sends engine.cancel on the run\'s port; the end comes back as stopped', async () => {
    const f = deps(ready)
    const e = new mod.LocalEngine('claude-code', f.d)
    await e.start()
    const r = await e.send(null, { text: 'long task' })
    const port = f.ports[0]!
    const runId = (port.sent[0] as { runId: string }).runId
    await e.cancel(r.chat.id)
    expect(port.sent[1]).toEqual({ type: 'engine.cancel', runId })
    port.emit({ type: 'engine.end', runId, status: 'stopped' })
    await tick()
    const m = (await e.openChat(r.chat.id)).messages.at(-1)!
    expect(m.status).toBe('stopped')
    expect(m.content).toBe('Stopped.')
  })
  test('the app went away mid-answer, the helper refused, the CLI signed out', async () => {
    const f = deps(ready)
    const e = new mod.LocalEngine('claude-code', f.d)
    await e.start()
    const a = await e.send(null, { text: 'one' })
    f.ports[0]!.drop()
    await tick()
    expect((await e.openChat(a.chat.id)).messages.at(-1)!).toMatchObject({ status: 'error', error: { message: 'The connection to the desktop app ended. Open the app and send again.' } })
    const b = await e.send(null, { text: 'two' })
    f.ports[1]!.emit({ type: 'error', reason: 'app_not_running' })
    await tick()
    expect((await e.openChat(b.chat.id)).messages.at(-1)!.status).toBe('error')
    const c = await e.send(null, { text: 'three' })
    const runId = (f.ports[2]!.sent[0] as { runId: string }).runId
    f.ports[2]!.emit({ type: 'engine.end', runId, status: 'error', error: 'signed_out' })
    await tick()
    expect((await e.openChat(c.chat.id)).messages.at(-1)!.error?.message).toBe('Claude Code on this computer is not signed in.')
  })
  test('a picture alone is not sent; a running chat\'s second message waits for its end (never a refusal)', async () => {
    const f = deps(ready)
    const e = new mod.LocalEngine('codex', f.d)
    await e.start()
    let err: unknown
    try { await e.send(null, { text: ' ', screenshot: new Blob(['x']) }) } catch (x) { err = x }
    expect(e.sendError(err)).toBe('Codex cannot take pictures from this panel yet: send words.')
    const r = await e.send(null, { text: 'hi' })
    const again = await e.send(r.chat.id, { text: 'again' })
    expect(again.queue!.items.map((i) => i.content)).toEqual(['again'])
    expect(f.ports).toHaveLength(1)
  })
})

test('every language has every word', () => {
  const keys = Object.keys(LOCAL_MESSAGES.en).sort()
  for (const l of LOCALES) {
    expect(Object.keys(LOCAL_MESSAGES[l]).sort()).toEqual(keys)
    for (const k of keys) {
      const en = LOCAL_MESSAGES.en[k as keyof typeof LOCAL_MESSAGES.en]
      const v = LOCAL_MESSAGES[l][k as keyof typeof LOCAL_MESSAGES.en]
      expect(v.length).toBeGreaterThan(0)
      // the same placeholders
      expect(new Set([...v.matchAll(/\$\d/g)].map((m) => m[0]))).toEqual(new Set([...en.matchAll(/\$\d/g)].map((m) => m[0])))
    }
  }
})
