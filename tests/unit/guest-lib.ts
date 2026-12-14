// Real guest accounts for the guest tests (docs/DECISIONS.md "Guests: only what they were invited to"): a guest invite
// made through the API by someone allowed to, accepted on the public invite page, signed in.
import { ApiFail, type Client, type Harness } from './a-lib'
import { newId } from '../../server/src/db'
import { hashToken, newToken } from '../../server/src/auth/passwords'
import { assertGuestLinkFree, inviteMakerOk } from '../../server/src/auth/guest-invites'
import { toInvite } from '../../server/src/auth/accounts'
import { HttpError } from '../../server/src/http/errors'

export type GuestPlace = { kind: 'room' | 'project'; id: string }
export type GuestAi = { mode: 'none' } | { mode: 'own' } | { mode: 'team'; credentialId: string; limitTokens: number }

/** `by` makes the invite (POST /api/guest-invites), a fresh browser accepts it; returns the guest's signed-in client. */
export async function addGuest(h: Harness, by: Client, o: { username: string; place: GuestPlace; ai?: GuestAi; ip?: string }): Promise<{ client: Client; id: string; password: string; token: string }> {
  const token = String((await guestInviteCall(h, by, { place: o.place, ...(o.ai ? { ai: o.ai } : {}) })).url).split('/invite/')[1]!
  const c = h.client({ ip: o.ip ?? '10.0.0.9' })
  const password = 'guest river lamp 77'
  const r = await c.call('POST', `/api/invites/${token}/accept`, { username: o.username, name: o.username.toUpperCase(), password })
  return { client: c, id: r.me.user.id as string, password, token }
}

/** the request body as the tests write it (the server checks its shape) */
type GuestBody = { place: { kind: string; id: string }; ai?: unknown; name?: string; expiresInHours?: number }
type Tried = { status: number; body: any; headers: Headers }

/**
 * POST /api/guest-invites as `by`. Since Phase 1b (docs/decisions/20261209-simple-member-ui.md) only the owner and
 * admins may make one; a member gets 403 staff_only. For a member this stands in for a link they made BEFORE that,
 * which an accept still honours: the row createGuestInvite wrote, after the same checks it ran then (may invite into
 * the place, the plan's guest cap), with the same answer. The owner's and admins' calls go to the API as they are.
 */
export async function guestInviteTry(h: Harness, by: Client, body: GuestBody): Promise<Tried> {
  const r = await by.try('POST', '/api/guest-invites', body)
  if (!(r.status === 403 && r.body?.error?.params?.reason === 'staff_only')) return r
  const me = await by.call('GET', '/api/me')
  const locale = me.user.locale ?? 'ko'
  const ai = (body.ai ?? { mode: 'none' }) as GuestAi
  const place = body.place as GuestPlace
  const db = h.ctx.db
  const now = h.auth.now()
  try {
    if (!inviteMakerOk(db, me.user.id, place, ai)) throw new HttpError('forbidden')
    assertGuestLinkFree(db, locale, now)
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.body(locale) }, headers: new Headers() }
    throw e
  }
  const token = newToken()
  const id = newId()
  db.query(`INSERT INTO invites (id, role, group_ids, token_hash, created_by, created_at, expires_at, guest_place_kind, guest_place_id, guest_ai, guest_name)
    VALUES (?, 'guest', '[]', ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, hashToken(token), me.user.id, new Date(now).toISOString(), new Date(now + (body.expiresInHours ?? 24 * 7) * 3600_000).toISOString(), place.kind, place.id, JSON.stringify(ai), body.name ?? null)
  const invite = toInvite(db, db.query('SELECT * FROM invites WHERE id = ?').get(id) as never)
  return { status: 201, body: { invite, token, url: `http://localhost/invite/${token}` }, headers: new Headers() }
}

/** guestInviteTry that must succeed (as Client.call): its body. */
export async function guestInviteCall(h: Harness, by: Client, body: GuestBody): Promise<any> {
  const r = await guestInviteTry(h, by, body)
  if (r.status !== 201) throw new ApiFail(r.status, r.body, r.headers)
  return r.body
}

/** A guest link a member made before Phase 1b (guestInviteTry); returns its token. */
export async function memberLink(h: Harness, by: Client, place: GuestPlace, ai: GuestAi = { mode: 'none' }): Promise<string> {
  return String((await guestInviteCall(h, by, { place, ai })).url).split('/invite/')[1]!
}

/** A group chat made by `by` with `others` (POST /api/rooms kind group). */
export async function groupChat(by: Client, others: string[], name = 'with a client'): Promise<string> {
  return (await by.call('POST', '/api/rooms', { kind: 'group', userIds: others, name })).id
}

/** A team project made by `by` (POST /api/projects), with `memberIds` added as people. */
export async function teamProject(by: Client, name: string): Promise<{ id: string; folder: string }> {
  const p = await by.call('POST', '/api/projects', { name, scope: 'team' })
  return { id: p.id, folder: p.folderPath ?? p.folder_path ?? p.folder }
}
