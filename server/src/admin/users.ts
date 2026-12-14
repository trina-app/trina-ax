// Members (admin screens "멤버·그룹", tab 5): create with a temporary password, change role / groups / status,
// delete (tombstone + personal folder handling), password reset (temporary password or one-time link), owner
// transfer. Admins never see other people's chats or memories, and there is no "sign in as" (tab 1, tab 7).
import fs from 'node:fs'
import { projectJoinsOfNewAccount } from '../chat/project-joins'
import path from 'node:path'
import type { Context } from 'hono'
import type { z } from 'zod'
import { ARCHIVE_DIR, tempPasswordCharsOk, tempPasswordMixOk } from '@mycel/shared'
import type { CreateUserBody, EndedConnection, HandoverConnectionRef, Locale, ResetPasswordBody, Role, UpdateUserBody, User } from '@mycel/shared/api'
import type { AppContext } from '../context'
import type { AppEnv } from '../http/env'
import { fail } from '../http/errors'
import { linkBase, revokeResetLinksFor, tempPasswordExpiry } from '../auth/accounts'
import { msg, weakPasswordMessage } from '../auth/messages'
import { requireReauth } from '../auth/reauth'
import { hashPassword, passwordProblem, temporaryPassword } from '../auth/passwords'
import { authOf } from '../auth/service'
import { assertSeatFree } from '../system/limits'
import { USER_COLS, deriveUserId, emailTakenByOther, ensurePersonalFolder, existingGroups, getUser, insertUser, setUserLocale, toUser, usernameTaken, type UserRow } from '../auth/users'
import { audit } from './audit'
import { cancelLoginsOf } from '../credentials/login'
import { connectionsChanged, existingCredentialsOf } from '../credentials/store'
import { folderReadersLost } from '../files/folder-shares'
import { ownerFolderGrantees } from '../files/share-readers'
import { afterAccessChange, captureState, foldersWithRuleOf, keepProjectFloors, originKeepers, resetEngineSessions } from './folders'
import { forgetUserName, stopTurnsOf } from '../chat/runtime'
import { accountChatsGone, creatorChatsChanged, peopleInChatsOf } from '../chat/people-share'
import { getTeamSettings, LOCALE_CHANGED } from './settings'
import { MY_PROFILE_CHANGED } from '../auth/profiles'
import { revokeTeamLinksBy } from '../auth/team-links'
import { dropAdminScope } from '../connectors/remote-mcp/oauth'
import { revokeStepUp } from '../auth/mfa'
import { integrationsOf } from '../integrations/connections/service'
import { syncRoomsNow } from '../rooms/service'
import { cancelDeletion, closeDeletionRequest } from '../auth/deletion-requests'
import { notificationsOf, notifySignInChange, notifyTemplateOffers, settleDeletionRequestNotices } from '../notifications/service'
import { ensureOwnCard, recordJoin } from '../onboarding/member-welcome'
import { noteRemovedSignIns, runAccountCleanups } from '../auth/account-removal'
import { purgePrivateChatsOf } from '../auth/sweeper'
import { newId } from '../db'
import { endConnections, handoverText, recordEnded, setRecoveryLockIn, tellTransfer, toEndOf } from './handover'
import { componentC } from '../team-files/component'
import { markAccountPurge, personalRoots } from '../sync/purge-due'
import { dropSyncRootsLocked } from '../sync/cleanup'
import { afterPrune, pruneAssignments, type Pruned } from '../credentials/assignees'
import { liveStatusOf, statusGoneWithAccount } from '../auth/status-messages'
import { accountDeactivated } from '../tools/web-allow-all'
import { pruneMemberAllows } from '../integrations/connections/store'
import { GUEST_ONE_PLACE_MSG, GUEST_ROLE_MSG, assertGuestFree, emailUsedByOther, isGuest, placeOut, seenBy } from '../auth/guests'
import { forgetLoginIdentities } from '../auth/login-identities'
import { forgetTrustedDevices } from '../auth/mfa'
import { deleteSms } from '../auth/sms'
import { deletePasskeys } from '../auth/passkeys'
import { takePersonalGoogle } from '../integrations/account-cleanup'

type In<T extends z.ZodType> = z.output<T>

export function listUsers(ctx: AppContext): User[] {
  return (ctx.db.query(`SELECT ${USER_COLS} FROM users WHERE deleted_at IS NULL ORDER BY created_at, id`).all() as UserRow[]).map((r) => toUser(ctx.db, r))
}

function liveUser(ctx: AppContext, id: string): UserRow {
  const u = getUser(ctx.db, id)
  if (!u) return fail('not_found')
  return u
}

/**
 * Who may act on whom: nobody acts on the owner through these endpoints (owner transfer is separate), only the
 * owner acts on admins or makes someone admin, and nobody changes their own role / status / account here.
 */
function guard(c: Context<AppEnv>, target: UserRow, o: { self?: boolean; newRole?: Role; actor?: { id: string; role: Role } } = {}): void {
  // `actor`: who acts, read again from the database (the session's copy may be older)
  const auth = o.actor ? { user: o.actor } : c.get('auth')!
  const locale = c.get('locale')
  if (target.role === 'owner') fail('forbidden', msg('notOnOwner', locale))
  if (!o.self && target.id === auth.user.id) fail('forbidden', msg('notOnSelf', locale))
  if ((target.role === 'admin' || o.newRole === 'admin') && auth.user.role !== 'owner') fail('forbidden', msg('ownerOnlyAdmins', locale))
}

/** Who acts, read again inside a write: an owner or admin who changed role (a transfer that just committed), was
 * disabled or deleted since the request started is what decides now, not the session's copy (security review of
 * 팀장 넘기기: a reset landing on someone who became the owner meanwhile). */
function actorNow(ctx: AppContext, id: string): { id: string; role: Role } {
  const row = ctx.db.query(`SELECT id, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role, status, deleted_at FROM users WHERE id = ?`).get(id) as { id: string; role: Role; status: string; deleted_at: string | null } | null
  if (!row || row.deleted_at || row.status !== 'active' || (row.role !== 'owner' && row.role !== 'admin')) return fail('forbidden')
  return { id: row.id, role: row.role }
}

/** The temporary password an admin typed (or the form pre-filled), checked like any new password; none = make one. */
function temporaryFor(c: Context<AppEnv>, given: string | undefined, username: string): string {
  if (given === undefined) return temporaryPassword()
  if (!tempPasswordCharsOk(given)) fail('validation', msg('tempPasswordChars', c.get('locale')), { fields: { 'body.temporaryPassword': 'letters, digits and symbols only' } })
  const p = passwordProblem(given, { username })
  if (p) fail('validation', weakPasswordMessage(p, c.get('locale')), { fields: { 'body.temporaryPassword': p } })
  // letters and digits both (CASA 1.1.2), like the memorable ones the server makes
  if (!tempPasswordMixOk(given)) fail('validation', msg('tempPasswordMix', c.get('locale')), { fields: { 'body.temporaryPassword': 'letters and digits' } })
  return given
}

function checkGroups(ctx: AppContext, ids: readonly string[], locale: Locale): string[] {
  const g = existingGroups(ctx.db, ids)
  if (g.length !== new Set(ids).size) fail('validation', msg('unknownGroups', locale), { fields: { 'body.groupIds': 'unknown group' } })
  return g
}

export async function createUser(c: Context<AppEnv>, ctx: AppContext, b: In<typeof CreateUserBody>): Promise<{ user: User; temporaryPassword: string; expiresAt?: string; signInUrl: string }> {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  if (b.role === 'admin' && auth.user.role !== 'owner') fail('forbidden', msg('ownerOnlyAdmins', locale))
  if (usernameTaken(ctx.db, b.username)) fail('conflict', msg('usernameTaken', locale), { fields: { 'body.username': 'taken' } })
  if (b.email && emailTakenByOther(ctx.db, b.email, null)) fail('conflict', msg('emailTakenByOther', locale), { params: { reason: 'email_in_use' }, fields: { 'body.email': 'email_in_use' } })
  if (b.id && (ctx.db.query('SELECT 1 FROM users WHERE id = ?').get(b.id) || fs.existsSync(path.join(ctx.files.fx.root, 'users', b.id))))
    fail('conflict', undefined, { fields: { 'body.id': 'taken' } })
  const groups = checkGroups(ctx, b.groupIds, locale)
  const temp = temporaryFor(c, b.temporaryPassword, b.username)
  const passwordHash = await hashPassword(temp)
  let id = ''
  try {
    // the id is derived inside the write transaction: a concurrent request (another create, an invite accepted
    // meanwhile) cannot take it between the check and the insert
    ctx.db.transaction(() => {
      if (usernameTaken(ctx.db, b.username)) throw new UniqueTaken('body.username')
      // checked again inside the write: another create (or an e-mail change) during the password hash cannot slip in
      if (b.email && emailTakenByOther(ctx.db, b.email, null)) throw new UniqueTaken('body.email')
      assertSeatFree(ctx.db, locale) // the plan's seats (system/limits.ts), inside the write
      id = b.id ?? deriveUserId(ctx.db, b.username, ctx.files.fx.root)
      insertUser(ctx.db, { id, username: b.username, name: b.name, email: b.email ?? null, passwordHash, role: b.role, locale: b.locale ?? null, mustChangePassword: true, tempPasswordExpiresAt: tempPasswordExpiry(authOf(ctx).now()), groupIds: groups })
      audit(ctx.db, { actor: auth.user.id, action: 'user.create', target: id, detail: { role: b.role, groupIds: groups } })
    }).immediate()
  } catch (e) {
    if (e instanceof UniqueTaken && e.field === 'body.email') fail('conflict', msg('emailTakenByOther', locale), { params: { reason: 'email_in_use' }, fields: { 'body.email': 'email_in_use' } })
    if (e instanceof UniqueTaken) fail('conflict', e.field === 'body.username' ? msg('usernameTaken', locale) : undefined, { fields: { [e.field]: 'taken' } })
    if (isUniqueViolation(e)) fail('conflict', undefined, { fields: { [b.id ? 'body.id' : 'body.username']: 'taken' } })
    throw e
  }
  ensurePersonalFolder(ctx.files.fx.root, id)
  // their welcome card, with no inviter; connection template notices wait until they open Connected apps. The everyone
  // room's joined line and the owners' notice wait for their first sign-in: until then they have not joined
  // (onboarding/member-welcome.ts firstSignIn; docs/DECISIONS.md "A welcome for invited people")
  recordJoin(ctx, { userId: id, via: 'admin', invitedBy: null, addedBy: auth.user.id })
  // team projects this new person sees through their groups: audited, their members told (chat/project-joins.ts)
  if (groups.length) projectJoinsOfNewAccount(ctx, id, auth.user.id, captureState(ctx.db))
  // connection templates this new person is in (security review 2, #1: on the event, not only the 30-second pass)
  notifyTemplateOffers(ctx, { userId: id })
  const user = toUser(ctx.db, getUser(ctx.db, id)!)
  return { user, temporaryPassword: temp, expiresAt: user.tempPassword?.expiresAt, signInUrl: linkBase(c, ctx) }
}

export function updateUser(c: Context<AppEnv>, ctx: AppContext, id: string, b: In<typeof UpdateUserBody>): User {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  const target = liveUser(ctx, id)
  const changesAccount = b.role !== undefined || b.status !== undefined
  guard(c, target, { self: !changesAccount, newRole: b.role })
  // a guest: no role and no groups (only "convert to member" makes them a member, POST .../convert-guest); switched on
  // again only while they are still in their one place, and within the plan's guests, not its seats
  if (target.role === 'guest' && b.role !== undefined) fail('forbidden', GUEST_ROLE_MSG[locale] ?? GUEST_ROLE_MSG.en, { params: { reason: 'guest_role' } })
  if (target.role === 'guest' && b.groupIds !== undefined) fail('forbidden', GUEST_ONE_PLACE_MSG[locale] ?? GUEST_ONE_PLACE_MSG.en, { params: { reason: 'guest_one_place' } })
  const groups = b.groupIds ? checkGroups(ctx, b.groupIds, locale) : undefined
  // a disabled account that stays off joins no new group (admin/groups.ts checkMembers: its access is not counted while
  // it is off); one enabled in the same change may
  if (groups && target.status !== 'active' && b.status !== 'active') {
    const had = new Set((ctx.db.query('SELECT group_id FROM group_members WHERE user_id = ?').all(id) as { group_id: string }[]).map((g) => g.group_id))
    if (groups.some((g) => !had.has(g))) fail('validation', msg('switchedOffNoGroups', locale), { fields: { 'body.groupIds': 'disabled account' }, params: { reason: 'account_disabled' } })
  }
  const before = captureState(ctx.db)
  // who may see them while the account is as it is now: a status that goes with it is told to them only
  const seenBefore = b.status !== undefined && liveStatusOf(ctx.db, id, new Date(), true) ? seenBy(ctx.db, id) : null
  const changed: Record<string, unknown> = {}
  ctx.db.transaction(() => {
    // the caller and the target as they are now (an owner who handed the team over a moment ago is an admin; a member
    // made owner meanwhile is out of reach)
    guard(c, liveUser(ctx, id), { self: !changesAccount, newRole: b.role, actor: actorNow(ctx, auth.user.id) })
    // enabling a disabled account takes a seat again (system/limits.ts; disabled accounts do not count)
    if (b.status === 'active' && target.status !== 'active') {
      if (target.role === 'guest') {
        // nothing to bring them back to: said plainly, with why (User.guest.placeOut), never a bare 409
        const out = placeOut(ctx.db, id)
        if (out) fail('conflict', msg(out === 'trashed' ? 'guestNoPlaceTrashed' : out === 'left' ? 'guestNoPlaceLeft' : 'guestNoPlaceGone', locale), { params: { reason: 'guest_no_place', placeOut: out } })
        assertGuestFree(ctx.db, locale)
      } else assertSeatFree(ctx.db, locale)
    }
    const sets: string[] = []
    const args: (string | null)[] = []
    const set = (col: string, v: string | null, key: string) => { sets.push(`${col} = ?`); args.push(v); changed[key] = v }
    if (b.name !== undefined) set('name', b.name, 'name')
    // a guest's e-mail: not one another account here gives, compared as in Settings › Profile (auth/guests.ts
    // emailUsedByOther; docs/decisions/20261116-admin-guest-email-unique.md). Guest status is read from the database
    // here, inside the write; members may still share an address, as before
    if (b.email !== undefined && b.email !== null && isGuest(ctx.db, id) && emailUsedByOther(ctx.db, id, b.email)) fail('conflict', msg('emailInUse', locale), { params: { reason: 'email_in_use' }, fields: { 'body.email': 'email_in_use' } })
    // one e-mail signs in one account (auth/users.ts signInUser): not an address another account has
    if (b.email !== undefined && b.email !== null && b.email !== target.email && emailTakenByOther(ctx.db, b.email, id)) fail('conflict', msg('emailTakenByOther', locale), { params: { reason: 'email_in_use' }, fields: { 'body.email': 'email_in_use' } })
    if (b.email !== undefined) set('email', b.email, 'email')
    if (b.role !== undefined && b.role !== target.role) set('role', b.role, 'role')
    if (b.status !== undefined && b.status !== target.status) set('status', b.status, 'status')
    if (sets.length) ctx.db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...args, id)
    // a guest switched on or off by hand (also "off" again while the server had them off): an admin decided, so a
    // restored place never switches them on by itself (admin/guests.ts returnGuestsWithPlace)
    if (b.status !== undefined && target.role === 'guest') ctx.db.query('UPDATE guests SET off_with_place = NULL, left_at = NULL WHERE user_id = ?').run(id)
    // their own open reset links end with the account (and stay ended if it is enabled again), and with a new role: a
    // link the owner or the server Mac made for a member would otherwise sign its holder in as the new admin
    if (changed.status === 'disabled' || changed.role !== undefined) revokeResetLinksFor(ctx.db, id, authOf(ctx).now())
    // a member has no admin work to protect: the devices they trusted to skip the code as an owner or admin end, and a
    // role given back later asks for the code again on every device (auth/mfa.ts)
    if (changed.role === 'member') forgetTrustedDevices(ctx.db, id)
    // their text-message number's purpose ended with the role (auth/sms.ts): it and its send rows go
    if (changed.role === 'member') deleteSms(ctx.db, id)
    // and their passkeys (auth/passkeys.ts)
    if (changed.role === 'member') deletePasskeys(ctx.db, id)
    // a disabled account's own Always allow on team connections goes and does not come back when it is enabled again
    if (changed.status === 'disabled') { ctx.db.query('DELETE FROM integration_user_allow WHERE user_id = ?').run(id); ctx.db.query('DELETE FROM connector_tool_allow WHERE user_id = ?').run(id) }
    // null = follow the team default again
    if (b.locale !== undefined) { setUserLocale(ctx.db, id, b.locale, { actor: auth.user.id, source: id === auth.user.id ? 'self' : 'admin' }); changed.locale = b.locale }
    if (groups) {
      // groups they join or leave that the folder access conversion named for them: they keep that access by name
      // (C1-A; the web asks before saving: POST /api/admin/groups/origin-check)
      const had = new Set((ctx.db.query('SELECT group_id FROM group_members WHERE user_id = ?').all(id) as { group_id: string }[]).map((g) => g.group_id))
      const kept = originKeepers(ctx.db, [...[...had].filter((g) => !groups.includes(g)), ...groups.filter((g) => !had.has(g))].map((groupId) => ({ userId: id, groupId })))
      if (kept.length) changed.originKept = kept.map((k) => ({ path: k.path, access: k.access }))
      ctx.db.query('DELETE FROM group_members WHERE user_id = ?').run(id)
      const add = ctx.db.query('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)')
      for (const g of groups) add.run(g, id)
      changed.groupIds = groups
      // out of a group: their own Always allow on the team connections it gave them goes (never comes back on its own)
      pruneMemberAllows(ctx.db)
    }
    if (Object.keys(changed).length) audit(ctx.db, { actor: auth.user.id, action: 'user.update', target: id, detail: changed })
  }).immediate()
  if (changed.name !== undefined) forgetUserName(ctx, id)
  // asked-for deletions they no longer handle (demoted), or that are now only the owner's (a member made an admin)
  if (changed.role === 'member') try { notificationsOf(ctx).forgetDeletionNotices({ userId: id }) } catch { /* the inbox row ages out */ }
  if (changed.role === 'admin') try { notificationsOf(ctx).forgetDeletionNotices({ requesterId: id }) } catch { /* the inbox row ages out */ }
  // the person's open windows ask for their language again (GET /api/me) and switch without a reload
  if (changed.locale !== undefined) ctx.services.realtime.publish(id, LOCALE_CHANGED)
  // a new role or new groups: their open windows read their account again (the Admin area closes at once, not after a reload)
  if (changed.role !== undefined || changed.groupIds !== undefined) ctx.services.realtime.publish(id, MY_PROFILE_CHANGED)
  // disabled or enabled again: nothing buffered under the earlier state is replayed (group / rule changes made while
  // the account was disabled never reached afterAccessChange for them)
  if (changed.status !== undefined) ctx.services.realtime.forgetReplay(id)
  // their status message (docs/DECISIONS.md "상태 메시지") is the team's only while the account is on: open windows read
  // the directory again when it goes or comes back with the account
  if (changed.status !== undefined && liveStatusOf(ctx.db, id, new Date(), true)) statusGoneWithAccount(ctx, true, [seenBefore ?? (() => false), seenBy(ctx.db, id)])
  if (changed.status === 'disabled') {
    // their "Allow all websites" for the AI's web reads goes off for good (audited when it was on)
    accountDeactivated(ctx.db, id, auth.user.id)
    // a guest switched off: their window (open now, or opened later) shows the guest's screen before any password (guest
    // walkthrough S6)
    if (target.role === 'guest') noteRemovedSignIns(ctx, id, 'removed')
    authOf(ctx).endUserSessions(id, 'disabled')
    stopTurnsOf(ctx, id, 'requester_disabled')
    resetEngineSessions(ctx, id)
    // the people in the chats they shared read the change under the box at once (Chat.shared.byGone, QA TC-7431)
    creatorChatsChanged(ctx, id)
    // their folder shares open for nobody while they are off: the people on them start fresh AI sessions
    folderReadersLost(ctx.db, ownerFolderGrantees(ctx.db, id))
  }
  // switched on again: the line under the box of the chats they shared goes back to normal
  if (changed.status === 'active') creatorChatsChanged(ctx, id)
  // their running AI sign-ins: disabled, all of them; made a member, the team's (their own personal ones are theirs to keep)
  if (changed.status === 'disabled' || changed.role === 'member') { const cc = existingCredentialsOf(ctx); if (cc) cancelLoginsOf(cc, id, { teamOnly: changed.status !== 'disabled' }) }
  if (changed.status === 'disabled' || changed.role === 'member') { revokeInvitesBy(ctx, id); revokeResetLinksBy(ctx, id); revokeTeamLinksBy(ctx, id) }
  // their AI apps' group management (connector scope mcp:admin) ends for good, like their invites
  if (changed.status === 'disabled' || changed.role === 'member') dropAdminScope(ctx.db, id, changed.role === 'member' ? 'role' : 'status', auth.user.id)
  // any role change ends their trusted devices and the step-up of their sign-ins (auth/mfa.ts): the administrative
  // interface asks again under the new role
  if (changed.role !== undefined) { forgetTrustedDevices(ctx.db, id); revokeStepUp(ctx.db, [id]) }
  // enabled again: whatever it reads now counts from here (captureState holds active accounts only), so the team projects
  // it gets back are recorded and their members told like any other join (chat/project-joins.ts; docs/DECISIONS.md
  // "Project contents only for members")
  if (changed.role !== undefined || changed.groupIds !== undefined || changed.status === 'active') afterAccessChange(ctx, before, { actor: auth.user.id, target: id, ...(changed.status === 'active' ? { via: 'account' } : {}) })
  // disabled: out of the team rooms and the everyone room now; enabled again: back in, seeing messages from now on
  // (afterAccessChange syncs the rooms too, so only a status change on its own needs this)
  else if (changed.status !== undefined) syncRoomsNow(ctx)
  // enabled again, or new groups: templates that now reach them are offered at once
  if (changed.status === 'active' || changed.groupIds !== undefined) notifyTemplateOffers(ctx, { userId: id })
  return toUser(ctx.db, getUser(ctx.db, id)!)
}

class UniqueTaken extends Error { constructor(public field: string) { super(field) } }
/** SQLite unique / primary key violation (a concurrent insert won). */
export const isUniqueViolation = (e: unknown) => e instanceof Error && /UNIQUE constraint failed|PRIMARY KEY/i.test(e.message)

/**
 * Open invites made by someone who can no longer invite (deleted, disabled, no longer admin) stop working; with
 * `role`, only the invites of that role (an owner who became admin keeps their member invites, not admin ones).
 */
export function revokeInvitesBy(ctx: AppContext, userId: string, role?: 'admin' | 'member'): number {
  const now = new Date().toISOString()
  const open = 'UPDATE invites SET revoked_at = ? WHERE created_by = ? AND used_at IS NULL AND revoked_at IS NULL'
  return (role ? ctx.db.query(`${open} AND role = ?`).run(now, userId, role) : ctx.db.query(open).run(now, userId)).changes
}

/**
 * Open password reset links made by someone who can no longer make them (deleted, disabled, no longer admin) stop
 * working, like their invites: such a link signs its holder in as the member, so an ex-admin who kept one could
 * otherwise take the account over. Links made by nobody (server-Mac recovery, created_by NULL) are not touched.
 * Marked used rather than deleted, so re-enabling the maker does not bring them back.
 */
export function revokeResetLinksBy(ctx: AppContext, userId: string): number {
  return ctx.db.query('UPDATE password_resets SET used_at = ? WHERE created_by = ? AND used_at IS NULL').run(new Date().toISOString(), userId).changes
}

// (the names live in shared/src/folder-labels.ts: files/share-places.ts reads the same table)
export { ARCHIVE_DIR }

/**
 * Personal folder of a deleted member: 'transfer' moves users/<id>/ into the owner's personal folder (only the
 * owner sees it), without .attachments/ (chat attachments go with the chats), the way a move on the Files screen does
 * (version history, projects and the text cache follow it: team-files/service.ts archiveFolder); 'delete' removes it.
 */
function handlePersonalFolder(ctx: AppContext, id: string, how: 'transfer' | 'delete', actorId: string | null): string | null {
  const root = ctx.files.fx.root
  const src = path.join(root, 'users', id)
  let st: fs.Stats
  try { st = fs.lstatSync(src) } catch { return null }
  if (!st.isDirectory() || st.isSymbolicLink()) return null
  // the synced folders in it (read before it moves): their history goes with the content (sync/purge-due.ts)
  const synced = personalRoots(ctx.db, id)
  if (how === 'delete') { fs.rmSync(src, { recursive: true, force: true }); void dropSyncRootsLocked(ctx, synced); return null }
  const owner = ctx.db.query("SELECT id, locale FROM users WHERE role = 'owner' AND deleted_at IS NULL LIMIT 1").get() as { id: string; locale: Locale | null } | null
  if (!owner) { fs.rmSync(path.join(src, '.attachments'), { recursive: true, force: true }); return null }
  const ownerDir = path.join(root, 'users', owner.id)
  // a folder in the owner's own folder, which only they see: named in their language, or the one already there in
  // another language (never a second archive folder)
  const label = Object.values(ARCHIVE_DIR).find((n) => { try { return fs.lstatSync(path.join(ownerDir, n)).isDirectory() } catch { return false } })
    ?? ARCHIVE_DIR[owner.locale ?? getTeamSettings(ctx.db).defaultLocale]
  const dir = path.join(ownerDir, label)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  // the archive must be a real folder inside the owner's personal folder, not a link leading elsewhere
  for (const p of [ownerDir, dir]) if (!fs.lstatSync(p).isDirectory()) throw new Error(`archive folder is not a plain folder: ${p}`)
  // a name free on disk and in the database (a folders row or a project an earlier archive left at or under that path:
  // the move refuses to land on either)
  const rel = (n: string) => ['users', owner.id, label, n].join('/')
  const under = (col: string) => `${col} = ? OR substr(${col}, 1, length(?) + 1) = ? || '/'`
  const taken = (n: string) => fs.existsSync(path.join(dir, n))
    || !!ctx.db.query(`SELECT 1 FROM folders WHERE ${under('path')}`).get(rel(n), rel(n), rel(n))
    || !!ctx.db.query(`SELECT 1 FROM projects WHERE trashed_with IS NULL AND (${under('folder_path')})`).get(rel(n), rel(n), rel(n))
  let name = id
  for (let i = 2; taken(name); i++) name = `${id}-${i}`
  // the server's own deletion (a request that came due) records the move as the owner's: the archive is theirs
  componentC(ctx).files.archiveFolder(actorId ?? owner.id, `users/${id}`, rel(name))
  // in the owner's archive now: each synced folder's history starts again at night, hidden until then
  markAccountPurge(ctx.db, synced)
  return rel(name)
}

export async function deleteUser(c: Context<AppEnv>, ctx: AppContext, id: string, personalFolder: 'transfer' | 'delete', proof: { password?: string; reauthFlow?: string } = {}): Promise<void> {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  // the owner deletes anyone but themselves; an admin deletes a plain member only (never the owner, another admin or
  // themselves: guard), and types their password again first (or, without one, confirms with Google: auth/reauth.ts).
  // The contract says so too: this is the second check
  if (auth.user.role !== 'owner' && auth.user.role !== 'admin') fail('forbidden')
  const first = liveUser(ctx, id)
  guard(c, first)
  let passwordChecked = false
  if (auth.user.role === 'admin') {
    await requireReauth(c, ctx, proof, { missing: 'forbidden' })
    passwordChecked = true
  }
  // the password check above waited: read the person again, and once more inside the transaction below, so what
  // decides is what they are at the moment of the delete (a member promoted to admin meanwhile is refused)
  guard(c, liveUser(ctx, id))
  await removeAccount(ctx, {
    targetId: id, actorId: auth.user.id, personalFolder, why: 'admin', log: c.get('log'),
    check: () => {
      // who acts is read again too: an admin demoted (or disabled, or deleted) while the password was checked is nobody
      const row = ctx.db.query(`SELECT id, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role, status, deleted_at FROM users WHERE id = ?`).get(auth.user.id) as { id: string; role: Role; status: string; deleted_at: string | null } | null
      if (!row) return fail('forbidden')
      if (row.deleted_at || row.status !== 'active' || (row.role !== 'owner' && row.role !== 'admin')) fail('forbidden')
      // an admin by now who was not asked for the password (they were the owner at the start) is refused too
      if (row.role === 'admin' && !passwordChecked) fail('forbidden', msg('wrongPassword', locale), { fields: { 'body.password': 'wrong password' } })
      guard(c, liveUser(ctx, id), { actor: { id: row.id, role: row.role } })
    },
  })
}

function removalDetail(o: Pick<RemoveAccountOptions, 'personalFolder' | 'why' | 'actorId'>, requested: boolean, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { personalFolder: o.personalFolder, ...(requested ? { requested: true } : {}), ...(o.why === 'self_request' ? { why: 'self_request', automatic: o.actorId === null } : {}), ...extra }
}

const personalFolderLeft = (ctx: AppContext, id: string) => {
  try { const st = fs.lstatSync(path.join(ctx.files.fx.root, 'users', id)); return st.isDirectory() && !st.isSymbolicLink() } catch { return false }
}

/**
 * Once after a start (auth/sweeper.ts): a deletion cut short after its write (a crash, a kill) is finished. The
 * personal folder still at users/<id> of a deleted account goes where its user.delete record said (the owner's archive,
 * or removed); for a person who had asked, their private chats and trashed files go too. The record gets
 * `finishedAtStart`. Nothing to do: nothing happens.
 */
export async function finishRemovals(ctx: AppContext): Promise<number> {
  const gone = ctx.db.query(`SELECT u.id, (SELECT handled_at IS NOT NULL FROM account_deletion_requests r WHERE r.user_id = u.id) AS asked
    FROM users u WHERE u.deleted_at IS NOT NULL`).all() as { id: string; asked: number | null }[]
  let n = 0
  for (const u of gone) {
    const left = personalFolderLeft(ctx, u.id)
    const asked = !!u.asked
    const chats = asked && !!ctx.db.query('SELECT 1 FROM chats WHERE user_id = ? AND shared_at IS NULL LIMIT 1').get(u.id)
    if (!left && !chats) continue
    const rec = ctx.db.query("SELECT id, detail FROM audit_log WHERE action = 'user.delete' AND target = ? ORDER BY id DESC LIMIT 1").get(u.id) as { id: number; detail: string | null } | null
    let detail: Record<string, unknown> = {}
    try { detail = rec?.detail ? JSON.parse(rec.detail) : {} } catch { /* an unreadable record: the default below */ }
    try {
      if (asked) { purgePrivateChatsOf(ctx, u.id); componentC(ctx).files.forgetTrashUnder(`users/${u.id}`) }
      let movedTo: string | null = null
      if (left) {
        movedTo = handlePersonalFolder(ctx, u.id, detail.personalFolder === 'delete' ? 'delete' : 'transfer', null)
        if (asked && !personalFolderLeft(ctx, u.id)) componentC(ctx).files.forgetRecordsUnder(`users/${u.id}`)
      }
      if (rec) ctx.db.query('UPDATE audit_log SET detail = ? WHERE id = ?').run(JSON.stringify({ ...detail, ...(movedTo ? { movedTo } : {}), finishedAtStart: true, unfinished: undefined }), rec.id)
      n++
    } catch (err) { ctx.log.warn('a deleted account\'s folder or private data could not be finished; tried again at the next start', { err, userId: u.id }) }
  }
  return n
}

export interface RemoveAccountOptions {
  targetId: string
  /** who deletes: the owner or an admin on the members screen; null = the server, when a person's own request came due */
  actorId: string | null
  personalFolder: 'transfer' | 'delete'
  /** 'admin': the members screen; 'self_request': the person's own request came due (auth/deletion-requests.ts) */
  why: 'admin' | 'self_request'
  log?: AppContext['log']
  /** run first inside the write (the caller's checks, read again there); throws to refuse */
  check?: () => void
}

/**
 * Delete an account (docs/DECISIONS.md "Self-service account deletion"): the users row stays as a tombstone (id, name,
 * deleted_at; the username is freed, the password and email go), and everything that is the person's goes with it:
 * sessions, groups, folder rules, their own AI and service connections, profile, pins, list folders, and what every
 * area registered in auth/account-removal.ts. The caller checked who may do it; `check` runs again inside the write.
 * When the person had asked for it (an open request, or `why` 'self_request'), their private chats and memories, the
 * files they had put in the trash and the file history and folder records left under users/<id>/ go now too, not after
 * the retention days. The personal folder goes to the owner's archive ('transfer') or is removed ('delete').
 */
export async function removeAccount(ctx: AppContext, o: RemoveAccountOptions): Promise<{ requested: boolean }> {
  const id = o.targetId
  const actor = o.actorId
  const log = o.log ?? ctx.log
  const target = liveUser(ctx, id)
  const before = captureState(ctx.db)
  // the people in the chats they shared with others, read before the deletion (each gets a notice after it, QA TC-7341)
  let sharedChats: ReturnType<typeof peopleInChatsOf> = []
  try { sharedChats = peopleInChatsOf(ctx, id) } catch (e) { log.warn('the people of a deleted member\'s shared chats could not be read', { err: e, userId: id }) }
  const now = new Date(authOf(ctx).now()).toISOString()
  // their folder shares end with the account: the people on them start fresh AI sessions (read before the rows go)
  const shareLost = ownerFolderGrantees(ctx.db, id)
  // their sign-ins at services through connections made from templates: read now, the services told after the delete
  let revokeSignIns = () => {}
  try { revokeSignIns = integrationsOf(ctx).signInsToRevoke(id) } catch (e) { log.warn('sign-ins of a deleted member could not be read for revoking', { err: e, userId: id }) }
  let requested = false
  let pruned: Pruned[] = []
  let ownAi: string[] = []
  let hadStatus = false
  // who may see them before the account goes (afterwards nobody shares a place with it): their status goes to them only
  const seen = liveStatusOf(ctx.db, id, new Date(), true) ? seenBy(ctx.db, id) : () => false
  let auditId = 0
  ctx.db.transaction(() => {
    o.check?.()
    // never the owner, and only an account that is still there (the sweep reads it again here too)
    const now2 = liveUser(ctx, id)
    if (now2.role === 'owner') fail('forbidden')
    // their "Allow all websites" for the AI's web reads goes off (audited when it was on)
    accountDeactivated(ctx.db, id, actor)
    // tombstone: the username is freed for reuse, the id (personal folder name, usage, audit) is never reused
    ctx.db.query("UPDATE users SET status = 'disabled', deleted_at = ?, username = ?, password_hash = NULL, email = NULL WHERE id = ?")
      .run(now, `${target.username}#deleted-${Date.parse(now).toString(36)}`, id)
    ctx.db.query('DELETE FROM group_members WHERE user_id = ?').run(id)
    // their rules go; a project folder in projects/ keeps "everyone: none" when they were its last rule (the creator of a
    // project nobody else was added to: it fails closed to the owner and admins)
    const ruled = foldersWithRuleOf(ctx.db, 'user', id)
    ctx.db.query("DELETE FROM folder_rules WHERE subject_type = 'user' AND subject_id = ?").run(id)
    keepProjectFloors(ctx.db, ruled, actor)
    ctx.db.query('DELETE FROM password_resets WHERE user_id = ?').run(id)
    ctx.db.query("DELETE FROM budgets WHERE subject_type = 'user' AND subject_id = ?").run(id)
    // external-service connections: their own go with them (keys included), and they leave team connections' rules
    ctx.db.query("DELETE FROM integrations WHERE scope = 'personal' AND owner_user_id = ?").run(id)
    ctx.db.query("DELETE FROM integration_access WHERE subject_type = 'user' AND subject_id = ?").run(id)
    ctx.db.query('DELETE FROM integration_user_allow WHERE user_id = ?').run(id)
    ctx.db.query('DELETE FROM connector_tool_allow WHERE user_id = ?').run(id)
    // and templates' rules (an id nobody can see any more would block every later change of that rule)
    ctx.db.query("DELETE FROM integration_template_access WHERE subject_type = 'user' AND subject_id = ?").run(id)
    ctx.db.query("DELETE FROM drive_team_share_access WHERE subject_type = 'user' AND subject_id = ?").run(id)
    // and the chats shared with them by name (chat/chat-audience.ts; their messages there stay under the tombstone name;
    // their "Hide from my list" rows and notices go with the chat cleanup hook, chat/account-cleanup.ts). Their own chats
    // shared with people and groups go with their other chats (auth/sweeper.ts: shared_at is NULL there), as Drive
    // deletes an owner's files
    ctx.db.query("DELETE FROM chat_audience WHERE subject_type = 'user' AND subject_id = ?").run(id)
    // their own AI connections (tokens and keys included) go with them, like their own service connections; team
    // connections assigned to them lose that row, and one left with no group or person is switched off, not team-wide
    ownAi = (ctx.db.query('SELECT id FROM engine_credentials WHERE owner_user_id = ?').all(id) as { id: string }[]).map((r) => r.id)
    ctx.db.query('DELETE FROM engine_credentials WHERE owner_user_id = ?').run(id)
    pruned = pruneAssignments(ctx.db, actor, now)
    // their photo, title and status: the users row stays as a tombstone, so the profile's cascade never runs
    ctx.db.query('DELETE FROM user_profiles WHERE user_id = ?').run(id)
    // their status message (auth/status-messages.ts), for the same reason; the team is told below when it saw one
    hadStatus = !!liveStatusOf(ctx.db, id, new Date(), true)
    ctx.db.query('DELETE FROM user_status_messages WHERE user_id = ?').run(id)
    // their pinned chats (chat/pins.ts) and conversations (rooms/service.ts pin; a DM keeps their member row), for the
    // same reason
    ctx.db.query('DELETE FROM chat_pins WHERE user_id = ?').run(id)
    ctx.db.query('DELETE FROM room_pins WHERE user_id = ?').run(id)
    // their list folders and what they filed in them (chat/nav-folders.ts): the names are theirs, and the users row is a
    // tombstone, so the cascade never runs (items first: they point at the folders)
    ctx.db.query('DELETE FROM nav_folder_items WHERE user_id = ?').run(id)
    ctx.db.query('DELETE FROM nav_folders WHERE user_id = ?').run(id)
    // the person had asked for this (Settings › Profile › Delete account): the request is handled
    requested = closeDeletionRequest(ctx, id, actor, now) || o.why === 'self_request'
    // the audit row is written in the same write as the tombstone: a crash after the commit still leaves the record
    // (the restore runbook lists deleted accounts from it; finishRemovals reads how the folder was to be handled), and
    // its detail is completed below
    auditId = audit(ctx.db, { actor, action: 'user.delete', target: id, detail: removalDetail(o, requested, { unfinished: true }) })
  })()
  revokeSignIns()
  statusGoneWithAccount(ctx, hadStatus, [seen])
  // their own AI connections went with them: the engines' state is read again, open screens ask again
  { const cc = existingCredentialsOf(ctx); if (cc && ownAi.length) { for (const k of ownAi) cc.cache.delete(k); connectionsChanged(cc) } }
  afterPrune(ctx, actor, pruned)
  if (requested) settleDeletionRequestNotices(ctx, id)
  // their open windows are told on the sign-in page that the account was removed, not "signed out elsewhere" (TC-1974)
  // a guest's window says so in the guest's words, with the team's name (guest walkthrough S6)
  noteRemovedSignIns(ctx, id, isGuest(ctx.db, id) ? 'removed' : undefined)
  authOf(ctx).endUserSessions(id, 'revoked')
  stopTurnsOf(ctx, id, 'requester_removed')
  resetEngineSessions(ctx, id)
  folderReadersLost(ctx.db, shareLost)
  revokeInvitesBy(ctx, id)
  revokeResetLinksBy(ctx, id)
  revokeTeamLinksBy(ctx, id)
  // an AI sign-in they were in the middle of (theirs, team or personal) ends with the account
  { const cc = existingCredentialsOf(ctx); if (cc) cancelLoginsOf(cc, id, { teamOnly: false }) }
  // they asked for it: what they had thrown away goes now, before the folder moves (a trashed item of the folder would
  // follow it into the owner's archive)
  let purged: { chats: number; trash: number; versions: number; folders: number } | null = null
  if (requested) {
    try {
      const chats = purgePrivateChatsOf(ctx, id)
      const trash = componentC(ctx).files.forgetTrashUnder(`users/${id}`)
      purged = { chats, trash, versions: 0, folders: 0 }
    } catch (e) { log.error('private data of a deleted account was not removed at once (the retention sweeps remove it later)', { err: e, userId: id }) }
  }
  // the account is gone either way; a folder that could not be handled stays where it is (only nobody sees it now)
  let movedTo: string | null = null
  let folderError: string | null = null
  try { movedTo = handlePersonalFolder(ctx, id, o.personalFolder, actor) } catch (e) {
    folderError = (e as Error).message
    log.error('personal folder of a deleted member was not handled', { err: e, userId: id })
  }
  // file history and folder records still under users/<id>/ (a removed folder's, or a move that failed) have no file
  // any more that anyone can open: they go now, not after the history days
  // (not when the folder is still there: a transfer with no owner to take it, or a move that failed, keeps the files
  // and so their history)
  if (requested && !folderError && !personalFolderLeft(ctx, id)) {
    try { const left = componentC(ctx).files.forgetRecordsUnder(`users/${id}`); if (purged) { purged.versions = left.versions; purged.folders = left.folders } } catch (e) { log.warn('file records of a deleted account were not removed', { err: e, userId: id }) }
  }
  // what every area keeps per person (auth/account-removal.ts): counts only in the audit
  let cleaned = 0
  try { cleaned = await runAccountCleanups(ctx, id) } catch (e) { log.error('account cleanup failed; it runs again at the next start', { err: e, userId: id }) }
  const off = pruned.filter((p) => p.switchedOff).map((p) => ({ id: p.id, label: p.label }))
  ctx.db.query('UPDATE audit_log SET detail = ? WHERE id = ?').run(JSON.stringify({
    ...removalDetail(o, requested), movedTo, ...(folderError ? { folderError } : {}),
    ...(off.length ? { aiConnectionsOff: off } : {}), ...(ownAi.length ? { ownAiConnections: ownAi.length } : {}), ...(purged ? { purged } : {}), ...(cleaned ? { cleaned } : {}),
  }), auditId)
  afterAccessChange(ctx, before, { actor, target: id })
  accountChatsGone(ctx, id, sharedChats)
  return { requested }
}

export async function resetPassword(c: Context<AppEnv>, ctx: AppContext, id: string, b: In<typeof ResetPasswordBody> = {}): Promise<{ temporaryPassword: string; expiresAt: string; signInUrl: string }> {
  const auth = c.get('auth')!
  const target = liveUser(ctx, id)
  guard(c, target)
  const temp = temporaryFor(c, b.temporaryPassword, target.username)
  const hash = await hashPassword(temp)
  const nowMs = authOf(ctx).now()
  const now = new Date(nowMs).toISOString()
  const expiresAt = tempPasswordExpiry(nowMs)
  const { google: googleGone, revokeGoogle } = ctx.db.transaction(() => {
    // read again after the (slow) hash: a target who became the owner or an admin meanwhile (a transfer committing now),
    // or a caller who is no longer allowed, is refused, so a temporary password never lands on the new owner
    guard(c, liveUser(ctx, id), { actor: actorNow(ctx, auth.user.id) })
    // whoever holds the temporary password can sign in as the person: their own Google data connections go first, in
    // this write (docs/decisions/20261204-admin-mfa-team-google-only.md), so a failure never leaves the temporary
    // password live with the tokens intact and an admin without a second factor never reaches them
    const revokeGoogle = takePersonalGoogle(ctx, id, auth.user.id, 'reset_password')
    ctx.db.query('UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_expires_at = ?, temp_password_failures = 0, password_reset_by = ?, password_reset_at = ? WHERE id = ?').run(hash, expiresAt, auth.user.id, now, id)
    // a reset link sent earlier (maybe to the wrong place) stops working: the admin chose a temporary password instead.
    // A connected Google account too: a reset after a suspected break-in locks every old way in out
    // (docs/decisions/20261122-google-login-identity.md)
    revokeResetLinksFor(ctx.db, id, nowMs)
    const google = forgetLoginIdentities(ctx.db, id) > 0
    audit(ctx.db, { actor: auth.user.id, action: 'user.reset_password', target: id, ...(google ? { detail: { googleDisconnected: true } } : {}) })
    return { google, revokeGoogle }
  }).immediate()
  revokeGoogle()
  authOf(ctx).endUserSessions(id, 'password_changed')
  // every change to how someone signs in with Google is told to the owners and admins
  if (googleGone) notifySignInChange(ctx, id, auth.user.id, 'signin_google_disconnected')
  authOf(ctx).limiter.clearAccount(target.username)
  return { temporaryPassword: temp, expiresAt, signInUrl: linkBase(c, ctx) }
}

/** DELETE /api/admin/users/:id/google (Sign in with Google, docs/AGENTS/plan/20261122-0616-google-login-admin.md): the
 * person's Google account no longer signs them in. The rules of the other actions on people (guard): never the owner or
 * yourself (your own is in Settings › Security & devices), only the owner acts on admins; checked again inside the
 * write. Their sessions end (one made with that Google account must not outlive it); the person, the owners and the
 * admins are told (Activity). Audited without the Google account or its
 * address; nothing removed, nothing audited. Refused (409) for a person without a password: Google is their only way
 * in, and an admin must not leave anyone without one. The way out is a temporary password, which disconnects Google too
 * (docs/decisions/20261122-google-reauth.md). */
export function disconnectUserGoogle(c: Context<AppEnv>, ctx: AppContext, id: string): void {
  const auth = c.get('auth')!
  guard(c, liveUser(ctx, id))
  const gone = ctx.db.transaction(() => {
    const target = liveUser(ctx, id)
    guard(c, target, { actor: actorNow(ctx, auth.user.id) })
    if (!target.password_hash) fail('conflict', msg('googleOnlyMember', c.get('locale')), { params: { reason: 'no_password' } })
    if (!forgetLoginIdentities(ctx.db, id)) return false
    audit(ctx.db, { actor: auth.user.id, action: 'user.google_disconnected', target: id })
    return true
  }).immediate()
  if (!gone) return
  // a session made with that Google account must not outlive it
  authOf(ctx).endUserSessions(id, 'revoked')
  notifySignInChange(ctx, id, auth.user.id, 'signin_google_disconnected', { alsoTarget: true })
}

/** Guard for reset links (the link itself is made in auth/accounts.ts). */
export function guardResetLink(c: Context<AppEnv>, ctx: AppContext, id: string): UserRow {
  const target = liveUser(ctx, id)
  guard(c, target)
  if (target.status !== 'active') fail('conflict', msg('accountDisabled', c.get('locale')))
  return target
}

/**
 * 팀장 넘기기 (docs/DECISIONS.md "W6"; admin/handover.ts). The password was checked by the route (owner-reauth: 5 wrong
 * tries per 15 minutes) before this runs. Everything that decides is read again inside one `.immediate()` write, so two
 * transfers at once can never leave two owners (security review S1: the role check ran before two awaits, and the
 * swap never looked at what it changed):
 *   - the caller is still the active owner, the target an active non-owner who changed their temporary password and
 *     signed in at least once (an expiring temporary password would strand the team: nobody can reset an owner);
 *   - the demote and the promote must each change exactly one row; anything else rolls back with 409 owner_changed.
 * In the same write: the ex-owner's admin invites stop (an admin may not make them), every lead flag is cleared (used
 * or not: no card is left urging a handover to someone the old owner picked), the transfer is recorded with where it
 * came from (`via`: lead_card when the target joined with this owner's lead link, decided here, never by the client),
 * and on a hosted team with handoverSafe the recovery lock is set (system/cli.ts reset-link). After the commit: the
 * access change is applied, the connections the caller asked to end are ended (each on its own; a failure never undoes
 * the transfer), and both people, the other admins and their open windows are told.
 * Sessions are not ended: the role is read on every request (auth/service.ts resolve).
 */
export async function transferOwnership(c: Context<AppEnv>, ctx: AppContext, b: { userId: string; end?: readonly HandoverConnectionRef[] }): Promise<{ ok: true; ended: EndedConnection[] }> {
  const auth = c.get('auth')!
  const locale = c.get('locale')
  const me = auth.user.id
  if (b.userId === me) fail('forbidden', msg('notOnSelf', locale))
  const changedMeanwhile = () => fail('conflict', handoverText('ownerChanged', locale), { params: { reason: 'owner_changed' } })
  const ready = (t: UserRow) => {
    if (t.status !== 'active') fail('conflict', msg('accountDisabled', locale))
    if (t.role === 'owner') changedMeanwhile()
    // a guest never becomes the owner: they would have to be a member first (POST /api/admin/users/:id/convert-guest)
    if (t.role === 'guest') fail('forbidden')
    if (t.must_change_password || !t.last_seen_at) fail('conflict', handoverText('targetNotReady', locale), { params: { reason: 'target_not_ready' } })
  }
  ready(liveUser(ctx, b.userId))
  const before = captureState(ctx.db)
  const at = new Date(authOf(ctx).now()).toISOString()
  const transferId = newId()
  let via: 'lead_card' | 'members_menu' = 'members_menu'
  let toEnd: { kind: HandoverConnectionRef['kind']; id: string; label: string }[] = []
  ctx.db.transaction(() => {
    const caller = ctx.db.query(`SELECT CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role, status, deleted_at FROM users WHERE id = ?`).get(me) as { role: Role; status: string; deleted_at: string | null } | null
    if (!caller || caller.deleted_at || caller.status !== 'active' || caller.role !== 'owner') changedMeanwhile()
    ready(liveUser(ctx, b.userId))
    const lead = ctx.db.query('SELECT id FROM invites WHERE lead_hint = 1 AND lead_hint_by = ? AND used_by = ? AND used_at IS NOT NULL LIMIT 1').get(me, b.userId) as { id: string } | null
    if (lead) via = 'lead_card'
    // Each update targets one id, so it changes one row or none. `changes` is not compared with 1: the users table has
    // AFTER UPDATE triggers (safe_ops_policy), and Bun 1.3 counts their rows too (2 here), Bun 1.4 does not. So none
    // means someone changed it meanwhile, and the end state is checked directly: exactly one owner, the target.
    if (ctx.db.query("UPDATE users SET role = 'admin' WHERE id = ? AND role = 'owner' AND status = 'active' AND deleted_at IS NULL").run(me).changes < 1) changedMeanwhile()
    if (ctx.db.query("UPDATE users SET role = 'owner' WHERE id = ? AND role != 'owner' AND guest = 0 AND status = 'active' AND deleted_at IS NULL AND must_change_password = 0").run(b.userId).changes < 1) changedMeanwhile()
    const owners = ctx.db.query("SELECT id FROM users WHERE role = 'owner' AND deleted_at IS NULL").all() as { id: string }[]
    if (owners.length !== 1 || owners[0]!.id !== b.userId) changedMeanwhile()
    // the ex-owner is now an admin, who may not make admin invites: the ones made while owner die with that power
    // (their member invites stay: an admin may still make those). Reset links need nothing here: resetUsable
    // already limits an admin's links to members, so those made for admins or the new owner stop working.
    const revoked = revokeInvitesBy(ctx, me, 'admin')
    // the lead link is over with the handover: an open one stops (its message promised a handover by someone who is no
    // longer the owner), and every flag goes, used or not (no card left urging a handover to someone the old owner picked)
    const leadsStopped = ctx.db.query('UPDATE invites SET revoked_at = ? WHERE lead_hint = 1 AND used_at IS NULL AND revoked_at IS NULL').run(at).changes
    const unflagged = ctx.db.query('UPDATE invites SET lead_hint = 0 WHERE lead_hint = 1').run().changes
    // reset links made by nobody (the server's CLI, the hosted control plane) for either person stop: one minted before
    // the handover must not sign its holder in as the new owner, or as the old owner now an admin, afterwards
    const cliLinks = ctx.db.query('UPDATE password_resets SET used_at = ? WHERE created_by IS NULL AND used_at IS NULL AND user_id IN (?, ?)').run(at, me, b.userId).changes
    // what to end of the caller's own connections is kept with the transfer, in this write: a stop right after the
    // commit cannot leave the old owner's tokens serving the team unnoticed (retried at the server's start; the new
    // owner sees what is left and can end it from the Inbox)
    toEnd = b.end?.length ? toEndOf(ctx, me, b.end) : []
    // the new owner's member card is over (onboarding/member-welcome.ts); after the commit ensureOwnCard makes it a
    // fresh owner card when they are new here and never had a connection of their own, else it stays hidden
    ctx.db.query('UPDATE member_welcome SET hidden_at = COALESCE(hidden_at, ?) WHERE user_id = ?').run(at, b.userId)
    ctx.db.query('INSERT INTO owner_transfers (id, from_user, to_user, via, invite_id, at, to_end) VALUES (?, ?, ?, ?, ?, ?, ?)').run(transferId, me, b.userId, via, lead?.id ?? null, at, JSON.stringify(toEnd))
    const locked = setRecoveryLockIn(ctx, transferId, at)
    audit(ctx.db, { actor: me, action: 'owner.transfer', target: b.userId, detail: { from: me, to: b.userId, via, ...(revoked ? { adminInvitesRevoked: revoked } : {}), ...(unflagged ? { leadHintsCleared: unflagged } : {}), ...(leadsStopped ? { leadInvitesRevoked: leadsStopped } : {}), ...(cliLinks ? { recoveryLinksStopped: cliLinks } : {}), ...(locked ? { recoveryLocked: true } : {}) } })
  }).immediate()
  // the new owner's own account deletion request ends: the owner's account is never deleted that way (they hand the
  // team over first)
  try { cancelDeletion(ctx, b.userId, 'ownership', me) } catch (err) { c.get('log').warn('an open account deletion of the new owner was not cancelled', { err }) }
  // what an owner or admin handles in the account-deletion inbox follows the roles (the reconcile pass gives each
  // their entries again: an admin only the members')
  try { notificationsOf(ctx).forgetDeletionNotices({ userId: me }) } catch { /* the inbox row ages out */ }
  try { notificationsOf(ctx).forgetDeletionNotices({ requesterId: b.userId }) } catch { /* the inbox row ages out */ }
  // the new owner's own card (never throws)
  ensureOwnCard(ctx, b.userId, authOf(ctx).now())
  // committed: nothing below may turn it into an error. Access first, then both people and the admins are told (their
  // windows refresh their role), then the slow part: the connections asked to be ended (Google is called for a share)
  try { afterAccessChange(ctx, before, { actor: me, target: b.userId }) } catch (err) { c.get('log').error('access change after a handover failed', { err }) }
  const t = { id: transferId, from: me, to: b.userId }
  tellTransfer(ctx, t)
  let ended: EndedConnection[] = []
  try { ended = toEnd.length ? await endConnections(ctx, me, toEnd) : [] } catch (err) { c.get('log').error('ending connections after a handover failed', { err }) }
  recordEnded(ctx, t, ended)
  // both people's roles changed: their trusted devices and the step-up of their sign-ins end (auth/mfa.ts)
  for (const id of [me, b.userId]) { forgetTrustedDevices(ctx.db, id); revokeStepUp(ctx.db, [id]) }
  return { ok: true, ended }
}

/**
 * Switch an account off from the server side (a guest who is no longer in their one place: auth/guests.ts
 * disableGuestIfPlaceless): what PATCH status 'disabled' does, without a caller. Returns false when it was not active.
 */
export function disableAccount(ctx: AppContext, id: string, actorId: string | null, why: string): boolean {
  let done = false
  // who may see them while the account is on: its status goes to them only
  const seen = liveStatusOf(ctx.db, id, new Date(), true) ? seenBy(ctx.db, id) : () => false
  ctx.db.transaction(() => {
    // read first, then write: `changes` of an UPDATE on users counts the safe-ops trigger's write too on some Bun
    // versions (1.3.12 answers 2), so it cannot tell whether this row changed
    if (!ctx.db.query("SELECT 1 FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(id)) return
    ctx.db.query("UPDATE users SET status = 'disabled' WHERE id = ?").run(id)
    revokeResetLinksFor(ctx.db, id, authOf(ctx).now())
    ctx.db.query('DELETE FROM integration_user_allow WHERE user_id = ?').run(id)
    ctx.db.query('DELETE FROM connector_tool_allow WHERE user_id = ?').run(id)
    audit(ctx.db, { actor: actorId, action: 'user.update', target: id, detail: { status: 'disabled', why } })
    done = true
  }).immediate()
  if (!done) return false
  ctx.services.realtime.forgetReplay(id)
  statusGoneWithAccount(ctx, !!liveStatusOf(ctx.db, id, new Date(), true), [seen])
  accountDeactivated(ctx.db, id, actorId)
  // a guest out of their place: 'left' when they left it themselves (guest walkthrough S5), else taken out (S6)
  if (isGuest(ctx.db, id)) noteRemovedSignIns(ctx, id, actorId === id ? 'left' : 'removed')
  authOf(ctx).endUserSessions(id, 'disabled')
  stopTurnsOf(ctx, id, 'requester_disabled')
  resetEngineSessions(ctx, id)
  const cc = existingCredentialsOf(ctx)
  if (cc) cancelLoginsOf(cc, id, { teamOnly: false })
  revokeInvitesBy(ctx, id); revokeResetLinksBy(ctx, id); revokeTeamLinksBy(ctx, id)
  syncRoomsNow(ctx)
  return true
}
