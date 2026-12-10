// The server side of the terminal's rules and of terminal_files out (docs/decisions/20261201-terminal-shared-heavy-jobs.md):
// where the terminal tools are offered (chat/terminal-tools.ts terminalOff), the out path check (chat/terminal-files.ts)
// and the single-use upload tickets (realtime/terminal-out.ts): single use, the person's own, expiry, caps.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TERMINAL_BRIDGE_VERSION, TERMINAL_BRIDGE_VERSION_SHARED, parseTerminalToolInput } from '@mycel/shared'
import { openDb } from '../../server/src/db'
import { terminalOff } from '../../server/src/chat/terminal-tools'
import { outPathRefusal } from '../../server/src/chat/terminal-files'
import { TerminalOutTickets } from '../../server/src/realtime/terminal-out'

const USER = '0193c0de-0000-7000-8000-0000000000a1'
const CHAT = '0193c0de-0000-7000-8000-0000000000c1'

// openDb(':memory:') runs every migration, so one db per guest flag is built once and reused: terminalOff only reads it
// (building a db per case made the "still off" test take over 5 s on a loaded CI shard).
const dbs = new Map<boolean, ReturnType<typeof openDb>>()
function seededDb(guest: boolean) {
  let db = dbs.get(guest)
  if (!db) {
    db = openDb(':memory:')
    db.query("INSERT INTO users (id, username, name, role, status) VALUES (?, 'u1', 'U One', ?, 'active')").run(USER, guest ? 'guest' : 'member')
    db.query('INSERT INTO chats (id, user_id, title, created_at, updated_at, side_room_id) VALUES (?, ?, ?, ?, ?, ?)').run(CHAT, USER, 'c', new Date().toISOString(), new Date().toISOString(), null)
    dbs.set(guest, db)
  }
  return db
}

function exec(o: { pane?: number; shared?: boolean; clientKind?: string; recovered?: boolean; slack?: boolean; restricted?: boolean; template?: boolean; window?: string | null; side?: boolean; guest?: boolean } = {}) {
  const db = seededDb(!!o.guest)
  return {
    rt: { db, relay: { paneVersion: () => o.pane ?? TERMINAL_BRIDGE_VERSION_SHARED } },
    spec: { userId: USER, chatId: CHAT, clientKind: o.clientKind ?? 'desktop', ...(o.recovered ? { recovered: true } : {}) },
    shared: o.shared ? { kind: 'people' } : null,
    restricted: !!o.restricted,
    templateRun: !!o.template,
    appWindow: o.window === undefined ? 'win-1' : o.window,
    fromSlack: !!o.slack,
  } as never
}

describe('where the terminal tools are offered (terminalOff)', () => {
  test('a shared chat from a v3 app: offered; from a v2 app: not; a private chat from v2: offered, but not terminal_files', () => {
    expect(terminalOff(exec({ shared: true }))).toBeNull()
    expect(terminalOff(exec({ shared: true, pane: TERMINAL_BRIDGE_VERSION }))).toBe('no terminal in this app')
    expect(terminalOff(exec({ pane: TERMINAL_BRIDGE_VERSION }))).toBeNull()
    expect(terminalOff(exec({ pane: TERMINAL_BRIDGE_VERSION }), 'terminal_files')).toBe('no terminal in this app')
    expect(terminalOff(exec(), 'terminal_files')).toBeNull()
  })
  test.each([
    ['a scheduled run', { clientKind: 'schedule' }, 'not from the desktop app'],
    ['the web', { clientKind: 'web' }, 'not from the desktop app'],
    ['a turn recovery started', { recovered: true }, 'resumed after a restart'],
    ['a turn recovery started in a shared chat', { recovered: true, shared: true }, 'resumed after a restart'],
    ['Slack', { slack: true }, 'slack'],
    ['a restricted run', { restricted: true }, 'restricted'],
    ['a template run', { template: true }, 'restricted'],
    ['no window', { window: null }, 'no terminal in this app'],
  ] as const)('still off: %s', (_name, o, why) => {
    expect(terminalOff(exec(o))).toBe(why)
  })
})

describe('terminal_files: what the AI gives, what the app gets', () => {
  test('out paths: inside the folder, never hidden, node_modules or .git', () => {
    for (const ok of ['out/video.mp4', 'render.mov', 'a b/c (1).png', 'src/library/a.txt']) expect(outPathRefusal(ok)).toBeNull()
    for (const bad of ['.env', 'out/.secret', 'node_modules/x.js', 'a/node_modules/b', '.git/config', 'a/.GIT/x', '../x', 'a/../../x', '/etc/passwd', '~/x', 'C:/x', 'a\\b', '', 'a\u0000b', 'Node_Modules/x.js']) expect(outPathRefusal(bad)).not.toBeNull()
  })
  test('the desktop parses the wire form: tickets, exactly one of in or out', () => {
    const t = 'A'.repeat(43)
    expect(parseTerminalToolInput('terminal_files', { in: [{ name: 'a.mp4', ticket: t, size: 3, sha256: 'a'.repeat(64) }] }).ok).toBe(true)
    expect(parseTerminalToolInput('terminal_files', { out: [{ path: 'out/a.mp4', ticket: t }] }).ok).toBe(true)
    expect(parseTerminalToolInput('terminal_files', { out: ['out/a.mp4'] }).ok).toBe(false)
    expect(parseTerminalToolInput('terminal_files', { in: [{ name: 'a', ticket: t, size: 1, sha256: 'a'.repeat(64) }], out: [{ path: 'a', ticket: t }] }).ok).toBe(false)
    expect(parseTerminalToolInput('terminal_files', {}).ok).toBe(false)
  })
})

const body = (...parts: string[]): AsyncIterable<Uint8Array> => (async function* () { for (const p of parts) yield new TextEncoder().encode(p) })()

describe('terminal_files out tickets', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'term-out-'))
  test('single use, the person\'s own; what came in is taken once and no longer counts', async () => {
    const t = new TerminalOutTickets()
    const d = dir()
    const [a] = t.issue(d, [{ userId: 'alice', windowId: 'w', callId: 'c1', path: 'out/a.txt', expiresAt: Date.now() + 60_000 }])
    // another person's request: not found, and the ticket stays usable
    expect(await t.receive(a!, 'bob', 'w', body('x'))).toEqual({ ok: false, why: 'not_found' })
    // the same person from another window, or with no window: not found either (security review of #919)
    expect(await t.receive(a!, 'alice', 'other-window', body('x'))).toEqual({ ok: false, why: 'not_found' })
    expect(await t.receive(a!, 'alice', null, body('x'))).toEqual({ ok: false, why: 'not_found' })
    const r = await t.receive(a!, 'alice', 'w', body('hello ', 'world'))
    expect(r).toMatchObject({ ok: true, size: 11 })
    expect(t.pendingBytes).toBe(11)
    expect(await t.receive(a!, 'alice', 'w', body('again'))).toEqual({ ok: false, why: 'not_found' })
    const got = t.take('c1')
    expect(got.map((g) => ({ path: g.path, size: g.size }))).toEqual([{ path: 'out/a.txt', size: 11 }])
    expect(fs.readFileSync(got[0]!.file, 'utf8')).toBe('hello world')
    expect(t.pendingBytes).toBe(0)
    expect(t.take('c1')).toEqual([])
  })
  test('expired, or the call over: not found', async () => {
    let now = 1000
    const t = new TerminalOutTickets(() => now)
    const d = dir()
    const [a, b] = t.issue(d, [{ userId: 'alice', windowId: 'w', callId: 'c1', path: 'a', expiresAt: 2000 }, { userId: 'alice', windowId: 'w', callId: 'c1', path: 'b', expiresAt: 2000 }])
    now = 2001
    expect(await t.receive(a!, 'alice', 'w', body('x'))).toEqual({ ok: false, why: 'not_found' })
    now = 1000
    t.revokeCall('c1')
    expect(await t.receive(b!, 'alice', 'w', body('x'))).toEqual({ ok: false, why: 'not_found' })
  })
  test('caps: a file over its cap, and the server over its pending bytes, are refused and nothing is kept', async () => {
    const t = new TerminalOutTickets(Date.now, 10, 15)
    const d = dir()
    const ids = t.issue(d, [0, 1, 2].map((i) => ({ userId: 'alice', windowId: 'w', callId: 'c1', path: `f${i}`, expiresAt: Date.now() + 60_000 })))
    expect(await t.receive(ids[0]!, 'alice', 'w', body('0123456789AB'))).toEqual({ ok: false, why: 'too_large' })
    expect(fs.existsSync(path.join(d, '0'))).toBe(false)
    expect(t.pendingBytes).toBe(0)
    expect(await t.receive(ids[1]!, 'alice', 'w', body('0123456789'))).toMatchObject({ ok: true, size: 10 })
    expect(await t.receive(ids[2]!, 'alice', 'w', body('012345'))).toEqual({ ok: false, why: 'busy' })
    expect(t.pendingBytes).toBe(10)
    expect(t.take('c1').length).toBe(1)
  })
  test('a file that comes after its call was taken is not kept', async () => {
    const t = new TerminalOutTickets()
    const d = dir()
    const [a] = t.issue(d, [{ userId: 'alice', windowId: 'w', callId: 'c1', path: 'a', expiresAt: Date.now() + 60_000 }])
    let release!: () => void
    const slow = (async function* () { yield new TextEncoder().encode('a'); await new Promise<void>((r) => { release = r }); yield new TextEncoder().encode('b') })()
    const p = t.receive(a!, 'alice', 'w', slow)
    await new Promise((r) => setTimeout(r, 20))
    t.take('c1')
    release()
    expect(await p).toEqual({ ok: false, why: 'not_found' })
    expect(t.pendingBytes).toBe(0)
  })
})
