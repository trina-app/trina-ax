// Folder sync PR 5: the synced folder of a chat with no project (docs/decisions/20261205-folder-sync-solo.md;
// server/src/sync/chat-folder.ts, server/src/sync/service.ts linkChat and moveChatFolder). Fixture: olga = owner; alice,
// bob and carl are members; a project "Guests" only to invite a guest into.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { addGuest } from './guest-lib'
import { rawZip } from '../lib/sync-zip'
import { componentC } from '../../server/src/team-files/component'
import { getFolderByPath } from '../../server/src/admin/folders'
import { saveFolderAccess } from '../../server/src/admin/folder-save'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncHooks, syncOf } from '../../server/src/sync/service'
import { chatFolderRules, chatRootOf, managingChat, titleSegment } from '../../server/src/sync/chat-folder'
import { sweepSyncOrphans } from '../../server/src/sync/cleanup'
import { tablesOf } from '../../server/src/sync/tables'
import { loadPrincipal, RuleSet } from '../../server/src/policy/access'
import { folderAccessProblems } from '../../server/src/policy/invariants'
import { readSendZip } from '../../server/src/sync/zip'

let h: Harness
let owner: Client, alice: Client, bob: Client, carl: Client
let ids: Record<'alice' | 'bob' | 'carl', string>
let guestProject: string

const files = () => componentC(h.ctx).files
const link = (c: Client, chatId: string, subfolder?: string) => c.try('POST', '/api/sync/link', { chatId, ...(subfolder !== undefined ? { subfolder } : {}) })
const zipOf = (f: Record<string, string>) => rawZip(Object.entries(f).map(([name, d]) => ({ name, data: Buffer.from(d), mode: 0o100644 })))
async function send(c: Client, syncId: string, meta: Record<string, unknown>, zip: Buffer) {
  const form = new FormData()
  form.set('meta', JSON.stringify(meta))
  form.set('file', new File([new Uint8Array(zip)], 'send.zip'))
  const res = await h.fetch(`/api/sync/${syncId}/send`, { method: 'POST', body: form, headers: { cookie: c.cookie!, 'x-mycel-csrf': '1' } })
  return { status: res.status, body: await res.json() as any }
}
async function changes(c: Client, syncId: string, chatId: string): Promise<any> {
  const res = await c.raw('GET', `/api/sync/${syncId}/changes?chatId=${chatId}`)
  if (res.status !== 200) return { status: res.status, body: await res.json() as any }
  const entries = readSendZip(Buffer.from(await res.arrayBuffer()), { total: 1 << 30, entry: 1 << 30, entries: 100_000 })
  return { status: 200, list: JSON.parse(entries.find((e) => e.path === 'changes.json')!.bytes.toString()), bytes: Object.fromEntries(entries.filter((e) => e.path.startsWith('files/')).map((e) => [e.path.slice(6), e.bytes.toString()])) }
}
type Sub = { subjectType: 'user' | 'group'; subjectId: string }
async function share(c: Client, chatId: string, subjects: Sub[]) {
  let r = await c.call('PUT', `/api/chats/${chatId}/audience`, { subjects })
  if (r.status === 'confirm') r = await c.call('PUT', `/api/chats/${chatId}/audience`, { subjects, confirmKey: r.confirmKey })
  if (r.status !== 'saved') throw new Error(`not saved: ${JSON.stringify(r)}`)
  return r
}
const user = (id: string): Sub => ({ subjectType: 'user', subjectId: id })
const access = (userId: string, rel: string) => RuleSet.fromDb(h.ctx.db).access(loadPrincipal(h.ctx.db, userId)!, rel.split('/'))
const folderOf = (chatId: string) => (h.ctx.db.query('SELECT f.path FROM sync_chat_roots s JOIN folders f ON f.id = s.folder_id WHERE s.chat_id = ?').get(chatId) as { path: string } | null)?.path ?? null
const commits = async (syncId: string) => (await syncOf(h.ctx).repo(syncId).run(['rev-list', '--count', 'refs/heads/main'])).stdout.toString().trim()
async function soloChat(c: Client, title: string): Promise<string> {
  return (await c.call('POST', '/api/chats', { title })).id
}

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('b-sync-chat')
  owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const c = await addMember(h, owner, { username: 'carl' })
  alice = a.client; bob = b.client; carl = c.client
  ids = { alice: a.id, bob: b.id, carl: c.id }
  guestProject = (await alice.call('POST', '/api/projects', { name: 'Guests', scope: 'team', instructions: '', participants: [] })).id
}, 60_000)
afterAll(() => h.close())
afterEach(() => { configureSyncGit(undefined); for (const k of Object.keys(syncHooks)) delete (syncHooks as Record<string, unknown>)[k] })

describe('the folder name', () => {
  test('a chat title becomes one checked folder name', () => {
    expect(titleSegment('Promo video', 'x')).toBe('Promo video')
    expect(titleSegment('a/b\\c:d', 'x')).toBe('a b c d')
    expect(titleSegment('  ..hidden. ', 'x')).toBe('hidden')
    expect(titleSegment('line\none‮two', 'x')).toBe('line one two')
    expect(titleSegment('CON', 'fallback')).toBe('fallback')
    expect(titleSegment('...', 'fallback')).toBe('fallback')
    expect(titleSegment('', 'fallback')).toBe('fallback')
    expect(Array.from(titleSegment('가'.repeat(200), 'x')).length).toBe(80)
  })
})

describe('a solo chat', () => {
  let chatId: string, syncId: string
  test('links a folder in its creator\'s own files; nobody else can link or open it', async () => {
    chatId = await soloChat(carl, 'Promo: draft/1')
    const r = await link(carl, chatId)
    expect(r.status).toBe(200)
    syncId = r.body.syncId
    expect(r.body.folder).toBe(`users/${ids.carl}/Synced/Promo draft 1`)
    expect(r.body.canSend).toBe(true)
    expect(tablesOf(h.ctx.db, syncId).kind).toBe('chat')
    // the same root again
    expect((await link(carl, chatId)).body.syncId).toBe(syncId)
    // a subfolder is not offered for a chat's folder
    expect((await link(carl, chatId, 'sub')).body.error.params.reason).toBe('bad_subfolder')
    // someone else cannot see the chat: the same 404 as any chat they cannot see
    expect((await link(alice, chatId)).status).toBe(404)
    expect(access(ids.alice, r.body.folder)).toBe('none')
    expect(access(ids.carl, r.body.folder)).toBe('write')
    // nothing manages a folder in someone's own files
    expect(managingChat(h.ctx.db, chatRootOf(h.ctx.db, chatId)!.folder_id)).toBeNull()
  })

  test('send and receive as for a project folder', async () => {
    const s = await send(carl, syncId, { chatId, base: null }, zipOf({ 'index.html': '<h1>v1</h1>\n' }))
    expect(s.status).toBe(200)
    expect(fs.readFileSync(path.join(files().root, `users/${ids.carl}/Synced/Promo draft 1/index.html`), 'utf8')).toBe('<h1>v1</h1>\n')
    const c = await changes(carl, syncId, chatId)
    expect(c.list.head).toBe(s.body.head)
    // a chat with a folder asks the desktop app for a sync at turn start (folder-sync-turn.ts)
    expect(chatRootOf(h.ctx.db, chatId)?.id).toBe(syncId)
  })

  test('shared by name: the folder moves to shared/<title>, keeps its history and sync id, and the chat\'s people can open it', async () => {
    const before = await commits(syncId)
    await share(carl, chatId, [user(ids.alice)])
    const moved = folderOf(chatId)
    expect(moved).toBe('shared/Promo draft 1')
    expect(fs.existsSync(path.join(files().root, `users/${ids.carl}/Synced/Promo draft 1`))).toBe(false)
    expect(fs.readFileSync(path.join(files().root, 'shared/Promo draft 1/index.html'), 'utf8')).toBe('<h1>v1</h1>\n')
    // the same repo, its points kept
    expect(chatRootOf(h.ctx.db, chatId)!.id).toBe(syncId)
    expect(await commits(syncId)).toBe(before)
    // limited to the chat's people
    expect(access(ids.alice, moved!)).toBe('write')
    expect(access(ids.carl, moved!)).toBe('write')
    expect(access(ids.bob, moved!)).toBe('none')
    expect(getFolderByPath(h.ctx.db, moved!)!.limited).toBe(1)
    expect(folderAccessProblems(h.ctx.db)).toEqual([])
    // carl's computer keeps its link: the same id answers at the new place
    const again = await link(carl, chatId)
    expect(again.body.syncId).toBe(syncId)
    expect(again.body.folder).toBe(moved)
    // alice links the same folder and gets the file
    const a = await link(alice, chatId)
    expect(a.body.syncId).toBe(syncId)
    const got = await changes(alice, syncId, chatId)
    expect(got.bytes['index.html']).toBe('<h1>v1</h1>\n')
    // the chat's line, for everyone in it
    const aud = await alice.call('GET', `/api/chats/${chatId}/audience`)
    expect(aud.events.find((e: any) => e.kind === 'folder')).toMatchObject({ actor: 'CARL', names: [moved] })
    // the Files screen and Admin › Folder permissions say the chat manages it
    const listed = (await alice.call('GET', '/api/sync/folders')).folders.find((f: any) => f.syncId === syncId)
    expect(listed.chat).toEqual({ chatId, title: 'Promo: draft/1' })
    const adminRow = (await owner.call('GET', '/api/admin/folders')).items.find((f: any) => f.path === moved)
    expect(adminRow.managedByChat).toEqual({ chatId, title: 'Promo: draft/1' })
  })

  test('its access is not changed from Files, Admin › Folder permissions or the AI', async () => {
    const f = getFolderByPath(h.ctx.db, folderOf(chatId)!)!
    const put = await owner.try('PUT', `/api/admin/folders/${f.id}/rules`, { rules: [{ subjectType: 'user', subjectId: ids.bob, access: 'write' }], limited: true })
    expect(put.status).toBe(409)
    expect(put.body.error.params.reason).toBe('managed_by_chat')
    expect((await owner.try('DELETE', `/api/admin/folders/${f.id}`)).body.error.params.reason).toBe('managed_by_chat')
    // by its path too (POST /api/admin/folders), and the AI's change_folder_access (the same save)
    expect((await owner.try('POST', '/api/admin/folders', { path: folderOf(chatId), rules: [], limited: true })).status).toBe(409)
    expect(() => saveFolderAccess(h.ctx, (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id, { folderId: f.id }, { rules: [], limited: true }, 'en', { via: 'ai' })).toThrow()
    expect(access(ids.bob, folderOf(chatId)!)).toBe('none')
  })

  test('a person added gets the folder in the same save; a person removed loses it before the save answers', async () => {
    await share(carl, chatId, [user(ids.alice), user(ids.bob)])
    expect(access(ids.bob, folderOf(chatId)!)).toBe('write')
    await share(carl, chatId, [user(ids.bob)])
    // alice is out: the folder, her link and her sync calls
    expect(access(ids.alice, folderOf(chatId)!)).toBe('none')
    expect((await link(alice, chatId)).status).toBe(404)
    expect((await changes(alice, syncId, chatId)).status).toBe(404)
    // nothing moved again
    expect(folderOf(chatId)).toBe('shared/Promo draft 1')
  })

  test('someone who leaves the chat loses the folder', async () => {
    await bob.call('POST', `/api/chats/${chatId}/leave`, {})
    expect(access(ids.bob, folderOf(chatId)!)).toBe('none')
    // made private again (nobody listed): only its creator, and the folder stays where it is
    expect(folderOf(chatId)).toBe('shared/Promo draft 1')
    expect(access(ids.carl, folderOf(chatId)!)).toBe('write')
    expect(access(ids.alice, folderOf(chatId)!)).toBe('none')
  })

  test('the chat gone: the folder and its history stay with the team, and nothing manages its access', async () => {
    const root = chatRootOf(h.ctx.db, chatId)!
    h.ctx.db.query('UPDATE chats SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), chatId)
    expect(managingChat(h.ctx.db, root.folder_id)).toBeNull()
    // the creator's account deleted: its chats go later (chat purge); the root stays with no chat
    h.ctx.db.query('DELETE FROM chats WHERE id = ?').run(chatId)
    sweepSyncOrphans(h.ctx)
    expect(fs.existsSync(path.join(files().root, '.system', 'git', `${syncId}.git`))).toBe(true)
    expect(fs.existsSync(path.join(files().root, 'shared/Promo draft 1/index.html'))).toBe(true)
    // its rules may be changed like any folder's now
    const put = await owner.try('PUT', `/api/admin/folders/${root.folder_id}/rules`, { rules: [{ subjectType: 'user', subjectId: ids.bob, access: 'write' }], limited: true })
    expect(put.status).toBe(200)
    // and Files › Version history still lists it for whoever reads it
    expect((await bob.call('GET', '/api/sync/folders')).folders.some((f: any) => f.syncId === syncId)).toBe(true)
  })
})

describe('a chat shared by name before its first link', () => {
  test('anyone in it links first: shared/<title> with the chat\'s rules at once', async () => {
    const chatId = await soloChat(alice, 'Launch')
    await share(alice, chatId, [user(ids.bob)])
    const r = await link(bob, chatId)
    expect(r.status).toBe(200)
    expect(r.body.folder).toBe('shared/Launch')
    expect(access(ids.alice, 'shared/Launch')).toBe('write')
    expect(access(ids.bob, 'shared/Launch')).toBe('write')
    expect(access(ids.carl, 'shared/Launch')).toBe('none')
    // a second chat with the same title gets its own folder
    const other = await soloChat(alice, 'Launch')
    await share(alice, other, [user(ids.bob)])
    expect((await link(alice, other)).body.folder).toBe('shared/Launch (2)')
  })
})

describe('guests', () => {
  test('a guest never links, and never gets a rule on a chat\'s folder', async () => {
    const g = await addGuest(h, owner, { username: 'gina', place: { kind: 'project', id: guestProject } })
    const mine = await g.client.try('POST', '/api/chats', {})
    if (mine.status === 200) expect((await link(g.client, mine.body.id)).status).toBe(403)
    // a guest named in a chat's people (not possible from the dialog): no rule for them
    const chatId = await soloChat(carl, 'With a guest')
    h.ctx.db.query("INSERT INTO chat_audience (chat_id, subject_type, subject_id, added_by, added_at) VALUES (?, 'user', ?, ?, ?)").run(chatId, g.id, ids.carl, new Date().toISOString())
    expect(chatFolderRules(h.ctx.db, { id: chatId, user_id: ids.carl }).map((r) => r.subjectId)).toEqual([ids.carl])
  })
})

describe('the move and a sync', () => {
  test('a send running when the chat is shared finishes first; the move waits for it, and the file arrives at the new place', async () => {
    const chatId = await soloChat(carl, 'Race')
    const syncId = (await link(carl, chatId)).body.syncId
    let release!: () => void
    let reached!: () => void
    const hold = new Promise<void>((r) => { release = r })
    const at = new Promise<void>((r) => { reached = r })
    syncHooks.afterJournal = async () => { reached(); await hold }
    const sending = send(carl, syncId, { chatId, base: null }, zipOf({ 'scene.js': 'export const a = 1\n' }))
    await at
    const sharing = share(carl, chatId, [user(ids.alice)])
    // the save is done, the move waits: alice is in the chat but cannot open the folder in carl's files yet
    await Bun.sleep(300)
    expect(folderOf(chatId)).toBe(`users/${ids.carl}/Synced/Race`)
    expect((await link(alice, chatId)).body?.error?.params?.reason).toBe('no_access')
    release()
    const [s] = await Promise.all([sending, sharing])
    delete syncHooks.afterJournal
    expect(s.status).toBe(200)
    expect(folderOf(chatId)).toBe('shared/Race')
    expect(fs.readFileSync(path.join(files().root, 'shared/Race/scene.js'), 'utf8')).toBe('export const a = 1\n')
    expect(await syncOf(h.ctx).repo(syncId).ref('refs/heads/main')).toBe(s.body.head)
    // a send after the move lands at the new place, on the same history
    const s2 = await send(carl, syncId, { chatId, base: s.body.head }, zipOf({ 'scene.js': 'export const a = 2\n' }))
    expect(s2.status).toBe(200)
    expect(fs.readFileSync(path.join(files().root, 'shared/Race/scene.js'), 'utf8')).toBe('export const a = 2\n')
  })
})
