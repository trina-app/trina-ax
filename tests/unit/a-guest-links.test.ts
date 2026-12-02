// A place's waiting guest links (QA audit 12-02 B3; docs/decisions/20261202-files-sharing-p1.md): its maker sees them
// again (GET /api/guest-invites), makes a new copy of a lost one (POST …/:id/renew: the old link stops in the same write,
// no second guest place) and cancels one (DELETE …/:id: its place is free again). The owner and admins see and change
// every link into a place they may invite into; another member, a guest, a used link and a member invite: 404 / 403.
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, harness, withOwner, type Harness } from './a-lib'
import { teamProject } from './guest-lib'
import { Plan, setPlanForTests } from '../../server/src/system/limits'

setDefaultTimeout(60_000)
let h: Harness
afterEach(async () => { setPlanForTests(undefined); await h?.close() })

const plan = (maxGuests: number) => Plan.parse({ format: 1, plan: 'team', maxConcurrency: 3, memoryMiB: 4096, cpuCores: 2, diskGiB: 50, maxActiveMembers: 100, maxGuests })
const tokenOf = (r: { url: string }) => r.url.split('/invite/')[1]!

async function setup() {
  h = await harness('a-guest-links')
  const owner = await withOwner(h)
  const mia = await addMember(h, owner, { username: 'mia' })
  const nora = await addMember(h, owner, { username: 'nora' })
  const project = await teamProject(mia.client, 'Quote prep')
  const place = { kind: 'project', id: project.id }
  const list = (c: typeof owner) => c.call('GET', `/api/guest-invites?kind=project&id=${encodeURIComponent(project.id)}`)
  return { owner, mia, nora, project, place, list }
}

test('its maker lists, renews and cancels their own link; nothing of the token comes back in the list', async () => {
  const { mia, place, list } = await setup()
  const a = await mia.client.call('POST', '/api/guest-invites', { place, name: 'Kim from Acme' })
  const b = await mia.client.call('POST', '/api/guest-invites', { place })
  const items = (await list(mia.client)).items as { id: string; guestName?: string; mine: boolean; ai: string }[]
  expect(items.map((i) => i.id).sort()).toEqual([a.invite.id, b.invite.id].sort())
  expect(items.find((i) => i.id === a.invite.id)).toMatchObject({ guestName: 'Kim from Acme', mine: true, ai: 'none' })
  expect(JSON.stringify(items)).not.toContain(tokenOf(a))

  // a new copy of the lost link: the old token stops, the new one works, the name and place stay
  const renewed = await mia.client.call('POST', `/api/guest-invites/${a.invite.id}/renew`)
  expect(renewed.invite.guestName).toBe('Kim from Acme')
  expect(renewed.invite.id).not.toBe(a.invite.id)
  expect((await h.client().try('GET', `/api/invites/${tokenOf(a)}`)).body.valid).toBe(false)
  expect((await h.client().call('GET', `/api/invites/${tokenOf(renewed)}`)).valid).toBe(true)
  // renewing the old one again: it is gone (404)
  expect((await mia.client.try('POST', `/api/guest-invites/${a.invite.id}/renew`)).status).toBe(404)

  // cancel: gone from the list, its token no longer works
  expect((await mia.client.try('DELETE', `/api/guest-invites/${b.invite.id}`)).status).toBe(204)
  expect(((await list(mia.client)).items as { id: string }[]).map((i) => i.id)).toEqual([renewed.invite.id])
  expect((await h.client().try('GET', `/api/invites/${tokenOf(b)}`)).body.valid).toBe(false)
  // audited as a revoke from the guest links
  const audit = h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'invite.revoke' AND target = ?").get(b.invite.id) as { detail: string }
  expect(JSON.parse(audit.detail)).toMatchObject({ role: 'guest', via: 'guest_links' })
})

test('a renewed link takes no second guest place; a cancelled one frees its place', async () => {
  const { mia, place } = await setup()
  setPlanForTests(plan(1))
  const a = await mia.client.call('POST', '/api/guest-invites', { place })
  // the one place is held by the open link
  expect((await mia.client.try('POST', '/api/guest-invites', { place })).body.error.params.reason).toBe('guest_limit')
  // renewing it is allowed (it replaces the link, it does not add one)
  const renewed = await mia.client.call('POST', `/api/guest-invites/${a.invite.id}/renew`)
  expect((await mia.client.try('POST', '/api/guest-invites', { place })).status).toBe(409)
  // cancelled: the place is free again
  await mia.client.call('DELETE', `/api/guest-invites/${renewed.invite.id}`)
  expect((await mia.client.try('POST', '/api/guest-invites', { place })).status).toBe(201)
})

test('another member, a guest-less outsider and a member invite: refused; the owner and admins see and cancel every link', async () => {
  const { owner, mia, nora, place, list } = await setup()
  const a = await mia.client.call('POST', '/api/guest-invites', { place })
  // nora is no member of the project and did not make it: may not invite there (403), and the link is not hers (404)
  expect((await nora.client.try('GET', `/api/guest-invites?kind=project&id=${encodeURIComponent(place.id)}`)).status).toBe(403)
  expect((await nora.client.try('DELETE', `/api/guest-invites/${a.invite.id}`)).status).toBe(404)
  expect((await nora.client.try('POST', `/api/guest-invites/${a.invite.id}/renew`)).status).toBe(404)
  // a member invite is never touched by these routes, the owner's neither
  const member = await owner.call('POST', '/api/admin/invites', { role: 'member' })
  expect((await owner.try('DELETE', `/api/guest-invites/${member.invite.id}`)).status).toBe(404)
  expect((await owner.try('POST', `/api/guest-invites/${member.invite.id}/renew`)).status).toBe(404)
  // the owner sees mia's link (with who made it) and may cancel it
  const items = (await list(owner)).items as { id: string; mine: boolean; createdBy: { name: string } }[]
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ id: a.invite.id, mine: false })
  expect((await owner.try('DELETE', `/api/guest-invites/${a.invite.id}`)).status).toBe(204)
  expect((await list(mia.client)).items).toHaveLength(0)
})

test('a used link is not listed and can no longer be cancelled or renewed; a guest is refused', async () => {
  const { mia, place, list } = await setup()
  const a = await mia.client.call('POST', '/api/guest-invites', { place })
  const g = h.client({ ip: '10.0.0.9' })
  await g.call('POST', `/api/invites/${tokenOf(a)}/accept`, { username: 'gus', name: 'Gus', password: 'guest river lamp 77' })
  expect((await list(mia.client)).items).toHaveLength(0)
  expect((await mia.client.try('DELETE', `/api/guest-invites/${a.invite.id}`)).status).toBe(404)
  expect((await mia.client.try('POST', `/api/guest-invites/${a.invite.id}/renew`)).status).toBe(404)
  // the guest who joined may not list links (a guest never invites)
  expect((await g.try('GET', `/api/guest-invites?kind=project&id=${encodeURIComponent(place.id)}`)).status).toBe(403)
})
