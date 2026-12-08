// GitHub mode on the run card and the folder panel's GitHub line (desktop/src/main/terminal.ts useGitHub, resetGitHub;
// QA 2026-12-06): a step that fails says so in the team server's words (or the app's own when there are none) with Try
// again, never a card that closes or a button that does nothing; and the owner's or an admin's "Switch back to normal
// sync" asks first, says a refusal plainly, and forgets the GitHub state once the server reset it. The first link's
// question (send the folder, both sides hold files) waits in the folder panel; a large delete stays on the card. The
// team server is faked (SyncHttp).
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
  // the GitHub line is in the folder panel (open while the person looks at it)
  t.openPanel('chat')
  const calls: string[] = []
  const http: SyncHttp = {
    json: async (method, path) => { calls.push(`${method} ${path.split('?')[0]}`); return answer(method, path) },
    download: async () => 404,
    form: async () => ({ status: 404, body: null }),
    put: async () => ({ status: 404, body: null }),
  }
  return { t, http, calls, folder, userData }
}
/** the card's question once it shows (the window placed it: markShown) */
async function bar(t: TerminalHost) {
  for (let i = 0; i < 80 && !t.state().ask; i++) await sleep(25)
  const ask = t.state().ask
  expect(ask).not.toBeNull()
  t.markShown(ask!.id)
  return ask!
}
/** the card shows the head question; a press counts only after the settle time */
async function shown(t: TerminalHost) {
  const ask = t.state().ask!
  t.markShown(ask.id)
  await sleep(1100)
  return ask
}
async function click(t: TerminalHost, yes: boolean) {
  const ask = await shown(t)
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
    const pick = await shown(t)
    t.pickRepo(pick.id, pick.command, 'acme/site')
    const err = await bar(t)
    for (let i = 0; i < 80 && t.state().ask?.github !== 'error'; i++) await sleep(25)
    expect(t.state().ask).toMatchObject({ github: 'error', said: 'Connect your GitHub account first, then pick the repository.' })
    expect(err).toBeTruthy()
    // Try again starts from the list; this time the server does not answer: no `said`, the card words it itself
    await click(t, true)
    for (let i = 0; i < 80 && t.state().ask?.github !== 'pick'; i++) await sleep(25)
    const again = await shown(t)
    t.pickRepo(again.id, again.command, 'acme/site')
    for (let i = 0; i < 80 && t.state().ask?.github !== 'error'; i++) await sleep(25)
    expect(t.state().ask?.github).toBe('error')
    expect(t.state().ask?.said).toBeUndefined()
    await click(t, false)
    await run
    for (const table of Object.values(STRINGS) as Record<string, string>[]) for (const k of ['github.failed', 'github.tryAgain']) expect(table[k]?.length).toBeGreaterThan(0)
  })
})

describe('the first link\'s question waits in the folder panel, never on the card', () => {
  type Asker = (a: { kind: string; count?: number; bytes?: number; folder: string; name?: string }) => Promise<string>
  const askerOf = (t: TerminalHost, folder: string) => (t as unknown as { syncAsker(c: { callId: string }, k: string, me: string, f: string): Asker }).syncAsker({ callId: 'c1' }, `team/A/${CHAT}`, 'A', folder)
  // review of #1269: the panel stays open (docked) across chats; another chat's Unlink and Stop are where the last
  // chat's were, so a press right after the switch is not taken
  test('another chat shown under the open panel: its moment starts again, an Unlink or Stop right after is not taken', async () => {
    const { t } = setup(() => ({ status: 404, body: null }))
    t.markPanelShown()
    await Bun.sleep(1100)
    expect(t.panelSettled()).toBe(true)
    const moments: unknown[] = []
    ;(t as unknown as { o: { send: (c: string, p: unknown) => void } }).o.send = (c, p) => { if (c === 'term:moment') moments.push(p) }
    t.setContext('team', '01900000-0000-7000-8000-0000000000cc', { id: '01900000-0000-7000-8000-0000000000dd', name: 'Other' })
    expect(moments).toEqual(['panel'])
    expect(t.panelSettled()).toBe(false)
    expect(t.unlinkFromPanel()).toBe(false)
    expect(await t.stopFromPanel('t1', { team: 'team', me: 'A' })).toBeNull()
    // the same chat again with its project (no change): no new moment
    await Bun.sleep(1100)
    t.setContext('team', '01900000-0000-7000-8000-0000000000cc', { id: '01900000-0000-7000-8000-0000000000dd', name: 'Other' })
    expect(t.panelSettled()).toBe(true)
  })
  test('the sync waits (no answer), the panel holds the question with a dot on the chip; only the panel\'s answer goes to the next sync', async () => {
    const { t, http, folder } = setup(() => ({ status: 404, body: null }))
    const ask = askerOf(t, folder)
    expect(await ask({ kind: 'sync-first', count: 3, bytes: 10, folder: 'Site' })).toBe('none')
    expect(t.state().ask).toBeNull()
    expect(t.state().panel?.linkAsk).toMatchObject({ kind: 'sync-first', count: 3, git: false })
    expect(t.chip().dot).toBe(true)
    // the sync the panel's answer starts gets that answer, once; the question is gone after it
    const seen: string[] = []
    let kind = 'sync-first'
    ;(t as unknown as { syncRun: unknown }).syncRun = async (_s: unknown, o: { ask: Asker }) => { seen.push(await o.ask({ kind, count: 3, folder: 'Site', name: 'Site' })); return {} }
    // the panel's first moment (review M1): before the app window placed it, and within a second after, no answer is
    // taken, nor an Unlink or a Stop (a page could open the panel under the pointer)
    await t.answerLink('team', 'A', 'yes', http)
    expect(seen).toEqual([])
    expect(t.unlinkFromPanel()).toBe(false)
    expect(await t.stopFromPanel('t1', { team: 'team', me: 'A' })).toBeNull()
    t.markPanelShown()
    await t.answerLink('team', 'A', 'yes', http)
    expect(seen).toEqual([])
    expect(t.unlinkFromPanel()).toBe(false)
    // moved again (a resize): the moment starts again
    await Bun.sleep(600)
    t.markPanelShown()
    await Bun.sleep(600)
    await t.answerLink('team', 'A', 'yes', http)
    expect(seen).toEqual([])
    await Bun.sleep(500)
    expect(t.panelSettled()).toBe(true)
    // another team, or an answer the question does not have ("team" is only for both sides holding files): nothing
    await t.answerLink('other', 'A', 'yes', http)
    await t.answerLink('team', 'A', 'team', http)
    expect(seen).toEqual([])
    await t.answerLink('team', 'A', 'yes', http)
    expect(seen).toEqual(['yes'])
    expect(t.state().panel?.linkAsk).toBeUndefined()
    // a later sync asks again (the answer was for that one sync)
    expect(await ask({ kind: 'sync-first', count: 3, folder: 'Site' })).toBe('none')
    // Not now: the question goes, nothing syncs
    await t.answerLink('team', 'A', 'no', http)
    expect(seen).toEqual(['yes'])
    expect(t.state().panel?.linkAsk).toBeUndefined()
    // both sides hold files: "Use the team's files" is an answer there
    kind = 'sync-both'
    await ask({ kind, folder: 'Site', name: 'Site' })
    await t.answerLink('team', 'A', 'team', http)
    expect(seen.at(-1)).toBe('team')
  })
  test('a large delete is still asked on the card, with its risk', async () => {
    const { t, folder } = setup(() => ({ status: 404, body: null }))
    const said = askerOf(t, folder)({ kind: 'sync-deletes', count: 60, folder: 'Site' })
    const q = await bar(t)
    expect(q).toMatchObject({ kind: 'sync-deletes', risk: 'deletes', sync: { count: 60 } })
    await click(t, false)
    expect(await said).toBe('no')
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
    expect(t.state().panel?.github).toMatchObject({ repo: 'acme/site' })
    expect(t.state().panel?.github?.canReset).toBeUndefined()
    // an admin: the line offers it; Not now sends nothing
    store.observe(key, folder, { id: 'set-1', repo: 'acme/site', mine: false, linker: 'Alice', canReset: true })
    expect(t.state().panel?.github?.canReset).toBe(true)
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
    expect(t.state().panel?.github).toBeUndefined()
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
