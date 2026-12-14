// Security regression (review of the simple member UI, Phase 1b, docs/decisions/20261209-simple-member-ui.md): guest
// invites are the owner's and admins'. Hiding "Invite a guest" from members was not enough: a member could still call
// POST /api/guest-invites directly and let someone from outside into their group chat or project. The server now
// answers a member 403 (reason staff_only), whatever the place. A link a member made before stays good: an accept
// still checks only inviteMakerOk (auth/guest-invites.ts), so guests already on their way are not cut off.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addMember, harness, withOwner, type Client, type Harness } from '../unit/a-lib'
import { groupChat, memberLink, teamProject } from '../unit/guest-lib'

describe('POST /api/guest-invites: the owner and admins only', () => {
  let h: Harness
  let owner: Client
  let admin: { client: Client; id: string }
  let member: { client: Client; id: string }
  let room: string
  let project: string
  const guestRows = () => (h.ctx.db.query("SELECT COUNT(*) AS n FROM invites WHERE role = 'guest'").get() as { n: number }).n

  beforeAll(async () => {
    h = await harness('sec-guest-invite-staff-only')
    owner = await withOwner(h)
    admin = await addMember(h, owner, { username: 'ada', role: 'admin', ip: '10.0.3.1' })
    member = await addMember(h, owner, { username: 'mia', ip: '10.0.3.2' })
    // a group chat the member made and is in, with the owner and the admin too; a team project the member made
    room = await groupChat(member.client, [admin.id, (await owner.call('GET', '/api/me')).user.id])
    project = (await teamProject(member.client, 'Mia launch')).id
  })
  afterAll(() => h.close())

  test('a member calling the API directly: 403 staff_only for their own group chat and their own project, no row made', async () => {
    const before = guestRows()
    for (const place of [{ kind: 'room', id: room }, { kind: 'project', id: project }]) {
      const r = await member.client.try('POST', '/api/guest-invites', { place })
      expect(r.status).toBe(403)
      expect(r.body.error.code).toBe('forbidden')
      expect(r.body.error.params?.reason).toBe('staff_only')
      expect(r.body.error.message).toContain('관리자')
      expect(r.body.token).toBeUndefined()
      expect(r.body.url).toBeUndefined()
    }
    // the admin route with role guest takes the same path
    expect((await member.client.try('POST', '/api/admin/invites', { role: 'guest', guestPlace: { kind: 'room', id: room }, groupIds: [], expiresInHours: 24 })).status).toBe(403)
    expect(guestRows()).toBe(before)
  })

  test('the owner and an admin still invite into the same group chat', async () => {
    for (const c of [owner, admin.client]) {
      const r = await c.try('POST', '/api/guest-invites', { place: { kind: 'room', id: room } })
      expect(r.status).toBe(201)
      expect(String(r.body.url)).toContain('/invite/')
    }
  })

  test('a link the member made before Phase 1b still lets its guest in (accept checks inviteMakerOk only)', async () => {
    const token = await memberLink(h, member.client, { kind: 'room', id: room })
    const c = h.client({ ip: '10.0.3.9' })
    const r = await c.try('POST', `/api/invites/${token}/accept`, { username: 'gina', name: 'Gina', password: 'guest river lamp 77' })
    expect(r.status).toBe(201)
    expect(r.body.me.user.role === 'guest' || r.body.me.user.guest === true).toBe(true)
  })
})
