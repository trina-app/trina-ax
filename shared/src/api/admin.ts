// Admin screens: members, invites, groups, folder permissions (+ "who sees what" preview), AI engines, budgets,
// team settings, usage, audit. Owner: A (server/src/routes/admin.ts). admin or owner unless noted.
// Admins never see other people's chats or memories, and there is no "sign in as" (tab 1).
import { z } from 'zod'
import { UserId, Uuid7 } from '../ids'
import { Access, Effort, EngineId, GuestAiChoiceBody, ReauthFields, GuestPlace, IsoTime, Locale, PageQuery, QueryBool, RelPath, Role, TeamRole, UserStatus, Ok, page } from './common'
import { binary, endpoint, empty } from './endpoint'
import { AuditEntry, Budget, EngineAccount, Folder, FolderRuleInput, GOOGLE_SIGN_IN_DOMAINS_MAX, GoogleDomain, Group, Invite, SubjectType, TeamSettings, User, UserRef } from './entities'
import { Password, PersonName, Username } from './auth'
import { TEAM_ICON_MAX_BYTES, TEAM_ICON_TYPES, TEAM_ICON_VERSION_RE } from '../team-icon'
import { SealedSecret } from './credentials'
import { EndedConnection, HandoverConnectionRef, LeadFor } from './handover'

// ---------------- users ----------------
export const CreateUserBody = z.object({
  username: Username,
  name: PersonName,
  email: z.email().nullable().optional(),
  role: TeamRole,
  groupIds: z.array(Uuid7).default([]),
  /** omitted or null = follows the team default */
  locale: Locale.nullable().optional(),
  /** user id = personal folder name; derived from username when omitted */
  id: UserId.optional(),
  /** the temporary password the admin hands over (the form pre-fills a memorable one); omitted = the server makes one */
  temporaryPassword: Password.optional(),
})
/** The temporary password is shown once; the person must change it at first sign-in (valid 48 hours). */
export const CreatedUser = z.object({
  user: User, temporaryPassword: z.string(),
  /** until when the temporary password works, and the address the person signs in at (for the hand-over) */
  expiresAt: IsoTime.optional(), signInUrl: z.string().optional(),
})
export const UpdateUserBody = z.object({
  name: PersonName.optional(),
  email: z.email().nullable().optional(),
  role: TeamRole.optional(),
  status: UserStatus.optional(),
  groupIds: z.array(Uuid7).optional(),
  /** a language, or null = follow the team default */
  locale: Locale.nullable().optional(),
})
/** omitted temporaryPassword = the server makes a memorable one */
export const ResetPasswordBody = z.object({ temporaryPassword: Password.optional() })
export const ResetPasswordResult = z.object({ temporaryPassword: z.string(), expiresAt: IsoTime.optional(), signInUrl: z.string().optional() })
/** One-time reset link (24 h, no mail in v1: the admin hands it over). The token is shown only here. */
export const ResetLinkResult = z.object({ token: z.string(), url: z.string(), expiresAt: IsoTime })
/** What happens to the personal folder users/<id>/ of a deleted member (tab 5): moved into the owner's personal
 * folder (only the owner sees it), or deleted together with the account. */
export const DeleteUserQuery = z.object({ personalFolder: z.enum(['transfer', 'delete']).default('transfer') })
/** An admin types their own password again to delete a member (checked like the AI connections' and the speech key's,
 * rate-limited); the owner is not asked, as before. Without it an admin is refused (403). */
export const DeleteUserBody = z.object({ ...ReauthFields })
export const UsersResponse = z.object({
  items: z.array(User),
  /** "No AI": the active people who cannot use any AI connection now: no personal connection of theirs and no team
   * connection they may use, for every engine that answers them (server/src/credentials/access.ts, the same rules as
   * the turn and the model proxy). A provider's limit that ends within the hour counts as usable (not out of credit).
   * A guest invited without AI (the default) is not in it: no AI is what the invite chose, not a problem to fix.
   * Only when asked for (`?noAi=1`), and absent when this server does not answer with AI connections (engine.authMode
   * other than managed). */
  noAi: z.array(UserId).optional(),
  /** With `noAi`: for the people in it whom waiting alone brings AI back, when (ISO): the earliest end of a limit on a
   * connection of theirs, on any engine that answers them: a provider's limit with a known end that is not "out of
   * credit", or a connection's monthly block limit (the next month). Absent for anyone a wait does not help (no
   * connection, switched off, refused, expired, out of credit): plain "No AI". ("AI 한도 · 11월 8일 오전 12:59까지") */
  noAiUntil: z.record(UserId, IsoTime).optional(),
  /** The people with an open request to have their account deleted (Settings › Profile › 계정 삭제 요청,
   * shared/src/api/account-deletion.ts). For the owner and the admins, who delete accounts (an admin gets the members' requests only). */
  deletionRequested: z.array(UserId).optional(),
  /** With `deletionRequested`: when each of those accounts is deleted by itself (ISO). Absent from older servers. */
  deletionDue: z.record(UserId, IsoTime).optional(),
  /** The people who connected a Google account to sign in with (Sign in with Google, server/src/auth/google-login.ts):
   * Admin › Members shows "Google" beside them. Never the Google account or its address. Absent from older servers. */
  google: z.array(UserId).optional(),
  /** The active owners and admins who have not set up two-step sign-in yet (server/src/auth/mfa.ts): they are asked at
   * their next sign-in. Admin › Members shows them with a reminder to send. Absent where no second factor is asked (a
   * demo server) and from older servers. */
  mfaMissing: z.array(UserId).optional(),
  /** The owner only: the people who have an authenticator app set up (server/src/auth/mfa.ts), for "Reset two-step
   * sign-in" beside them (resetUserMfa). Absent for admins and from older servers. */
  mfaOn: z.array(UserId).optional(),
})
export type UsersResponse = z.infer<typeof UsersResponse>
/** Sign in with Google for Admin › Sign-in methods (server/src/auth/google-login-admin.ts). `client`: this server has a
 * Google client it can use now (the team switch is TeamSettings.googleSignIn). `via`: whose: 'own' (the company's own
 * Google app, the one Google Drive uses), 'service' (the hosting service's sign-in service), absent when none. `reason`,
 * when there is none: 'no_address' (no public web address: Google cannot come back here), 'unreachable' (the hosting
 * service cannot be asked now), 'not_served' (it does not serve this server, or not yet), 'none' (no way at all on
 * this server). `tryable`: this page's address can run "Try it". Older servers send only `client`. */
export const GoogleSignInAdminStatus = z.object({
  client: z.boolean(),
  via: z.enum(['own', 'service']).optional(),
  reason: z.enum(['no_address', 'unreachable', 'not_served', 'none']).optional(),
  tryable: z.boolean().optional(),
})
export type GoogleSignInAdminStatus = z.infer<typeof GoogleSignInAdminStatus>
/** Before saving a domain list (Admin › Sign-in methods): how many people who sign in only with Google (no password)
 * have a Google account outside it (by `hd`), and would be locked out. */
export const GoogleDomainsCheckBody = z.object({ domains: z.array(GoogleDomain).max(GOOGLE_SIGN_IN_DOMAINS_MAX) })
export const GoogleDomainsCheck = z.object({ lockedOut: z.number().int().min(0) })
/** Hand the owner role to another active member (the old owner becomes admin). The target must be active, not the
 * caller, past their temporary password and signed in at least once. `end`: the caller's own connections to end after
 * the transfer (handover.ts HandoverState.connections; the confirm starts with all of them ticked); omitted = none. */
/** an owner resets someone's authenticator app (server/src/auth/mfa.ts): their password again (or a Google check) */
export const ResetUserMfaBody = z.object({ ...ReauthFields })
/** Two-step sign-in for owners and admins (server/src/auth/mfa.ts mfaPolicy): `on` the owner requires it of every owner
 * and admin (off by default: then only people who set up an authenticator themselves are asked); `forced` the server
 * requires it whatever the setting (MYCEL_ADMIN_MFA=required). */
export const AdminMfaSetting = z.object({ on: z.boolean(), forced: z.boolean(),
  /** required of every owner and admin because the team connected Google for the whole team (a Drive shared with the
   * team, a team Gmail, Calendar, Docs or Sheets, with stored tokens; a person's own Google connection does not
   * count); `on` is what applies again when the last of those goes. Absent from older servers. */
  google: z.boolean().optional() })
export type AdminMfaSetting = z.infer<typeof AdminMfaSetting>
export const SetAdminMfaBody = z.object({ ...ReauthFields, on: z.boolean() })
export const TransferOwnershipBody = z.object({ userId: UserId, ...ReauthFields, end: z.array(HandoverConnectionRef).max(100).default([]) })
/** `ended`: what became of each connection asked to be ended (handover.ts EndedConnection). Older servers answer
 * `{ ok: true }` only. A transfer that lost a race (the owner changed meanwhile) is 409 with params.reason
 * `owner_changed`; a target not ready (temporary password, never signed in) is 409 with `target_not_ready`. */
export const TransferResult = z.object({ ok: z.literal(true), ended: z.array(EndedConnection).optional() })

// ---------------- invites ----------------
export const CreateInviteBody = z.object({
  /** `guest` needs `guestPlace` (and only then may a member, not only an admin, make the invite: POST /api/guest-invites) */
  role: Role.exclude(['owner']).default('member'),
  groupIds: z.array(Uuid7).default([]),
  /** default 7 days (tab 1, tab 5) */
  expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7),
  /** "이 사람이 팀장이에요 · 누구에게 보내나요?" (docs/DECISIONS.md "W6"; handover.ts): the owner only (403 otherwise; 409
   * reason lead_not_offered on a hosted team without handoverSafe). The invite is then always a member in the team's
   * group for 3 days (role, groupIds and expiresInHours are not used; role admin is refused), and the open lead invite
   * before it stops working in the same write. A hint only: nothing about the join changes a role. */
  leadFor: LeadFor.optional(),
  /** role guest only (required then): the one group chat or project the guest joins */
  guestPlace: GuestPlace.optional(),
  /** role guest only: how the guest's AI runs (default none) */
  guestAi: GuestAiChoiceBody.optional(),
})
/** POST /api/guest-invites: a member invites a guest into a group chat they are in, or (the project's creator or an
 * admin) into a project. Same answer as createInvite. */
export const CreateGuestInviteBody = z.object({
  place: GuestPlace,
  ai: GuestAiChoiceBody.default({ mode: 'none' }),
  expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7),
  /** who the link is for, in the inviter's words (shown in the invite list); not the account's name */
  name: z.string().trim().min(1).max(100).optional(),
})
/** A group as Admin › Groups reads it: also its folder (groups/<name>; the owner's and admins' answers only). It keeps
 * its name when the group is renamed and stays, for admins only, when the group is deleted (the dialogs say so). Null:
 * none; absent from older servers. (Not on Group itself: entities.ts is part of the Chrome extension's inputs.) */
export const AdminGroup = Group.extend({ folder: z.string().nullable().optional() })
export type AdminGroup = z.infer<typeof AdminGroup>

/** GET /api/guest-invites?kind=&id=: the guest links into one place nobody has used yet that still work (each holds one
 * of the plan's guest places), for someone who may invite into that place (else 403). A member gets the ones they made;
 * the owner and admins every one into it. The token is never here (it is kept hashed): a lost link is replaced with
 * POST /api/guest-invites/:id/renew. */
export const GuestLinksQuery = z.object({ kind: z.enum(['room', 'project']), id: z.string().min(1).max(64) })
export const PendingGuestLink = z.object({
  id: Uuid7,
  /** who the link is for, in its maker's words; absent when none was given */
  guestName: z.string().optional(),
  createdBy: UserRef.nullable(),
  createdAt: IsoTime,
  expiresAt: IsoTime,
  /** the caller made it */
  mine: z.boolean(),
  /** the guest's AI it carries ('team': the owner's or an admin's link with a team connection) */
  ai: z.enum(['none', 'own', 'team']),
})
export type PendingGuestLink = z.infer<typeof PendingGuestLink>
export const PendingGuestLinks = z.object({ items: z.array(PendingGuestLink) })
export type PendingGuestLinks = z.infer<typeof PendingGuestLinks>

/** GET /api/guest-invites/limit: whether one more guest fits the plan, read before the invite dialog shows its form.
 * `limit`: the plan's guests (null: no cap). For the owner and admins also whether every seat is taken (making a guest a
 * team member needs one) and the plan page when the server knows it. */
export const GuestInviteLimit = z.object({
  /** no new guest link fits: the active guests and the links nobody has used yet fill the plan's guests */
  full: z.boolean(),
  limit: z.number().int().nonnegative().nullable(),
  /** the owner and admins: the active guests now (removed ones do not count), for Admin's "N of M guests"; absent from
   * an older server. Can be above `limit` after the plan was lowered: nobody is removed, only new invites wait */
  used: z.number().int().nonnegative().optional(),
  /** the owner and admins, while `full`: how many guest links nobody has used yet hold a place (each open link counts toward the cap, so a
   * new link is refused when it is made; absent when none does, and from older servers) */
  pending: z.number().int().positive().optional(),
  seatsFull: z.boolean().optional(),
  manageUrl: z.string().optional(),
  /** 'host_sign_in': this server runs its AI on its own sign-in (an Office Mac, engine.authMode local-login), where a
   * guest is never answered, so the invite dialog offers only No AI. For everyone who may invite (members too: the
   * same flag as CredentialsResponse.guestAiUnavailable, which only the owner and admins read) */
  guestAiUnavailable: z.enum(['host_sign_in']).optional(),
  /** the owner and admins: tokens one answer takes on average, for the Team AI limit's "about N answers". `team`: this
   * team's own answers of the last 90 days (at least 20 of them); `default`: too few yet, so DEFAULT_TOKENS_PER_ANSWER */
  answerTokens: z.object({ tokens: z.number().int().positive(), from: z.enum(['team', 'default']) }).optional(),
})
export type GuestInviteLimit = z.infer<typeof GuestInviteLimit>
/** No mail in v1: the admin copies the link. The token is shown only here. `replacedLead`: a lead invite made with
 * leadFor stopped an earlier open one (the form says "이전에 보낸 팀장 링크는 더 이상 안 돼요"). */
export const CreatedInvite = z.object({ invite: Invite, token: z.string(), url: z.string(), replacedLead: z.boolean().optional() })

// ---------------- groups ----------------
export const GroupBody = z.object({ name: z.string().trim().min(1).max(100), description: z.string().max(500).nullable().optional(), memberIds: z.array(UserId).default([]) })
export const UpdateGroupBody = z.object({ name: z.string().trim().min(1).max(100).optional(), description: z.string().max(500).nullable().optional(), memberIds: z.array(UserId).optional() })
/**
 * POST /api/admin/groups/origin-check, before saving a group's members, a person's groups or deleting a group: the
 * people the one-time folder access conversion named by name (C1-A, docs/DECISIONS.md "Folder access adds up like
 * Google Drive (P2)") whose membership in one of the groups it recorded changes. They keep that access by name (as
 * Drive keeps access given by name): the screen warns, with a way to remove it. Each change: a person joins or leaves a
 * group (or the group goes). Nothing is saved.
 */
export const OriginCheckBody = z.object({ changes: z.array(z.object({ userId: UserId, groupId: z.string().min(1).max(64) })).max(5000) })
/** A folder as Admin › Folder permissions and the Share dialog get it: entities.ts's Folder, and for a chat's synced
 * folder whose access the chat manages (docs/decisions/20261205-folder-sync-solo.md) `managedByChat`: its rules follow
 * the chat's people and cannot be changed here (409 managed_by_chat); `title` is the chat's title as it is now. Absent:
 * not managed by a chat, or an older server. Kept out of entities.ts on purpose: the Chrome extension bundles that file
 * (chrome-extension/inputs.ts fingerprints it), and this field never reaches an extension. */
export const ManagedFolder = Folder.extend({ managedByChat: z.object({ chatId: Uuid7, title: z.string() }).optional() })
export type ManagedFolder = z.infer<typeof ManagedFolder>

/** The one-time Admin notice after the folder access conversion (docs/DECISIONS.md "Folder access adds up like Google
 * Drive (P2)"): the folders that now list their people by name, and how many were added by name on each. null: nothing
 * to say (nobody was named, or an owner or admin dismissed it). */
export const FolderAccessNotice = z.object({ notice: z.object({ at: IsoTime, folders: z.array(z.object({ path: RelPath, count: z.number().int().positive() })) }).nullable() })
export type FolderAccessNotice = z.infer<typeof FolderAccessNotice>
export const OriginCheckResponse = z.object({ kept: z.array(z.object({ user: UserRef, path: RelPath, access: Access, groupId: z.string() })) })

// ---------------- folders and rules ----------------
/** The folder's rules hash the editor started from (`Folder.rulesHash`, `FolderEditPreview.hash`): when the folder's
 * rules are not those any more (another admin, or the Members screen's skill manager switch, changed them), the save is
 * refused with 409 and `params.reason` `rules_changed`, and nothing changes. Optional: without it the save replaces
 * whatever is there, as before. */
const ExpectedHash = z.string().min(1).max(64)
/** Limit access (Folder.limited). Missing keeps the folder's current value (a new folder: not limited), so a page or
 * script that does not know it never takes a limit away. Rules give view or edit: a "no access" rule is refused (400
 * `no_deny_rules`), and so is a role rule (400 `no_role_rules`). */
const Limited = z.boolean()
export const CreateFolderBody = z.object({
  path: RelPath,
  /** create the folder on disk if missing */
  create: z.boolean().default(true),
  rules: z.array(FolderRuleInput).max(200).default([]),
  /** the hash of the rules the editor started from (no row yet: the hash of no rules) */
  expectedHash: ExpectedHash.optional(),
  limited: Limited.optional(),
  /** "Remove those links too" (FolderEditPreview.linkPeople): the save also removes every grant of the files shared one
   * by one at or under this folder (docs/DECISIONS.md "A member shares their own files"). Missing: kept */
  removeFileLinks: z.boolean().optional(),
})
/** A save of a limited folder without `limited` that carries a hash from before the limit (or none) is refused with 409
 * `client_outdated`: a page from an older build, which would not show the limit. */
export const PutRulesBody = z.object({ rules: z.array(FolderRuleInput).max(200), expectedHash: ExpectedHash.optional(), limited: Limited.optional(), removeFileLinks: z.boolean().optional() })
/**
 * "Who sees what" before saving: send the proposed rule sets (each replaces the rules of that folder); the server
 * computes every active person's effective access before/after for those folders and their rule-free subfolders.
 */
export const PreviewBody = z.object({
  changes: z.array(z.object({ path: RelPath, rules: z.array(FolderRuleInput).max(200), limited: Limited.optional() })).min(1).max(50),
})
export const PreviewResponse = z.object({
  folders: z.array(z.object({
    path: RelPath,
    users: z.array(z.object({ user: UserRef, role: Role, before: Access, after: Access })),
  })),
  /** people who lose access somewhere: their chats that touched those folders get a fresh engine session (H7) */
  losing: z.array(z.object({ user: UserRef, paths: z.array(RelPath), chatsReset: z.number().int().nonnegative() })),
})
export type PreviewResponse = z.infer<typeof PreviewResponse>

/**
 * Why a person has the access they have at a path: the step of the permission function that decided
 * (server/src/policy/access.ts RuleSet.explain), in its order. system: `.system/` · temp: a server temp name ·
 * own-personal: `users/<me>/` (write) · other-personal: someone else's `users/<id>/` (nobody, owner and admins
 * included) · users-root: `users/` itself (read) · owner-admin: write everywhere else · rule: the deepest folder on
 * the way up with a rule for the person (`folder`, '' = team root), the step that decided there (`tier`: person >
 * group > role > everyone) and that step's rules for the person (`rules`, the widest first: the widest access wins) ·
 * no-rule: no folder on the way up has a rule for the person (only the owner and admins).
 */
export const DecidingRule = z.object({ subjectType: SubjectType, subjectId: z.string().nullable(), access: Access })
export const AccessReasonKind = z.enum(['system', 'temp', 'own-personal', 'other-personal', 'users-root', 'owner-admin', 'rule', 'no-rule', 'left'])
export type AccessReasonKind = z.infer<typeof AccessReasonKind>
/** Since access adds up (docs/DECISIONS.md "Folder access adds up like Google Drive (P2)"): rule = the folder of the
 * widest rule that applies on the way up to the nearest limited folder (on a tie the nearest), its subject type
 * (`tier`) and the applying rules there with that access; no-rule `cutAt` = the limited folder that stopped the walk;
 * left = the person's own "no access" on a project's folder (`folder`). */
export const AccessReason = z.discriminatedUnion('kind', [
  z.object({ kind: AccessReasonKind.exclude(['rule', 'no-rule', 'left']) }),
  z.object({ kind: z.literal('no-rule'), cutAt: RelPath.optional() }),
  z.object({ kind: z.literal('left'), folder: RelPath }),
  z.object({ kind: z.literal('rule'), folder: RelPath, tier: SubjectType, rules: z.array(DecidingRule) }),
])
export type AccessReason = z.infer<typeof AccessReason>
/** Shown in the tree although the access is none? `listable`: the permission function's canList() (a folder without
 * access is listed for navigation when something below it is readable); `via`: those readable folders below (only when
 * the access is none; the topmost ones, by path, at most 20, `viaMore` when there are others). */
const Navigation = { listable: z.boolean(), via: z.array(RelPath), viaMore: z.boolean() }
/** Pages: `limit` rows (default 500, at most 2000) after `cursor` (the `nextCursor` of the page before; null = the
 * last page). `total`: all the rows there are. A cursor names the last row of the page before (a path; a person by name
 * and id), so rows added or gone between two pages neither come twice nor go missing. */
const PageLimit = z.coerce.number().int().min(1).max(2000)
/**
 * GET /api/admin/access/folder?path=: one team folder (outside users/), every active person's access and why, by name.
 * A folder that does not exist yet answers as it would once made (`exists` false). The summary always counts everyone.
 */
export const FolderAccessQuery = z.object({ path: RelPath.optional(), cursor: z.string().regex(/^[A-Za-z0-9_-]{1,1400}$/).optional(), limit: PageLimit.optional() })
export const FolderAccessResponse = z.object({
  /** actual names on disk; a part that does not exist yet stays as typed */
  path: RelPath,
  /** a folder is there now (a file or a missing path: false) */
  exists: z.boolean(),
  /** the nearest folder at or above `path` that carries rules (null: none on the way up) */
  ruleFolder: RelPath.nullable(),
  people: z.array(z.object({ user: UserRef, role: Role, access: Access, reason: AccessReason, ...Navigation })),
  total: z.number().int(),
  nextCursor: z.string().nullable(),
  summary: z.object({
    access: z.object({ none: z.number().int(), read: z.number().int(), write: z.number().int() }),
    /** where the answers come from: one row per folder whose rules decided (reason 'rule') and one per other reason;
     * most first */
    sources: z.array(z.object({ reason: AccessReasonKind, folder: RelPath.nullable(), count: z.number().int() })),
  }),
  /** people switched off whom a person rule on `path` or a folder above it names: not in `people` or the summary.
   * `access` and `reason` are what they would get here if switched back on (computed as for an active person, so a
   * rule deeper down can win over theirs); `rules` are those person rules. */
  inactive: z.array(z.object({ user: UserRef, role: Role, access: Access, reason: AccessReason, rules: z.array(z.object({ folder: RelPath, access: Access })) })),
})
export type FolderAccessResponse = z.infer<typeof FolderAccessResponse>
/** What a team folder is (several at once: groups/<name> is a group folder that carries rules). */
export const AccessFolderKind = z.enum(['top', 'rules', 'group', 'project', 'connected', 'personal'])
export type AccessFolderKind = z.infer<typeof AccessFolderKind>
export const PersonFolderAccess = z.object({
  path: RelPath,
  kinds: z.array(AccessFolderKind),
  /** the group whose folder this is (groups.folder_id) */
  group: z.object({ id: z.string(), name: z.string() }).optional(),
  /** team projects using this folder (projects.folder_path; personal projects in users/ never appear) */
  projects: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  /** a connected folder (connected/<name>) */
  connected: z.object({ id: z.string(), name: z.string() }).optional(),
  /** a folder is there now (null: not looked at, the personal folder) */
  exists: z.boolean().nullable(),
  access: Access,
  reason: AccessReason,
  ...Navigation,
})
export type PersonFolderAccess = z.infer<typeof PersonFolderAccess>
/**
 * GET /api/admin/access/people/:id (one person, switched off or not) and POST /api/admin/access/new-person (someone
 * about to be invited with this role and these groups): the team folders (top-level folders, folders with rules,
 * group, project and connected folders; the person's own `users/<id>` from the member list, nothing else under users/
 * and never .system/) with the person's access and why, by path. `prefix`: only that folder and what is below it (to
 * open one part of the tree); pages as above, the cursor being the last path of the page before.
 */
export const PersonAccessQuery = z.object({ prefix: RelPath.optional(), cursor: RelPath.optional(), limit: PageLimit.optional() })
export const PersonAccessResponse = z.object({
  /** null for the new-person preview */
  user: UserRef.nullable(),
  role: Role,
  status: UserStatus.nullable(),
  groups: z.array(z.object({ id: z.string(), name: z.string() })),
  folders: z.array(PersonFolderAccess),
  total: z.number().int(),
  nextCursor: RelPath.nullable(),
})
export type PersonAccessResponse = z.infer<typeof PersonAccessResponse>
export const NewPersonAccessBody = z.object({
  role: TeamRole, groupIds: z.array(z.string().min(1).max(64)).max(200).default([]),
  prefix: RelPath.optional(), cursor: RelPath.optional(), limit: z.number().int().min(1).max(2000).optional(),
})

/**
 * Who sees a folder of the tree, grouped: every active person once, by how they get their access there. `rule`: the
 * deciding folder (`folder`, '' = team root) and the rule that decided (the widest of that step for them: `subject`,
 * with the group's or person's name); `owner-admin`: the owner and admins (rules change nothing for them); `no-rule`:
 * no rule on the way up is for them (they cannot open it). The same RuleSet.explain as the folder answer.
 */
export const AccessTreeWho = z.object({
  reason: z.enum(['rule', 'owner-admin', 'no-rule']),
  folder: RelPath.nullable(),
  subject: z.object({ type: SubjectType, id: z.string().nullable(), name: z.string().nullable() }).nullable(),
  access: Access,
  count: z.number().int().nonnegative(),
})
export type AccessTreeWho = z.infer<typeof AccessTreeWho>
/** A risk the server computes for a folder of the tree. `everyone-writes`: every member writes here (the topmost such
 * folder on the way down: below it the same is inherited); `skills-everyone-writes`: the same in skills/ (the
 * instructions every AI of the team follows); `root-everyone`: the team root gives every member access, so group and
 * project folders that do not shut them out are open to them too. */
export const AccessTreeRisk = z.enum(['everyone-writes', 'skills-everyone-writes', 'root-everyone'])
export type AccessTreeRisk = z.infer<typeof AccessTreeRisk>
export const AccessTreeNode = z.object({
  /** the folder's own name ('' = team root) and its path (actual names on disk) */
  name: z.string(),
  path: RelPath,
  /** rules: it carries rules; group, project, connected: as in the person answer; personal: users/ (never opened) */
  kinds: z.array(AccessFolderKind),
  group: z.object({ id: z.string(), name: z.string() }).optional(),
  projects: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  connected: z.object({ id: z.string(), name: z.string() }).optional(),
  /** how many rules this folder carries itself (0: everyone's access comes from folders above) */
  rules: z.number().int().nonnegative(),
  /** it has folders inside that the tree shows */
  folders: z.boolean(),
  /** folders with rules, group, project and connected folders below it (the tree opens the way to them) */
  marked: z.number().int().nonnegative(),
  /** every active person, grouped (empty for users/) */
  who: z.array(AccessTreeWho),
  risks: z.array(AccessTreeRisk),
  /** some members cannot open it (only part of the team sees it) */
  restricted: z.boolean(),
  /** users/: how many personal folders (active people); nothing in it is read or listed */
  people: z.number().int().nonnegative().optional(),
})
export type AccessTreeNode = z.infer<typeof AccessTreeNode>
export const AccessTreeLevel = z.object({
  /** the folder whose children these are */
  path: RelPath,
  children: z.array(AccessTreeNode),
  total: z.number().int().nonnegative(),
  /** the last name of this page when more follow (byte order), null on the last page */
  nextCursor: z.string().nullable(),
})
export type AccessTreeLevel = z.infer<typeof AccessTreeLevel>
/**
 * GET /api/admin/access/tree?path=&cursor=&limit=&open=: one level of the team folder for the admin's tree, each child
 * with who sees it, where that comes from, its risks. Pages by name (`limit` children, default 200, at most 500).
 * `open=1`: also the levels on the way down to folders with rules, group, project and connected folders (the first
 * page of each, breadth first, while the answer stays small; `levels` after the first). users/ is one row (how many
 * personal folders) and is never listed; .system/, temp names and names the team folder refuses never appear.
 */
export const AccessTreeQuery = z.object({
  path: RelPath.optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  open: QueryBool.optional(),
  /** "rule folders only": the folders with rules at or below `path` that are on disk, in the tree's order (a folder,
   * then what is inside it, then its next sibling), one page (the cursor is the last path), with `above` */
  rules: QueryBool.optional(),
})
export const AccessTreeResponse = z.object({
  /** actual names on disk; a part that is not there stays as typed */
  path: RelPath,
  exists: z.boolean(),
  /** active people, and those of them that rules decide for (not the owner or admins) */
  people: z.number().int().nonnegative(),
  members: z.number().int().nonnegative(),
  /** the folder asked for itself */
  self: AccessTreeNode,
  /** its children first; with open, the levels opened on the way down after it. With rules: one list of the rule
   * folders (deeper paths, not children), `levels[0].path` being the folder asked for */
  levels: z.array(AccessTreeLevel),
  /** with rules: the folders on the way to the page's rule folders that are not in the page (the folder asked for aside) */
  above: z.array(AccessTreeNode).optional(),
})
export type AccessTreeResponse = z.infer<typeof AccessTreeResponse>

/**
 * POST /api/admin/access/edit-preview: what saving `rules` as the folder's rules would change, asked while the admin
 * edits (Admin › Folder permissions, the edit panel). Nothing is saved. `path`: a folder with a rule row is taken as
 * stored; any other team folder as typed (actual names on disk, a missing tail as typed). Not for users/.
 */
export const FolderEditBody = z.object({ path: RelPath, rules: z.array(FolderRuleInput).max(200), limited: Limited.optional() })
/** People whose access at the folder changes the same way (`before` → `after`). `less`: write → read or anything →
 * none; `more` the other way. `people` by name, at most 50 of `count`. `chatsReset`: their chats that start a fresh AI
 * session because they lose read (H7). */
export const FolderEditChange = z.object({
  direction: z.enum(['less', 'more']),
  before: Access,
  after: Access,
  people: z.array(UserRef),
  count: z.number().int().positive(),
  chatsReset: z.number().int().nonnegative(),
})
export type FolderEditChange = z.infer<typeof FolderEditChange>
/** A folder with rules of its own below the edited one where access changes too: for the people that no rule there (or
 * between) is for, it follows the edited folder. How many lose and gain there, and the first five by name. Folders below
 * without rules of their own change exactly as the edited folder does and are not listed. */
export const FolderEditBelow = z.object({
  path: RelPath,
  less: z.number().int().nonnegative(),
  more: z.number().int().nonnegative(),
  people: z.array(UserRef),
})
export type FolderEditBelow = z.infer<typeof FolderEditBelow>
/** What the server warns about in an edit. `team-files`: members lose read on shared (their AI loses the team's files);
 * `team-instructions`: the same on skills (the team's instructions and skills); `skills-everyone-writes`: everyone gets
 * write in skills/ (every member becomes a skill manager); `root-everyone`: a rule on the team root opens it to every
 * member (and with it group and project folders that do not shut them out). `count`: the members it touches. */
export const FolderEditWarning = z.object({ kind: z.enum(['team-files', 'team-instructions', 'skills-everyone-writes', 'root-everyone']), count: z.number().int().nonnegative() })
export type FolderEditWarning = z.infer<typeof FolderEditWarning>
export const FolderEditPreview = z.object({
  /** actual names on disk */
  path: RelPath,
  exists: z.boolean(),
  /** the folder's rules now, and their hash (`Folder.rulesHash`; no row: the hash of no rules) */
  current: z.array(DecidingRule),
  hash: z.string(),
  /** the folder is limited now. Absent: an older server */
  limited: z.boolean().optional(),
  /** at or inside a connected folder (a one-way copy of a folder elsewhere) */
  connected: z.boolean(),
  /** active people, and those of them that rules decide for (not the owner or admins) */
  people: z.number().int().nonnegative(),
  members: z.number().int().nonnegative(),
  /** who sees the folder now, and with these rules (as the tree groups them) */
  now: z.array(AccessTreeWho),
  next: z.array(AccessTreeWho),
  /** "follow the folder above": who would see it with no rules of its own (null at the team root, which has none above) */
  above: z.array(AccessTreeWho).nullable(),
  /** the same in one line, for the Files page's "Who can open it" panel: what a member that no person or group rule
   * names would get here with no rules of its own, and the folder whose rule decides it ('' = the team root; null: no
   * rule on the way up lets them in). Null at the team root. Absent: an older server */
  everyoneAbove: z.object({ access: Access, folder: RelPath.nullable() }).nullable().optional(),
  /** the rules give more access here or in a rule folder below to someone `changes` cannot count: a person switched
   * off (when switched back on), or whoever joins the team or a group the rules name (an empty group counts nobody
   * today). The Files page's panel asks before saving then too. Absent: an older server */
  latentMore: z.boolean().optional(),
  /** with `latentMore`: who, so the panel can say it: whoever joins the team (`team`), people switched off (by name, at
   * most 50), whoever joins these groups. `edit`: for each of the three, whether one of them gets edit somewhere (here
   * or in a folder inside), not only view; the panel says "open or edit" then, else "open" (absent: an older server,
   * said as "open or edit"). A group's own `edit`: the same for whoever joins that group, so the panel says the groups
   * that get edit apart from the ones that only open it (absent: an older server, said by `edit.groups`). Null without
   * latentMore. Admin only, like the rest of this answer */
  latent: z.object({
    team: z.boolean(), off: z.array(UserRef), groups: z.array(z.object({ id: z.string(), name: z.string(), edit: z.boolean().optional() })),
    edit: z.object({ team: z.boolean(), off: z.boolean(), groups: z.boolean() }).optional(),
  }).nullable().optional(),
  /** less first, then more */
  changes: z.array(FolderEditChange),
  /** the rule folders below that change too, in the tree's order (at most 20; `belowMore` others) */
  below: z.array(FolderEditBelow),
  belowMore: z.number().int().nonnegative(),
  /** people whose access goes down / up (anywhere: here or below) */
  less: z.number().int().nonnegative(),
  more: z.number().int().nonnegative(),
  warnings: z.array(FolderEditWarning),
  /** the change takes access away from someone (`less`) and files at or under this folder are shared one by one: how
   * many people have them by their links (they keep them unless the save removes the links: removeFileLinks).
   * Absent: none, or nobody loses access, or an older server */
  linkPeople: z.number().int().positive().optional(),
})
export type FolderEditPreview = z.infer<typeof FolderEditPreview>

// ---------------- engines ----------------
/** The team's API engine (server/src/engine/api-agent.ts): any OpenAI-compatible Chat Completions API. */
export const ApiEngineConfig = z.object({ baseUrl: z.string().nullable(), model: z.string().nullable(), label: z.string().nullable(), hasKey: z.boolean(),
  /** whether the model takes pictures (server engine/api-vision.ts): `detected` what its server says (null: it does not
   * say), `choice` the admin's "Reads pictures" (used only while `detected` is null). Absent: an older server */
  vision: z.object({ detected: z.boolean().nullable(), choice: z.enum(['on', 'off']).nullable() }).optional() })
export const ApiEngineBody = z.object({
  baseUrl: z.string().url().max(300).refine((u) => /^https?:\/\//.test(u), 'http(s) only'),
  model: z.string().min(1).max(200),
  label: z.string().max(40).optional(),
  key: z.string().max(500).nullable().optional(),
  /** "Reads pictures" while the model's server does not say: on, off, null to clear, absent to keep */
  vision: z.enum(['on', 'off']).nullable().optional(),
  /** the caller's own password again, or a Google check (admin-reauth; common.ts ReauthFields) */
  ...ReauthFields,
})

export const EngineStatus = z.object({
  id: EngineId,
  label: z.string(),
  enabled: z.boolean(),
  /** api-key: the API engine's own key (Admin > AI engines > API engine); local-login: owner's own CLI login (dev / office); managed: the team's AI connections behind the model proxy
   * (Admin > AI connections); proxy / agent-own: older servers (read only) */
  authMode: z.enum(['local-login', 'proxy', 'agent-own', 'managed', 'api-key']),
  /** api-key (the API engine): the provider's host, e.g. openrouter.ai */
  provider: z.string().optional(),
  /** api-key: no key is stored and the address is on the server's computer or its network (Ollama, LM Studio), which
   * needs none: the card says "No key needed" in place of "API key" (QA TC-6924) */
  keyless: z.boolean().optional(),
  installed: z.boolean(),
  version: z.string().nullable(),
  status: z.enum(['ok', 'limited', 'not_installed', 'not_logged_in', 'version_unsupported', 'lockdown_failed', 'error', 'unknown']),
  /** limited (managed): every usable-looking AI connection of this engine waits for a limit to end; the earliest end
   * (null when none says when). Set up and working again by itself, so not a problem to fix. */
  limitedUntil: IsoTime.nullable().optional(),
  /** what is missing, in the user's language (e.g. "owner must run `claude setup-token`") */
  detail: z.string().nullable(),
  /** a failed check: what the engine printed, for support only (keys, tokens and home folders taken out, cut short).
   * The card's line is `detail`; this stays behind "Show details" (Admin › AI providers, admins only) */
  errorDetail: z.string().max(1000).optional(),
  models: z.array(z.object({ id: z.string(), label: z.string() })),
  checkedAt: IsoTime.nullable(),
  /** still being verified on this installation (Codex on the engine account): labelled beta, owner-only, never the
   * team default */
  beta: z.boolean().optional(),
})
export type EngineStatus = z.infer<typeof EngineStatus>
/**
 * "팀원이 엔진 고르기 허용" (owner decision 2026-10-21: the engine and model are the admin's choice). Owner and admins
 * always pick; everyone else uses the team default unless this lets them: 'off' (default) = nobody else, 'everyone',
 * or 'selected' = the people in userIds and the members of groupIds.
 */
export const MemberEngineChoice = z.object({
  mode: z.enum(['off', 'everyone', 'selected']),
  groupIds: z.array(z.string().min(1).max(64)).max(200).default([]),
  userIds: z.array(UserId).max(1000).default([]),
})
export type MemberEngineChoice = z.infer<typeof MemberEngineChoice>
export const EnginesResponse = z.object({
  engines: z.array(EngineStatus),
  defaultEngine: EngineId,
  defaultModel: z.string().nullable(),
  /** the team's default depth for new chats (null = 보통). Absent from older servers. */
  defaultEffort: Effort.nullable().optional(),
  concurrency: z.number().int(),
  /** the highest concurrency that may be set: the plan's (the hosted cloud), else 16. Absent from older servers. */
  concurrencyMax: z.number().int().min(1).optional(),
  /** deprecated (company keys are AI connections now, shared/src/api/credentials.ts): always empty; removed next release */
  accounts: z.array(EngineAccount),
  memberChoice: MemberEngineChoice,
  /** "다른 AI로 대신 답하기" (off by default; on for hosted servers): the other of Claude Code and Codex answers a turn
   * whose engine has no working AI connection of the person, and Codex a turn that hits the Claude subscription limit,
   * so the conversation also goes to that AI's company. In effect now: false while Codex is off */
  limitFallback: z.boolean(),
  /** false while Codex is off (switched off here, or by the installation: office mode): the switch cannot be on */
  limitFallbackAvailable: z.boolean(),
})
export type EnginesResponse = z.infer<typeof EnginesResponse>
export const UpdateEnginesBody = z.object({
  defaultEngine: EngineId.optional(),
  defaultModel: z.string().max(100).nullable().optional(),
  defaultEffort: Effort.nullable().optional(),
  concurrency: z.number().int().min(1).max(16).optional(),
  enabled: z.partialRecord(EngineId, z.boolean()).optional(),
  memberChoice: MemberEngineChoice.optional(),
  limitFallback: z.boolean().optional(),
})

// ---------------- budgets, settings, usage, audit ----------------
export const BudgetBody = z.object({
  subjectType: z.enum(['team', 'group', 'user']),
  subjectId: z.string().nullable(),
  period: z.enum(['day', 'month']),
  limitUsd: z.number().nonnegative(),
  limitTokens: z.number().int().nonnegative().nullable().optional(),
  action: z.enum(['warn', 'block']),
})
export const UpdateSettingsBody = TeamSettings.partial()
/** Team settings only the owner may change (an admin gets 403 with fields[body.<key>] = 'owner only'; the same value
 * again is fine). The retention periods decide what the nightly sweep erases (the audit log, file history, both
 * trashes), so an admin must not be able to shorten them; the update channel goes with them. The team name is the
 * owner's too, with its own message (the relay address changes). */
export const OWNER_ONLY_SETTINGS = ['updateChannel', 'auditRetentionDays', 'fileHistoryRetentionDays', 'trashRetentionDays', 'chatTrashRetentionDays'] as const satisfies readonly (keyof TeamSettings)[]
/** PUT /api/admin/team-icon?type=image/png: the type the file is (PNG, JPEG or WebP; its first bytes must match). The
 * server refuses anything else in words (params.reason: type, mismatch, too_big, too_small, too_large). */
export const TeamIconQuery = z.object({ type: z.string().min(1).max(100) })
/** The team's logo (the top of the computer's rail, shared/src/team-icon.ts). `version` names it in /team-icon?v=<version>. */
export const TeamIconInfo = z.object({
  version: z.string().regex(TEAM_ICON_VERSION_RE),
  type: z.enum(TEAM_ICON_TYPES),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  size: z.number().int().positive(),
})
export type TeamIconInfo = z.infer<typeof TeamIconInfo>
/** POST /api/admin/team-icon/from-site: the logo set now, or `pending` (the team's AI checks the website's icon and
 * looks for the logo in the background: GET /api/admin/team-icon/from-site says how it ended). */
export const TeamIconFromSite = z.union([TeamIconInfo, z.object({ pending: z.literal(true) })])
export type TeamIconFromSite = z.infer<typeof TeamIconFromSite>
/** GET /api/admin/team-icon/from-site: the caller's own last "from the website" run (theirs only; kept 10 minutes):
 * running; set (the version, and what the AI did: checked the rules' pick, picked another, or the rules' result stood);
 * none (nothing usable, in the caller's words); idle (no run). */
export const TeamIconSiteRun = z.discriminatedUnion('status', [
  z.object({ status: z.literal('idle') }),
  z.object({ status: z.literal('running') }),
  z.object({ status: z.literal('set'), version: z.string().regex(TEAM_ICON_VERSION_RE), ai: z.enum(['checked', 'picked', 'rejected', 'rules']) }),
  z.object({ status: z.literal('none'), message: z.string() }),
])
export type TeamIconSiteRun = z.infer<typeof TeamIconSiteRun>
/** DELETE /api/admin/team-icon?version=<v>: remove only this logo (an undo never removes a newer one). */
export const TeamIconRemoveQuery = z.object({ version: z.string().regex(TEAM_ICON_VERSION_RE).optional() })
/** The team's OpenRouter key for voice input: never returned, only whether one is set and its last 4 characters. */
/** A hosted server's free speech-to-text hours this calendar month (Korea time), for Team settings › Voice input:
 * seconds of sound sent with the hosting service's key (it may go a little past freeSec), never the key. */
export const HostedSpeechUsage = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), usedSec: z.number().nonnegative(), freeSec: z.number().int().positive() })
export type HostedSpeechUsage = z.infer<typeof HostedSpeechUsage>
/** The team's own OpenRouter key (last 4 characters only) and `hosted`: the hosting service's key is on this server
 * (used when the team has none) with this month's free hours; null when there is none. */
export const SpeechKeyStatus = z.object({ set: z.boolean(), hint: z.string().nullable(), updatedAt: IsoTime.nullable(), hosted: HostedSpeechUsage.nullable() })
export type SpeechKeyStatus = z.infer<typeof SpeechKeyStatus>
/** a tool the 'local' speech provider needs on the server for voice input: whisper.cpp (whisper-cli) transcribes,
 * ffmpeg turns the browsers' webm and mp4 recordings into WAV */
export const LocalSpeechTool = z.enum(['whisper.cpp', 'ffmpeg'])
export type LocalSpeechTool = z.infer<typeof LocalSpeechTool>
/** How this server turns the sound of video and audio files into text itself (the 'local' speech provider), for the
 * "Turn video sound into text" switch: its default (mediaTranscriptsDefault with cpuCores) and what one read does. */
export const SpeechHost = z.object({
  /** tools 'local' lacks here: with any, voice input on this server is off (Me.team.voiceInput false) and Team settings
   * names them. Absent: an older server */
  localMissing: z.array(LocalSpeechTool).optional(),
  /** an Apple silicon Mac that transcribes with whisper.cpp on its GPU (fast; docs/decisions/20261116-mac-local-speech.md).
   * Absent: another server, or an older one */
  localMac: z.literal(true).optional(),
  /** the speech model 'local' downloads on its first use, in MB; null when it is on this server already. Absent: an
   * older server */
  localModelMb: z.number().int().positive().nullable().optional(),
  /** CPU cores the server's helpers may use (the plan's, else the machine's) */
  cpuCores: z.number().int().positive(),
  /** whisper.cpp pieces of a read, in seconds of sound (each is cached; reading again goes on from there) */
  localPieceSec: z.number().int().positive(),
  /** measured on this server: seconds of whisper.cpp work per second of sound (null = not measured yet) */
  localSecPerSec: z.number().nonnegative().nullable(),
  /** a hosted server (a plan): "Turn video sound into text" is on by default. Absent: an older server */
  hosted: z.boolean().optional(),
  /** at least 4 CPU cores and 8 GB (localSpeechBigEnough): this server turns sound into text itself by default. Absent:
   * an older server */
  bigEnough: z.boolean().optional(),
  /** the server's memory in whole GB (the settings page says why the default is off on a small server). Absent: an older server */
  memoryGb: z.number().int().nonnegative().optional(),
})
export type SpeechHost = z.infer<typeof SpeechHost>
/** sealed in the browser (purpose 'speech.key'); null removes the key. The password again, like AI connections. */
export const SetSpeechKeyBody = z.object({ sealed: SealedSecret.nullable(), ...ReauthFields })
export const UsageQuery = z.object({
  from: IsoTime.optional(),
  to: IsoTime.optional(),
  /** credential: per AI connection (turns.credential_id; a removed connection shows as one row) */
  groupBy: z.enum(['user', 'engine', 'model', 'day', 'group', 'credential', 'skill']).default('user'),
  /** filters (Admin > Usage's pills): one person, engine, model ('' = the default model), AI connection, or the members
   * of one group. Rows, totals and series all follow them; facets do not, so the choices stay listed. */
  user: z.string().min(1).max(200).optional(),
  engine: z.string().min(1).max(100).optional(),
  model: z.string().max(200).optional(),
  credential: z.string().min(1).max(200).optional(),
  group: z.string().min(1).max(200).optional(),
  /** series=1: tokens per day in the team time zone, split by the groupBy key (the chart) */
  series: QueryBool.optional(),
  /** facets=1: who, which engines, models, AI connections and groups have usage in the range (the filter choices) */
  facets: QueryBool.optional(),
})
/** costUsd: money spent plus the API-price estimate of subscription sign-ins (server/src/admin/usage-amount.ts).
 * unpricedTurns: how many of the turns have an amount with an unknown part (no cost from the provider and no list price,
 * Codex on a local login, subscription turns from before the estimate); estimatedTurns: how many include a subscription
 * estimate at API prices (not a bill). Absent = none. */
export const UsageRow = z.object({ key: z.string(), label: z.string(), turns: z.number().int(), inputTokens: z.number().int(), outputTokens: z.number().int(), costUsd: z.number(), unpricedTurns: z.number().int().optional(), estimatedTurns: z.number().int().optional() })
const UsageFacet = z.object({ key: z.string(), label: z.string() })
/** one day (YYYY-MM-DD in the team time zone) and one groupBy key; skill and group keys may overlap like their rows */
export const UsageSeriesPoint = z.object({ day: z.string(), key: z.string(), turns: z.number().int(), inputTokens: z.number().int(), outputTokens: z.number().int() })
export const UsageResponse = z.object({
  from: IsoTime,
  to: IsoTime,
  rows: z.array(UsageRow),
  totals: UsageRow.omit({ key: true, label: true }),
  /** with series=1 */
  series: z.array(UsageSeriesPoint).optional(),
  /** with facets=1 */
  facets: z.object({ users: z.array(UsageFacet), engines: z.array(UsageFacet), models: z.array(UsageFacet), credentials: z.array(UsageFacet), groups: z.array(UsageFacet) }).optional(),
})
export const AuditQuery = PageQuery.extend({
  source: z.enum(['admin', 'file', 'tool', 'auth']).optional(),
  actor: UserId.optional(),
  /** file events at or under this path */
  path: RelPath.optional(),
  from: IsoTime.optional(),
  to: IsoTime.optional(),
})

export const ADMIN = {
  listUsers: endpoint({ method: 'GET', path: '/api/admin/users', auth: 'admin', owner: 'A', query: z.object({ noAi: QueryBool.optional() }), response: UsersResponse, summary: 'All members, and with ?noAi=1 who cannot use AI now ("No AI").' }),
  createUser: endpoint({ method: 'POST', path: '/api/admin/users', auth: 'admin', owner: 'A', status: 201, body: CreateUserBody, response: CreatedUser, summary: 'Add a member with a temporary password (alternative to an invite).' }),
  updateUser: endpoint({ method: 'PATCH', path: '/api/admin/users/:id', auth: 'admin', owner: 'A', body: UpdateUserBody, response: User, summary: 'Role, groups, disable (ends their sessions). Only the owner changes admins. An e-mail another account here already has is refused (409 conflict, reason email_in_use): one e-mail signs in one account.' }),
  deleteUser: endpoint({ method: 'DELETE', path: '/api/admin/users/:id', auth: 'admin', owner: 'A', query: DeleteUserQuery, body: DeleteUserBody, response: empty, status: 204, summary: 'The owner removes anyone but themselves; an admin removes a member only (never the owner, an admin or themselves), with their password again in the body. Sessions end now, chats and memories are purged after the chat retention period; the personal folder goes to the owner or is deleted.' }),
  resetUserMfa: endpoint({ method: 'POST', path: '/api/admin/users/:id/mfa-reset', auth: 'owner-reauth', owner: 'A', body: ResetUserMfaBody, response: Ok, summary: 'Owner: remove a person\'s authenticator app and recovery codes (a lost phone, or one this server can no longer check) and end their sign-ins; they add a new one at their next sign-in. Password re-entry; audited.' }),
  adminMfa: endpoint({ method: 'GET', path: '/api/admin/admin-mfa', auth: 'owner', owner: 'A', response: AdminMfaSetting, summary: 'Owner: whether two-step sign-in is required of every owner and admin (the team setting, and whether the server forces it).' }),
  setAdminMfa: endpoint({ method: 'PUT', path: '/api/admin/admin-mfa', auth: 'owner-reauth', owner: 'A', body: SetAdminMfaBody, response: AdminMfaSetting, summary: 'Owner: require two-step sign-in of every owner and admin, or not (off: only people who set up an authenticator are asked). Password re-entry; audited.' }),
  resetPassword: endpoint({ method: 'POST', path: '/api/admin/users/:id/reset-password', auth: 'admin', owner: 'A', body: ResetPasswordBody, response: ResetPasswordResult, summary: 'New temporary password (given, or a memorable one is made); the person must change it at next sign-in; valid 48 hours; audited.' }),
  createResetLink: endpoint({ method: 'POST', path: '/api/admin/users/:id/reset-link', auth: 'admin', owner: 'A', response: ResetLinkResult, summary: 'One-time password reset link (24 h) to hand over; ends their sessions when used; audited.' }),
  // Sign in with Google (server/src/auth/google-login.ts): the same rules as the other actions on people
  disconnectUserGoogle: endpoint({ method: 'DELETE', path: '/api/admin/users/:id/google', auth: 'admin', owner: 'A', response: empty, status: 204, summary: "Disconnect a person's Google account: it no longer signs them in (their sessions stay). Never the owner or yourself; only the owner acts on admins; audited." }),
  transferOwnership: endpoint({ method: 'POST', path: '/api/admin/transfer-ownership', auth: 'owner-reauth', owner: 'A', body: TransferOwnershipBody, response: TransferResult, summary: 'Make another member the owner (password re-entry; 5 wrong tries per 15 minutes, then the owner gets an Inbox note): one locked write, 409 when the owner changed meanwhile. The old owner becomes admin; every lead flag is cleared; the connections in `end` that are the caller\'s own are ended after the commit. Both people, the other admins and their open windows are told.' }),

  listInvites: endpoint({ method: 'GET', path: '/api/admin/invites', auth: 'admin', owner: 'A', response: z.object({ items: z.array(Invite) }), summary: 'Open and used invite links.' }),
  createInvite: endpoint({ method: 'POST', path: '/api/admin/invites', auth: 'admin', owner: 'A', status: 201, body: CreateInviteBody, response: CreatedInvite, summary: 'New invite link (copy it; no mail in v1).' }),
  createGuestInvite: endpoint({ method: 'POST', path: '/api/guest-invites', auth: 'user', owner: 'A', status: 201, body: CreateGuestInviteBody, response: CreatedInvite, summary: 'Invite a guest into one place: a group chat the caller is in, or a project the caller created (the owner and admins: any project). 409 plan_limit reason guest_limit over the plan\'s guests.' }),
  guestInviteLimit: endpoint({ method: 'GET', path: '/api/guest-invites/limit', auth: 'user', owner: 'A', response: GuestInviteLimit, summary: "Whether the plan has room for one more guest (and, for the owner and admins, whether every seat is taken), so the invite and Make team member dialogs say so before the form." }),
  updateGuestAi: endpoint({ method: 'PATCH', path: '/api/admin/users/:id/guest-ai', auth: 'admin', owner: 'A', body: GuestAiChoiceBody, response: User, summary: "Change a guest's AI: none, own sign-in, or a team connection with a monthly token limit." }),
  convertGuest: endpoint({ method: 'POST', path: '/api/admin/users/:id/convert-guest', auth: 'admin', owner: 'A', response: User, summary: 'Make a guest a team member (takes a seat: 409 plan_limit reason seat_limit when none is free). They keep their place.' }),
  listGuestLinks: endpoint({ method: 'GET', path: '/api/guest-invites', auth: 'user', owner: 'A', query: GuestLinksQuery, response: PendingGuestLinks, summary: 'The unused guest links into one place that still work (each holds a guest place), for someone who may invite there: a member\'s own, the owner\'s and admins\' every one. Never the token.' }),
  cancelGuestLink: endpoint({ method: 'DELETE', path: '/api/guest-invites/:id', auth: 'user', owner: 'A', response: empty, status: 204, summary: 'Cancel an unused guest link (its maker, the owner, an admin): its guest place is free again. 404 for anyone else and for a used, cancelled or member link.' }),
  renewGuestLink: endpoint({ method: 'POST', path: '/api/guest-invites/:id/renew', auth: 'user', owner: 'A', status: 201, response: CreatedInvite, summary: 'A new link for the same guest, place and AI in place of an unused one (its maker, the owner, an admin): the old link stops in the same write, so no second guest place is taken. 404 as cancel.' }),
  revokeInvite: endpoint({ method: 'DELETE', path: '/api/admin/invites/:id', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Revoke an unused invite.' }),

  listGroups: endpoint({ method: 'GET', path: '/api/admin/groups', auth: 'admin', owner: 'A', response: z.object({ items: z.array(AdminGroup) }), summary: 'Groups with members and their folders.' }),
  createGroup: endpoint({ method: 'POST', path: '/api/admin/groups', auth: 'admin', owner: 'A', status: 201, body: GroupBody, response: AdminGroup, summary: 'New group.' }),
  updateGroup: endpoint({ method: 'PATCH', path: '/api/admin/groups/:id', auth: 'admin', owner: 'A', body: UpdateGroupBody, response: AdminGroup, summary: 'Rename / change members.' }),
  deleteGroup: endpoint({ method: 'DELETE', path: '/api/admin/groups/:id', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Delete a group (its folder rules go too).' }),
  folderAccessNotice: endpoint({ method: 'GET', path: '/api/admin/folder-access/notice', auth: 'admin', owner: 'A', response: FolderAccessNotice, summary: 'The one-time notice after the folder access conversion: folders that now list their people by name.' }),
  dismissFolderAccessNotice: endpoint({ method: 'POST', path: '/api/admin/folder-access/notice/dismiss', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Dismiss the folder access conversion notice for the team.' }),
  originCheck: endpoint({ method: 'POST', path: '/api/admin/groups/origin-check', auth: 'admin', owner: 'A', body: OriginCheckBody, response: OriginCheckResponse, summary: 'Before a group change: the people named by the folder access conversion who keep access by name after it. Nothing is saved.' }),

  listFolders: endpoint({ method: 'GET', path: '/api/admin/folders', auth: 'admin', owner: 'A', response: z.object({ items: z.array(ManagedFolder) }), summary: 'Folders that carry rules, with their rules (= /api/admin/folder-rules of the design).' }),
  createFolder: endpoint({ method: 'POST', path: '/api/admin/folders', auth: 'admin', owner: 'A', status: 201, body: CreateFolderBody, response: ManagedFolder, summary: 'Put rules on a folder (creates it on disk if asked).' }),
  putFolderRules: endpoint({ method: 'PUT', path: '/api/admin/folders/:id/rules', auth: 'admin', owner: 'A', body: PutRulesBody, response: ManagedFolder, summary: 'Replace the rules of a folder; audited; affected chats get fresh engine sessions.' }),
  deleteFolder: endpoint({ method: 'DELETE', path: '/api/admin/folders/:id', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Remove all rules of a folder (the folder on disk stays).' }),
  previewRules: endpoint({ method: 'POST', path: '/api/admin/folder-rules/preview', auth: 'admin', owner: 'A', body: PreviewBody, response: PreviewResponse, summary: '"Who sees what" for proposed rules, before saving.' }),
  explainFolderAccess: endpoint({ method: 'GET', path: '/api/admin/access/folder', auth: 'admin', owner: 'A', query: FolderAccessQuery, response: FolderAccessResponse, summary: 'One team folder: every active person\'s access, the folder and rule it comes from, and counts. Not for users/.' }),
  explainPersonAccess: endpoint({ method: 'GET', path: '/api/admin/access/people/:id', auth: 'admin', owner: 'A', query: PersonAccessQuery, response: PersonAccessResponse, summary: 'One person: their access to every team folder (rule, top-level, group, project, connected) and why.' }),
  explainNewPersonAccess: endpoint({ method: 'POST', path: '/api/admin/access/new-person', auth: 'admin', owner: 'A', body: NewPersonAccessBody, response: PersonAccessResponse, summary: 'The same for someone about to be invited with this role and these groups (nothing is saved).' }),
  explainAccessTree: endpoint({ method: 'GET', path: '/api/admin/access/tree', auth: 'admin', owner: 'A', query: AccessTreeQuery, response: AccessTreeResponse, summary: 'One level of the team folder for the admin tree: each child folder with who sees it, from where, and its risks. users/ is one row, never listed.' }),
  previewFolderEdit: endpoint({ method: 'POST', path: '/api/admin/access/edit-preview', auth: 'admin', owner: 'A', body: FolderEditBody, response: FolderEditPreview, summary: 'What saving these rules on one folder would change: who loses and gains access there and below, what "follow the folder above" gives now, warnings, and the hash of the rules now. Nothing is saved.' }),

  engines: endpoint({ method: 'GET', path: '/api/admin/engines', auth: 'admin', owner: 'A', response: EnginesResponse, summary: 'Engine install/login/lockdown status, models, defaults, concurrency.' }),
  getApiEngine: endpoint({ method: 'GET', path: '/api/admin/engines/api-config', auth: 'admin', owner: 'A', response: ApiEngineConfig, summary: 'The team API engine settings (the key is never returned, only whether one is set).' }),
  putApiEngine: endpoint({ method: 'PUT', path: '/api/admin/engines/api-config', auth: 'admin-reauth', owner: 'A', body: ApiEngineBody, response: ApiEngineConfig, summary: 'Set the team API engine (the caller\'s own password again): OpenAI-compatible base URL, model, label; key: a new one, null to remove, absent to keep it. A changed address (scheme, host or port) never keeps the old key: send a key for it, or null (400 otherwise). An admin cannot set a private, loopback or link-local address (403; the owner can).' }),
  updateEngines: endpoint({ method: 'PATCH', path: '/api/admin/engines', auth: 'admin', owner: 'A', body: UpdateEnginesBody, response: EnginesResponse, summary: 'Defaults, concurrency, enable/disable, who else may pick the engine, answering with the other AI (no working connection, Claude limit).' }),
  checkEngine: endpoint({ method: 'POST', path: '/api/admin/engines/:id/check', auth: 'admin', owner: 'A', response: EngineStatus, summary: 'Re-check one engine now (bounded, no model call unless needed).' }),

  listBudgets: endpoint({ method: 'GET', path: '/api/admin/budgets', auth: 'admin', owner: 'A', response: z.object({ items: z.array(Budget) }), summary: 'Budgets with current spend.' }),
  createBudget: endpoint({ method: 'POST', path: '/api/admin/budgets', auth: 'admin', owner: 'A', status: 201, body: BudgetBody, response: Budget, summary: 'New budget.' }),
  updateBudget: endpoint({ method: 'PATCH', path: '/api/admin/budgets/:id', auth: 'admin', owner: 'A', body: BudgetBody.partial(), response: Budget, summary: 'Change a budget.' }),
  deleteBudget: endpoint({ method: 'DELETE', path: '/api/admin/budgets/:id', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Delete a budget.' }),

  settings: endpoint({ method: 'GET', path: '/api/admin/settings', auth: 'admin', owner: 'A', response: TeamSettings, summary: 'Team settings.' }),
  updateSettings: endpoint({ method: 'PATCH', path: '/api/admin/settings', auth: 'admin', owner: 'A', body: UpdateSettingsBody, response: TeamSettings, summary: 'Change team settings. Owner only: the team name (also renames the relay address), the retention periods and the update channel (OWNER_ONLY_SETTINGS).' }),
  googleSignInAdminStatus: endpoint({ method: 'GET', path: '/api/admin/google-login', auth: 'admin', owner: 'A', response: GoogleSignInAdminStatus, summary: 'Whether this server has a Google client for Sign in with Google, whose, and why not (the team switch is the googleSignIn setting); never the client.' }),
  checkGoogleSignInDomains: endpoint({ method: 'POST', path: '/api/admin/google-login/domains-check', auth: 'admin', owner: 'A', body: GoogleDomainsCheckBody, response: GoogleDomainsCheck, summary: 'Before saving a Google Workspace domain list: how many people who sign in only with Google are outside it and would be locked out (a count, never who).' }),
  tryGoogleSignIn: endpoint({ method: 'POST', path: '/api/admin/google-login/try', auth: 'admin', owner: 'A', response: z.object({ url: z.string() }), summary: 'Try it: Google\'s address for a test sign-in; its return shows which Google account answered and whether the domain list lets it in, and signs nobody in.' }),
  putTeamIcon: endpoint({ method: 'PUT', path: '/api/admin/team-icon', auth: 'admin', owner: 'A', query: TeamIconQuery, body: binary(TEAM_ICON_MAX_BYTES), response: TeamIconInfo, summary: 'Set the team logo (shown at the top left on computers, with the team name; tab and app icons stay the product\'s): PNG, JPEG or WebP up to 1 MiB, 32–4096 px a side; audited.' }),
  deleteTeamIcon: endpoint({ method: 'DELETE', path: '/api/admin/team-icon', auth: 'admin', owner: 'A', query: TeamIconRemoveQuery, response: empty, status: 204, summary: 'Remove the team logo: the product\'s mark shows again; audited. With `version` (the undo of a logo set from the website): only that logo, 409 when the logo is another one now.' }),
  teamIconFromSite: endpoint({ method: 'POST', path: '/api/admin/team-icon/from-site', auth: 'admin', owner: 'A', response: TeamIconFromSite, summary: 'Set the team logo from the saved company profile\'s website (its square app icon; never an address from the request), replacing the one there; audited (source site). With the caller\'s Claude Code or Codex connection: `{ pending: true }` at once, the team\'s AI checks the icon and looks for the logo in the background (GET …/from-site). 409 without a website, 503 while the server does not know its own public address, 404 when nothing usable was found, 409 busy while one runs.' }),
  teamIconSiteRun: endpoint({ method: 'GET', path: '/api/admin/team-icon/from-site', auth: 'admin', owner: 'A', response: TeamIconSiteRun, summary: 'The caller\'s own last "from the website" run: running, set (its version), none (why, in their words) or idle.' }),
  speechHost: endpoint({ method: 'GET', path: '/api/admin/speech-host', auth: 'admin', owner: 'A', response: SpeechHost, summary: 'How this server turns video and audio sound into text itself: its cores, piece length, measured speed, and the tools voice input lacks here.' }),
  speechKey: endpoint({ method: 'GET', path: '/api/admin/speech-key', auth: 'admin', owner: 'A', response: SpeechKeyStatus, summary: 'Whether the OpenRouter key for voice input is set (last 4 characters only, never the key).' }),
  setSpeechKey: endpoint({ method: 'PUT', path: '/api/admin/speech-key', auth: 'admin', owner: 'A', body: SetSpeechKeyBody, response: SpeechKeyStatus, summary: 'Set (sealed in the browser) or remove (null) the OpenRouter key for voice input; asks for the password again.' }),
  usage: endpoint({ method: 'GET', path: '/api/admin/usage', auth: 'admin', owner: 'A', query: UsageQuery, response: UsageResponse, summary: 'Usage and cost per person / engine / model / day / group / AI connection / skill. Skill rows attribute the entire turn and may overlap.' }),
  audit: endpoint({ method: 'GET', path: '/api/admin/audit', auth: 'admin', owner: 'A', query: AuditQuery, response: page(AuditEntry), summary: 'Admin actions, file changes, tool calls, sign-ins.' }),
} as const
