// A local MCP session that outlived an update of the program says so (chrome-extension/local/src/stale.ts,
// docs/AGENTS/plan/20261212-0257-chrome-mcp-stale-after-update.md): the program file is looked at again at most once a
// minute, a changed one is asked its version once, and only a newer release adds the note, to every tool result.
import { afterAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LocalMcp } from '../../chrome-extension/local/src/mcp'
import { pathsFor } from '../../chrome-extension/local/src/paths'
import { askVersion, programStamp, reconnectSteps, STALE_LOOK_MS, StaleCheck, staleNote } from '../../chrome-extension/local/src/stale'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trina-stale-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

/** a program file whose stamp and version the test sets */
function fake(version: string, installed: string) {
  const s = { stamp: 'a', installed, asks: 0, t: 0 }
  const check = new StaleCheck({ file: '/x/.trina-chrome/bin/trina-chrome', version, now: () => s.t, stamp: () => s.stamp, ask: async () => { s.asks++; return s.installed } })
  return { s, check }
}

describe('the check', () => {
  test('an unchanged file: no note, never asked', async () => {
    const { s, check } = fake('0.16.18', '0.16.19')
    expect(await check.check()).toBeNull()
    s.t += STALE_LOOK_MS
    expect(await check.check()).toBeNull()
    expect(s.asks).toBe(0)
  })

  test('a newer release over the file: the version from the next look on, asked once', async () => {
    const { s, check } = fake('0.16.18', '0.16.19')
    await check.check()
    s.stamp = 'b'
    // within the minute: not looked at yet
    s.t += STALE_LOOK_MS - 1
    expect(await check.check()).toBeNull()
    s.t += 1
    expect(await check.check()).toBe('0.16.19')
    s.t += STALE_LOOK_MS
    expect(await check.check()).toBe('0.16.19')
    expect(s.asks).toBe(1)
  })

  test('the same or an older version, or a development build: no note', async () => {
    for (const [running, installed] of [['0.16.19', '0.16.19'], ['0.16.19', '0.16.18'], ['0.16.18', '0.17.0-dev'], ['0.16.18', '0.0.0-dev']]) {
      const { s, check } = fake(running!, installed!)
      await check.check()
      s.stamp = 'b'
      s.t += STALE_LOOK_MS
      expect(await check.check()).toBeNull()
    }
  })

  test('no answer: asked again at the next look', async () => {
    const { s, check } = fake('0.16.18', '0.16.19')
    await check.check()
    s.stamp = 'b'
    const real = s.installed
    s.installed = null as unknown as string
    s.t += STALE_LOOK_MS
    expect(await check.check()).toBeNull()
    s.installed = real
    s.t += STALE_LOOK_MS
    expect(await check.check()).toBe('0.16.19')
    expect(s.asks).toBe(2)
  })

  test('the file put back as it was: the note goes', async () => {
    const { s, check } = fake('0.16.18', '0.16.19')
    await check.check()
    s.stamp = 'b'
    s.t += STALE_LOOK_MS
    expect(await check.check()).toBe('0.16.19')
    s.stamp = 'a'
    s.t += STALE_LOOK_MS
    expect(await check.check()).toBeNull()
  })

  test('a stamp changes when the file is replaced by a rename (how every installer puts it there)', () => {
    const f = path.join(tmp, 'prog')
    fs.writeFileSync(f, 'one')
    const a = programStamp(f)
    fs.writeFileSync(`${f}.tmp`, 'two!')
    fs.renameSync(`${f}.tmp`, f)
    expect(programStamp(f)).not.toBe(a)
    expect(programStamp(path.join(tmp, 'none'))).toBeNull()
  })

  test.skipIf(process.platform === 'win32')('askVersion reads a program\'s `version` answer; anything else is null', async () => {
    const ok = path.join(tmp, 'ok')
    fs.writeFileSync(ok, '#!/bin/sh\n[ "$1" = version ] && echo 0.17.2\n', { mode: 0o755 })
    expect(await askVersion(ok)).toBe('0.17.2')
    const junk = path.join(tmp, 'junk')
    fs.writeFileSync(junk, '#!/bin/sh\necho hello world\n', { mode: 0o755 })
    expect(await askVersion(junk)).toBeNull()
    const slow = path.join(tmp, 'slow')
    fs.writeFileSync(slow, '#!/bin/sh\nsleep 5\necho 0.17.2\n', { mode: 0o755 })
    expect(await askVersion(slow, 200)).toBeNull()
    expect(await askVersion(path.join(tmp, 'missing'))).toBeNull()
  })
})

describe('the note', () => {
  test('names both versions and the way back in the app the person uses', () => {
    const n = staleNote('0.16.19', '0.16.18', 'Claude Code')
    expect(n).toContain('updated on this computer to version 0.16.19')
    expect(n).toContain('still runs version 0.16.18')
    expect(n).toContain('type /mcp, pick trina-chrome and choose Reconnect')
    expect(reconnectSteps('Codex')).toContain('Codex')
    expect(reconnectSteps('Claude')).toContain('Claude app')
    expect(reconnectSteps('Cursor')).toBe('restart Cursor, or start a new session there')
  })

  test('at the end of every tool result, an error and an unknown tool too', async () => {
    const home = fs.mkdtempSync(path.join(tmp, 'home-'))
    const { s, check } = fake('0.16.18', '0.16.19')
    const mcp = new LocalMcp({ paths: pathsFor(home), env: { platform: 'darwin', home, env: {}, overrides: false }, ids: [], stale: check })
    await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } })
    const call = async () => ((await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} } })) as { result: { content: { text: string }[]; isError?: boolean } }).result
    expect((await call()).content).toHaveLength(1)
    s.stamp = 'b'
    s.t += STALE_LOOK_MS
    const r = await call()
    expect(r.isError).toBe(true)
    expect(r.content[0]!.text).toBe('Unknown tool no_such_tool.')
    expect(r.content.at(-1)!.text).toBe(staleNote('0.16.19', '0.16.18', 'Claude Code'))
    mcp.close()
  })

  test('no check (a copy run from outside an install folder): results as before', async () => {
    const home = fs.mkdtempSync(path.join(tmp, 'home-'))
    const mcp = new LocalMcp({ paths: pathsFor(home), env: { platform: 'darwin', home, env: {}, overrides: false }, ids: [] })
    const r = (await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} } })) as { result: { content: unknown[] } }
    expect(r.result.content).toHaveLength(1)
    mcp.close()
  })
})
