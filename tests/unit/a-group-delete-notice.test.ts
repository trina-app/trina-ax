// A deleted group's folder (QA audit 12-02 B2; docs/decisions/20261202-files-sharing-p1.md): the folder stays, for the
// owner and admins only; each member who lost it gets one Activity row 'group.deleted' with the group's name, its
// folder's name and who deleted it (never the person who deleted it, never someone who keeps the folder otherwise). The
// admin list names each group's folder (Group.folder), which keeps its name when the group is renamed.
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, harness, withOwner, type Harness } from './a-lib'

setDefaultTimeout(60_000)
let h: Harness
afterEach(async () => { await h?.close() })

const notices = async (c: { call: (m: string, p: string) => Promise<any> }) =>
  ((await c.call('GET', '/api/notifications')).items as { code: string; link: string | null; groupDeleted?: { name: string | null; folder: string | null; by: string | null } }[]).filter((n) => n.code === 'group.deleted')

test('deleting a group: its members who lose the folder are told once; the deleter and an admin are not', async () => {
  h = await harness('a-group-delete-notice')
  const owner = await withOwner(h)
  const admin = await addMember(h, owner, { username: 'ada', role: 'admin' })
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const g = await owner.call('POST', '/api/admin/groups', { name: 'Sales', memberIds: [mia.id, nora.id, admin.id] })
  expect(g.folder).toBe('groups/Sales')
  await mia.client.call('PUT', '/api/files/content', { path: 'groups/Sales/plan.md', content: 'hi\n', baseSha256: null })

  // renamed: the folder keeps its name (said in the form), nobody is told anything
  const renamed = await owner.call('PATCH', `/api/admin/groups/${g.id}`, { name: 'Sales Korea' })
  expect(renamed).toMatchObject({ name: 'Sales Korea', folder: 'groups/Sales' })
  expect(await notices(mia.client)).toHaveLength(0)

  await owner.call('DELETE', `/api/admin/groups/${g.id}`)
  // the files stay, for the owner and admins
  expect((await owner.call('GET', '/api/files/tree?path=groups%2FSales')).entries.map((e: { name: string }) => e.name)).toEqual(['plan.md'])
  expect((await mia.client.try('GET', '/api/files/tree?path=groups%2FSales')).status).toBe(404)
  for (const who of [mia, nora]) {
    const rows = await notices(who.client)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ link: null, groupDeleted: { name: 'Sales Korea', folder: 'Sales', by: 'Olga Owner' } })
  }
  // the admin still opens the folder; the owner deleted it
  expect(await notices(admin.client)).toHaveLength(0)
  expect(await notices(owner)).toHaveLength(0)
  // audited with the folder
  const a = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'group.delete' AND target = ?").get(g.id) as { detail: string }
  expect(JSON.parse(a.detail)).toMatchObject({ name: 'Sales Korea', folder: 'groups/Sales' })
})
