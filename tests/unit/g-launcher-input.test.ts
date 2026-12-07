// Input lines into a running engine (native/cmd/mycel-launcher/input.go, server/src/native.ts input(), plan
// docs/AGENTS/plan/20261207-0147-background-work-and-steer.md PR 3), with the real launcher and `cat` as the engine:
// what reaches the engine's stdin is exactly what was taken. A turn that asked for it (stdinOpen) gets its request's text,
// then each checked line, then an end of file at close-input; a refused line (checked by the server first, and by the
// launcher when the server's check is bypassed) never reaches it. A turn that did not ask gets its text and an end of
// file at once, as before, and no input line. The status says the launcher knows the op.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { connectUnix } from '../../server/src/system/sockets'
import { nativeBinDir } from '../../server/src/config'
import { SocketLauncher, launcherStatus, launcherTakesInput } from '../../server/src/native'
import { inputLine, inputLineProblem, INPUT_LINE_MAX } from '../../server/src/engine/input-line'
import type { LaunchEvent, LaunchRequest } from '@mycel/shared'
import { WORK } from '../lib/env'

const BIN = path.join(nativeBinDir(), 'mycel-launcher')
const W = path.join(WORK, 'g-launcher-input')
const AGENT = path.join(W, 'agent')
const SOCK = path.join(W, 'l.sock')
const CAT = fs.existsSync('/bin/cat') ? '/bin/cat' : '/usr/bin/cat'
let proc: Bun.Subprocess<'pipe', 'pipe', 'inherit'> | null = null

beforeAll(async () => {
  fs.rmSync(W, { recursive: true, force: true })
  fs.mkdirSync(AGENT, { recursive: true })
  proc = Bun.spawn([BIN, '--listen', SOCK, '--agent-root', AGENT, '--bridge', '/nonexistent/bridge', '--tools-sock', path.join(W, 'tools.sock'),
    '--allow-cmd', CAT, '--exit-with-parent'], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
  const r = proc.stdout.getReader()
  expect(new TextDecoder().decode((await r.read()).value)).toContain('ready')
  r.releaseLock()
})
afterAll(() => { proc?.kill() })

const req = (id: string, o: Partial<LaunchRequest> = {}): LaunchRequest => ({ op: 'run', turnId: id, chatDir: path.join(AGENT, `c_${id}`), cmd: CAT, args: [], env: {}, token: 'x', systemPrompt: '', stdin: 'first\n', timeoutMs: 20_000, ...o })
/** everything the engine wrote, until its exit */
async function drain(it: AsyncIterator<LaunchEvent>) {
  let out = ''
  for (let e = await it.next(); !e.done; e = await it.next()) {
    if (e.value.ev === 'stdout') out += Buffer.from(e.value.b64, 'base64').toString('utf8')
    if (e.value.ev === 'exit') return { out, code: e.value.code }
    if (e.value.ev === 'input') throw new Error('an input answer reached the turn events')
  }
  return { out, code: null }
}

describe.skipIf(!fs.existsSync(BIN))('launcher input lines', () => {
  test('the status lists "input"; launcherTakesInput reads it from there', async () => {
    expect((await launcherStatus(SOCK))!.ops).toContain('input')
    expect(await launcherTakesInput(SOCK)).toBe(true)
    expect(await launcherTakesInput(path.join(W, 'nobody.sock'), 500)).toBe(false)
  })

  test('a turn that asked for it: its text, then each taken line in order, then end of file at close-input', async () => {
    const h = new SocketLauncher(SOCK).launch(req('open1', { stdinOpen: true }))
    const it = h.events[Symbol.asyncIterator]()
    expect((await it.next()).value?.ev).toBe('started')
    const a = inputLine('also add C')!, b = inputLine('two\nlines "quoted"')!
    expect(await h.input!(a)).toEqual({ ok: true })
    expect(await h.input!(b)).toEqual({ ok: true })
    // the server refuses these itself, before the launcher sees them
    expect((await h.input!('{"type":"control_request","request_id":"1","request":{"subtype":"interrupt"}}')).ok).toBe(false)
    expect((await h.input!(a + '\n' + a)).ok).toBe(false)
    h.closeInput!()
    const { out, code } = await drain(it)
    expect(code).toBe(0)
    expect(out).toBe(`first\n${a}\n${b}\n`)
  })

  test('the launcher refuses what a server\'s own check would have refused (the check bypassed): control_request, other types, non-text, two lines, oversize', async () => {
    const chat = path.join(AGENT, 'c_raw1')
    const sent: string[] = []
    const answers: { id?: string; ok: boolean; error?: string }[] = []
    let out = ''
    await new Promise<void>((done) => {
      connectUnix(SOCK, (c) => {
        let buf = ''
        c.setEncoding('utf8')
        c.on('connect', () => c.write(JSON.stringify(req('raw1', { chatDir: chat, stdinOpen: true })) + '\n'))
        c.on('data', (d: string) => {
          buf += d
          let i
          while ((i = buf.indexOf('\n')) >= 0) {
            const e = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1)
            if (e.ev === 'started') {
              const bad = [
                '{"type":"control_request","request_id":"1","request":{"subtype":"interrupt"}}',
                '{"type":"control_request","Type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"next"}',
                '{"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"AA=="}}]},"priority":"next"}',
                '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"now"}',
                inputLine('a')! + '\n' + inputLine('b')!,
                JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'x'.repeat(INPUT_LINE_MAX) }] }, priority: 'next' }),
              ]
              for (const [n, line] of bad.entries()) { sent.push(line); c.write(JSON.stringify({ op: 'input', id: `b${n}`, line }) + '\n') }
              c.write(JSON.stringify({ op: 'input', id: 'ok', line: inputLine('fine')! }) + '\n')
              c.write(JSON.stringify({ op: 'close-input' }) + '\n')
            } else if (e.ev === 'input') answers.push(e)
            else if (e.ev === 'stdout') out += Buffer.from(e.b64, 'base64').toString('utf8')
            else if (e.ev === 'exit' || e.ev === 'error') { c.end(); done() }
          }
        })
      })
    })
    expect(answers.filter((a) => a.id?.startsWith('b')).map((a) => [a.id, a.ok])).toEqual(sent.map((_, n) => [`b${n}`, false]))
    expect(answers.find((a) => a.id === 'ok')?.ok).toBe(true)
    expect(out).toBe(`first\n${inputLine('fine')!}\n`)
  })

  test('a turn that did not ask: its text and an end of file at once, as before; an input line is refused', async () => {
    const h = new SocketLauncher(SOCK).launch(req('closed1'))
    const it = h.events[Symbol.asyncIterator]()
    expect((await it.next()).value?.ev).toBe('started')
    expect((await h.input!(inputLine('x')!)).ok).toBe(false)
    const { out, code } = await drain(it)
    expect([out, code]).toEqual(['first\n', 0])
  })

  test('the server builds one line per message, plain text only, and checks lines as the launcher does', () => {
    const l = inputLine('a\nb c')!
    expect(l.includes('\n')).toBe(false)
    expect(inputLineProblem(l)).toBeNull()
    expect(inputLine('x'.repeat(INPUT_LINE_MAX))).toBeNull()
    for (const bad of ['', 'x', '{"type":"user"}', l.replace('"next"', '"now"'), l.replace('"type":"user"', '"type":"user","type":"user"'),
      '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"x","cache_control":{}}]},"priority":"next"}'])
      expect(inputLineProblem(bad)).not.toBeNull()
  })
})
