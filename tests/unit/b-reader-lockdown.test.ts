// The file list's reader (file-list/engine-reader.ts) reads untrusted file text with the locked Claude Code. Like a chat
// turn (chat/subagents.ts initProblem), it stops fail-closed when the engine reports a plugin in its init event: every
// plugin is switched off (engine/claude.ts claudeLockSettings), so one that loaded anyway (a built-in plugin a new Claude
// Code added) must never read a file. The fake engine (tests/lib/b-fake-engine.ts) plays Claude Code through the real
// launcher and the model proxy.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import path from 'node:path'
import { fakeEngines, startHarness, type Harness } from '../lib/b-harness'
import { WORK } from '../lib/env'
import { EngineReader } from '../../server/src/file-list/engine-reader'
import { ReaderUnavailable } from '../../server/src/file-list/reader'

setDefaultTimeout(60_000)
const NAME = 'b-reader-lockdown'
let h: Harness
let reader: EngineReader
beforeAll(async () => {
  h = await startHarness({ name: NAME })
  const bin = path.join(WORK, NAME, 'bin', 'fake-engine')
  reader = new EngineReader(h.ctx, { engine: 'claude-code', conf: fakeEngines(bin, h.dataDir).claude! })
})
afterAll(() => h.close())

const read = (text: string) => reader.read([{ type: 'text', text }], new AbortController().signal)

describe('the file reader and the engine lockdown', () => {
  test('no plugin in the init: the answer comes', async () => {
    const r = await read('@fake {"say": "READER-OK"}')
    expect(r.text).toContain('READER-OK')
  })
  test('a plugin in the init: stopped before any answer, as unavailable', async () => {
    const err = await read('@fake {"init": {"plugins": [{"name": "cc-plugin-new", "path": "builtin", "source": "cc-plugin-new@builtin"}]}}\n@fake {"say": "MUST-NOT-COME"}')
      .then(() => null, (e) => e)
    expect(err).toBeInstanceOf(ReaderUnavailable)
    expect(String(err?.message)).toContain('cc-plugin-new@builtin')
  })
})
