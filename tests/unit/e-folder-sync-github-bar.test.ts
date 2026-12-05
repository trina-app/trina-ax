// GitHub mode on the terminal pane's bar (desktop/src/main/terminal.ts useGitHub, resetGitHub; QA 2026-12-06): a step
// that fails says so in the team server's words (or the app's own when there are none) with Try again, never a bar that
// closes or a button that does nothing; and the owner's or an admin's "Switch back to normal sync" asks first, says a
// refusal plainly, and forgets the GitHub state once the server reset it. The team server is faked (SyncHttp).
import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalHost } from '../../desktop/src/main/terminal'
import type { SyncHttp } from '../../desktop/src/main/sync/engine'
import { GitHubFolders } from '../../desktop/src/main/sync/github'
import { FlagStore } from '../../desktop/src/main/sync/flags'
import { STRINGS } from '../../desktop/src/common/i18n'

const dirs: string[] = []
const hosts: TerminalHost[] = []
const temp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'gh-bar-'))); dirs.push(d); return d }
afterAll(() => {
  for (const h of hosts) h.closeAll()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const PROJECT = { id: '01900000-0000-7000-8000-0000000000aa', name: 'Site' }
const CHAT = '01900000-0000-7000-8000-0000000000bb'

/** a host showing the project's chat with a folder linked to it, and the calls the fake server answers */
function setup(answer: (method: string, path: string) => { status: number; body: unknown }) {
  const userData = temp()
  const helper = join(temp(), 'helper.sh')
  writeFileSync(helper, '#!/bin/sh\nexit 0\n')
  chmodSync(helper, 0o755)
  const t = new TerminalHost({ userData, helper, program: 'test', version: '0', send: () => {}, testShell: '/bin/sh' })
  hosts.push(t)
  const folder = temp()
  ;(t as unknown as { saved: { projects: Record<string, string> } }).saved.projects[`team/${PROJECT.id}`] = folder
  t.setContext('team', CHAT, PROJECT)
  t.setPerson('team', 'A')
  const calls: string[] = []
  const http: SyncHttp = {
    json: async (method, path) => { calls.push(`${method} ${path.split('?')[0]}`); return answer(method, path) },
    download: async () => 404,
    form: async () => ({ status: 404, body: null }),
    put: async () => ({ status: 404, body: null }),
  }
  return { t, http, calls, folder, userData }
}
/** the bar's question once it shows, answered after the settle time */
async function bar(t: TerminalHost) {
  for (let i = 0; i < 80 && !t.state().ask; i++) await sleep(25)
  const ask = t.state().ask
  expect(ask).not.toBeNull()
  return ask!
}
async function click(t: TerminalHost, yes: boolean) {
  const ask = t.state().ask!
  await sleep(1100)
  t.answer(ask.id, yes, ask.command)
  for (let i = 0; i < 80 && t.state().ask?.id === ask.id; i++) await sleep(25)
}
const refused = (status: number, message: string, reason?: string) => ({ status, body: { error: { code: 'x', message, ...(reason ? { params: { reason } } : {}) } } })

describe('a step that fails says so, with Try again', () => {
  test('the repository list fails (GitHub not answering): the server\'s sentence; Try again asks again and goes on to the list', async () => {
    let lists = 0
    const { t, http } = setup((method, path) => {
      if (path.startsWith('/api/sync/mode')) return { status: 200, body: { mode: 'none', mine: false, canChoose: true } }
      if (path.startsWith('/api/sync/github/repos')) return ++lists === 1 ? refused(503, 'The team server is busy for a moment.') : { status: 200, body: { state: 'ok', repos: [{ owner: 'acme', name: 'site', private: true }], more: false, installUrl: null } }
      return { status: 404, body: null }
    })
    const run = t.useGitHub('team', 'A', http)
    const err = await bar(t)
    expect(err).toMatchObject({ kind: 'sync-github', github: 'error', said: 'The team server is busy for a moment.' })
    await click(t, true)
    const pick = await bar(t)
    expect(pick).toMatchObject({ kind: 'sync-github', github: 'pick', repos: ['acme/site'] })
    await click(t, false)
    await run
    expect(lists).toBe(2)
  })

  test('"Use this repository" refused (the sign-in lapsed): the server\'s own sentence; no answer at all: the app\'s own line', async () => {
    let sets = 0
    const { t, http } = setup((method, path) => {
      if (path.startsWith('/api/sync/mode')) return { status: 200, body: { mode: 'none', mine: false, canChoose: true } }
      if (path.startsWith('/api/sync/github/repos')) return { status: 200, body: { state: 'ok', repos: [{ owner: 'acme', name: 'site', private: true }], more: false, installUrl: null } }
      if (method === 'POST' && path === '/api/sync/github') return ++sets === 1 ? refused(409, 'Connect your GitHub account first, then pick the repository.', 'not_connected') : { status: 0, body: null }
      return { status: 404, body: null }
    })
    const run = t.useGitHub('team', 'A', http)
    await bar(t)
    const pick = t.state().ask!
    await sleep(1100)
    t.pickRepo(pick.id, pick.command, 'acme/site')
    const err = await bar(t)
    for (let i = 0; i < 80 && t.state().ask?.github !== 'error'; i++) await sleep(25)
    expect(t.state().ask).toMatchObject({ github: 'error', said: 'Connect your GitHub account first, then pick the repository.' })
    expect(err).toBeTruthy()
    // Try again starts from the list; this time the server does not answer: no `said`, the bar words it itself
    await click(t, true)
    for (let i = 0; i < 80 && t.state().ask?.github !== 'pick'; i++) await sleep(25)
    const again = t.state().ask!
    await sleep(1100)
    t.pickRepo(again.id, again.command, 'acme/site')
    for (let i = 0; i < 80 && t.state().ask?.github !== 'error'; i++) await sleep(25)
    expect(t.state().ask?.github).toBe('error')
    expect(t.state().ask?.said).toBeUndefined()
    await click(t, false)
    await run
    for (const table of Object.values(STRINGS) as Record<string, string>[]) for (const k of ['github.failed', 'github.tryAgain']) expect(table[k]?.length).toBeGreaterThan(0)
  })
})

describe('"Switch back to normal sync"', () => {
  const github = (userData: string) => new GitHubFolders(join(userData, 'folder-sync', 'github'), new FlagStore(join(userData, 'folder-sync', 'flags.json')))

  test('only where the server said canReset; asked first; a refusal is said; the reset forgets the GitHub state', async () => {
    let deletes = 0
    const { t, http, calls, folder, userData } = setup((method, path) => {
      if (method === 'DELETE' && path === `/api/admin/sync/github/${PROJECT.id}`) return ++deletes === 1 ? refused(403, 'Confirm it is you first.', 'mfa_required') : { status: 204, body: null }
      return { status: 404, body: null }
    })
    const key = `team/A/${PROJECT.id}`
    // not an admin (no canReset): nothing is asked or sent
    const store = (t as unknown as { github: GitHubFolders }).github
    store.observe(key, folder, { id: 'set-1', repo: 'acme/site', mine: false, linker: 'Alice' })
    await t.resetGitHub('team', 'A', http)
    expect(t.state().ask).toBeNull()
    expect(calls).toEqual([])
    expect(t.state().github).toMatchObject({ repo: 'acme/site' })
    expect(t.state().github?.canReset).toBeUndefined()
    // an admin: the line offers it; Not now sends nothing
    store.observe(key, folder, { id: 'set-1', repo: 'acme/site', mine: false, linker: 'Alice', canReset: true })
    expect(t.state().github?.canReset).toBe(true)
    let run = t.resetGitHub('team', 'A', http)
    expect(await bar(t)).toMatchObject({ kind: 'sync-github', github: 'reset' })
    await click(t, false)
    await run
    expect(calls).toEqual([])
    // Switch back: refused first (said, Try again), then done; the folder is no GitHub-mode folder here any more
    run = t.resetGitHub('team', 'A', http)
    await bar(t)
    await click(t, true)
    for (let i = 0; i < 80 && t.state().ask?.github !== 'error'; i++) await sleep(25)
    expect(t.state().ask).toMatchObject({ github: 'error', said: 'Confirm it is you first.' })
    await click(t, true)
    await run
    expect(deletes).toBe(2)
    expect(t.state().github).toBeUndefined()
    expect(github(userData).read(key, folder)).toBeNull()
  })

  test('a lapsed sign-in is kept apart from a gone repository on this computer; the server\'s word is today\'s', () => {
    const userData = temp()
    const s = github(userData)
    const d = temp()
    const key = 'team/A/p'
    expect(s.observe(key, d, { id: 'x', repo: null, mine: false, linker: 'Alice', signedOut: true })).toMatchObject({ signedOut: true })
    expect(s.observe(key, d, { id: 'x', repo: null, mine: false, linker: 'Alice' }).signedOut).toBeUndefined()
    expect(s.observe(key, d, { id: 'x', repo: null, mine: false, linker: 'Alice', canReset: true }).canReset).toBe(true)
    expect(s.observe(key, d, { id: 'x', repo: null, mine: false, linker: 'Alice' }).canReset).toBeUndefined()
    for (const table of Object.values(STRINGS) as Record<string, string>[]) {
      for (const k of ['github.signedOut', 'github.signedOutMine', 'github.signedOutOther', 'github.resetLink', 'github.resetAsk', 'github.resetConfirm']) expect(table[k]?.length).toBeGreaterThan(0)
      // no promise of an admin screen that does not exist
      expect(table['github.gone']).not.toMatch(/set up the GitHub connection again/)
    }
  })
})
