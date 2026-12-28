// Guest invites (docs/DECISIONS.md "Guests: only what they were invited to"). An invite with role 'guest' opens ONE
// place (a group chat or a project) and carries the guest's AI choice. Who may make one:
//   - a group chat (rooms.kind 'group', not archived): anyone in it who is not a guest (the owner and admins too, only
//     when they are in it: a group chat is its people's conversation);
//   - a project (live, not trashed): its creator while they still read its folder, or the owner or an admin;
//   - AI 'team' (a team connection under a limit): the owner or an admin only, and the connection must be a team one.
// The same rule is checked again when the invite is accepted (inviteMakerOk): an inviter who left the room, lost the
// project or was demoted cannot still let a guest in. The plan's guest cap (auth/guests.ts assertGuestFree) is checked
// at create (counting the open links too: assertGuestLinkFree) and inside the accept's write.
import { refuseTeamChat, roomOff } from '../admin/team-chat'
import type { Context } from 'hono'
import type { Database } from 'bun:sqlite'
import type { CreateGuestInviteBody, GuestAiChoice, GuestPlace, Invite, Locale, PendingGuestLinks } from '@mycel/shared/api'
import type { z } from 'zod'
import type { AppContext } from '../context'
import type { AppEnv } from '../http/env'
import { newId } from '../db'
import { fail } from '../http/errors'
import { audit } from '../admin/audit'
import { RuleSet, atLeast, loadPrincipal } from '../policy/access'
import { assertGuestFree, guestLimit, guestsUsed, projectFolder } from './guests'
import { AUTH_MESSAGES } from './messages'
import { planManageUrl } from '../system/limits'
import { hashToken, newToken } from './passwords'
import { authOf } from './service'
import { canManage } from './mfa'

type In<T extends z.ZodType> = z.output<T>

/** The AI choice as stored in invites.guest_ai (null on member invites): Team AI with its token limit, or, on a link
 * made before 2026-11-15 and not used yet, its US dollar limit (accepting it then gives the guest that limit, like the
 * guests who had joined already: docs/DECISIONS.md "Guest Team AI: a token limit"). */
export function parseGuestAi(s: string | null): GuestAiChoice {
  if (!s) return { mode: 'none' }
  try {
    const v = JSON.parse(s) as GuestAiChoice
    if (v.mode === 'own') return { mode: 'own' }
    if (v.mode === 'team' && typeof v.credentialId === 'string') {
      if (Number.isInteger(v.limitTokens) && v.limitTokens! > 0) return { mode: 'team', credentialId: v.credentialId, limitTokens: v.limitTokens }
      if (typeof v.limitUsd === 'number' && v.limitUsd > 0) return { mode: 'team', credentialId: v.credentialId, limitUsd: v.limitUsd }
    }
  } catch { /* fail closed */ }
  return { mode: 'none' }
}

/** A team connection (not anyone's personal one) that exists. */
export function teamCredentialOk(db: Database, credentialId: string): boolean {
  return !!db.query('SELECT 1 FROM engine_credentials WHERE id = ? AND owner_user_id IS NULL').get(credentialId)
}

/** The place exists and is open: a live group chat, or a live project. A project's chat room is never a guest's place
 * (rooms/project-room.ts: its people are the project's; a guest gets into it through the project), also for an invite
 * made before its channel became one: create, accept and the pending count all read this. */
export function placeAlive(db: Database, place: GuestPlace): boolean {
  if (place.kind === 'room') return !!db.query("SELECT 1 FROM rooms r WHERE r.id = ? AND r.kind = 'group' AND r.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM room_project_links pl WHERE pl.room_id = r.id AND pl.mode = 'room')").get(place.id)
  return projectFolder(db, place.id) !== null
}

/**
 * May `makerId` (as they are now) let a guest into `place` with `ai`? The one rule for create and accept. A guest never
 * invites; nor does a disabled or deleted account.
 */
export function inviteMakerOk(db: Database, makerId: string | null, place: GuestPlace, ai: GuestAiChoice): boolean {
  if (!makerId) return false
  const maker = db.query("SELECT CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role, status, deleted_at FROM users WHERE id = ?").get(makerId) as { role: string; status: string; deleted_at: string | null } | null
  if (!maker || maker.status !== 'active' || maker.deleted_at || maker.role === 'guest') return false
  const staff = maker.role === 'owner' || maker.role === 'admin'
  if (!placeAlive(db, place)) return false
  if (ai.mode === 'team' && (!staff || !teamCredentialOk(db, ai.credentialId))) return false
  // (a general room while the team's chat is off, admin/team-chat.ts: no guest goes in, and a link made before waits)
  if (place.kind === 'room') return !roomOff(db, place.id) && !!db.query('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').get(place.id, makerId)
  // a personal project (its folder in users/<id>/): nobody else ever reads a personal folder, whatever rule names them
  // (policy/access.ts), so a guest let in there would land in nothing. The invite picker shares it first, as the
  // project's own "Add people" does (POST /api/projects/:id/share: it becomes a team project in projects/<name>), and
  // makes the invite after that (docs/DECISIONS.md "Guests into a personal project")
  const folder = projectFolder(db, place.id)!
  if (folder === 'users' || folder.startsWith('users/')) return false
  if (staff) return true
  const p = db.query('SELECT created_by FROM projects WHERE id = ?').get(place.id) as { created_by: string | null } | null
  if (!p || p.created_by !== makerId) return false
  const me = loadPrincipal(db, makerId)
  return !!me && atLeast(RuleSet.fromDb(db).access(me, folder.split('/')), 'read')
}

export interface GuestInviteFields { guest_place_kind: 'room' | 'project' | null; guest_place_id: string | null; guest_ai: string | null }
export const guestPlaceOf = (r: GuestInviteFields): GuestPlace | null =>
  r.guest_place_kind && r.guest_place_id ? { kind: r.guest_place_kind, id: r.guest_place_id } : null

/**
 * Guest links nobody has used yet that still work now (not turned off, not run out, their maker may still invite into
 * a place that is still open: the rule an accept checks). Each holds one of the plan's guest places (guest walkthrough
 * M4, owner decision 2026-11-15): a team can't hand out more open links than free places, so a link is refused when it
 * is made, not after its guest filled in the form. Accepting one frees its hold as the guest takes the place.
 */
export function openGuestLinks(db: Database, now: number): number {
  const rows = db.query("SELECT created_by, guest_place_kind, guest_place_id, guest_ai FROM invites WHERE role = 'guest' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?")
    .all(new Date(now).toISOString()) as (GuestInviteFields & { created_by: string | null })[]
  let n = 0
  for (const r of rows) {
    const place = guestPlaceOf(r)
    const ai = parseGuestAi(r.guest_ai)
    if (place && placeAlive(db, place) && !(ai.mode === 'team' && !teamCredentialOk(db, ai.credentialId)) && inviteMakerOk(db, r.created_by, place, ai)) n++
  }
  return n
}

/** Room for one more guest link: the active guests and the open links, plus this one, within the plan (409 plan_limit,
 * reason guest_limit; `pending` = the open links when they are what fills it). No plan: always. */
export function assertGuestLinkFree(db: Database, locale: Locale, now: number): void {
  assertGuestFree(db, locale)
  const max = guestLimit()
  if (max === null) return
  const pending = openGuestLinks(db, now)
  if (guestsUsed(db) + pending + 1 <= max) return
  const url = planManageUrl(locale)
  fail('plan_limit', (AUTH_MESSAGES.guestLimitLinks[locale] ?? AUTH_MESSAGES.guestLimitLinks.en).replace('{n}', String(max)), { params: { reason: 'guest_limit', limit: max, pending, changePlan: true, ...(url ? { manageUrl: url } : {}) } })
}

/** Make a guest invite (POST /api/guest-invites, and POST /api/admin/invites with role guest). */
export function createGuestInvite(c: Context<AppEnv>, ctx: AppContext, b: In<typeof CreateGuestInviteBody>, linkBase: string, toInvite: (id: string) => Invite) {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  const ai: GuestAiChoice = b.ai
  const place = b.place
  // the owner and admins only since Phase 1b (docs/decisions/20261209-simple-member-ui.md): a member asks an admin
  // (Admin › Guests). Links a member made before keep working: an accept still checks inviteMakerOk, not this.
  if (!isStaffRole(roleOf(ctx.db, auth.user.id))) fail('forbidden', AUTH_MESSAGES.guestInviteStaffOnly[locale] ?? AUTH_MESSAGES.guestInviteStaffOnly.en, { params: { reason: 'staff_only' } })
  // a general room or DM of a team whose chat is off (admin/team-chat.ts), for someone in it: 403 team_chat_off, in words
  if (place.kind === 'room' && roomOff(ctx.db, place.id) && ctx.db.query('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').get(place.id, auth.user.id)) refuseTeamChat(ctx.db, locale)
  // one answer for a place that does not exist and one the caller may not open a guest into: 403 (no probing)
  if (!inviteMakerOk(ctx.db, auth.user.id, place, ai)) fail('forbidden')
  // a guest on the team's AI connection is management: an owner or admin whose sign-in passed its step-up (auth/mfa.ts)
  if (ai.mode === 'team' && !canManage(auth)) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
  const now = authOf(ctx).now()
  assertGuestLinkFree(ctx.db, locale, now)
  const token = newToken()
  const id = newId()
  const createdAt = new Date(now).toISOString()
  const expiresAt = new Date(now + b.expiresInHours * 3600_000).toISOString()
  ctx.db.transaction(() => {
    if (!inviteMakerOk(ctx.db, auth.user.id, place, ai)) fail('forbidden')
    assertGuestLinkFree(ctx.db, locale, now)
    ctx.db.query(`INSERT INTO invites (id, role, group_ids, token_hash, created_by, created_at, expires_at, guest_place_kind, guest_place_id, guest_ai, guest_name)
      VALUES (?, 'guest', '[]', ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, hashToken(token), auth.user.id, createdAt, expiresAt, place.kind, place.id, JSON.stringify(ai), b.name ?? null)
    audit(ctx.db, { actor: auth.user.id, action: 'invite.create', target: id, detail: { role: 'guest', place, ai: ai.mode, expiresAt } })
  }).immediate()
  return { invite: toInvite(id), token, url: `${linkBase}/invite/${token}` }
}


// ---------------- a place's waiting guest links (QA audit 12-02 B3) ----------------
// A member who made a guest link could not see it again, make a new copy or cancel it, and each lost link held one of
// the plan's guest places for 7 days (on Free, 3: the whole team waited). The Share dialog of the place now lists them
// (GET /api/guest-invites), with "Copy new link" (renew: the token is kept hashed, so the old address can't be shown
// again; the new one replaces it in the same write) and Cancel. Who: its maker, and the owner and admins (who could
// cancel any link in Admin already). Someone else, a used, cancelled or run-out link, a member invite: 404, the same
// answer as a link that does not exist.

interface LinkRow extends GuestInviteFields { id: string; created_by: string | null; created_at: string | null; expires_at: string; guest_name: string | null }
const LINK_COLS = 'id, created_by, created_at, expires_at, guest_place_kind, guest_place_id, guest_ai, guest_name'

function roleOf(db: Database, userId: string): string | null {
  return (db.query("SELECT CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(userId) as { role: string } | null)?.role ?? null
}
const isStaffRole = (r: string | null) => r === 'owner' || r === 'admin'

/** An open link still works now (the rule openGuestLinks counts by): its place open, its AI there, its maker may still invite. */
function linkWorks(db: Database, r: LinkRow): boolean {
  const place = guestPlaceOf(r)
  const ai = parseGuestAi(r.guest_ai)
  return !!place && placeAlive(db, place) && !(ai.mode === 'team' && !teamCredentialOk(db, ai.credentialId)) && inviteMakerOk(db, r.created_by, place, ai)
}

/** GET /api/guest-invites?kind=&id=: the waiting links into a place the caller may invite into (403 otherwise). */
export function listGuestLinks(ctx: AppContext, userId: string, place: GuestPlace, userRef: (id: string | null) => { id: string; name: string } | null): PendingGuestLinks {
  const db = ctx.db
  const role = roleOf(db, userId)
  if (!role || role === 'guest' || !inviteMakerOk(db, userId, place, { mode: 'none' })) fail('forbidden')
  const staff = isStaffRole(role)
  const rows = db.query(`SELECT ${LINK_COLS} FROM invites WHERE role = 'guest' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ? AND guest_place_kind = ? AND guest_place_id = ?
    ${staff ? '' : 'AND created_by = ?'} ORDER BY created_at DESC, id DESC LIMIT 100`)
    .all(...[new Date(authOf(ctx).now()).toISOString(), place.kind, place.id, ...(staff ? [] : [userId])]) as LinkRow[]
  return {
    items: rows.filter((r) => linkWorks(db, r)).map((r) => ({
      id: r.id, ...(r.guest_name ? { guestName: r.guest_name } : {}), createdBy: userRef(r.created_by), createdAt: r.created_at ?? r.expires_at,
      expiresAt: r.expires_at, mine: r.created_by === userId, ai: parseGuestAi(r.guest_ai).mode,
    })),
  }
}

/** The open guest link `id` the caller may cancel or renew (its maker, the owner, an admin), or 404. */
function ownLink(ctx: AppContext, userId: string, id: string): LinkRow {
  const db = ctx.db
  const role = roleOf(db, userId)
  const r = db.query(`SELECT ${LINK_COLS} FROM invites WHERE id = ? AND role = 'guest' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`).get(id, new Date(authOf(ctx).now()).toISOString()) as LinkRow | null
  if (!r || !role || role === 'guest' || !(r.created_by === userId || isStaffRole(role))) fail('not_found')
  return r!
}

/** DELETE /api/guest-invites/:id: the link stops; its guest place is free again. */
export function cancelGuestLink(ctx: AppContext, userId: string, id: string): void {
  ownLink(ctx, userId, id)
  ctx.db.transaction(() => {
    const r = ctx.db.query('UPDATE invites SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL').run(new Date(authOf(ctx).now()).toISOString(), id)
    if (r.changes < 1) fail('not_found')
    audit(ctx.db, { actor: userId, action: 'invite.revoke', target: id, detail: { role: 'guest', via: 'guest_links' } })
  }).immediate()
}

/** POST /api/guest-invites/:id/renew: a new link for the same guest name, place and AI, made by the caller (who must
 * be allowed to make it now, as at create), 7 days from now; the old one stops in the same write. */
export function renewGuestLink(c: Context<AppEnv>, ctx: AppContext, id: string, linkBase: string, toInvite: (id: string) => Invite) {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  const old = ownLink(ctx, auth.user.id, id)
  const place = guestPlaceOf(old)
  const ai = parseGuestAi(old.guest_ai)
  if (!place || !inviteMakerOk(ctx.db, auth.user.id, place, ai)) fail('forbidden')
  if (ai.mode === 'team' && !canManage(auth)) fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
  const now = authOf(ctx).now()
  const token = newToken()
  const newIdV = newId()
  const createdAt = new Date(now).toISOString()
  const expiresAt = new Date(now + GUEST_LINK_HOURS * 3600_000).toISOString()
  ctx.db.transaction(() => {
    // the old link first: the new one takes its guest place, never a second one
    const r = ctx.db.query('UPDATE invites SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL').run(createdAt, id)
    if (r.changes < 1) fail('not_found')
    if (!inviteMakerOk(ctx.db, auth.user.id, place!, ai)) fail('forbidden')
    assertGuestLinkFree(ctx.db, locale, now)
    ctx.db.query(`INSERT INTO invites (id, role, group_ids, token_hash, created_by, created_at, expires_at, guest_place_kind, guest_place_id, guest_ai, guest_name)
      VALUES (?, 'guest', '[]', ?, ?, ?, ?, ?, ?, ?, ?)`).run(newIdV, hashToken(token), auth.user.id, createdAt, expiresAt, place!.kind, place!.id, JSON.stringify(ai), old.guest_name)
    audit(ctx.db, { actor: auth.user.id, action: 'invite.revoke', target: id, detail: { role: 'guest', via: 'guest_links', renewedAs: newIdV } })
    audit(ctx.db, { actor: auth.user.id, action: 'invite.create', target: newIdV, detail: { role: 'guest', place, ai: ai.mode, expiresAt, renews: id } })
  }).immediate()
  return { invite: toInvite(newIdV), token, url: `${linkBase}/invite/${token}` }
}

/** How long a renewed guest link works: the create default (CreateGuestInviteBody.expiresInHours). */
const GUEST_LINK_HOURS = 24 * 7
