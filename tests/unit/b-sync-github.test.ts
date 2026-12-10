// Folder sync, GitHub mode: the routes on a real server (docs/decisions/20261205-folder-sync-github.md;
// server/src/sync/github.ts, server/src/routes/sync-github.ts, Integrations.githubReposOf). Fixture: olga = owner;
// alice and dave edit the team project "Web", bob reads it only, adam is an admin in it; carl is a member outside it; a
// guest of the project.
// GitHub is faked in this process (connections/net.ts `answer`): nothing here reaches github.com. Each sign-in's token
// belongs to one GitHub account, so a list read with the wrong person's token would show the wrong repositories.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { addGuest } from './guest-lib'
import { componentC } from '../../server/src/team-files/component'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { configureSyncGit } from '../../server/src/sync/git'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import type { NetOptions, NetRequest } from '../../server/src/integrations/connections/net'
import { githubAppFile } from '../../server/src/integrations/github/app'
import { tr } from '../../server/src/chat/i18n'
import { personLocale } from '../../server/src/files/media-text'
import { errorMessage } from '@mycel/shared/api'
import { updateTeamSettings } from '../../server/src/admin/settings'

const MCP = 'https://api.githubcopilot.com/mcp/'
const TOKEN = 'https://github.com/login/oauth/access_token'
const CLIENT_ID = 'Iv23liTestClient01'
const SECRET = 'CANARY-gh-client-secret-Q7w2'

/** GitHub's token address and its installation lists, per account */
class FakeGitHub {
  seen: { url: string; auth: string | null }[] = []
  codes = new Map<string, string>()
  tokens = new Map<string, string>()
  nextLogin = ''
  n = 0
  /** account login -> its installations, each with its repositories */
  installs = new Map<string, { id: number; owner: string; repos: { name: string; private?: boolean }[] }[]>()

  code(challenge: string) { const c = `code-${++this.n}`; this.codes.set(c, challenge); return c }
  net(): NetOptions {
    return {
      answer: async (url: string, r: NetRequest) => {
        const auth = r.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? null
        this.seen.push({ url, auth })
        const json = (status: number, j: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(j) })
        if (url === TOKEN && r.method === 'POST') {
          const q = new URLSearchParams(r.body?.toString('utf8') ?? '')
          if (q.get('client_secret') !== SECRET || !this.codes.has(q.get('code') ?? '')) return json(200, { error: 'bad_verification_code' })
          const access = `ghu_CANARY-${this.nextLogin}-${++this.n}`
          this.tokens.set(access, this.nextLogin)
          return json(200, { access_token: access, expires_in: 28800, refresh_token: `ghr_${this.n}`, refresh_token_expires_in: 15897600, scope: '', token_type: 'bearer' })
        }
        if (url === 'https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/') return json(200, { resource: MCP, authorization_servers: ['https://github.com/login/oauth'] })
        if (url === MCP) return json(401, { error: 'unauthorized' })
        const login = auth?.startsWith('Bearer ') ? this.tokens.get(auth.slice(7)) : undefined
        if (url === 'https://api.github.com/user/installations?per_page=100') {
          if (!login) return json(401, { message: 'Bad credentials' })
          const list = this.installs.get(login) ?? []
          return json(200, { total_count: list.length, installations: list.map((i) => ({ id: i.id, account: { login: i.owner, type: 'User' }, repository_selection: 'selected' })) })
        }
        const m = /^https:\/\/api\.github\.com\/user\/installations\/(\d+)\/repositories\?per_page=100&page=(\d+)$/.exec(url)
        if (m) {
          if (!login) return json(401, { message: 'Bad credentials' })
          const inst = (this.installs.get(login) ?? []).find((i) => i.id === Number(m[1]))
          if (!inst) return json(404, { message: 'Not Found' })
          const page = inst.repos.slice((Number(m[2]) - 1) * 100, Number(m[2]) * 100)
          return json(200, { total_count: inst.repos.length, repositories: page.map((r) => ({ name: r.name, private: r.private ?? true, owner: { login: inst.owner } })) })
        }
        return { status: 404, body: 'not here' }
      },
    }
  }
}

let h: Harness, gh: FakeGitHub
let olga: Client, alice: Client, bob: Client, carl: Client, dave: Client, adam: Client
let ids: Record<'alice' | 'bob' | 'carl' | 'dave' | 'adam', string>
let projectId: string, other: string
let aliceChat: string, bobChat: string, daveChat: string, adamChat: string, otherChat: string

const mode = (c: Client, chatId: string) => c.try('GET', `/api/sync/mode?chatId=${chatId}`)
const repos = (c: Client, chatId: string) => c.try('GET', `/api/sync/github/repos?chatId=${chatId}`)
const setRepo = (c: Client, chatId: string, owner: string, repo: string, replaceTrina?: boolean) => c.try('POST', '/api/sync/github', { chatId, owner, repo, ...(replaceTrina !== undefined ? { replaceTrina } : {}) })
const reset = (c: Client, projectId: string) => c.try('DELETE', `/api/admin/sync/github/${projectId}`)

/** a team project of alice's that bob reads only (and adam edits) */
async function readerProject(name: string) {
  const p = (await alice.call('POST', '/api/projects', { name, scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ids.bob }, { subjectType: 'user', subjectId: ids.adam }] })).id as string
  const folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(p) as { folder_path: string }).folder_path
  const row = ensureFolderRow(h.ctx.db, folder)
  const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
    .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === ids.bob ? 'read' as const : r.access as 'read' | 'write' }))
  writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
  return { id: p, folder, a: (await alice.call('POST', '/api/chats', { projectId: p })).id as string, b: (await bob.call('POST', '/api/chats', { projectId: p })).id as string }
}
const github = { kind: 'mcp', name: 'GitHub', url: MCP, auth: 'oauth' }

/** a personal GitHub connection of `who`, signed in as the GitHub account `login` */
async function connect(who: Client, login: string, scope: 'personal' | 'team' = 'personal') {
  const c = scope === 'team'
    ? await who.call('POST', '/api/admin/integrations', { ...github, access: { everyone: true, groups: [], users: [] } })
    : await who.call('POST', '/api/integrations', github)
  const f = await who.call('POST', `/api/integrations/${c.id}/authorize`, {})
  const u = new URL(f.authorizationUrl)
  gh.nextLogin = login
  const code = gh.code(u.searchParams.get('code_challenge')!)
  const res = await who.raw('GET', '/api/integrations/oauth/callback?' + new URLSearchParams({ state: u.searchParams.get('state')!, code, iss: 'https://github.com/login/oauth' }))
  expect(res.status).toBe(200)
  return c.id as string
}

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('b-sync-github')
  gh = new FakeGitHub()
  integrationsOf(h.ctx, { net: gh.net() })
  const file = githubAppFile(h.ctx)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, JSON.stringify({ clientId: CLIENT_ID, clientSecret: SECRET, slug: 'trina-test' }), { mode: 0o600 })
  olga = await withOwner(h)
  const a = await addMember(h, olga, { username: 'alice' })
  const b = await addMember(h, olga, { username: 'bob' })
  const c = await addMember(h, olga, { username: 'carl' })
  const d = await addMember(h, olga, { username: 'dave' })
  const ad = await addMember(h, olga, { username: 'adam', role: 'admin' })
  alice = a.client; bob = b.client; carl = c.client; dave = d.client; adam = ad.client
  ids = { alice: a.id, bob: b.id, carl: c.id, dave: d.id, adam: ad.id }
  const p = await alice.call('POST', '/api/projects', { name: 'Web', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ids.bob }, { subjectType: 'user', subjectId: ids.dave }, { subjectType: 'user', subjectId: ids.adam }] })
  projectId = p.id
  const folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  const row = ensureFolderRow(h.ctx.db, folder)
  const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
    .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === ids.bob ? 'read' as const : r.access as 'read' | 'write' }))
  writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
  aliceChat = (await alice.call('POST', '/api/chats', { projectId })).id
  bobChat = (await bob.call('POST', '/api/chats', { projectId })).id
  daveChat = (await dave.call('POST', '/api/chats', { projectId })).id
  adamChat = (await adam.call('POST', '/api/chats', { projectId })).id
  // carl's own project (alice is not in it)
  other = (await carl.call('POST', '/api/projects', { name: 'Carl', scope: 'team', instructions: '', participants: [] })).id
  otherChat = (await carl.call('POST', '/api/chats', { projectId: other })).id
  gh.installs.set('alice-gh', [{ id: 11, owner: 'alice-gh', repos: [{ name: 'site' }, { name: 'bad name' }, { name: '..' }] }, { id: 12, owner: 'acme', repos: [{ name: 'web.app', private: false }] }])
  gh.installs.set('bob-gh', [{ id: 21, owner: 'bob-gh', repos: [{ name: 'bobs-repo' }] }])
  gh.installs.set('olga-gh', [{ id: 31, owner: 'olga-gh', repos: [{ name: 'team-repo' }] }])
}, 60_000)
afterAll(() => h.close())

describe('who may ask and set', () => {
  test('mode: none at first; an editor may choose, a reader may not; someone who cannot see the chat learns nothing', async () => {
    expect((await mode(alice, aliceChat)).body).toEqual({ mode: 'none', mine: false, canChoose: true })
    expect((await mode(bob, bobChat)).body).toEqual({ mode: 'none', mine: false, canChoose: false })
    // IDOR: another person's chat, a chat of a project the person is not in
    expect((await mode(carl, aliceChat)).status).toBe(404)
    expect((await mode(alice, otherChat)).status).toBe(404)
    expect((await repos(carl, aliceChat)).status).toBe(404)
    expect((await setRepo(carl, aliceChat, 'carl', 'x')).status).toBe(404)
    // a chat with no project
    const solo = (await alice.call('POST', '/api/chats', {})).id
    expect((await mode(alice, solo)).body.error.params.reason).toBe('no_project')
  })

  test('a guest and a reader are refused; bad names are refused before anything is read', async () => {
    const g = await addGuest(h, olga, { username: 'gina', place: { kind: 'project', id: projectId } })
    expect((await mode(g.client, aliceChat)).status).toBeGreaterThanOrEqual(403)
    expect((await repos(bob, bobChat)).body.error.params.reason).toBe('read_only')
    expect((await setRepo(bob, bobChat, 'bob-gh', 'bobs-repo')).body.error.params.reason).toBe('read_only')
    const before = gh.seen.length
    for (const [o, r] of [['..', 'x'], ['a', '.'], ['a b', 'x'], ['a', 'x;rm -rf /'], ['a', "x'y"], ['a/b', 'c'], ['a', 'x'.repeat(101)], ['', 'x'], ['a', '$(id)']]) {
      expect((await setRepo(alice, aliceChat, o!, r!)).status).toBe(400)
    }
    expect(gh.seen.length).toBe(before)
  })
})

describe('the repository list uses only the requester\'s own personal connection', () => {
  test('no personal connection: not_connected, even when a team GitHub connection everyone may use exists and a teammate has one', async () => {
    await connect(olga, 'olga-gh', 'team')
    await connect(bob, 'bob-gh')
    const before = gh.seen.length
    expect((await repos(alice, aliceChat)).body).toEqual({ state: 'not_connected' })
    // no GitHub call was made with anyone's token for alice
    expect(gh.seen.slice(before).some((s) => s.url.startsWith('https://api.github.com/'))).toBe(false)
    expect((await setRepo(alice, aliceChat, 'olga-gh', 'team-repo')).body.error.params.reason).toBe('not_connected')
    expect((await setRepo(alice, aliceChat, 'bob-gh', 'bobs-repo')).body.error.params.reason).toBe('not_connected')
  })

  test('with her own: only her account\'s repositories, names GitHub would never give left out; never a teammate\'s', async () => {
    await connect(alice, 'alice-gh')
    const r = await repos(alice, aliceChat)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ state: 'ok', repos: [{ owner: 'acme', name: 'web.app', private: false }, { owner: 'alice-gh', name: 'site', private: true }], more: false, installUrl: 'https://github.com/apps/trina-test/installations/new' })
    // every GitHub call for it carried alice's token, none bob's or the team's
    const calls = gh.seen.filter((s) => s.url.startsWith('https://api.github.com/'))
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((s) => gh.tokens.get(s.auth!.slice(7)) === 'alice-gh')).toBe(true)
    // a repository only bob's or the team's account reaches is not one alice can set
    expect((await setRepo(alice, aliceChat, 'bob-gh', 'bobs-repo')).body.error.params.reason).toBe('not_reachable')
    expect((await setRepo(alice, aliceChat, 'olga-gh', 'team-repo')).body.error.params.reason).toBe('not_reachable')
    expect((await setRepo(alice, aliceChat, 'alice-gh', 'nope')).body.error.params.reason).toBe('not_reachable')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM sync_github').get()).toEqual({ n: 0 })
  })
})

describe('setting the mode', () => {
  test('the first editor sets it; everyone follows; "mine" only for the linker; the same repository again is no change; another is refused', async () => {
    const r = await setRepo(alice, aliceChat, 'ALICE-GH', 'Site')
    expect(r.status).toBe(200)
    // GitHub's own spelling is kept
    expect(r.body).toMatchObject({ mode: 'github', repo: { owner: 'alice-gh', name: 'site' }, linker: 'ALICE', mine: true, canChoose: false })
    const setAt = r.body.setAt as string
    expect(typeof setAt).toBe('string')
    // L12: only the linker and admins get the repository's name; others get whom to ask
    expect((await mode(bob, bobChat)).body).toEqual({ mode: 'github', linker: 'ALICE', setAt, mine: false, canChoose: false })
    expect((await mode(dave, daveChat)).body).toEqual({ mode: 'github', linker: 'ALICE', setAt, mine: false, canChoose: false })
    expect((await mode(adam, adamChat)).body).toEqual({ mode: 'github', repo: { owner: 'alice-gh', name: 'site' }, linker: 'ALICE', setAt, mine: false, canChoose: false, canReset: true })
    expect((await setRepo(alice, aliceChat, 'alice-gh', 'site')).status).toBe(200)
    expect((await setRepo(alice, aliceChat, 'acme', 'web.app')).body.error.params.reason).toBe('other_repo')
    const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'sync.github'").all() as { detail: string }[]
    expect(audit).toHaveLength(1)
    // no token in the table, the audit or anywhere the sync keeps
    expect(JSON.stringify(h.ctx.db.query('SELECT * FROM sync_github').all()) + JSON.stringify(audit)).not.toContain('CANARY')
  })

  test('Trina\'s sync never keeps a GitHub-mode project folder; Version history lists none of it', async () => {
    const l = await alice.try('POST', '/api/sync/link', { chatId: aliceChat })
    expect(l.status).toBe(400)
    expect(l.body.error.params.reason).toBe('github_mode')
    expect((await bob.try('POST', '/api/sync/link', { chatId: bobChat })).body.error.params.reason).toBe('github_mode')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM sync_roots WHERE project_id = ?').get(projectId)).toEqual({ n: 0 })
    // no Version history: the folder is listed only as GitHub mode (Files shows its quiet line); the repository is
    // named for the person who set it, not for someone else
    const mine = (await alice.call('GET', '/api/sync/folders')).folders
    expect(mine.filter((f: { mode: string }) => f.mode !== 'github')).toEqual([])
    expect(mine).toMatchObject([{ mode: 'github', syncId: projectId, canRestore: false, github: { repo: 'alice-gh/site' } }])
    const bobs = (await bob.call('GET', '/api/sync/folders')).folders
    expect(bobs).toMatchObject([{ mode: 'github', github: { repo: null } }])
  })

  test('a project Trina\'s sync keeps already cannot switch to GitHub; its first link is an editor\'s, never a reader\'s', async () => {
    const p2 = (await alice.call('POST', '/api/projects', { name: 'Promo', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ids.bob }] })).id
    const folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(p2) as { folder_path: string }).folder_path
    const row = ensureFolderRow(h.ctx.db, folder)
    const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
      .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === ids.bob ? 'read' as const : r.access as 'read' | 'write' }))
    writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
    const a2 = (await alice.call('POST', '/api/chats', { projectId: p2 })).id
    const b2 = (await bob.call('POST', '/api/chats', { projectId: p2 })).id
    // the reader cannot decide for the project
    expect((await bob.try('POST', '/api/sync/link', { chatId: b2 })).body.error.params.reason).toBe('read_only')
    expect((await alice.try('POST', '/api/sync/link', { chatId: a2 })).status).toBe(200)
    // Trina's sync keeps it; the editor may still switch (the pane's quiet line), the reader may not
    expect((await mode(alice, a2)).body).toEqual({ mode: 'trina', mine: false, canChoose: true })
    expect((await mode(bob, b2)).body).toEqual({ mode: 'trina', mine: false, canChoose: false })
    expect((await setRepo(alice, a2, 'alice-gh', 'site')).body.error.params.reason).toBe('mode_set')
    // once linked, the reader's computer links too (PR 1a: the project folder is always allowed)
    expect((await bob.try('POST', '/api/sync/link', { chatId: b2 })).status).toBe(200)
  })

  test('a reader cannot make the first link through a subfolder they may write', async () => {
    const p = await readerProject('Drafts')
    componentC(h.ctx).files.save(ids.alice, `${p.folder}/drafts/a.txt`, 'a\n', null)
    const sub = ensureFolderRow(h.ctx.db, `${p.folder}/drafts`)
    writeFolderAccess(h.ctx.db, sub.id, { rules: [{ subjectType: 'user', subjectId: ids.bob, access: 'write' }, { subjectType: 'user', subjectId: ids.alice, access: 'write' }] as never }, null)
    const r = await bob.try('POST', '/api/sync/link', { chatId: p.b, subfolder: 'drafts' })
    expect(r.body.error.params.reason).toBe('read_only')
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM sync_roots WHERE project_id = ?').get(p.id)).toEqual({ n: 0 })
  })
})

describe('each refusal says its own plain sentence (QA 2026-12-06)', () => {
  test('not_connected, mode_set and other_repo: their own words in the person\'s language, never "changed meanwhile"', async () => {
    const p = await readerProject('Said')
    const said = (who: string, key: Parameters<typeof tr>[0]) => tr(key, personLocale(h.ctx.db, who))
    const generic = errorMessage('conflict', personLocale(h.ctx.db, ids.alice) as never)
    // adam (an editor here) has no GitHub connection of his own
    const adamHere = (await adam.call('POST', '/api/chats', { projectId: p.id })).id as string
    const nc = await setRepo(adam, adamHere, 'alice-gh', 'site')
    expect(nc.body.error.params.reason).toBe('not_connected')
    expect(nc.body.error.message).toBe(said(ids.adam, 'syncGitHubNotConnected'))
    // Trina's sync keeps the folder: confirm first
    expect((await alice.try('POST', '/api/sync/link', { chatId: p.a })).status).toBe(200)
    const ms = await setRepo(alice, p.a, 'alice-gh', 'site')
    expect(ms.body.error.params.reason).toBe('mode_set')
    expect(ms.body.error.message).toBe(said(ids.alice, 'syncGitHubModeSet'))
    // another repository set already
    expect((await setRepo(alice, p.a, 'alice-gh', 'site', true)).status).toBe(200)
    const or = await setRepo(alice, p.a, 'acme', 'web.app')
    expect(or.body.error.params.reason).toBe('other_repo')
    expect(or.body.error.message).toBe(said(ids.alice, 'syncGitHubOtherRepo'))
    for (const r of [nc, ms, or]) expect(r.body.error.message).not.toBe(generic)
  })
})

describe('a lapsed sign-in is not a gone repository; the way back is offered to admins (QA 2026-12-06)', () => {
  test('signedOut when the linker\'s GitHub sign-in lapsed, gone only when the repository left the list; canReset only for the owner and admins', async () => {
    const p = await readerProject('Reach')
    expect((await setRepo(alice, p.a, 'alice-gh', 'site')).status).toBe(200)
    const adamHere = (await adam.call('POST', '/api/chats', { projectId: p.id })).id as string
    const ig = integrationsOf(h.ctx)
    const real = ig.githubReposOf.bind(ig)
    try {
      // the linker's connection needs a new sign-in: the repository may be fine
      ig.githubReposOf = async () => 'not_connected'
      const so = (await mode(bob, p.b)).body
      expect(so.signedOut).toBe(true)
      expect(so.gone).toBeUndefined()
      // GitHub listed her repositories without it: really gone
      ig.githubReposOf = async () => ({ repos: [{ owner: 'alice-gh', name: 'other', private: true }], more: false, installUrl: null })
      const g = (await mode(bob, p.b)).body
      expect(g.gone).toBe(true)
      expect(g.signedOut).toBeUndefined()
      // a list cut short cannot tell: neither
      ig.githubReposOf = async () => ({ repos: [], more: true, installUrl: null })
      const cut = (await mode(bob, p.b)).body
      expect(cut.gone).toBeUndefined()
      expect(cut.signedOut).toBeUndefined()
      // "not connected" for a linker whose account is deactivated, or while the team has personal connections off: no
      // sign-in of theirs would help and the repository may be fine, so neither line
      ig.githubReposOf = async () => 'not_connected'
      h.ctx.db.query("UPDATE users SET status = 'disabled' WHERE id = ?").run(ids.alice)
      const off = (await mode(bob, p.b)).body
      expect(off.signedOut).toBeUndefined()
      expect(off.gone).toBeUndefined()
      h.ctx.db.query("UPDATE users SET status = 'active' WHERE id = ?").run(ids.alice)
      updateTeamSettings(h.ctx.db, { personalIntegrations: false })
      const teamOff = (await mode(bob, p.b)).body
      expect(teamOff.signedOut).toBeUndefined()
      expect(teamOff.gone).toBeUndefined()
      updateTeamSettings(h.ctx.db, { personalIntegrations: true })
      expect((await mode(bob, p.b)).body.signedOut).toBe(true)
    } finally { ig.githubReposOf = real }
    // the pane's "Switch back to normal sync": admins and the owner only, never the linker or a reader
    expect((await mode(adam, adamHere)).body.canReset).toBe(true)
    expect((await mode(alice, p.a)).body.canReset).toBeUndefined()
    expect((await mode(bob, p.b)).body.canReset).toBeUndefined()
  })
})

describe('switching and the admin reset', () => {
  test('an editor switches a project Trina\'s sync keeps only after seeing that it stops for everyone; its history stays, dormant', async () => {
    const p = await readerProject('Switch')
    expect((await alice.try('POST', '/api/sync/link', { chatId: p.a })).status).toBe(200)
    expect((await alice.call('GET', '/api/sync/folders')).folders.some((f: { projectId?: string; folder?: string }) => JSON.stringify(f).includes('Switch'))).toBe(true)
    // without the confirmation: refused; the reader: refused either way
    expect((await setRepo(alice, p.a, 'alice-gh', 'site')).body.error.params.reason).toBe('mode_set')
    expect((await setRepo(alice, p.a, 'alice-gh', 'site', false)).body.error.params.reason).toBe('mode_set')
    expect((await setRepo(bob, p.b, 'bob-gh', 'bobs-repo', true)).body.error.params.reason).toBe('read_only')
    const r = await setRepo(alice, p.a, 'alice-gh', 'site', true)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ mode: 'github', mine: true })
    // Trina's sync stops for everyone: no link, no Version history; its rows are kept for a reset
    expect((await bob.try('POST', '/api/sync/link', { chatId: p.b })).body.error.params.reason).toBe('github_mode')
    expect((await alice.call('GET', '/api/sync/folders')).folders.some((f: { mode: string; folder: string }) => f.mode !== 'github' && f.folder.includes('Switch'))).toBe(false)
    expect((h.ctx.db.query('SELECT COUNT(*) AS n FROM sync_roots WHERE project_id = ?').get(p.id) as { n: number }).n).toBe(1)
    const a = h.ctx.db.query("SELECT actor_id, detail FROM audit_log WHERE action = 'sync.github' AND target = ?").get(p.id) as { actor_id: string; detail: string }
    expect(a.actor_id).toBe(ids.alice)
    expect(JSON.parse(a.detail)).toMatchObject({ owner: 'alice-gh', repo: 'site', replacedTrina: true })
  })

  test('only an admin resets a project\'s GitHub choice; it is audited; Trina\'s sync comes back as it was', async () => {
    const p = await readerProject('Reset')
    expect((await alice.try('POST', '/api/sync/link', { chatId: p.a })).status).toBe(200)
    expect((await setRepo(alice, p.a, 'alice-gh', 'site', true)).status).toBe(200)
    // not the editor who set it, not a reader, not a member outside: admins only
    for (const c of [alice, bob, carl]) expect((await reset(c, p.id)).status).toBe(403)
    expect((await reset(adam, '00000000-0000-7000-8000-000000000000')).status).toBe(404)
    expect((await reset(adam, p.id)).status).toBe(204)
    expect((await reset(adam, p.id)).status).toBe(404)
    const a = h.ctx.db.query("SELECT actor_id, detail FROM audit_log WHERE action = 'sync.github.reset' AND target = ?").get(p.id) as { actor_id: string; detail: string }
    expect(a.actor_id).toBe(ids.adam)
    expect(JSON.parse(a.detail)).toEqual({ owner: 'alice-gh', repo: 'site', linkedBy: ids.alice })
    expect((await mode(alice, p.a)).body).toEqual({ mode: 'trina', mine: false, canChoose: true })
    expect((await bob.try('POST', '/api/sync/link', { chatId: p.b })).status).toBe(200)
    expect((await alice.call('GET', '/api/sync/folders')).folders.some((f: unknown) => JSON.stringify(f).includes('Reset'))).toBe(true)
    // the owner resets too; a project nobody linked goes back to no choice
    const q = await readerProject('Fresh')
    expect((await setRepo(alice, q.a, 'alice-gh', 'site')).status).toBe(200)
    expect((await reset(olga, q.id)).status).toBe(204)
    expect((await mode(alice, q.a)).body).toEqual({ mode: 'none', mine: false, canChoose: true })
  })
})
