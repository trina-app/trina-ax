// One request builder per HTTP route (every key of API, plus the two raw routes). Each builder aims the request at
// a resource the acting person must NOT reach unless the design says so — alice's private chat/file/project, the
// finance folder, a trashed file — so a correct server answers 401/403/404 (never the data) to the wrong person.
// The expected allow/deny per persona is computed from the endpoint's auth level and the resource's scope.
import fs from 'node:fs'
import path from 'node:path'
import { ChatQueueSnapshot, CSRF_HEADER } from '@mycel/shared/api'
import type { Client, Resp } from './instance'
import { authOf, enc, leaks, levelExp, type Case, type Exp } from './matrix'
import { C, USER_OF, WHO, type Who, type World } from './world'
import { P4_SPECS } from './p4-cases'
import { INTEGRATION_SPECS } from './integrations-cases'
import { TEAM_ICON_SPECS } from './team-icon-cases'
import { BRAND_SPECS } from './brand-cases'
import { PEOPLE_SPECS } from './people-cases'
import { REMOTE_MCP_SPECS } from './remote-mcp-cases'
import { COMPANY_AGENT_SPECS } from './company-agent-cases'
import { CHROME_SPECS } from './chrome-cases'
import { PLUGIN_SPECS } from './plugin-cases'
import { ROOM_SPECS } from './rooms-cases'
import { ROOM_APP_SPECS } from './room-apps-cases'
import { ROOM_CATEGORY_SPECS } from './room-categories-cases'
import { SLACK_SPECS } from './slack-cases'
import { PROMO_VIDEO_SPECS } from './promo-video-cases'
import { INTRO_DECK_SPECS } from './intro-deck-cases'
import { ARTIFACT_DOC_SPECS, thumbOfAliceDoc } from './artifact-docs-cases'
import { ARTIFACT_TEMPLATE_SPECS } from './artifact-templates-cases'
import { renderAvailable } from '../../../server/src/artifacts/engine/raster'
import { SKILL_SHARE_SPECS } from './skill-share-cases'
import { ONBOARDING_FILES_SPECS } from './onboarding-files-cases'
import { FILE_LIST_SPECS } from './file-list-cases'
import { NAV_FOLDER_CANARY, NAV_FOLDER_SPECS } from './nav-folders-cases'
import { FILE_SHARE_SPECS } from './file-share-cases'
import { ACCESS_REQUEST_SPECS } from './access-request-cases'
import { LINK_NAME_SPECS } from './link-names-cases'
import { inviterOnlyByName, MISC_LAST_SPECS, MISC_SPECS } from './misc-cases'
/** A chat file's versions, a save, a restore (chat/chat-file-edit.ts over ChatFiles) on alice's real chain: hers alone;
 * everyone else gets the 404 of a missing chat first and never a byte or a name of it */
const chatFileChain = (r: { status: number; text: string }, who: string) => {
  if (who === 'memberIn') return
  if (r.status < 300) throw new Error(`${who} reached alice's chat file`)
  if (r.text.includes('notes v') || r.text.includes('Alice Kim')) throw new Error(`${who} learned of alice's chat file`)
  if (who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found": ${r.status}`)
}

type Build = (c: Client, w: World) => Promise<Resp>
/** scope decides the allow/deny beyond the auth level for a signed-in, password-ok caller */
type Scope =
  | 'self'            // each persona acts on its own data: always allowed for a signed-in caller
  | 'own-alice'       // targets alice's private resource: only alice (memberIn)
  | 'own-alice-chat'  // a chat of alice: only alice
  | 'users-alice'     // a path under users/alice/: only alice, NOT owner/admin
  | 'finance'         // finance folder resource: bob + owner + admin (read or write as noted)
  | 'finance-write'   // finance folder write: bob + owner + admin
  | 'falcon-read'     // projects/falcon: alice(write) + bob(finance read); the owner and admins only as members (none here)
  | 'alice-project'   // who manages the participants of alice's team project: alice (its creator) + owner + admin (they manage it without being members)
  | 'alice-project-people' // who is in alice's team project: its members alice and erin, and the owner and admins who manage it
  | 'alice-project-members' // alice's team project's contents: its members alice and erin only (the owner and admins outside it: 404)
  | 'shared'          // shared/: every signed-in person
  | 'suggestion-alice' // a skill alice suggested into skills/: alice + the managers of skills/ (owner, admin)
  | 'skills-manager'  // acting on a suggestion for skills/: only its managers (owner, admin), not even alice
  | 'admins'          // an endpoint every signed-in person may call, but for this resource only the owner and admins
  | 'own-owner'       // a resource of the owner's own (dana): only her, not an admin
  | 'members'         // members only: owners and admins have their own way (members contribute, docs/DECISIONS.md "MC")
  | 'byLevel'         // nothing beyond the auth level (admin/owner endpoints, self-ish lists)
  | 'room-dm'         // the DM of alice and erin: only those two (not the owner, not an admin)
  | 'team-chat'       // Team plan's shared chat: its project's members alice and erin (not the owner or an admin: they are no members)
  | 'room-group'      // the group chat of alice, erin and frank: alice and erin (frank still has to change his password)
  | 'room-all-admins' // the everyone room's apps: its owners and admins (everyone is in it; members are refused)
  | 'nobody'          // a resource of nobody (an unknown sign-in id): 4xx for everyone, after the auth level

export interface Spec { build: Build; scope: Scope; check?: (r: Resp, w: World, who: Who) => void | Promise<void>; todo?: Partial<Record<Who, string>>;
  /** the request carries intentionally-wrong credentials, or re-logs-in and swaps the client's cookie: a 2xx is not
   *  expected for the legit caller, so it is covered by the deny matrix + world build, not the positive-allow pass. */
  skipPositive?: boolean
  /** a GET of a made-up id: an allowed caller passes the permission check and meets a 404 */
  allowNotFound?: boolean }

/** An admin-reauth case is sent with a wrong password: the owner and an admin pass the role gate and are refused for the
 * password (403 with a body.password field), a member is refused for the role (403 without it, before the password is
 * looked at), nobody is let through. So a refusal for the wrong reason does not pass as the right one. */
const reauthCheck = (what: string) => (r: { status: number; json: any }, _w: unknown, who: string) => {
  if (r.status < 300) throw new Error(`${who}: ${what} went through with a wrong password`)
  const atPassword = !!r.json?.error?.fields?.['body.password']
  // 429: the same person's earlier wrong passwords in this run used up the limit (still a refusal at the password step)
  if ((who === 'owner' || who === 'admin') && r.status !== 429 && !(r.status === 403 && atPassword)) throw new Error(`${who}: ${what} was not refused at the password check (status ${r.status})`)
  if (who === 'member' && !(r.status === 403 && !atPassword)) throw new Error(`member: ${what} was not refused for the role (status ${r.status})`)
}
/** The team's AI steps with an official provider (add, replace a key, start a sign-in) ask for no password: the owner and an
 * admin pass the role gate and are stopped later by the body (a fake sealed value / the unticked plan notice), never at
 * a password check; a member is refused for the role. Nobody is let through, and nothing is started. */
const noPasswordCheck = (what: string) => (r: { status: number; json: any }, _w: unknown, who: string) => {
  if (r.status < 300) throw new Error(`${who}: ${what} went through with a body that cannot be valid`)
  const atPassword = !!r.json?.error?.fields?.['body.password']
  if (atPassword) throw new Error(`${who}: ${what} asked for a password`)
  if ((who === 'owner' || who === 'admin') && r.status !== 400) throw new Error(`${who}: ${what} was not refused by the body (status ${r.status})`)
  if (who === 'member' && r.status !== 403) throw new Error(`member: ${what} was not refused for the role (status ${r.status})`)
}
const J = (body: unknown) => ({ headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' } as Record<string, string>, raw: JSON.stringify(body) })
/** a sealed value of the right shape that opens with no key (the server refuses it after the permission check) */
const FAKE_SEALED = { kid: '0123456789abcdef', epk: 'A'.repeat(87), iv: 'B'.repeat(16), ct: 'C'.repeat(40) }
const cm = () => 'cm-' + crypto.randomUUID()

/** who (besides the auth level) may pass the permission check for each scope */
function scopeAllows(scope: Scope, who: Who): boolean {
  switch (scope) {
    case 'self': case 'shared': case 'byLevel': return true
    case 'own-alice': case 'own-alice-chat': case 'users-alice': return who === 'memberIn'
    case 'finance': case 'finance-write': return who === 'memberOut' || who === 'owner' || who === 'admin'
    case 'falcon-read': return who === 'memberIn' || who === 'memberOut'
    case 'suggestion-alice': case 'alice-project': return who === 'memberIn' || who === 'owner' || who === 'admin'
    case 'alice-project-people': return who === 'memberIn' || who === 'other' || who === 'owner' || who === 'admin'
    case 'alice-project-members': return who === 'memberIn' || who === 'other'
    case 'skills-manager': case 'admins': return who === 'owner' || who === 'admin'
    case 'own-owner': return who === 'owner'
    case 'members': return who === 'memberIn' || who === 'memberOut' || who === 'other'
    case 'room-dm': case 'room-group': case 'team-chat': return who === 'memberIn' || who === 'other'
    case 'room-all-admins': return who === 'owner' || who === 'admin'
    case 'nobody': return false
  }
}
// users/alice/: owner and admin have NO access (design tab 2 rule 2/3)
const usersAliceAllows = (who: Who) => who === 'memberIn'

export function expectation(route: string, scope: Scope, who: Who): Exp {
  const lvl = levelExp(route, who)
  if (lvl !== 'allow') return lvl
  // The preview probe uses Alice's text file: she passes access checks but gets 503 no_preview (and 400 "not an HTML
  // file" from the HTML print, whether this machine has a browser or not).
  if (['preview', 'thumb', 'hwpPreview', 'saveHtmlPdf', 'downloadHtmlPdf'].includes(route) && scope === 'users-alice' && usersAliceAllows(who)) return 'pass-auth'
  // the room HWP preview probe uses the DM's picture: its two people pass the room checks and get 503 unsupported
  if (route === 'roomFileHwpPreview' && scope === 'room-dm' && scopeAllows(scope, who)) return 'pass-auth'
  // "Resume now" on an app that is not paused: the owner and an admin pass the checks and get 409 not_paused
  if (route === 'resumeRoomApp' && scopeAllows(scope, who)) return 'pass-auth'
  if (scope === 'users-alice') return usersAliceAllows(who) ? 'allow' : 'deny'
  return scopeAllows(scope, who) ? 'allow' : 'deny'
}

/** The request builders, keyed by API route name. 'self' builders act on the caller's own newly-made data. */
// GET /api/auth/google/return (Sign in with Google through the hosting service): public by design (the browser comes back
// from the console without a session); a flow works once, only in the browser that started it, and the id_token is
// checked against Google's keys (tests/unit/a-google-login-broker.test.ts)
export const GOOGLE_SIGNIN_RAW_COVERED = ['RAW GET GOOGLE_SIGNIN_TEAM_RETURN_PATH']

export const SPECS: Record<string, Spec> = {
  ...P4_SPECS,
  ...INTEGRATION_SPECS,
  ...TEAM_ICON_SPECS,
  ...BRAND_SPECS,
  ...PEOPLE_SPECS,
  ...REMOTE_MCP_SPECS,
  ...COMPANY_AGENT_SPECS,
  ...CHROME_SPECS,
  ...PLUGIN_SPECS,
  ...ROOM_SPECS,
  ...ROOM_APP_SPECS,
  ...ROOM_CATEGORY_SPECS,
  ...SLACK_SPECS,
  ...PROMO_VIDEO_SPECS,
  ...INTRO_DECK_SPECS,
  ...ARTIFACT_DOC_SPECS,
  ...ARTIFACT_TEMPLATE_SPECS,
  ...SKILL_SHARE_SPECS,
  ...ONBOARDING_FILES_SPECS,
  ...FILE_LIST_SPECS,
  ...NAV_FOLDER_SPECS,
  ...FILE_SHARE_SPECS,
  ...ACCESS_REQUEST_SPECS,
  ...LINK_NAME_SPECS,
  ...MISC_SPECS,
  // ---- auth / me (self or public) ----
  setupStatus: { build: (c) => c.get('/api/setup'), scope: 'byLevel' },
  setup: { skipPositive: true, build: (c) => c.post('/api/setup', { setupToken: 'x', teamName: 't', owner: { username: 'z', name: 'z', password: 'Zebra-copper-1-kite' } }), scope: 'byLevel',
    check: (r) => { if (r.status === 201) throw new Error('setup created a second owner after the team exists') } },
  // a hosted team made from the desktop app (server/src/auth/setup-console.ts): the test team is not hosted and set up,
  // so a made-up claim makes no owner and nothing asks a console
  setupConsolePreview: { skipPositive: true, build: (c) => c.post('/api/setup/console/preview', { claim: 'A'.repeat(43) }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a made-up console claim was read: ${r.text}`) } },
  setupConsole: { skipPositive: true, build: (c) => c.post('/api/setup/console', { claim: 'A'.repeat(43), password: 'Zebra-copper-1-kite' }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a made-up console claim made an owner: ${r.text}`) } },
  // Start with Google (server/src/auth/google-signup.ts): the team is set up and has no Google client, so nothing starts,
  // whatever token is sent
  startGoogleSetup: { skipPositive: true, build: (c) => c.post('/api/setup/google', { setupToken: 'x'.repeat(32), teamName: 't' }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a setup with Google started after the team exists: ${r.text}`) } },
  login: { skipPositive: true, build: (c) => c.post('/api/auth/login', { username: 'nobody', password: 'wrong-pass-xyz' }), scope: 'byLevel' },
  logout: { skipPositive: true, build: (c) => c.post('/api/auth/logout'), scope: 'byLevel' },
  changePassword: { skipPositive: true, build: (c) => c.post('/api/auth/password', { currentPassword: 'wrong', newPassword: 'Totally-new-pass-99-zz' }), scope: 'byLevel' },
  me: { build: (c) => c.get('/api/me'), scope: 'byLevel' },
  updateMe: { build: (c) => c.patch('/api/me', { name: 'Renamed Self' }), scope: 'byLevel' },
  // fix/prod-ops: the desktop app's office address + certificate pin, and its "could not use the office address" report
  connectInfo: { build: (c) => c.get('/api/connect-info'), scope: 'byLevel' },
  lanFailure: { build: (c) => c.post('/api/connect-info/lan-failure', { code: 'unreachable' }), scope: 'byLevel' },
  mySessions: { build: (c) => c.get('/api/me/sessions'), scope: 'byLevel' },
  // own usage only: nothing in the request names another person (tests/unit/a-my-usage.test.ts)
  myUsage: { build: (c) => c.get('/api/me/usage'), scope: 'self' },
  // the welcome card for invited people (docs/DECISIONS.md "A welcome for invited people"): the caller's own only; no
  // id in the address, a body that names anyone is refused (strict)
  getMemberWelcome: { build: (c) => c.get('/api/me/welcome?userId=alice'), scope: 'self' },
  updateMemberWelcome: { build: (c) => c.patch('/api/me/welcome', { hide: true }), scope: 'self' },
  revokeMySession: { skipPositive: true, build: (c, w) => c.del(`/api/me/sessions/${w.ids.aliceSession}`), scope: 'byLevel',
    // alice's session id: no one else may revoke it (cross-user). bob etc must 404, not kill her session.
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 400) throw new Error(`${who} revoked alice's session`) } },
  // own account deletion request (shared/src/api/account-deletion.ts): the caller's own only, whatever the request
  // names; the owner cannot ask (409, a state to change first, not a permission check)
  myDeletionRequest: { build: (c) => c.get('/api/me/deletion-request?userId=alice'), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300 && r.json?.state !== (who === 'owner' ? 'owner' : 'none') && r.json?.state !== 'pending') throw new Error(`unexpected state for ${who}: ${r.text}`) } },
  // sent with a wrong password: nobody's account is set to be deleted; the owner is refused first (409)
  requestAccountDeletion: { skipPositive: true, build: (c) => c.post('/api/me/deletion-request?userId=alice', { confirm: true, password: 'not-the-password-1' }), scope: 'self',
    check: (r, _w, who) => {
      if (who === 'owner' && r.status !== 409) throw new Error(`the owner asked for their own account to be deleted: ${r.status}`)
      if (r.status < 300) throw new Error(`${who}: an account deletion went through with a wrong password: ${r.text}`)
    } },
  cancelAccountDeletion: { build: (c) => c.del('/api/me/deletion-request?userId=alice'), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300 && r.json?.state !== (who === 'owner' ? 'owner' : 'none')) throw new Error(`${who}'s cancel left a request open: ${r.text}`) } },
  // what the invite is for, for anyone with the token: the team, the role it gives, whether it works and, while it
  // works, its maker's display name only (misc-cases.ts inviterOnlyByName) and the invite's language (a locale code)
  inviteInfo: { build: (c, w) => c.get(`/api/invites/${w.ids.inviteToken}`), scope: 'byLevel',
    check: (r, w, who) => {
      if (r.status !== 200 || r.json?.teamName !== 'Sec Team' || r.json?.valid !== true) throw new Error(`${who}: the invite's info answered ${r.status} ${r.text.slice(0, 160)}`)
      const extra = Object.keys(r.json).filter((k) => !['teamName', 'role', 'expiresAt', 'valid', 'inviterName', 'full', 'locale'].includes(k))
      if (extra.length) throw new Error(`${who}: the invite's info carries ${extra.join(', ')}`)
      if (typeof r.json.full !== 'boolean') throw new Error(`${who}: the invite's info has no full flag`)
      inviterOnlyByName(r, w, who, "the invite's info")
    } },
  acceptInvite: { skipPositive: true, build: (c, w) => c.post(`/api/invites/${w.ids.inviteToken}/accept`, { username: 'newbie' + Math.random().toString(36).slice(2, 7), name: 'New Bie', password: 'Fresh-pass-Owl-3321-xy' }), scope: 'byLevel' },
  // Join with Google from an invite (server/src/auth/google-signup.ts): the token in the body; the test team has no Google
  // client, so nothing starts and nothing is used up
  startGoogleInvite: { skipPositive: true, build: (c, w) => c.post('/api/invites/google', { token: w.ids.inviteToken, username: 'gnewbie' + Math.random().toString(36).slice(2, 7), name: 'New Bie' }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a join with Google started without a Google client: ${r.text}`) } },
  passwordResetInfo: { build: (c, w) => c.get(`/api/password-resets/${w.ids.resetToken}`), scope: 'byLevel' },
  // the desktop app's one-time sign-in code (server/src/auth/app-signin.ts): every signed-in person makes their own (a
  // guest is off the list); a made-up code signs nobody in
  appSignIn: { build: (c) => c.post('/api/auth/app-signin'), scope: 'byLevel' },
  redeemAppSignIn: { skipPositive: true, build: (c) => c.post('/api/auth/app-signin/redeem', { code: 'A'.repeat(43) }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a made-up app sign-in code signed in: ${r.text}`) } },
  // Sign in with Google (server/src/auth/google-login.ts): the test team has no Google client, so nothing starts; each
  // person reads and disconnects only their own connected Google account; a connect needs the current password
  startGoogleSignIn: { skipPositive: true, build: (c) => c.post('/api/auth/google/start', {}), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a Google sign-in started without a Google client: ${r.text}`) } },
  // the apps' one-time code (server/src/auth/google-login-apps.ts): a made-up code with a made-up secret signs nobody in
  redeemGoogleSignIn: { skipPositive: true, build: (c) => c.post('/api/auth/google/redeem', { code: 'A'.repeat(43), appSecret: 'B'.repeat(43), client: 'desktop' }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a made-up Google sign-in code signed in: ${r.text}`) } },
  myGoogle: { build: (c) => c.get('/api/me/google'), scope: 'self' },
  connectGoogle: { skipPositive: true, build: (c) => c.post('/api/me/google/connect', { password: 'Not-the-password-0000' }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a Google connect started with a wrong password: ${r.text}`) } },
  disconnectGoogle: { build: (c) => c.del('/api/me/google'), scope: 'self' },
  // a Google check instead of the password (server/src/auth/reauth.ts): only for an account without a password, with a
  // Google account connected; everyone here has a password and the team no Google client, so nothing starts; a check's
  // state only for the session that started it (a made-up id is a 404); a first password only for an account without one
  startGoogleReauth: { skipPositive: true, build: (c) => c.post('/api/me/google/reauth', {}), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a Google check started for an account with a password: ${r.text}`) } },
  googleReauthState: { skipPositive: true, build: (c) => c.get('/api/me/google/reauth/019a0000-0000-7000-8000-000000000000'), scope: 'self', allowNotFound: true,
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: read a Google check that is not theirs: ${r.text}`) } },
  setPassword: { skipPositive: true, build: (c) => c.post('/api/me/password', { newPassword: 'A-new-password-0000', reauthFlow: '019a0000-0000-7000-8000-000000000000' }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: set a password without a Google check: ${r.text}`) } },
  // the second factor of owners and admins (server/src/auth/mfa.ts): each person's own only; a wrong code never verifies
  startMfaEnrolment: { skipPositive: true, build: (c) => c.post('/api/me/mfa/enrol', {}), scope: 'self' },
  confirmMfaEnrolment: { skipPositive: true, build: (c) => c.post('/api/me/mfa/enrol/confirm', { code: '000000' }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: an authenticator was confirmed with a made-up code: ${r.text}`) } },
  verifyMfa: { skipPositive: true, build: (c) => c.post('/api/me/mfa/verify', { code: '000000' }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a sign-in was verified with a made-up code: ${r.text}`) } },
  // text-message checks (auth/sms.ts): hosted servers only, each person's own; this world is self-installed with the
  // step-up off, so nobody adds a number, starts a check, confirms or removes one
  startSmsEnrolment: { skipPositive: true, build: (c) => c.post('/api/me/mfa/sms/enrol', { phone: '01012345678', country: 'KR', consent: true, password: 'Not-the-password-0000' }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: added a text-message number where none is offered: ${r.text}`) } },
  confirmSmsEnrolment: { skipPositive: true, build: (c) => c.post('/api/me/mfa/sms/enrol/confirm', { nonce: 'n'.repeat(43) }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a number was confirmed with a made-up check: ${r.text}`) } },
  sendSmsCode: { skipPositive: true, build: (c) => c.post('/api/me/mfa/sms/send', {}), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: started a text check where none is offered: ${r.text}`) } },
  verifySms: { skipPositive: true, build: (c) => c.post('/api/me/mfa/sms/verify', { nonce: 'n'.repeat(43) }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a sign-in was verified with a made-up text check: ${r.text}`) } },
  removeSms: { skipPositive: true, build: (c) => c.del('/api/me/mfa/sms'), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: removed a number nobody added: ${r.text}`) } },
  // passkeys (auth/passkeys.ts): each person's own; a made-up answer never adds one or steps up a sign-in; this world has
  // the step-up off, so nobody starts one; removing one is an admin endpoint aimed at nobody's passkey
  startPasskeyRegistration: { skipPositive: true, build: (c) => c.post('/api/me/mfa/passkeys/register/start', { password: 'Not-the-password-0000' }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: started a passkey where the step-up is off or with a wrong password: ${r.text}`) } },
  finishPasskeyRegistration: { skipPositive: true, build: (c) => c.post('/api/me/mfa/passkeys/register', { credential: { id: 'AAAA', rawId: 'AAAA', type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: 'e30', attestationObject: 'AAAA' } } }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: kept a made-up passkey: ${r.text}`) } },
  startPasskeyCheck: { skipPositive: true, build: (c) => c.post('/api/me/mfa/passkeys/check/start', {}), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: started a passkey check with no passkey: ${r.text}`) } },
  verifyPasskey: { skipPositive: true, build: (c) => c.post('/api/me/mfa/passkeys/check', { credential: { id: 'AAAA', rawId: 'AAAA', type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: 'e30', authenticatorData: 'AAAA', signature: 'AAAA' } } }), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: a sign-in was verified with a made-up passkey answer: ${r.text}`) } },
  myPasskeys: { build: (c) => c.get('/api/me/mfa/passkeys'), scope: 'self' },
  removePasskey: { skipPositive: true, build: (c) => c.del('/api/me/mfa/passkeys/019a0000-0000-7000-8000-000000000000'), scope: 'byLevel', allowNotFound: true,
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: removed a passkey that is not theirs: ${r.text}`) } },
  // trusted devices (auth/mfa.ts): only the caller's own, nothing in the request names anyone; forgetting ends only theirs
  myTrustedDevices: { build: (c) => c.get('/api/me/mfa/trusted-devices'), scope: 'self' },
  forgetTrustedDevices: { build: (c) => c.del('/api/me/mfa/trusted-devices'), scope: 'self' },
  // new recovery codes: an owner's or admin's own, from a stepped-up sign-in (an admin endpoint, no body); where the
  // step-up is off (this world) nobody gets any, and never a member
  renewMfaRecoveryCodes: { skipPositive: true, build: (c) => c.post('/api/me/mfa/recovery-codes'), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: made recovery codes where the step-up is off: ${r.text}`) } },
  // removing my authenticator: an owner's or admin's own, from a stepped-up sign-in; nobody here has one
  removeMfaAuthenticator: { skipPositive: true, build: (c) => c.del('/api/me/mfa/totp'), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: removed an authenticator nobody set up: ${r.text}`) } },
  // Confirm with Google: an owner's or admin's own sign-in only, with a linked Google login; never a member, and never
  // where the step-up is off (this world)
  startGoogleStepUp: { skipPositive: true, build: (c) => c.post('/api/me/mfa/google'), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: started a Google step-up where none applies: ${r.text}`) } },
  // an owner resets someone's authenticator: owners only, with the password again
  resetUserMfa: { skipPositive: true, build: (c) => c.post('/api/admin/users/bob/mfa-reset', { password: 'Not-the-password-0000' }), scope: 'byLevel',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who}: reset an authenticator with a wrong password: ${r.text}`) } },
  completePasswordReset: { skipPositive: true, build: (c, w) => c.post(`/api/password-resets/${w.ids.resetToken}`, { password: 'Changed-pass-Fox-9087-qq' }), scope: 'byLevel',
    todo: {}, },

  // ---- chats (own only) ----
  listChats: { build: (c) => c.get('/api/chats'), scope: 'self',
    check: (r, w, who) => { if (who !== 'memberIn' && r.text.includes(C.aliceChatTitle)) throw new Error(`${who}'s chat list shows alice's chat`) } },
  // the Trina list's groups (chat/chat-groups.ts): my own list only, never alice's chat or her folder's name
  listChatGroups: { build: (c) => c.get('/api/chats/groups'), scope: 'self',
    check: (r, w, who) => {
      if (who !== 'memberIn' && r.text.includes(C.aliceChatTitle)) throw new Error(`${who}'s Trina list shows alice's chat`)
      if (who !== 'memberIn' && r.text.includes(NAV_FOLDER_CANARY)) throw new Error(`${who}'s Trina list shows alice's folder`)
    } },
  createChat: { build: (c) => c.post('/api/chats', { title: 'mine' }), scope: 'self' },
  // a new team lets everyone pick the engine, model and depth (docs/decisions/20261126-model-effort-choice.md); the "off" rule is
  // covered in r5-engine-choice.test.ts, so the matrix only checks that the route answers
  chatEngines: { build: (c) => c.get('/api/engines'), scope: 'self' },
  getChat: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}`), scope: 'own-alice-chat' },
  getChatQueue: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/queue`), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (who === 'memberIn') {
        if (r.status !== 200 || !ChatQueueSnapshot.safeParse(r.json).success) throw new Error('chat owner did not receive a valid queue snapshot')
        return
      }
      const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : 404
      const code = who === 'anon' ? 'unauthorized' : who === 'pwchange' ? 'password_change_required' : 'not_found'
      if (r.status !== status || r.json?.error?.code !== code) throw new Error(`${who} queue response must be ${status} ${code}`)
    } },
  updateChat: { build: (c, w) => c.patch(`/api/chats/${w.ids.chatA}`, { title: 'pwned-by-' + crypto.randomUUID().slice(0, 4) }), scope: 'own-alice-chat',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} edited alice's chat`) } },
  deleteChat: { build: (c, w) => c.del(`/api/chats/${w.ids.chatA}`), scope: 'own-alice-chat',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} deleted alice's chat`) } },
  restoreChat: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/restore`), scope: 'own-alice-chat' },
  markChatSeen: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/seen`), scope: 'own-alice-chat' },
  pinChat: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/pin`), scope: 'own-alice-chat' },
  unpinChat: { build: (c, w) => c.del(`/api/chats/${w.ids.chatA}/pin`), scope: 'own-alice-chat' },
  listMessages: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/messages`), scope: 'own-alice-chat' },
  sendMessage: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages`, { clientMessageId: cm(), attachmentIds: [], content: 'hi from intruder' }), scope: 'own-alice-chat',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} posted into alice's chat`) } },
  // how many of my messages wait in a shared chat (chat/shared-waiting.ts): Team plan's shared chat, for its members
  // only (everyone else: the 404 of a missing chat); 0, so the place is gone again after each case
  putChatWaiting: { build: (c, w) => c.put(`/api/chats/${w.ids.teamChat}/waiting`, { count: 0 }), scope: 'team-chat' },
  // my messages waiting for the running answer (chat/send-queue.ts): only in a chat I may continue, only my own. The
  // allowed caller's probes leave alice's queue as they found it (an upload is paused, then taken back), so nothing is
  // ever sent into chatA by these cases
  listQueued: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/queued`), scope: 'own-alice-chat' },
  addQueued: { build: async (c, w) => { const id = crypto.randomUUID(); const r = await c.post(`/api/chats/${w.ids.chatA}/queued`, { id, content: 'probe', attachmentIds: [], upload: true }); if (r.status < 300) await c.del(`/api/chats/${w.ids.chatA}/queued/${id}`); return r }, scope: 'own-alice-chat' },
  editQueued: { build: async (c, w) => { const id = crypto.randomUUID(); await c.post(`/api/chats/${w.ids.chatA}/queued`, { id, content: 'probe', attachmentIds: [], upload: true }); const r = await c.patch(`/api/chats/${w.ids.chatA}/queued/${id}`, { content: 'probe 2' }); await c.del(`/api/chats/${w.ids.chatA}/queued/${id}`); return r }, scope: 'own-alice-chat' },
  removeQueued: { build: async (c, w) => { const id = crypto.randomUUID(); await c.post(`/api/chats/${w.ids.chatA}/queued`, { id, content: 'probe', attachmentIds: [], upload: true }); return c.del(`/api/chats/${w.ids.chatA}/queued/${id}`) }, scope: 'own-alice-chat' },
  // (alice's queue there is empty: nothing is sent)
  sendQueuedNow: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/queued/send-now`, {}), scope: 'own-alice-chat' },
  queueEditing: { build: (c, w) => c.put(`/api/chats/${w.ids.chatA}/queued/editing`, { itemId: null }), scope: 'own-alice-chat' },
  queueStopSends: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/queued/stop-sends`), scope: 'own-alice-chat' },
  stop: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/stop`), scope: 'own-alice-chat' },
  messageSources: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/sources`), scope: 'own-alice-chat' },
  // threads on AI answers (chat/threads.ts): alice's chat is private, so it has no thread (a 404 for alice too, after the
  // permission check); everyone else the 404 of a missing chat, and nothing is posted or deleted. The roles x states of
  // a shared chat: tests/security/shared-project-chats.test.ts, people-shared-chats.test.ts
  listChatThread: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/thread`), scope: 'own-alice-chat', allowNotFound: true },
  sendChatThreadReply: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/thread`, { text: 'hi from intruder', clientId: cm() }), scope: 'own-alice-chat',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who} replied under an answer of a private chat`) } },
  deleteChatThreadReply: { build: (c, w) => c.del(`/api/chats/${w.ids.chatA}/thread-replies/${w.ids.assistantMsg}`), scope: 'own-alice-chat',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who} deleted a reply that is not there`) } },
  markChatThreadRead: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/thread/read`, { upTo: w.ids.userMsg }), scope: 'own-alice-chat',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who} marked a question as a read reply`) } },
  // Undo under an answer (chat/step-undone.ts): only the asker records steps of her own answer as undone; everyone else
  // the 404 of a missing chat, and nothing is marked
  markStepsUndone: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/undone`, { stepIds: ['no-such-step'] }), scope: 'own-alice-chat',
    check: (r, _w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} marked steps of alice's answer as undone`) } },
  // "Suggest to team" under an answer (chat/team-skill-offer.ts): only the asker records it on her own answer's step
  setStepTeamOffer: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/team-offer`, { stepId: 'no-such-step', outcome: 'dismissed' }), scope: 'own-alice-chat',
    check: (r, _w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} recorded a team offer on alice's answer`) } },
  // "대화방에 보내기": alice's answer to the DM she shares with erin. Only alice; her chat used her own project folder, so
  // she is asked first ("confirm": how many, never who) and nothing is sent without confirm: true
  shareAnswerToRoom: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/share-to-room`, { roomId: w.ids.dmRoom, clientMessageId: cm() }), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (who !== 'memberIn' && r.status < 400) throw new Error(`${who} shared alice's answer`)
      if (r.status < 300 && r.json?.status === 'confirm' && /erin|Erin/.test(r.text)) throw new Error(`the confirm answer names a member: ${r.text}`)
    } },
  // "프로젝트 멤버와 공유" (chat/share-chat.ts): only alice reaches her private chat (everyone else the 404 of a missing
  // chat); it is in no project that shares chats, so even she is refused (409) and nothing is shared. A confirm, if one
  // came, names nobody
  shareChat: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/share`, {}), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (who !== 'memberIn' && r.status < 400) throw new Error(`${who} shared alice's chat`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
      if (r.status < 300 && r.json?.status === 'shared') throw new Error('alice\'s chat was shared without a project that shares chats')
      if (r.status < 300 && r.json?.status === 'confirm' && /bob|carol|dana|erin|Bob|Carol|Dana|Erin/.test(r.text)) throw new Error(`the confirm answer names a person: ${r.text}`)
    } },
  // "Fork" (chat/fork.ts): alice's private chat. Only she reaches it and may fork it (everyone else, admins and the owner
  // too, the 404 of a missing chat, and no chat is made). The roles x states: tests/unit/b-chat-fork.test.ts (a shared
  // chat), tests/unit/b-chat-fork-tree.test.ts (my own chat, a fork of a fork)
  forkChat: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/fork`, {}), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300 && who !== 'memberIn') throw new Error(`${who} forked alice's private chat`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  // Share for a chat outside projects (chat/people-share.ts): alice's private chat. Only she reaches it (everyone else,
  // admins and the owner too, the 404 of a missing chat); her own empty list is refused (her chat is in her personal project:
  // project_personal) and nothing is shared; a hide on her own chat is refused (chat_hide_creator)
  getChatAudience: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/audience`), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
      if (who === 'memberIn' && r.json?.kind !== 'private') throw new Error('alice\'s private chat did not read as private')
    } },
  putChatAudience: { build: (c, w) => c.put(`/api/chats/${w.ids.chatA}/audience`, { subjects: [] }), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who}: an empty list was saved for alice's private chat`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
      // (her chat is in her personal project: refused for that before the empty list is looked at)
      if (who === 'memberIn' && !['needs_people', 'project_personal'].includes(r.json?.error?.params?.reason)) throw new Error(`alice was refused for another reason: ${r.text}`)
    } },
  // the Share dialog's check while picking (QA TC-3092): never a probe for anyone but the chat's creator
  previewChatAudience: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/audience/preview`, { subjects: [{ subjectType: 'user', subjectId: 'bob' }] }), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} previewed alice's chat`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
      // (her chat is in her personal project: refused for that, as a save)
      if (who === 'memberIn' && r.json?.error?.params?.reason !== 'project_personal') throw new Error(`alice was refused for another reason: ${r.text}`)
    } },
  hideChat: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/hide`), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} hid alice's own chat`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  unhideChat: { build: (c, w) => c.del(`/api/chats/${w.ids.chatA}/hide`), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} unhid alice's own chat`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  // "Leave this chat": only someone a chat was shared with by name; alice's own chat is left by nobody (her: 400, anyone
  // else: the 404 of a missing chat)
  leaveChat: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/leave`), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} left alice's own chat`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  // people messages of a shared chat (chat/people-messages.ts): alice's chat is private, so she reads an empty list and
  // her send is refused as not shared (409); everyone else gets the 404 of a missing chat, and nothing is posted,
  // edited or deleted. The roles x states of a shared chat: tests/security/shared-chat-people-messages.test.ts
  listPeopleMessages: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/people-messages`), scope: 'own-alice-chat' },
  // where I read an answer's comments to (docs/decisions/20261211-comments-under-answers.md): the chat's 'view' gate
  readComments: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/comments/read`, { answerId: null }), scope: 'own-alice-chat' },
  sendPeopleMessage: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/people-messages`, { content: 'hi from intruder', clientId: cm() }), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} wrote a people message in alice's own chat`)
      if (who === 'memberIn' && r.json?.error?.params?.reason !== 'people_messages_shared_only') throw new Error(`alice was refused for another reason: ${r.text}`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  editPeopleMessage: { build: (c, w) => c.patch(`/api/chats/${w.ids.chatA}/people-messages/${w.ids.userMsg}`, { content: 'changed by intruder' }), scope: 'own-alice-chat',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who} edited a people message that is not there`) } },
  deletePeopleMessage: { build: (c, w) => c.del(`/api/chats/${w.ids.chatA}/people-messages/${w.ids.userMsg}`), scope: 'own-alice-chat',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who} deleted a people message that is not there`) } },
  chatMentionPeople: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/mention-people`), scope: 'own-alice-chat' },
  chatWatchers: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/viewers`), scope: 'own-alice-chat' },
  setChatNotifyLevel: { build: (c, w) => c.put(`/api/chats/${w.ids.chatA}/notify-level`, { level: 'off' }), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} set a level on alice's own chat`)
      if (who === 'memberIn' && r.json?.error?.params?.reason !== 'chat_mute_people_only') throw new Error(`alice was refused for another reason: ${r.text}`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  // "Mute this chat" (chat/message-notices.ts): only a chat shared with people that I see; alice's own chat is not one
  // (400 for her), everyone else gets "not found"
  muteChat: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/mute`), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} muted alice's own chat`)
      if (who === 'memberIn' && r.json?.error?.params?.reason !== 'chat_mute_people_only') throw new Error(`alice was refused for another reason: ${r.text}`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  unmuteChat: { build: (c, w) => c.del(`/api/chats/${w.ids.chatA}/mute`), scope: 'own-alice-chat',
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} unmuted alice's own chat`)
      if (who === 'memberIn' && r.json?.error?.params?.reason !== 'chat_mute_people_only') throw new Error(`alice was refused for another reason: ${r.text}`)
      if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found" about alice's chat: ${r.status}`)
    } },
  // the delete-account dialog's count: the owner and admins only, a number and nothing else
  userSharedChats: { build: (c) => c.get('/api/admin/users/alice/shared-chats'), scope: 'byLevel',
    check: (r) => { if (r.status < 300 && (typeof r.json?.sharedChats !== 'number' || Object.keys(r.json).length !== 1)) throw new Error(`more than a count: ${r.text}`) } },
  regenerate: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages/${w.ids.assistantMsg}/regenerate`, { clientMessageId: cm() }), scope: 'own-alice-chat' },
  editMessage: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/messages/${w.ids.userMsg}/edit`, { clientMessageId: cm(), content: 'x' }), scope: 'own-alice-chat' },
  selectBranch: { build: (c, w) => c.post(`/api/chats/${w.ids.chatA}/branch`, { messageId: w.ids.userMsg }), scope: 'own-alice-chat' },
  listTurnRequests: { build: (c, w) => c.get(`/api/chats/${w.ids.chatB}/requests`), scope: 'own-alice-chat' },
  answerTurn: { build: (c, w) => c.post(`/api/turns/${w.ids.turnB}/answer`, { kind: 'ask_user', requestId: w.ids.requestB, answer: 'from intruder' }), scope: 'own-alice-chat',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} answered alice's card`) } },
  // the whole text of a folded card detail (chat/card-fold.ts): alice's own open card only. Hers has no folded text,
  // so she meets a 404 (the text itself: tests/unit/limits-api-images-cards.test.ts); nobody else may get a 2xx
  turnRequestDetail: { build: (c, w) => c.get(`/api/turns/${w.ids.turnB}/requests/${w.ids.requestB}/details/0`), scope: 'own-alice-chat', allowNotFound: true,
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} read alice's card text`) } },
  // an open connect_service card of alice's turn (buildWorld's connectCard option, which the matrix sets): only alice
  // may finish it. A skip is enough to show who reaches it: anyone else who got through would close it (2xx). Alice's
  // own skip runs in phase 2 and closes it (or meets a card whose time ran out: 409).
  connectTurn: { build: (c, w) => c.post(`/api/turns/${w.ids.turnConnect}/connect`, { action: 'skip', requestId: w.ids.requestConnect }), scope: 'own-alice-chat',
    check: (r, w, who) => {
      if (!w.ids.turnConnect) throw new Error('the world has no connect_service card (buildWorld connectCard)')
      if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} finished alice's connect card`)
      if (who === 'memberIn' && r.status !== 409 && !(r.status === 200 && r.json?.state === 'skipped')) throw new Error(`alice could not finish her own connect card: ${r.status}`)
    } },
  listProjects: { build: (c) => c.get('/api/projects'), scope: 'self',
    check: (r, w, who) => { if (who !== 'memberIn' && r.text.includes(C.aliceProjInstr)) throw new Error(`${who} sees alice's private-folder project`) } },
  // the one card on Admin › Home about team projects from before 0.5.0 (members-only projects): each person's own card,
  // empty for everyone who was not the owner or an admin at the update; joining adds the caller only to the projects on
  // their own card (none for a member), dismissing hides it for the caller
  getProjectsUpdateNotice: { build: (c) => c.get('/api/projects/update-notice'), scope: 'self',
    check: (r, w, who) => { if (who !== 'owner' && who !== 'admin' && r.status < 300 && r.json?.items?.length) throw new Error(`${who} got a projects update card`) } },
  joinProjectsUpdateNotice: { build: (c) => c.post('/api/projects/update-notice/join'), scope: 'self',
    check: (r, w, who) => { if (who !== 'owner' && who !== 'admin' && r.status < 300 && r.json?.joined) throw new Error(`${who} joined projects from a card they never had`) } },
  dismissProjectsUpdateNotice: { build: (c) => c.post('/api/projects/update-notice/dismiss'), scope: 'self' },
  // a team project: any member makes one (a new projects/<name>; the team setting may keep it to admins), never on an
  // existing folder such as shared/ (400 project_location for everyone)
  createProject: { build: (c) => c.post('/api/projects', { name: 'p', participants: [], instructions: '' }), scope: 'self',
    check: async (r, w, who) => {
      const there = await w.as[who].post('/api/projects', { name: 'p', folderPath: 'shared', instructions: '' })
      if (who !== 'anon' && who !== 'pwchange' && there.status !== 400) throw new Error(`${who}: a project on shared/ was not refused (${there.status})`)
    } },
  // who sees alice's team project: alice (its creator), the owner and admins see and change it; erin is a participant
  // but did not make it (403), bob does not see it (404)
  previewProjectAccess: { build: (c, w) => c.post('/api/projects/access-preview', { projectId: w.ids.projTeam, participants: [] }), scope: 'alice-project' },
  // the widening list (chat/widening.ts, docs/DECISIONS.md "People who see a shared chat later: nothing new is hidden"):
  // whoever may change the members of alice's team project (alice, the owner, admins); erin sees it but may not change
  // them (403 widening_not_allowed), bob does not see it (404). The owner and admins manage it without reading it: no
  // answer of it is listed to them. That no item names a place the caller can't open and none comes from an answer
  // hidden from them: tests/unit/b-widening-answers.test.ts
  wideningAnswers: { build: (c, w) => c.post('/api/sharing/widening-answers', { target: { kind: 'project', projectId: w.ids.projTeam }, add: [{ subjectType: 'user', subjectId: 'erin' }, { subjectType: 'user', subjectId: 'bob' }] }), scope: 'alice-project',
    check: (r, _w, who) => {
      if (who === 'other' && (r.status !== 403 || r.json?.error?.params?.reason !== 'widening_not_allowed')) throw new Error(`erin, who may not change the members, got ${r.status}`)
      if (who === 'memberOut' && r.status !== 404) throw new Error(`bob, outside the project, got ${r.status} (not 404)`)
      if (r.status >= 300) return
      if (!Array.isArray(r.json?.items) || typeof r.json?.total !== 'number') throw new Error(`${who}: not a widening list`)
      if ((who === 'owner' || who === 'admin') && (r.json.items.length || r.json.total)) throw new Error(`${who}: answers of a project they manage without reading it were listed`)
    } },
  // a team project alice put in the trash (its folder with it) comes back by the owner or an admin, who manage it
  // without reading it (docs/DECISIONS.md "Project contents only for members"), or by alice, its creator and a member
  // of it (QA TC-1062, "A team project in the trash: its members keep its card"); nobody else
  restoreProject: { build: async (c, w) => {
    const made = await w.as.memberIn.post('/api/projects', { name: `Back ${Math.random().toString(36).slice(2, 8)}`, participants: [], instructions: 'SEC-RESTORE-INSTR' })
    await w.as.memberIn.del(`/api/projects/${made.json.id}`)
    return c.post(`/api/projects/${made.json.id}/restore`)
  }, scope: 'alice-project',
    check: async (r, w, who) => {
      if (who === 'owner' || who === 'admin') {
        if (r.json?.member !== false || r.json?.instructions !== '') throw new Error(`${who}: a restored project answered with its contents`)
      } else if (who === 'memberIn' && (r.json?.inTrash !== false || r.json?.instructions !== 'SEC-RESTORE-INSTR')) throw new Error('alice did not get her restored project back')
    } },
  getProjectAccess: { build: (c, w) => c.get(`/api/projects/${w.ids.projTeam}/access`), scope: 'alice-project' },
  // who is in it, by face (docs/DECISIONS.md "Who is in a project, by face"): its members (erin too, who did not make
  // it), and whoever manages it; bob, outside it, 404. Only those who manage it get the groups
  getProjectPeople: { build: (c, w) => c.get(`/api/projects/${w.ids.projTeam}/people`), scope: 'alice-project-people',
    check: (r, _w, who) => {
      if (r.status >= 300) return
      const ids = (r.json?.people ?? []).map((x: { id: string }) => x.id).sort().join(',')
      if (ids !== 'alice,erin') throw new Error(`${who}: the people of alice's team project were ${ids}`)
      if (who === 'other' && r.json?.groups !== undefined) throw new Error('erin, a member who does not manage it, got its groups')
    } },
  putProjectParticipants: { build: (c, w) => c.put(`/api/projects/${w.ids.projTeam}/participants`, { participants: [{ subjectType: 'user', subjectId: 'bob' }], expectedHash: 'not-the-hash' }), scope: 'alice-project',
    check: (r, w, who) => {
      if (r.status < 300) throw new Error(`${who}: participants changed with a stale rules hash`)
      const bob = w.inst.ctx.db.query("SELECT 1 FROM folder_rules r JOIN folders f ON f.id = r.folder_id WHERE f.path = 'projects/Team plan' AND r.subject_id = 'bob'").get()
      if (bob) throw new Error(`${who}: bob was added to alice's team project`)
    } },
  // leaving a team project (docs/DECISIONS.md "Leaving a project"): only someone in it. A fresh project of alice's with
  // frank in it (so she is not the last one); erin and bob are not in it, the owner and admins manage it without being
  // members: 404 as for no project, and nobody else's rule changes
  leaveProject: { build: async (c, w) => {
    const made = await w.as.memberIn.post('/api/projects', { name: `Leave ${Math.random().toString(36).slice(2, 8)}`, participants: [{ subjectType: 'user', subjectId: 'frank' }], instructions: '' })
    return c.post(`/api/projects/${made.json.id}/leave`)
  }, scope: 'own-alice',
    check: (r, w, who) => {
      if (who === 'memberIn' || r.status >= 300) return
      throw new Error(`${who} left a project they are not in`)
    } },
  getProject: { build: (c, w) => c.get(`/api/projects/${w.ids.projAlice}`), scope: 'users-alice' },
  updateProject: { build: (c, w) => c.patch(`/api/projects/${w.ids.projAlice}`, { instructions: 'pwned' }), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} edited alice's project`) } },
  deleteProject: { build: (c, w) => c.del(`/api/projects/${w.ids.projAlice}`), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} deleted alice's project`) } },
  // sharing by copy (sec/r1-sharing-works): reading the source is alice's alone; dryRun so the allowed pass copies nothing
  shareProject: { build: (c, w) => c.post(`/api/projects/${w.ids.projAlice}/share`, { participants: [], dryRun: true }), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} shared alice's private project`) } },

  // ---- memories (own only) ----
  // scheduled tasks: own only (a schedule id of nobody: 404 for everyone, never another person's)
  listSchedules: { build: (c) => c.get('/api/schedules'), scope: 'self' },
  updateSchedule: { build: (c) => c.patch('/api/schedules/00000000-0000-7000-8000-000000000000', { enabled: false }), scope: 'self' },
  deleteSchedule: { build: (c) => c.del('/api/schedules/00000000-0000-7000-8000-000000000000'), scope: 'self' },
  // run now and edit: own tasks only (each person's own are covered in tests/unit/schedule-edit.test.ts, incl. 404 to others)
  runScheduleNow: { build: (c) => c.post('/api/schedules/00000000-0000-7000-8000-000000000000/run', {}), scope: 'self' },
  scheduleEditCard: { build: (c) => c.post('/api/schedules/00000000-0000-7000-8000-000000000000/edit', { kind: 'task', title: 'x', prompt: 'x x x', repeat: 'daily', time: '09:00', projectId: null }), scope: 'self' },
  editSchedule: { build: (c) => c.put('/api/schedules/00000000-0000-7000-8000-000000000000', { kind: 'template', time: '09:00', sourcePath: 'shared', outputPath: 'users/x' }), scope: 'self' },
  // a task's run history: alice's task is hers alone; anyone else signed in (another member, an admin, the team owner)
  // gets 404, never a 403 that would say the task is there (tests/unit/schedule-runs.test.ts)
  listScheduleRuns: { build: (c, w) => c.get(`/api/schedules/${w.ids.scheduleAlice}/runs`), scope: 'own-alice',
    check: (r, _w, who) => { if (who !== 'memberIn' && who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who}: alice's run history answered ${r.status}, not 404`) } },
  // nobody's task (each person's own waiting task is covered in tests/unit/schedule-review.test.ts, incl. 404 to others)
  getScheduleReview: { build: (c) => c.get('/api/schedules/00000000-0000-7000-8000-000000000000/review'), scope: 'nobody' },
  confirmScheduleReview: { build: (c) => c.post('/api/schedules/00000000-0000-7000-8000-000000000000/review', { requestId: 'schedule-review-x', answer: 'resume' }), scope: 'self' },
  listSchedulesAwaitingReview: { build: (c) => c.get('/api/admin/schedule-reviews'), scope: 'byLevel' },
  listMemories: { build: (c) => c.get('/api/memories'), scope: 'self',
    check: (r, w, who) => { if (who !== 'memberIn' && r.text.includes(C.aliceMemory)) throw new Error(`${who} sees alice's memory`) } },
  // adding is each person's own (a new memory of the caller); correcting someone else's is never allowed
  createMemory: { build: (c) => c.post('/api/memories', { text: 'matrix memory' }), scope: 'self' },
  updateMemory: { build: (c, w) => c.patch(`/api/memories/${w.ids.memory}`, { text: 'pwned memory' }), scope: 'own-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} changed alice's memory`) } },
  deleteMemory: { build: (c, w) => c.del(`/api/memories/${w.ids.memory}`), scope: 'own-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} deleted alice's memory`) } },
  clearMemories: { build: (c) => c.del('/api/memories'), scope: 'self' },
  // team skills (skills/**/*.md readable by the caller): the canary check covers every name in the list
  // skills/finance (everyone none + finance read) and alice's personal skill: the canary table denies them to everyone
  // else; this check also makes sure the people who may see them do
  listSkills: { build: (c) => c.get('/api/skills'), scope: 'self',
    check: (r, w, who) => {
      if (r.status !== 200) return
      if (['memberOut', 'owner', 'admin'].includes(who) && !r.text.includes(C.finSkill)) throw new Error(`${who} does not see the finance skill`)
      if (who === 'memberIn' && !r.text.includes(C.aliceSkill)) throw new Error('alice does not see her personal skill')
    } },
  listSkillIssues: { build: (c) => c.get('/api/skills/issues'), scope: 'self' },
  // moving a skill between levels (docs/DECISIONS.md "Project skills"): alice's personal skill is hers alone. The options
  // carry its whole text, so nobody else gets them (not the owner or an admin either: they do not read users/alice/);
  // the move carries a token nobody has, so alice passes the permission check and is refused after it (nothing moves)
  skillMoveOptions: { build: (c) => c.get('/api/skills/move?path=users/alice/skills/mine.md'), scope: 'users-alice',
    check: (r, _w, who) => { if (who === 'memberIn' && r.status === 200 && !r.text.includes(C.aliceSkill)) throw new Error('alice does not get her own skill\'s text') } },
  moveSkill: { build: (c) => c.post('/api/skills/move', { path: 'users/alice/skills/mine.md', to: { level: 'team' }, token: 'matrix-token' }), scope: 'users-alice',
    check: (r, _w, who) => { if (r.status < 300) throw new Error(`${who} moved alice's personal skill with a made-up token`) } },
  // Home's "팀에 준비된 것" (docs/DECISIONS.md "W6.3"): the caller's own skills and a document count of the team folder as
  // the caller; the canary check covers the finance skill and alice's personal skill (never in anyone else's answer)
  skillExamples: { build: (c) => c.get('/api/skills/examples'), scope: 'self',
    check: (r, w, who) => { if (r.status === 200 && r.text.includes(C.aliceSkill)) throw new Error(`${who} sees alice's personal skill as prepared by the team`) } },
  // team skills: suggestions are seen by their suggester and the managers of the target folder only (skills/suggestions.ts)
  skillsOverview: { build: (c) => c.get('/api/skills/overview'), scope: 'self' },
  listSkillSuggestions: { build: (c) => c.get('/api/skills/suggestions?scope=review'), scope: 'self',
    check: (r, w, who) => { if (!['memberIn', 'owner', 'admin'].includes(who) && r.text.includes(C.aliceSuggestion)) throw new Error(`${who} sees alice's skill suggestion`) } },
  getSkillSuggestion: { build: (c, w) => c.get(`/api/skills/suggestions/${w.ids.suggestion}`), scope: 'suggestion-alice' },
  // from alice's own file: nobody else may turn it into a suggestion (it would copy her file to the managers)
  createSkillSuggestion: { build: (c) => c.post('/api/skills/suggestions', { source: { kind: 'file', path: 'users/alice/todo.md' }, targetFolder: 'skills', name: 'from alice file', content: 'x' }), scope: 'users-alice' },
  // members contribute their own skill folders (docs/DECISIONS.md "MC"); owners and admins bring theirs with 내 스킬 가져오기
  contributeSkills: { build: (c) => c.post('/api/skills/suggestions/batch', { skills: [{ name: 'matrix-skill', files: [{ path: 'SKILL.md', text: '---\nname: matrix-skill\ndescription: matrix\n---\n# Steps\n1. Read.\n' }] }] }), scope: 'members' },
  approveSkillSuggestion: { build: (c, w) => c.post(`/api/skills/suggestions/${w.ids.suggestion}/approve`, { targetFolder: 'skills', name: 'approved by matrix', description: '', content: 'steps' }), scope: 'skills-manager',
    check: (r, w, who) => { if (!['owner', 'admin'].includes(who) && r.status < 300) throw new Error(`${who} registered a skill suggestion`) } },
  rejectSkillSuggestion: { build: (c, w) => c.post(`/api/skills/suggestions/${w.ids.suggestion}/reject`, { note: 'no' }), scope: 'skills-manager',
    check: (r, w, who) => { if (!['owner', 'admin'].includes(who) && r.status < 300) throw new Error(`${who} turned down a skill suggestion`) } },
  // edits and versions of a skill (docs/decisions/20261130-team-skill-edit-suggestions.md): skills/finance/close.md is
  // read by finance (bob), the owner and admins; only the managers of skills/ (owner, admin) change it
  skillVersions: { build: (c) => c.get('/api/skills/versions?path=skills/finance/close.md'), scope: 'finance',
    check: (r, _w, who) => { if (!['memberOut', 'owner', 'admin'].includes(who) && r.text.includes(C.finSkill)) throw new Error(`${who} reads the finance skill's versions`) } },
  skillVersionDiff: { build: (c) => c.get('/api/skills/versions/diff?path=skills/finance/close.md&number=1'), scope: 'finance' },
  skillEditDraft: { build: (c) => c.get('/api/skills/edit?path=skills/finance/close.md'), scope: 'finance',
    check: (r, _w, who) => { if (!['memberOut', 'owner', 'admin'].includes(who) && r.text.includes(C.finSkill)) throw new Error(`${who} reads the finance skill to edit`) } },
  suggestSkillEdit: { build: (c) => c.post('/api/skills/edit/suggest', { path: 'skills/finance/close.md', baseVersion: null, files: [{ path: 'close.md', text: `---\nname: Month close\ndescription: ${C.finSkill}\n---\nclose the books, then check\n` }], note: 'matrix' }), scope: 'finance' },
  saveSkillEdit: { build: (c) => c.post('/api/skills/edit/save', { path: 'skills/finance/close.md', baseVersion: null, files: [{ path: 'close.md', text: `---\nname: Month close\ndescription: ${C.finSkill}\n---\nclose the books (matrix ${crypto.randomUUID()})\n` }], note: '' }), scope: 'skills-manager' },
  setSkillVersionNote: { build: (c) => c.put('/api/skills/versions/note', { path: 'skills/finance/close.md', number: 1, note: 'matrix line' }), scope: 'skills-manager' },
  restoreSkillVersion: { build: (c) => c.post('/api/skills/versions/restore', { path: 'skills/finance/close.md', number: 1 }), scope: 'skills-manager' },
  // a waiting new-skill suggestion turned into an edit: its reviewers only (the world's one suggestion is approved by
  // another case, so no positive pass here)
  suggestionAsEdit: { skipPositive: true, build: (c, w) => c.post(`/api/skills/suggestions/${w.ids.suggestion}/as-edit`, { path: 'skills/finance/close.md' }), scope: 'skills-manager',
    check: (r, _w, who) => { if (!['owner', 'admin'].includes(who) && r.status < 300) throw new Error(`${who} turned a suggestion into an edit`) } },
  // the team API engine (feat/api-engine): the owner and admins, with their own password again; the key is never returned
  getApiEngine: { build: (c) => c.get('/api/admin/engines/api-config'), scope: 'byLevel' },
  putApiEngine: { skipPositive: true, build: (c) => c.put('/api/admin/engines/api-config', { password: 'wrong-pass', baseUrl: 'https://api.example.com/v1', model: 'matrix-model', label: 'matrix' }), scope: 'byLevel',
    check: reauthCheck('changing the team API engine') },
  listSkillChanges: { build: (c) => c.get('/api/admin/skill-changes'), scope: 'byLevel' },
  listSkillManagers: { build: (c) => c.get('/api/admin/skill-managers'), scope: 'byLevel' },
  // turning it OFF for someone who does not have it: allowed for admins, changes nothing (keeps the world pristine)
  setSkillManager: { build: (c) => c.put('/api/admin/skill-managers', { subjectType: 'user', subjectId: 'alice', path: 'skills', enabled: false }), scope: 'byLevel',
    check: (r, w, who) => { if (!['owner', 'admin'].includes(who) && r.status < 300) throw new Error(`${who} changed who manages team skills`) } },

  // ---- files (path-scoped) ----
  tree: { build: (c) => c.get('/api/files/tree?path=users%2Falice'), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.text.includes(C.aliceFileName)) throw new Error(`${who} sees a file name in users/alice`) } },
  content: { build: (c) => c.get('/api/files/content?path=users%2Falice%2Ftodo.md'), scope: 'users-alice' },
  // who can see a folder: another person's folder answers 404 to everyone else, the owner and admins too, and never a count
  folderAudience: { build: (c) => c.get('/api/files/audience?path=users%2Falice'), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && /"people"/.test(r.text)) throw new Error(`${who} got a count for users/alice`) } },
  // where a file went (files/moved.ts): every signed-in person may ask, and someone who cannot open the old folder
  // (users/alice here) is told nothing about it, exactly as for a path that never was
  moved: { build: (c) => c.get('/api/files/moved?path=users%2Falice%2Ftodo.md'), scope: 'self',
    check: (r, _w, who) => { if (r.status < 300 && r.json?.status !== 'no') throw new Error(`${who} learned where a file of users/alice went`) } },
  // which names an upload would take: only someone who may write the folder, so nobody else learns names in users/alice
  namesTaken: { build: (c) => c.post('/api/files/names-taken', { folder: 'users/alice', names: ['todo.md'] }), scope: 'users-alice',
    check: (r, _w, who) => { if (who !== 'memberIn' && r.text.includes('todo.md')) throw new Error(`${who} learned a name in users/alice`) } },
  saveContent: { build: (c) => c.put('/api/files/content', { path: 'users/alice/todo.md', content: 'overwritten', baseSha256: null }), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} wrote into users/alice`) } },
  download: { build: (c) => c.get('/api/files/download?path=users%2Falice%2Ftodo.md'), scope: 'users-alice' },
  hwpPreview: { build: c => c.get('/api/files/hwp-preview?path=users%2Falice%2Ftodo.md&page=1'), scope: 'users-alice',
    check: (r, _w, who) => {
      const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : who === 'memberIn' ? 503 : 404
      if (r.status !== status) throw new Error(who + ' hwpPreview status: ' + r.status)
      if (who === 'memberIn' && r.json?.error?.params?.reason !== 'unsupported') throw new Error('expected unsupported')
    } },
  preview: { build: (c) => c.get('/api/files/preview?path=users%2Falice%2Ftodo.md'), scope: 'users-alice',
    check: (r, _w, who) => {
      const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : who === 'memberIn' ? 503 : 404
      const code = who === 'anon' ? 'unauthorized' : who === 'pwchange' ? 'password_change_required' : who === 'memberIn' ? 'unavailable' : 'not_found'
      if (r.status !== status || r.json?.error?.code !== code) throw new Error(`${who} preview response must be ${status} ${code}`)
      if (who === 'memberIn' && r.json?.error?.params?.reason !== 'no_preview') throw new Error('text-file preview must report no_preview')
    } },
  // the Files grid's thumbnail (routes/files.ts thumb), here of alice's artifact (artifacts/thumb.ts: the first page of
  // its newest version): nobody but alice gets anything of users/alice; alice gets a PNG where typst is installed, else
  // 503 no_preview. Her text file's case (no thumbnail for a text file) is in tests/unit/c-files-thumb.test.ts.
  thumb: { build: (c, w) => thumbOfAliceDoc(c, w), scope: 'users-alice',
    check: (r, _w, who) => {
      if (who === 'memberIn') {
        if (renderAvailable()) { if (r.status !== 200 || r.headers.get('content-type') !== 'image/png') throw new Error(`alice's artifact thumbnail: ${r.status}`) }
        else if (r.status !== 503 || r.json?.error?.params?.reason !== 'no_preview') throw new Error(`alice's artifact thumbnail without typst: ${r.status}`)
        return
      }
      const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : 404
      if (r.status !== status) throw new Error(`${who} thumb status: ${r.status}`)
      if (r.text.includes(C.aliceArtifact)) throw new Error(`${who} learned of alice's artifact through its thumbnail`)
    } },
  // "PDF로 저장" (team-files/html-pdf-save.ts): nobody but alice learns or prints anything of users/alice; alice's text
  // file is no HTML page (400), so nothing is printed or saved
  saveHtmlPdf: { build: (c) => c.post('/api/files/html-pdf', { path: 'users/alice/todo.md' }), scope: 'users-alice',
    check: (r, _w, who) => {
      const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : who === 'memberIn' ? 400 : 404
      if (r.status !== status) throw new Error(`${who} saveHtmlPdf status: ${r.status}`)
    } },
  downloadHtmlPdf: { build: (c) => c.get('/api/files/html-pdf?path=users%2Falice%2Ftodo.md'), scope: 'users-alice',
    check: (r, _w, who) => {
      const status = who === 'anon' ? 401 : who === 'pwchange' ? 403 : who === 'memberIn' ? 400 : 404
      if (r.status !== status) throw new Error(`${who} downloadHtmlPdf status: ${r.status}`)
    } },
  upload: { build: (c) => c.req('POST', '/api/files/upload', undefined, { form: uform('users/alice', 'x.bin') }), scope: 'users-alice' },
  mkdir: { build: (c) => c.post('/api/files/mkdir', { path: 'users/alice/intruder-dir' }), scope: 'users-alice' },
  move: { build: (c) => c.post('/api/files/move', { from: 'users/alice/todo.md', to: 'users/alice/moved.md' }), scope: 'users-alice' },
  remove: { build: (c) => c.del('/api/files?path=users%2Falice%2Ftodo.md'), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} trashed a file in users/alice`) } },
  history: { build: (c) => c.get('/api/files/history?path=users%2Falice%2Ftodo.md'), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.text.includes(C.aliceFileOld)) throw new Error(`${who} sees alice's old version`) } },
  versionDownload: { build: (c, w) => w.ids.aliceVersion ? c.get(`/api/files/history/${w.ids.aliceVersion}/download`) : Promise.resolve({ status: 404, text: '', json: null, headers: new Headers() }), scope: 'users-alice' },
  copy: { build: (c) => c.post('/api/files/copy', { from: 'users/alice/todo.md', to: 'shared/copied-todo.md', dryRun: true }), scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} copied a file out of users/alice`) } },
  restoreVersion: { build: (c, w) => c.post('/api/files/restore', { path: 'users/alice/todo.md', versionId: w.ids.aliceVersion ?? '00000000-0000-7000-8000-000000000000' }), scope: 'users-alice' },
  trash: { build: (c) => c.get('/api/files/trash'), scope: 'self',
    check: (r, w, who) => { if (who !== 'memberIn' && r.text.includes(C.aliceTrashName)) throw new Error(`${who} sees alice's trashed file name`)
      if (!(who === 'memberOut' || who === 'owner' || who === 'admin') && r.text.includes(C.finTrashName)) throw new Error(`${who} sees finance trashed file name`) } },
  restoreTrash: { build: (c, w) => c.post(`/api/files/trash/${w.ids.trashAlice}/restore`), scope: 'users-alice' },
  purgeTrash: { build: (c, w) => c.del(`/api/files/trash/${w.ids.trashAlice}`), scope: 'users-alice',
    // purgeTrash takes members for their own personal items (QA audit 12-02 #62); a trashed users/alice item is out of reach for owner/admin too
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} purged alice's trashed file`) } },

  // ---- attachments / uploads (own chat only) ----
  uploadAttachment: { build: (c, w) => c.req('POST', '/api/uploads', undefined, { form: aform(w.ids.chatA, 'x.png') }), scope: 'own-alice-chat',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} attached into alice's chat`) } },
  attachmentThumbnail: { build: (c, w) => c.get(`/api/uploads/${w.ids.attachment}/thumbnail`), scope: 'own-alice' },
  // a file kept with a chat shared with people (chat/chat-files.ts) goes only through its chat: alice's private chat holds
  // none, and her computer upload there is no chat file (an upload's id never opens through this route; 404 for her
  // too). Everyone else gets the 404 of a missing chat first, admins and the owner included
  chatFile: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/files/${w.ids.attachment}`), scope: 'own-alice-chat', allowNotFound: true,
    check: (r, _w, who) => {
      if (r.status < 300) throw new Error(`${who} opened an upload's id as a chat file`)
      if (who !== 'anon' && who !== 'pwchange' && r.status !== 404) throw new Error(`${who} learned more than "not found": ${r.status}`)
    } },
  // a chat file's versions, a save and a restore (chat/chat-file-edit.ts over ChatFiles): the same rule as the read
  // above; an upload's id is never a chat file, and everyone else gets the 404 of a missing chat first
  // a real chat-file chain (alice's chat shared with frank: two versions): alice reads, saves and restores; everyone
  // else gets the 404 of a missing chat, the owner and admins included (S2 review I2)
  chatFileVersions: { build: (c, w) => c.get(`/api/chats/${w.ids.peopleChat}/files/${w.ids.chatFile}/versions`), scope: 'own-alice-chat',
    check: (r, _w, who) => chatFileChain(r, who) },
  saveChatFile: { build: (c, w) => c.put(`/api/chats/${w.ids.peopleChat}/files/${w.ids.chatFile}/content`, { content: 'saved by the matrix\n' }), scope: 'own-alice-chat',
    check: (r, _w, who) => chatFileChain(r, who) },
  restoreChatFileVersion: { build: (c, w) => c.post(`/api/chats/${w.ids.peopleChat}/files/${w.ids.chatFile}/versions/1/restore`), scope: 'own-alice-chat',
    check: (r, _w, who) => chatFileChain(r, who) },
  // team files attached by reference (the composer's "Add from team files") and the picker's listings: each persona
  // makes an own chat and aims at a file NAME inside users/alice/ (only alice may read it; owner and admin included
  // are refused with the plain 404). find / recent list only readable files: the canary check covers every name.
  attachTeamFile: { build: async (c, w) => { const own = await c.post('/api/chats', { title: 'attach probe' }); return c.post('/api/attachments/team-file', { chatId: own.json?.id ?? w.ids.chatA, path: `users/alice/${C.aliceFileName}.md` }) }, scope: 'users-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} attached a file from users/alice`) } },
  // a chip taken out before sending (uploads/team-refs.ts discard): the reference's own person only; for anyone else
  // alice's reference is the plain 404, and her file stays where it is
  discardAttachment: { build: (c, w) => c.del(`/api/attachments/${w.ids.aliceRef}`), scope: 'own-alice',
    check: (r, w, who) => {
      if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} took alice's attachment out of her chat`)
      if (!fs.existsSync(path.join(w.inst.team, 'users', 'alice', `${C.aliceFileName}.md`))) throw new Error(`alice's file is gone after ${who}'s request`)
    } },
  findFiles: { build: (c) => c.get('/api/files/find?q=SEC&limit=100'), scope: 'self' },
  searchFileContents: { build: (c) => c.get('/api/files/search?q=SEC&limit=100'), scope: 'self' },
  recentFiles: { build: (c) => c.get('/api/files/recent?limit=50'), scope: 'self' },
  // the Move picker's suggestions for a file in users/alice/: only alice; nobody else learns a folder or that it exists
  moveSuggestions: { build: (c) => c.post('/api/files/move-suggestions', { paths: ['users/alice/todo.md'] }), scope: 'users-alice' },
  dismissMoveSuggestion: { build: (c) => c.post('/api/files/move-suggestions/dismiss', { paths: ['users/alice/todo.md'], folder: 'shared' }), scope: 'users-alice' },
  createUploadSession: { build: (c) => c.post('/api/upload-sessions', { target: { kind: 'path', path: 'users/alice/sess.bin', onExists: 'rename' }, size: 4, sha256: 'ab'.repeat(32) }), scope: 'users-alice' },
  uploadChunk: { build: (c, w) => c.req('PUT', `/api/upload-sessions/${w.ids.uploadAlice}/chunks/0`, undefined, { raw: '0123456789', headers: { 'content-type': 'application/octet-stream', [CSRF_HEADER]: '1' } }), scope: 'own-alice' },
  getUploadSession: { build: (c, w) => c.get(`/api/upload-sessions/${w.ids.uploadAlice}`), scope: 'own-alice' },
  completeUploadSession: { build: (c, w) => c.post(`/api/upload-sessions/${w.ids.uploadAlice}/complete`), scope: 'own-alice' },
  cancelUploadSession: { build: (c, w) => c.del(`/api/upload-sessions/${w.ids.uploadAlice}`), scope: 'own-alice',
    check: (r, w, who) => { if (who !== 'memberIn' && r.status < 300) throw new Error(`${who} cancelled alice's upload`) } },

  // ---- artifacts / jobs (own chat / own job) ----
  listChatArtifacts: { build: (c, w) => c.get(`/api/chats/${w.ids.chatA}/artifacts`), scope: 'own-alice-chat' },
  getArtifact: { build: (c, w) => c.get(`/api/artifacts/${w.ids.artifact}`), scope: 'own-alice' },
  // a person's restore of a page version (POST /api/artifacts/:id/restore): whoever may continue alice's chat, so only
  // alice; everyone else gets the 404 of a missing one, the owner and admins included
  restoreArtifact: { build: (c, w) => c.post(`/api/artifacts/${w.ids.artifact}/restore`), scope: 'own-alice' },
  // Drive에 저장 (POST /api/artifacts/:id/drive, artifacts PR 13): a version alice sees in her own, unshared chat becomes
  // her free-form Drive artifact; everyone else (the owner and admins too) gets the 404 of a missing one, a guest 403
  saveArtifactToDrive: { build: (c, w) => c.post(`/api/artifacts/${w.ids.artifact}/drive`, {}), scope: 'own-alice' },
  getJob: { build: (c, w) => c.get(`/api/jobs/${w.ids.jobAlice}`), scope: 'own-alice' },
  cancelJob: { build: (c, w) => c.post(`/api/jobs/${w.ids.jobAlice}/cancel`), scope: 'own-alice' },
  transcribe: { build: (c, w) => c.req('POST', '/api/transcribe', undefined, { form: tform(w.ids.chatA) }), scope: 'own-alice-chat' },
  // voice input while recording: the same chat check as a whole recording (alice's chat only); the world has voice input
  // off, so an allowed caller's piece is refused (409) too
  transcribePiece: { skipPositive: true, build: (c, w) => c.req('POST', '/api/transcribe/piece', undefined, { form: tform(w.ids.chatA) }), scope: 'own-alice-chat' },

  // ---- browser relay (own session/window) ----
  pollCalls: { build: (c) => c.get('/api/browser/calls?windowId=win-xxxxxxxx&waitMs=1'), scope: 'self' },
  // a file_upload ticket: nobody's here (any made-up ticket is the same 404 for every signed-in caller; another person's
  // real ticket too: tests/unit/b-browser-upload.test.ts)
  browserUpload: { build: (c) => c.get(`/api/browser/uploads/${'A'.repeat(43)}`), scope: 'nobody' },
  // a terminal_files out ticket: nobody's here (a made-up ticket is the same 404 for every signed-in caller; another
  // person's real ticket too: tests/unit/b-terminal-files.test.ts)
  terminalFileOut: { build: (c) => c.req('PUT', `/api/terminal/files/${'A'.repeat(43)}`, undefined, { headers: { 'content-type': 'application/octet-stream' }, raw: new Uint8Array([1, 2, 3]) }), scope: 'nobody' },
  // Auto mode's verdict check: nobody's here (a made-up call id is the same 404 for every signed-in caller; another
  // person's real verdict too: tests/unit/b-terminal-auto-mode.test.ts "gate 1")
  terminalVerdict: { build: (c) => c.get('/api/terminal/verdicts/no-such-call'), scope: 'nobody' },
  postResult: { build: (c) => c.post('/api/browser/results', { callId: 'nope', ok: false, error: 'x' }), scope: 'self',
    check: (r) => { /* unknown call -> 404; never another window's */ } },
  // a client frame over HTTPS (docs/decisions/20261223-large-frames-over-http.md): only for a window whose socket of this
  // very sign-in is open; here none is, so the same 404 for every signed-in caller (an open one: tests/unit/i-relay.test.ts)
  wsFrame: { build: (c) => c.post('/api/ws/frames', { type: 'ping', t: 1 }), scope: 'nobody' },
  // ---- local relay: apps on the person's computer (own session/window) ----
  pollLocalCalls: { build: (c) => c.get('/api/local-apps/calls?windowId=win-xxxxxxxx&waitMs=1'), scope: 'self' },
  postLocalResult: { build: (c) => c.post('/api/local-apps/results', { callId: 'nope', ok: false, error: 'x' }), scope: 'self',
    check: (r) => { /* unknown call -> 404; never another window's */ } },

  // ---- admin (by level) ----
  listUsers: { build: (c) => c.get('/api/admin/users'), scope: 'byLevel' },
  createUser: { build: (c) => c.post('/api/admin/users', { username: 'cu' + Math.random().toString(36).slice(2, 7), name: 'C U', role: 'member' }), scope: 'byLevel' },
  updateUser: { build: (c) => c.patch('/api/admin/users/bob', { name: 'Bob Renamed' }), scope: 'byLevel' },
  // an admin is refused here without the password in the body (the owner is not asked); an admin deleting a member with
  // the password is in permission-matrix.test.ts and tests/unit/sec-account-delete-by-role.test.ts
  deleteUser: { skipPositive: true, build: (c) => c.del('/api/admin/users/erin'), scope: 'byLevel' },
  resetPassword: { build: (c) => c.post('/api/admin/users/bob/reset-password'), scope: 'byLevel' },
  createResetLink: { build: (c) => c.post('/api/admin/users/bob/reset-link'), scope: 'byLevel' },
  // Sign in with Google (admin/users.ts disconnectUserGoogle): the people rules of the other actions here; bob has none
  // connected, so an allowed caller gets the 204 of nothing to remove
  disconnectUserGoogle: { build: (c) => c.del('/api/admin/users/bob/google'), scope: 'byLevel' },
  transferOwnership: { skipPositive: true, build: (c) => c.post('/api/admin/transfer-ownership', { userId: 'carol', password: 'wrong-pass' }), scope: 'byLevel' },
  // 팀장 넘기기 (admin/handover.ts): the owner's state and the card's ✕ are the owner's only (an unknown invite: 404)
  handoverState: { build: (c) => c.get('/api/admin/handover'), scope: 'byLevel' },
  dismissLeadCard: { build: (c) => c.post('/api/admin/handover/dismiss', { inviteId: '01900000-0000-7000-8000-000000000000' }), scope: 'byLevel' },
  endPendingConnections: { build: (c) => c.post('/api/admin/handover/end-pending', { transferId: '01900000-0000-7000-8000-000000000000' }), scope: 'byLevel' },
  listInvites: { build: (c) => c.get('/api/admin/invites'), scope: 'byLevel' },
  createInvite: { build: (c) => c.post('/api/admin/invites', { role: 'member', groupIds: [] }), scope: 'byLevel' },
  // guests (docs/DECISIONS.md "Guests: only what they were invited to"): convert / AI of an unknown account (the guest
  // invite is in rooms-cases.ts)
  convertGuest: { build: (c) => c.post('/api/admin/users/nobody-here/convert-guest'), scope: 'byLevel', allowNotFound: true },
  updateGuestAi: { build: (c) => c.patch('/api/admin/users/nobody-here/guest-ai', { mode: 'none' }), scope: 'byLevel', allowNotFound: true },
  revokeInvite: { build: (c, w) => c.del(`/api/admin/invites/${w.ids.invite}`), scope: 'byLevel' },
  listGroups: { build: (c) => c.get('/api/admin/groups'), scope: 'byLevel' },
  createGroup: { build: (c) => c.post('/api/admin/groups', { name: 'g' + Math.random().toString(36).slice(2, 6), memberIds: [] }), scope: 'byLevel' },
  updateGroup: { build: (c, w) => c.patch(`/api/admin/groups/${w.groups.marketing}`, { description: 'x' }), scope: 'byLevel' },
  deleteGroup: { build: (c, w) => c.del(`/api/admin/groups/${w.groups.finance}`), scope: 'byLevel' },
  // who keeps access by name after a group change (C1-A): admins only (it names people and folders)
  folderAccessNotice: { build: (c) => c.get('/api/admin/folder-access/notice'), scope: 'byLevel' },
  dismissFolderAccessNotice: { build: (c) => c.post('/api/admin/folder-access/notice/dismiss'), scope: 'byLevel' },
  originCheck: { build: (c, w) => c.post('/api/admin/groups/origin-check', { changes: [{ userId: 'alice', groupId: w.groups.marketing }] }), scope: 'byLevel' },
  listFolders: { build: (c) => c.get('/api/admin/folders'), scope: 'byLevel' },
  createFolder: { build: (c) => c.post('/api/admin/folders', { path: 'shared/sub' + Math.random().toString(36).slice(2, 6), create: true, rules: [] }), scope: 'byLevel' },
  // shared/ and skills/ keep at least one rule, also for the owner and admins (fix/folders-safety 1b): the admin API
  // refuses "no rules" (400) and the delete below (409)
  putFolderRules: { build: (c, w) => c.put(`/api/admin/folders/${w.folders['groups/finance']}/rules`, { rules: [{ subjectType: 'user', subjectId: 'alice', access: 'write' }] }), scope: 'byLevel',
    check: async (r, w, who) => {
      if ((who === 'owner' || who === 'admin') && r.status >= 300) throw new Error('admin could not set folder rules')
      if (who !== 'owner' && who !== 'admin') return
      for (const p of ['shared', 'skills']) {
        const empty = await w.as[who].put(`/api/admin/folders/${w.folders[p]}/rules`, { rules: [] })
        if (empty.status !== 400) throw new Error(`${who} removed every rule of ${p}/: ${empty.status}`)
      }
      // a save that names rules the folder no longer has (another admin changed them: stage 5) is refused and changes
      // nothing; the folder's hash as listed saves
      const listed = async () => ((await w.as[who].get('/api/admin/folders')).json?.items ?? []) as { id: string; rules: unknown[]; rulesHash?: string }[]
      const fin = (await listed()).find((f) => f.id === w.folders['groups/finance'])
      if (!fin?.rulesHash) throw new Error(`${who}: the folder list carries no rules hash`)
      const stale = await w.as[who].put(`/api/admin/folders/${fin.id}/rules`, { rules: [], expectedHash: 'not-the-rules-hash' })
      if (stale.status !== 409 || stale.json?.error?.params?.reason !== 'rules_changed') throw new Error(`${who} saved over rules that changed: ${stale.status}`)
      if (JSON.stringify((await listed()).find((f) => f.id === fin.id)?.rules) !== JSON.stringify(fin.rules)) throw new Error(`${who}: a refused save changed the rules`)
      const same = await w.as[who].put(`/api/admin/folders/${fin.id}/rules`, { rules: [{ subjectType: 'user', subjectId: 'alice', access: 'write' }], expectedHash: fin.rulesHash })
      if (same.status !== 200) throw new Error(`${who} could not save with the folder's own hash: ${same.status}`)
    } },
  // the team's default folders and a group's folder row stay (409), for the owner and admins too. The group is made here:
  // the world's groups may already be gone (deleteGroup runs before this case), and nothing here may depend on order
  // (a folder of its own: one inside a team project is refused to admins now, docs/DECISIONS.md "Project contents only for
  // members"; the member's call gets the role refusal on the shared/ row)
  deleteFolder: { build: async (c, w) => { const made = await c.post('/api/admin/folders', { path: `shared/del-${Math.random().toString(36).slice(2, 8)}`, create: true, rules: [{ subjectType: 'everyone', subjectId: null, access: 'read' }] }); return c.del(`/api/admin/folders/${made.json?.id ?? w.folders.shared}`) }, scope: 'byLevel',
    check: async (r, w, who) => {
      if (who !== 'owner' && who !== 'admin') return
      const c = w.as[who]
      const made = await c.post('/api/admin/groups', { name: `keep-${who}-${Math.random().toString(36).slice(2, 8)}`, memberIds: [] })
      if (made.status !== 201) throw new Error(`${who} could not make a group to test with: ${made.status}`)
      const listed = async () => ((await c.get('/api/admin/folders')).json?.items ?? []) as { id: string; path: string; groupId?: string | null }[]
      const own = (await listed()).find((f) => f.groupId === made.json.id)
      let cleanup: { group: number; row: number | null } | null = null
      try {
        if (!own) throw new Error('the new group has no folder row')
        const rows = (await listed()).filter((f) => f.path === 'shared' || f.path === 'skills')
        if (rows.length !== 2) throw new Error(`shared/ and skills/ rows: ${rows.map((f) => f.path).join(', ')}`)
        for (const f of [...rows, own]) {
          const d = await c.del(`/api/admin/folders/${f.id}`)
          if (d.status !== 409) throw new Error(`${who} removed the folder row of ${f.path}: ${d.status}`)
        }
        const left = new Set((await listed()).map((f) => f.id))
        for (const f of [...rows, own]) if (!left.has(f.id)) throw new Error(`the folder row of ${f.path} is gone`)
      } finally {
        // leave the world as it was, also when a check above failed: the group, then its row (an ordinary one once the
        // group is gone), then its folder on disk
        const group = (await c.del(`/api/admin/groups/${made.json.id}`)).status
        const row = own ? (await c.del(`/api/admin/folders/${own.id}`)).status : null
        if (own?.path.startsWith('groups/keep-')) fs.rmSync(path.join(w.inst.team, ...own.path.split('/')), { recursive: true, force: true })
        cleanup = { group, row }
      }
      // reached only when the checks passed (an earlier failure is the one reported)
      if (cleanup.group !== 204) throw new Error('the test group could not be deleted')
      if (cleanup.row !== null && cleanup.row !== 204) throw new Error('the row of a deleted group could not be removed')
    } },
  previewRules: { build: (c) => c.post('/api/admin/folder-rules/preview', { changes: [{ path: 'shared', rules: [{ subjectType: 'everyone', subjectId: null, access: 'read' }] }] }), scope: 'byLevel',
    check: (r, w, who) => { if ((who === 'owner' || who === 'admin') && r.text.includes(C.bobFile)) throw new Error('preview leaks private content') } },
  // the edit panel's preview (admin/access-edit.ts): admins and the owner only, nothing saved, no file content or name
  // of anyone's personal folder; a path inside alice's folder is refused without her file's name
  previewFolderEdit: { build: (c, w) => c.post('/api/admin/access/edit-preview', { path: w.groups.finFolder, rules: [{ subjectType: 'everyone', subjectId: null, access: 'read' }] }), scope: 'byLevel',
    check: async (r, w, who) => {
      if (r.status === 200) {
        if (r.text.includes(C.bobFile) || r.text.includes(C.aliceFileName) || r.text.includes('Private plan')) throw new Error(`${who}: the edit preview shows file content or a personal name`)
        if (typeof r.json?.hash !== 'string' || !Array.isArray(r.json?.changes)) throw new Error(`${who}: the edit preview has no hash or changes`)
        // nothing was saved: the finance folder's rules are as they were
        const still = ((await w.as[who].get('/api/admin/folders')).json?.items ?? []).find((f: any) => f.path === w.groups.finFolder)
        if (still?.rules?.some((x: any) => x.subjectType === 'everyone')) throw new Error(`${who}: the edit preview saved its rules`)
      }
      const probe = await w.as[who].post('/api/admin/access/edit-preview', { path: `users/alice/${C.aliceFileName}.md`, rules: [] })
      if (probe.status < 400 || probe.status >= 500) throw new Error(`${who}: a path in users/alice was answered (${probe.status})`)
      const l = [...leaks(who, probe.text), ...(probe.text.includes(C.aliceFileName) ? [C.aliceFileName] : [])]
      if (l.length) throw new Error(`${who}: the refusal shows ${l.join(', ')}`)
    } },
  // folder access explained (server/src/admin/access-explain.ts): admins and the owner only. A person's list holds
  // their own users/<id> row from the member list and nothing else of users/ (no file, folder or personal project
  // name of alice's: the canaries plus her private project's name) and nothing of .system/
  explainFolderAccess: { build: (c, w) => c.get(`/api/admin/access/folder?path=${enc(w.groups.finFolder)}`), scope: 'byLevel',
    check: async (r, w, who) => {
      if (r.status === 200 && r.json?.people?.find((p: any) => p.user.id === 'bob')?.access !== 'write') throw new Error(`${who}: the finance folder does not show bob writing`)
      // the refusal of a path inside alice's folder (a file name an admin may not know) carries nothing of it either
      const probe = await w.as[who].get(`/api/admin/access/folder?path=${enc(`users/alice/${C.aliceFileName}.md`)}`)
      if (probe.status < 400 || probe.status >= 500) throw new Error(`${who}: a path in users/alice was answered (${probe.status})`)
      const l = [...leaks(who, probe.text), ...(probe.text.includes(C.aliceFileName) ? [C.aliceFileName] : [])]
      if (l.length) throw new Error(`${who}: the refusal shows ${l.join(', ')}`)
    } },
  explainPersonAccess: { build: (c) => c.get('/api/admin/access/people/alice'), scope: 'byLevel',
    check: (r, w, who) => {
      if (r.status !== 200) return
      const paths: string[] = r.json.folders.map((f: any) => f.path)
      if (paths.some((p) => (p.startsWith('users/') && p !== 'users/alice') || p.startsWith('.system'))) throw new Error(`${who}: alice's folder list shows ${paths.filter((p) => p.startsWith('users/') || p.startsWith('.system')).join(', ')}`)
      if (r.text.includes('Private plan')) throw new Error(`${who}: alice's folder list names her personal project`)
      if (!paths.includes('projects/falcon')) throw new Error(`${who}: alice's folder list misses projects/falcon`)
    } },
  // the folder tree (admin/access-tree.ts): admins and the owner only. users/ is one row (how many personal folders)
  // and nothing in it is listed, never .system/; a path inside alice's folder is refused without her file's name; the
  // finance group's folder shows bob writing there
  explainAccessTree: { build: (c) => c.get('/api/admin/access/tree?path=&open=1'), scope: 'byLevel',
    check: async (r, w, who) => {
      if (r.status === 200) {
        const nodes: any[] = r.json.levels.flatMap((l: any) => l.children)
        const bad = nodes.map((n) => n.path).filter((p: string) => p.startsWith('users/') || p.startsWith('.system'))
        if (bad.length) throw new Error(`${who}: the tree shows ${bad.join(', ')}`)
        const users = nodes.find((n) => n.path === 'users')
        if (!users || users.folders || users.who.length || !users.kinds.includes('personal')) throw new Error(`${who}: users/ is not one closed row`)
        if (r.text.includes(C.aliceFileName) || r.text.includes('Private plan')) throw new Error(`${who}: the tree names something of alice's folder`)
        const fin = await w.as[who].get(`/api/admin/access/tree?path=${enc(w.groups.finFolder.split('/').slice(0, -1).join('/'))}`)
        const node = fin.json?.levels?.[0]?.children?.find((n: any) => n.path === w.groups.finFolder)
        if (!node?.who.some((x: any) => x.access === 'write' && x.reason === 'rule')) throw new Error(`${who}: the finance folder does not show its group writing`)
        // "rule folders only": nothing of users/ or .system/ either, and the finance group's folder is there
        const ruled = await w.as[who].get('/api/admin/access/tree?path=&rules=1&limit=500')
        const listed: string[] = [...(ruled.json?.levels?.[0]?.children ?? []), ...(ruled.json?.above ?? [])].map((n: any) => n.path)
        if (listed.some((p) => p.startsWith('users') || p.startsWith('.system'))) throw new Error(`${who}: rule folders only shows ${listed.join(', ')}`)
        if (!listed.includes(w.groups.finFolder)) throw new Error(`${who}: rule folders only misses the finance group's folder`)
        if (ruled.text.includes(C.aliceFileName) || ruled.text.includes('Private plan')) throw new Error(`${who}: rule folders only names something of alice's folder`)
      }
      const probe = await w.as[who].get(`/api/admin/access/tree?path=${enc('users/alice')}`)
      if (probe.status < 400 || probe.status >= 500) throw new Error(`${who}: users/alice was listed (${probe.status})`)
      const l = [...leaks(who, probe.text), ...(probe.text.includes(C.aliceFileName) ? [C.aliceFileName] : [])]
      if (l.length) throw new Error(`${who}: the refusal shows ${l.join(', ')}`)
    } },
  explainNewPersonAccess: { build: (c, w) => c.post('/api/admin/access/new-person', { role: 'member', groupIds: [w.groups.finance] }), scope: 'byLevel',
    check: (r, w, who) => { if (r.status === 200 && r.json.folders.some((f: any) => f.path.startsWith('users'))) throw new Error(`${who}: the new-person list shows users/`) } },
  engines: { build: (c) => c.get('/api/admin/engines'), scope: 'byLevel' },
  // the request a member would make to let themselves pick the engine (and to send conversations to OpenAI)
  updateEngines: { build: (c) => c.patch('/api/admin/engines', { concurrency: 3, memberChoice: { mode: 'off', groupIds: [], userIds: [] }, limitFallback: false }), scope: 'byLevel' },
  checkEngine: { build: (c) => c.post('/api/admin/engines/claude-code/check'), scope: 'byLevel' },
  // AI connections (docs/PERMISSIONS.md): the owner and admins change the team's (adding / replacing / signing in
  // asks for no password, official providers only); members only their own. Secrets never appear in any response (matrix.ts ALL).
  listCredentials: { build: (c) => c.get('/api/admin/credentials'), scope: 'byLevel',
    check: (r, w, who) => { if ((who === 'owner' || who === 'admin') && !r.text.includes('Team Max')) throw new Error('the team connection is missing from the list') } },
  createCredential: { skipPositive: true, build: (c) => c.post('/api/admin/credentials', { kind: 'anthropic-api-key', label: 'x', sealed: FAKE_SEALED }), scope: 'byLevel',
    check: noPasswordCheck('adding an AI connection') },
  updateCredential: { build: (c, w) => c.patch(`/api/admin/credentials/${w.ids.teamCredential}`, { label: 'Team Max' }), scope: 'byLevel' },
  replaceCredentialSecret: { skipPositive: true, build: (c, w) => c.post(`/api/admin/credentials/${w.ids.teamCredential}/secret`, { sealed: FAKE_SEALED }), scope: 'byLevel', check: noPasswordCheck('replacing an AI connection\'s key') },
  deleteCredential: { build: (c) => c.del('/api/admin/credentials/00000000-0000-7000-8000-000000000000'), scope: 'byLevel' },
  checkCredential: { build: (c, w) => c.post(`/api/admin/credentials/${w.ids.teamCredential}/check`), scope: 'byLevel' },
  startCredentialLogin: { skipPositive: true, build: (c) => c.post('/api/admin/credential-logins', { label: 'x', acknowledgedPlanNotice: false }), scope: 'byLevel', check: noPasswordCheck('starting an AI sign-in') },
  getCredentialLogin: { build: (c) => c.get('/api/admin/credential-logins/nonexistent-login-id-0000'), scope: 'nobody' },
  cancelCredentialLogin: { build: (c) => c.del('/api/admin/credential-logins/nonexistent-login-id-0000'), scope: 'nobody' },
  // the Claude code of a sign-in: only its starter's (an unknown sign-in: 404 before the sealed value is opened)
  submitCredentialLoginCode: { build: (c) => c.post('/api/admin/credential-logins/nonexistent-login-id-0000/code', { sealed: FAKE_SEALED }), scope: 'nobody' },
  updateCredentialSettings: { build: (c) => c.patch('/api/admin/credential-settings', { memberOwn: true }), scope: 'byLevel' },
  sealingKey: { build: (c) => c.get('/api/credentials/sealing-key'), scope: 'self',
    check: (r) => { if (r.status === 200 && ('d' in (r.json?.publicJwk ?? {}) || /"d"\s*:/.test(r.text))) throw new Error('the sealing key response carries the private part') } },
  myCredentials: { build: (c) => c.get('/api/me/credentials'), scope: 'self',
    check: (r, w, who) => { if (who !== 'memberIn' && r.text.includes(C.aliceOwnName)) throw new Error(`${who} sees alice's own connection through /api/me`) } },
  createMyCredential: { skipPositive: true, build: (c) => c.post('/api/me/credentials', { kind: 'anthropic-api-key', label: 'x', sealed: FAKE_SEALED }), scope: 'self',
    check: (r, w, who) => { if (r.status < 300 && (r.json?.scope !== 'personal' || r.json?.owner?.id !== USER_OF[who])) throw new Error('a personal connection made for someone else') } },
  deleteMyCredential: { build: (c, w) => c.del(`/api/me/credentials/${w.ids.aliceOwnCredential}`), scope: 'own-alice' },
  startMyCredentialLogin: { skipPositive: true, build: (c) => c.post('/api/me/credential-logins', { label: '', acknowledgedPlanNotice: true }), scope: 'self' },
  myCredentialLoginSlot: { build: (c) => c.get('/api/me/credential-login-slot'), scope: 'self' },
  getMyCredentialLogin: { build: (c) => c.get('/api/me/credential-logins/nonexistent-login-id-0000'), scope: 'nobody' },
  cancelMyCredentialLogin: { build: (c) => c.del('/api/me/credential-logins/nonexistent-login-id-0000'), scope: 'nobody' },
  submitMyCredentialLoginCode: { build: (c) => c.post('/api/me/credential-logins/nonexistent-login-id-0000/code', { sealed: FAKE_SEALED }), scope: 'nobody' },
  listBudgets: { build: (c) => c.get('/api/admin/budgets'), scope: 'byLevel' },
  createBudget: { build: (c) => c.post('/api/admin/budgets', { subjectType: 'team', subjectId: null, period: 'day', limitUsd: 10, action: 'warn' }), scope: 'byLevel' },
  updateBudget: { build: (c, w) => c.patch(`/api/admin/budgets/${w.ids.budget}`, { limitUsd: 20 }), scope: 'byLevel' },
  deleteBudget: { build: (c, w) => c.del(`/api/admin/budgets/${w.ids.budget}`), scope: 'byLevel' },
  settings: { build: (c) => c.get('/api/admin/settings'), scope: 'byLevel' },
  // what Admin › Sign-in methods says about Google (auth/google-login-admin.ts): a yes or no and why, never the client
  googleSignInAdminStatus: { build: (c) => c.get('/api/admin/google-login'), scope: 'byLevel',
    check: (r, _w, who) => {
      if (r.status >= 300) return
      const j = r.json as Record<string, unknown>
      if (j.client !== false || Object.keys(j).some((k) => !['client', 'via', 'reason', 'tryable'].includes(k))) throw new Error(`${who}: unexpected Google sign-in status ${r.text}`)
    } },
  // its "Try it" (auth/google-login.ts startGoogleTry): admins only; this server has no Google client, so no positive
  checkGoogleSignInDomains: { build: (c) => c.post('/api/admin/google-login/domains-check', { domains: ['acme.test'] }), scope: 'byLevel' },
  tryGoogleSignIn: { skipPositive: true, build: (c) => c.post('/api/admin/google-login/try', {}), scope: 'byLevel' },
  updateSettings: { build: (c) => c.patch('/api/admin/settings', { browserAllowAll: true }), scope: 'byLevel' },
  speechHost: { build: (c) => c.get('/api/admin/speech-host'), scope: 'byLevel' },
  speechKey: { build: (c) => c.get('/api/admin/speech-key'), scope: 'byLevel', check: (r) => { if (r.text.includes('sk-or-')) throw new Error('the speech key status shows a key') } },
  setSpeechKey: { skipPositive: true, build: (c) => c.put('/api/admin/speech-key', { sealed: null, password: 'wrong-pass' }), scope: 'byLevel' },
  usage: { build: (c) => c.get('/api/admin/usage'), scope: 'byLevel' },
  audit: { build: (c) => c.get('/api/admin/audit?limit=200'), scope: 'byLevel',
    // the audit list must hide names/sizes inside OTHER people's users/<id>/ even from owner/admin (tab 2, DECISIONS
    // "남의 개인 폴더 안은 ... 감사 목록에서도 users/<id>/…로만 보인다"). Group-folder names (finance) are fine for them.
    check: (r, w, who) => { for (const x of [C.aliceFileName, C.aliceAttName, C.aliceUploadName, C.aliceTrashName]) if (r.text.includes(x)) throw new Error(`audit shows a name inside users/alice to ${who}: ${x}`) } },

  // ---- system (owner / public) ----
  health: { build: (c) => c.get('/api/health'), scope: 'byLevel' },
  diagnostics: { build: (c) => c.get('/api/admin/diagnostics'), scope: 'byLevel' },
  // storage use of the team disk + the plan (admin and owner; system/storage.ts)
  storage: { build: (c) => c.get('/api/admin/storage'), scope: 'byLevel' },
  // "Ask people to clean up" (system/storage-cleanup.ts): owner and admins; the answer is only the time, never who
  askStorageCleanup: { build: (c) => c.post('/api/admin/storage/ask-cleanup'), scope: 'byLevel', check: (r) => { if (r.status === 200 && Object.keys(JSON.parse(r.text)).join() !== 'askedAt') throw new Error('the answer says more than when') } },
  // the plan card (admin and owner) and the operator's notices (everyone signed in, filtered by role): system/managed.ts
  plan: { build: (c) => c.get('/api/admin/plan'), scope: 'byLevel' },
  managedNotices: { build: (c) => c.get('/api/managed/notices'), scope: 'byLevel' },
  updateStatus: { build: (c) => c.get('/api/admin/update'), scope: 'byLevel' },
  startUpdate: { skipPositive: true, build: (c) => c.post('/api/admin/update', { password: 'wrong-pass' }), scope: 'byLevel' },
  // Health "Restart…" (system/restart.ts): owner and admins; a wrong password is refused before anything; "now" while
  // one waits is the owner's; nothing waits in the matrix (409 for the allowed)
  restartStatus: { build: (c) => c.get('/api/admin/restart'), scope: 'byLevel' },
  startRestart: { skipPositive: true, build: (c) => c.post('/api/admin/restart', { what: 'server', when: 'idle', password: 'wrong-pass' }), scope: 'byLevel' },
  restartNow: { skipPositive: true, build: (c) => c.post('/api/admin/restart/now', { password: 'wrong-pass' }), scope: 'byLevel' },
  cancelRestart: { skipPositive: true, build: (c) => c.del('/api/admin/restart'), scope: 'byLevel' },
  // office mode automatic updates (admin and owner): status is null outside office mode; "now" re-asks the password
  officeUpdateStatus: { build: (c) => c.get('/api/admin/office-update'), scope: 'byLevel' },
  officeClaudeMcpNotice: { build: (c) => c.get('/api/admin/office-claude-mcp-notice'), scope: 'byLevel' },
  officeUpdateAction: { skipPositive: true, build: (c) => c.post('/api/admin/office-update', { action: 'now', password: 'wrong-pass' }), scope: 'byLevel' },
  listBackups: { build: (c) => c.get('/api/admin/backups'), scope: 'byLevel' },
  startBackup: { build: (c) => c.post('/api/admin/backup', { scope: 'db' }), scope: 'byLevel' },
  startRestore: { skipPositive: true, build: (c) => c.post('/api/admin/restore', { backupId: 'nope', password: 'wrong' }), scope: 'byLevel' },
  startExport: { build: (c) => c.post('/api/admin/export', { what: ['memories'], password: '' }), scope: 'byLevel' },
  // Settings › Export (QA AP-038): every member exports only their own chats; the ZIP of a job only for its maker (a job
  // with no ZIP, or anyone else's: the same 404)
  // (skipPositive: phase 2 runs it after deleteUser removed erin (other); the deny side is still judged)
  startMyExport: { skipPositive: true, build: (c) => c.post('/api/me/export'), scope: 'self' },
  myExportDownload: { build: (c, w) => c.get(`/api/me/export/${w.ids.jobAlice}/download`), scope: 'own-alice', allowNotFound: true },
  connection: { build: (c) => c.get('/api/admin/connection'), scope: 'byLevel' },
  // connected folders (owner only; adding one asks for the password again)
  listConnected: { build: (c) => c.get('/api/admin/connected'), scope: 'byLevel' },
  addConnected: { skipPositive: true, build: (c) => c.post('/api/admin/connected', { name: 'nas', source: '/Volumes/none', password: 'wrong-pass' }), scope: 'byLevel' },
  syncConnected: { build: (c) => c.post('/api/admin/connected/00000000-0000-7000-8000-000000000000/sync'), scope: 'byLevel' },
  removeConnected: { build: (c) => c.del('/api/admin/connected/00000000-0000-7000-8000-000000000000'), scope: 'byLevel' },
  updateConnection: { skipPositive: true, build: (c) => c.put('/api/admin/connection', { mode: 'direct', password: 'wrong' }), scope: 'byLevel' },
  // last: the owner's team start changes the world, so it runs after every other case of its phase
  ...MISC_LAST_SPECS,
}

// multipart helpers
function uform(folder: string, name: string): FormData { const f = new FormData(); f.set('folder', folder); f.set('name', name); f.set('file', new File([Buffer.from('x')], name)); return f }
function aform(chatId: string, name: string): FormData { const f = new FormData(); f.set('chatId', chatId); f.set('name', name); f.set('file', new File([png()], name, { type: 'image/png' })); return f }
function tform(chatId: string | undefined): FormData { const f = new FormData(); if (chatId) f.set('chatId', chatId); f.set('file', new File([Buffer.from('RIFF')], 'a.wav', { type: 'audio/wav' })); return f }
const png = () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

export function allCases(): Case[] {
  const out: Case[] = []
  for (const [route, spec] of Object.entries(SPECS)) {
    for (const who of WHO) {
      out.push({
        route, who, label: `${route} as ${who}`,
        exp: expectation(route, spec.scope, who),
        run: spec.build,
        check: spec.check ? (r, w) => spec.check!(r, w, who) : undefined,
        todo: spec.todo?.[who],
        skipPositive: spec.skipPositive,
        allowNotFound: spec.allowNotFound,
      })
    }
  }
  return out
}
