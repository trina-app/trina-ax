// Local Claude Code checkpoints through the runner (docs/decisions/20261208-local-claude-checkpoints.md;
// desktop/src/main/dev-checkpoints.ts and the hooks in main/dev-agent.ts): a FAKE `claude` that edits a file in the
// linked folder, against a fake team server. The folder is captured before and after the run, the Changes summary (paths
// and line counts only) reaches the team before the run's end, a folder that is not a repository says so, an undone
// turn cuts the CLI's conversation back (or starts fresh with the note), and the bridge's diff and Undo work.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEV_AGENT_MIN_CLI, DEV_PROXY_PATH, type DevAgentEvents } from '@mycel/shared/api/dev-agent'
import type { DevTurnChanges } from '@mycel/shared/api/dev-checkpoints'
import { withRewind } from '../../desktop/src/common/checkpoints'
import { safeGitEnv as gitEnv } from '../../desktop/src/common/git-safe'
import type { DevAgentHttp } from '../../desktop/src/common/dev-agent'
import { DevAgent } from '../../desktop/src/main/dev-agent'
import { DevCheckpoints } from '../../desktop/src/main/dev-checkpoints'
import { LocalEngines } from '../../desktop/src/main/local-engines'

setDefaultTimeout(30_000)
const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
const tmp = () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devckpt-')))
  cleanup.push(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: gitEnv(process.env), encoding: 'utf8' }).trim()

const TURN = '01900000-0000-7000-8000-0000000000ca'
const CHAT = '01900000-0000-7000-8000-0000000000cb'
// a fake `claude`: records its argv and message, edits src/app.ts and adds NOTES.md in its folder, prints stream-json
const FAKE = String.raw`
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('2.1.339 (Claude Code)'); process.exit(0) }
if (args[0] === '--help') { console.log('  --effort <level>'); process.exit(0) }
// the app's check for the hidden flag (main/dev-checkpoints.ts rewindFlagOk)
if (args.includes('--resume-session-at') && !args.includes('--resume')) { console.error(process.env.FAKE_NO_REWIND ? "error: unknown option '--resume-session-at'" : 'Error: --resume-session-at requires --resume'); process.exit(1) }
let input = ''
process.stdin.on('data', (d) => { input += d })
process.stdin.on('end', async () => {
  const msg = JSON.parse(input.trim().split('\n')[0]).message.content[0].text
  fs.writeFileSync(process.env.FAKE_RECORD, JSON.stringify({ args, msg }))
  if (msg.startsWith('WAIT ')) await new Promise((ok) => setTimeout(ok, Number(msg.slice(5))))
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
  out({ type: 'system', subtype: 'init', session_id: 'sess-2' })
  fs.writeFileSync('src/app.ts', 'export const app = 2\nexport const more = true\n')
  fs.writeFileSync('NOTES.md', 'notes\n')
  out({ type: 'assistant', uuid: 'msg-1', message: { content: [{ type: 'text', text: 'Edited.' }] } })
  out({ type: 'result', subtype: 'success', session_id: 'sess-2', result: 'Edited.' })
})
`

function fakeTeam() {
  const events: DevAgentEvents[] = []
  const order: string[] = []
  const changes: DevTurnChanges[] = []
  const http: DevAgentHttp = {
    post: async (p, body) => {
      const text = typeof body === 'string' ? body : Buffer.from(body).toString('utf8')
      if (p.endsWith('/events')) { const ev = JSON.parse(text) as DevAgentEvents; events.push(ev); if ('done' in ev) order.push('done'); return Response.json({ accepted: true, next: ev.seq + 1 }) }
      if (p === `/api/dev-agent/turns/${TURN}/changes`) { changes.push(JSON.parse(text)); order.push('changes'); return Response.json({ ok: true }) }
      if (p.endsWith('/ask')) return Response.json({ behavior: 'allow' })
      return new Response('no', { status: 404 })
    },
  }
  return { http, events, order, changes }
}

function setup(o: { repo: boolean; noRewind?: boolean }) {
  const bin = tmp(), userData = tmp(), folder = path.join(tmp(), 'shop')
  fs.mkdirSync(path.join(folder, 'src'), { recursive: true })
  fs.writeFileSync(path.join(folder, 'src/app.ts'), 'export const app = 1\n')
  if (o.repo) {
    git(folder, 'init', '-q')
    git(folder, 'config', 'user.email', 't@example.com'); git(folder, 'config', 'user.name', 'T'); git(folder, 'config', 'commit.gpgsign', 'false')
    git(folder, 'add', '-A'); git(folder, 'commit', '-q', '-m', 'init')
  }
  fs.writeFileSync(path.join(bin, 'fake.cjs'), FAKE)
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, 'fake.cjs')}" "$@"\n`, { mode: 0o755 })
  const record = path.join(tmp(), 'record.json')
  const env = { ...process.env, FAKE_RECORD: record, GIT_CEILING_DIRECTORIES: path.dirname(folder), ...(o.noRewind ? { FAKE_NO_REWIND: '1' } : {}) }
  const engines = new LocalEngines({ userData, home: tmp(), searchPath: () => [bin], env })
  const checkpoints = new DevCheckpoints({ env: () => env, retryMs: 10 })
  const agent = new DevAgent({ userData, engines, pipe: { flushMs: 20 }, checkpoints })
  cleanup.push(() => agent.stopAll())
  return { agent, folder, record, checkpoints }
}
const runArgs = (over: Record<string, unknown> = {}) => ({ turnId: TURN, chatId: CHAT, token: 'mdv_test_token_0123456789abcdef', mode: 'full', message: 'edit it', resume: null, model: null, effort: null, proxyPath: DEV_PROXY_PATH, eventsPath: `/api/dev-agent/turns/${TURN}/events`, askPath: `/api/dev-agent/turns/${TURN}/ask`, minCliVersion: DEV_AGENT_MIN_CLI, ...over })
async function until(f: () => boolean, ms = 15_000) {
  const end = Date.now() + ms
  while (!f()) { if (Date.now() > end) throw new Error('timed out'); await sleep(20) }
}

describe('checkpoints around a run (fake claude)', () => {
  test.skipIf(process.platform === 'win32')('the Changes summary arrives before the end; then the diff and Undo through the bridge\'s calls', async () => {
    const { agent, folder, checkpoints } = setup({ repo: true })
    const team = fakeTeam()
    const r = await agent.run('c1', runArgs(), { http: team.http, folder: { folder } })
    expect(r.ok).toBe(true)
    await until(() => team.order.includes('done'))
    expect(team.order).toEqual(['changes', 'done'])
    const c = team.changes[0]!
    expect(c).toMatchObject({ before: 0, after: 1, count: 2, add: 3, del: 1 })
    expect(c.files).toEqual([{ path: 'NOTES.md', status: 'A', add: 1, del: 0 }, { path: 'src/app.ts', status: 'M', add: 2, del: 1 }])
    // no content in what the team got
    expect(JSON.stringify(team.changes)).not.toContain('export const more')
    // the person's git state is as it was
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: folder, encoding: 'utf8' }).split('\n').filter(Boolean).sort()).toEqual([' M src/app.ts', '?? NOTES.md'])
    expect(git(folder, 'diff', '--cached', '--name-only')).toBe('')
    const diff = await checkpoints.diff(folder, CHAT, 0, 1)
    if (!diff.ok) throw new Error('no diff')
    expect(diff.files.find((f) => f.path === 'src/app.ts')!.patch).toContain('+export const more = true')
    expect(await checkpoints.undo(folder, CHAT, 0, false)).toEqual({ ok: true })
    expect(fs.readFileSync(path.join(folder, 'src/app.ts'), 'utf8')).toBe('export const app = 1\n')
    expect(fs.existsSync(path.join(folder, 'NOTES.md'))).toBe(false)
    // the folder was unlinked: its checkpoints go
    await checkpoints.forgetFolder(folder)
    expect(git(folder, 'for-each-ref', 'refs/mycel/')).toBe('')
  })

  test.skipIf(process.platform === 'win32')('a folder that is not a git repository runs without checkpoints and says so', async () => {
    const { agent, folder } = setup({ repo: false })
    const team = fakeTeam()
    expect((await agent.run('c1', runArgs(), { http: team.http, folder: { folder } })).ok).toBe(true)
    await until(() => team.order.includes('done'))
    expect(team.changes).toEqual([{ before: null, after: null, files: [], count: 0, add: 0, del: 0, skipped: 'not_git' }])
    expect(fs.readFileSync(path.join(folder, 'src/app.ts'), 'utf8')).toContain('more')
  })

  test.skipIf(process.platform === 'win32')('an undone turn: the CLI resumes cut back at the message kept, in a forked session', async () => {
    const { agent, folder, record } = setup({ repo: true })
    const team = fakeTeam()
    const SID = '2bad7934-7027-4bb2-8b15-cc4cd9c06614'
    await agent.run('c1', runArgs({ resume: SID, rewind: { at: 'b1c2d3e4-0000-4000-8000-000000000001', note: 'NOTE' } }), { http: team.http, folder: { folder } })
    await until(() => team.order.includes('done'))
    const rec = JSON.parse(fs.readFileSync(record, 'utf8'))
    expect(rec.args.slice(-5)).toEqual(['--resume', SID, '--resume-session-at', 'b1c2d3e4-0000-4000-8000-000000000001', '--fork-session'])
    expect(rec.msg).toBe('edit it')
  })

  test.skipIf(process.platform === 'win32')('a CLI without the hidden flag: a fresh session with the note', async () => {
    const { agent, folder, record } = setup({ repo: true, noRewind: true })
    const team = fakeTeam()
    await agent.run('c1', runArgs({ resume: 'sess-x', rewind: { at: 'b1c2d3e4-0000-4000-8000-000000000001', note: 'NOTE' } }), { http: team.http, folder: { folder } })
    await until(() => team.order.includes('done'))
    const rec = JSON.parse(fs.readFileSync(record, 'utf8'))
    expect(rec.args).not.toContain('--resume-session-at')
    expect(rec.args).not.toContain('--resume')
    expect(rec.msg).toBe('NOTE\n\nedit it')
  })

  test.skipIf(process.platform === 'win32')('one run per folder: another chat\'s run in the same folder is busy until the first ends', async () => {
    const { agent, folder, checkpoints } = setup({ repo: true })
    const team = fakeTeam()
    expect((await agent.run('c1', runArgs({ message: 'WAIT 1500' }), { http: team.http, folder: { folder } })).ok).toBe(true)
    const other = { turnId: '01900000-0000-7000-8000-0000000000da', chatId: '01900000-0000-7000-8000-0000000000db' }
    const r2 = await agent.run('c2', runArgs({ ...other, eventsPath: `/api/dev-agent/turns/${other.turnId}/events`, askPath: `/api/dev-agent/turns/${other.turnId}/ask` }), { http: team.http, folder: { folder } })
    expect(r2.error).toStartWith('busy')
    // and Undo waits too
    expect(await checkpoints.undo(folder, CHAT, 0, false)).toEqual({ ok: false, code: 'busy' })
    await until(() => team.order.includes('done'))
  })

  test.skipIf(process.platform === 'win32')('a run in a folder inside the linked one (another chat) makes the repository busy: no run or Undo there', async () => {
    const { agent, folder, checkpoints } = setup({ repo: true })
    const sub = path.join(folder, 'src')
    await checkpoints.before('01900000-0000-7000-8000-0000000000ee', '01900000-0000-7000-8000-0000000000ef', sub)
    expect(checkpoints.busyFolder(folder)).toBe(true)
    expect(await checkpoints.undo(folder, CHAT, 0, false)).toEqual({ ok: false, code: 'busy' })
    const team = fakeTeam()
    expect((await agent.run('c1', runArgs(), { http: team.http, folder: { folder } })).error).toStartWith('busy')
    checkpoints.drop('01900000-0000-7000-8000-0000000000ee')
    expect(checkpoints.busyFolder(folder)).toBe(false)
  })

  test('the cut-back: with the flag; else a fresh session with the note', () => {
    const a: { resume: string | null; message: string; rewind: { at: string | null; note: string } } = { resume: 'sess', message: 'go on', rewind: { at: null, note: 'The person undid the earlier changes.' } }
    expect(withRewind(a, true)).toEqual({ a: { ...a, resume: null, message: 'The person undid the earlier changes.\n\ngo on' }, extra: [] })
    const b = { ...a, rewind: { at: 'm-1', note: 'N' } }
    expect(withRewind(b, false).a).toMatchObject({ resume: null, message: 'N\n\ngo on' })
    expect(withRewind(b, true)).toEqual({ a: b, extra: ['--resume-session-at', 'm-1', '--fork-session'] })
    expect(withRewind({ resume: null, message: 'x' }, true)).toEqual({ a: { resume: null, message: 'x' }, extra: [] })
  })
})
