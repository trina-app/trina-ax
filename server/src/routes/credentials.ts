// AI connections (contract: shared/src/api/credentials.ts), registered by the admin route module (owner A). The owner
// and admins change the team's connections alike (no password again: every kind goes to its provider's fixed address,
// so swapping in another official account only makes that account pay; "Move it to the team" is an add with moveFrom,
// proven by the re-sealed secret; a kind with an address the caller chooses would be in CUSTOM_ADDRESS_KINDS and ask
// for the password, none exists today); an admin's change is told to the owner (credentials/store.ts noticeOwners). Members
// manage their own connections while the team allows them (/api/me/credentials). Request bodies are never
// written to the audit log here (credentials/service.ts writes field names, kinds, labels, hints only).
import { API, type Locale } from '@mycel/shared/api'
import { anthropicGateway, gatewayLabel, isManaged } from '../app-config'
import type { AppContext } from '../context'
import { fail } from '../http/errors'
import type { RouteKit } from '../http/route'
import { credentialLogins, serverLoginDeps } from '../credentials/login'
import { PRICES_AS_OF } from '../credentials/prices'
import { memberOwnAllowed } from '../credentials/resolve'
import { personalConnectionsAllowed, sharedSubscriptionsAllowed } from '../credentials/policy'
import {
  checkCredential, createCredential, deleteCredential, listCredentials, myCredentials, replaceSecret, setCredentialSettings, unsealOrFail, updateCredential,
} from '../credentials/service'
import { admins, connectionsChanged, credentialsOf, teamConnectionExists } from '../credentials/store'
import { ct } from '../credentials/i18n'
import { aiAccessFor, aiBackAt } from '../credentials/access'
import { notificationsOf } from '../notifications/service'
import { getChatRuntime } from '../chat/runtime'
import { canManage } from '../auth/mfa'

export function registerCredentialRoutes(kit: RouteKit, ctx: AppContext) {
  const cc = () => credentialsOf(ctx)
  const loc = (c: { get(k: 'locale'): Locale }) => c.get('locale')
  // the CLI each sign-in runs: the server's own Codex / Claude Code (the launcher allows only those files)
  const logins = () => credentialLogins(cc(), serverLoginDeps(ctx, (kind) => {
    try { const e = getChatRuntime(ctx).engines.get(); return (kind === 'chatgpt' ? e.codex?.bin : e.claude?.bin) ?? null } catch { return null }
  }))
  // an engine may have gained or lost its last connection: its state is checked again, open screens ask again
  const changed = () => connectionsChanged(cc())

  // the add dialog takes the gateway's key format and names the gateway (engine.anthropicGateway; never its address)
  const gateway = () => { const g = anthropicGateway(ctx.config); return g ? { label: gatewayLabel(g) } : null }
  kit.handle(API.listCredentials, ({ c }) => ({ items: listCredentials(cc(), loc(c)), memberOwn: memberOwnAllowed(ctx.db), sharedSubscriptions: sharedSubscriptionsAllowed(ctx.db), allowedKinds: [...cc().allowedKinds], pricesAsOf: PRICES_AS_OF, anthropicGateway: gateway(),
    // a guest's AI never runs on this server's own sign-in (credentials/guest-ai.ts): the guest dialogs say so
    ...(isManaged(ctx.config) ? {} : { guestAiUnavailable: 'host_sign_in' as const }) }))
  // the provider check inside a create or a replace takes seconds: whoever asked must still be an active owner or admin
  // when the write happens (demoted, disabled or deleted meanwhile: refused, nothing written)
  const stillTeamAdmin = (userId: string) => () => {
    const u = ctx.db.query(`SELECT CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role, status, deleted_at FROM users WHERE id = ?`).get(userId) as { role: string; status: string; deleted_at: string | null } | null
    if (!u || u.deleted_at || u.status !== 'active' || (u.role !== 'owner' && u.role !== 'admin')) fail('forbidden')
  }
  // 'exempt-ai' endpoints (docs/decisions/20261213-admin-mfa-passkey-sms.md: connecting the team's AI never asks; the
  // Welcome's AI step and Admin's AddCredential): from an owner's or admin's sign-in that has not confirmed it's them,
  // only the team's FIRST AI connection, for everyone at the default priority, never moving a member's own; or signing
  // an existing team connection in again where the server proves it is the same account (a ChatGPT sign-in: its account
  // is compared before the token is stored, credentials/login.ts storeChatgpt). Anything else (a second connection,
  // other assignments or priority, a reconnect that could swap the account) asks: otherwise an unconfirmed admin could
  // route every member's chats through an account they hold. A check only of the team's only connection, made by the caller; a
  // sign-in stopped only if it is the caller's own. (Review of fix/admin-step-up-qa S3, kept for every owner and admin.)
  const refuse = (): never => fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
  const teamHasConnection = () => teamConnectionExists(ctx.db)
  // and again inside the write that makes the row (two adds at once, a sign-in finishing later): never a second one
  const firstInWrite = (auth: Parameters<typeof canManage>[0]) => () => { if (!canManage(auth) && teamHasConnection()) refuse() }
  const sameAccountReconnect = (b: { kind?: string; reconnectId?: string }) => {
    if (!b.reconnectId || (b.kind ?? 'chatgpt') !== 'chatgpt') return false
    const r = ctx.db.query('SELECT kind, owner_user_id FROM engine_credentials WHERE id = ?').get(b.reconnectId) as { kind: string; owner_user_id: string | null } | null
    return !!r && r.kind === 'chatgpt' && r.owner_user_id === null
  }
  const firstOnly = (auth: Parameters<typeof canManage>[0], b: { kind?: string; assignments: readonly unknown[]; priority: number; moveFrom?: string; reconnectId?: string }) => {
    if (canManage(auth)) return
    // a reconnect keeps the connection's assignments and priority (credentials/login.ts): only the account is proved
    if (sameAccountReconnect(b) && !b.moveFrom) return
    if (teamHasConnection() || b.assignments.length || b.priority !== 100 || b.moveFrom || b.reconnectId) refuse()
  }
  kit.handle(API.createCredential, async ({ c, body, auth }) => {
    firstOnly(auth, body)
    const secret = await unsealOrFail(cc(), body.sealed, 'credential.create', loc(c))
    const r = await createCredential(cc(), { kind: body.kind, label: body.label, secret, assignments: body.assignments, priority: body.priority, ownerUserId: null, actor: auth.user.id, acknowledgedPlanNotice: body.acknowledgedPlanNotice, moveFrom: body.moveFrom, ensure: () => { stillTeamAdmin(auth.user.id)(); firstInWrite(auth)() } }, loc(c))
    changed()
    return r
  })
  kit.handle(API.updateCredential, ({ c, params, body, auth }) => {
    const r = updateCredential(cc(), params.id, body, auth.user.id, loc(c))
    changed()
    return r
  })
  kit.handle(API.replaceCredentialSecret, async ({ c, params, body, auth }) => {
    const secret = await unsealOrFail(cc(), body.sealed, 'credential.replace', loc(c))
    const r = await replaceSecret(cc(), params.id, secret, auth.user.id, loc(c), stillTeamAdmin(auth.user.id))
    changed()
    return r
  })
  kit.handle(API.deleteCredential, ({ c, params, auth }) => { deleteCredential(cc(), params.id, auth.user.id, undefined, loc(c)); changed() })
  kit.handle(API.checkCredential, async ({ c, params, auth }) => {
    if (!canManage(auth)) {
      const row = ctx.db.query('SELECT created_by, owner_user_id FROM engine_credentials WHERE id = ?').get(params.id) as { created_by: string | null; owner_user_id: string | null } | null
      // the caller's own team connection, and the team's only one (the first connection just made, or the one signed in
      // again): a check of any other asks
      const teamRows = (ctx.db.query('SELECT COUNT(*) AS n FROM engine_credentials WHERE owner_user_id IS NULL').get() as { n: number }).n
      if (!row || row.owner_user_id !== null || row.created_by !== auth.user.id || teamRows !== 1) refuse()
    }
    const r = await checkCredential(cc(), params.id, auth.user.id, loc(c))
    changed()
    return r
  })
  // 'exempt-ai': the AI step turns the shared subscriptions on when the person picks a subscription for the team's first
  // connection (components/onboarding/ConnectAi.tsx); from a sign-in that has not confirmed it's them only that, and only
  // while the team has no AI connection
  kit.handle(API.updateCredentialSettings, ({ c, body, auth }) => {
    if (!canManage(auth) && (teamHasConnection() || body.sharedSubscriptions !== true || Object.entries(body).some(([k, v]) => v !== undefined && k !== 'sharedSubscriptions' && k !== 'acknowledgedSharedSubscriptionRisk'))) refuse()
    const result = setCredentialSettings(cc(), body, auth.user.id, loc(c))
    changed()
    return result
  })
  kit.handle(API.sealingKey, () => cc().sealer.publicKey())

  // ChatGPT and Claude sign-ins (the team's: owner or admin; one's own: while the team allows personal connections).
  // The Claude code: only from the person who started that sign-in (404 for anyone else, before it is opened), sealed
  // like a token (its own purpose)
  const submitCode = async (id: string, userId: string, sealed: Parameters<typeof unsealOrFail>[1], locale: Locale, personal: boolean) => {
    logins().get(id, userId, personal)
    const code = await unsealOrFail(cc(), sealed, 'credential.login-code', locale)
    return logins().submitCode(id, userId, code, locale, personal)
  }
  kit.handle(API.startCredentialLogin, ({ c, body, auth }) => firstOnly(auth, body) ?? logins().start({ userId: auth.user.id, locale: loc(c), personal: false, showBusy: true, kind: body.kind, label: body.label, assignments: body.assignments, priority: body.priority, reconnectId: body.reconnectId, firstTeamOnly: !canManage(auth) && !body.reconnectId }))
  kit.handle(API.getCredentialLogin, ({ params, auth }) => logins().get(params.id, auth.user.id, false))
  // the owner or an admin may stop anyone's sign-in only from a confirmed sign-in; in the Welcome window only their own
  kit.handle(API.cancelCredentialLogin, ({ c, params, auth }) => logins().cancel(params.id, auth.user.id, loc(c), false, canManage(auth)))
  kit.handle(API.submitCredentialLoginCode, ({ c, params, body, auth }) => (!canManage(auth) && teamHasConnection() ? refuse() : submitCode(params.id, auth.user.id, body.sealed, loc(c), false)))

  // ---------------- one's own connections ----------------
  // a member: the team's member-own switch; a guest: only their AI choice 'own' (credentials/policy.ts)
  const ownAllowed = (userId: string, locale: Locale) => { if (!personalConnectionsAllowed(ctx.db, userId)) fail('forbidden', ct('memberOwnOff', locale)) }
  kit.handle(API.myCredentials, ({ c, auth }) => ({ allowed: personalConnectionsAllowed(ctx.db, auth.user.id), allowedKinds: [...cc().allowedKinds], items: myCredentials(cc(), auth.user.id, loc(c)), anthropicGateway: gateway() }))
  // onboarding: the person's way out of "no AI" (credentials/access.ts aiAccessFor) and the one request to the owner(s) and admins
  const accessOf = (auth: { user: { id: string; role: string } }) => {
    const person = { id: auth.user.id, role: auth.user.role }
    return { person, ...aiAccessFor(ctx, person, memberOwnAllowed(ctx.db)) }
  }
  kit.handle(API.getAiAccess, ({ auth }) => {
    const { person, usable, action } = accessOf(auth)
    const n = notificationsOf(ctx), member = auth.user.role !== 'owner' && auth.user.role !== 'admin'
    // connected, but at a usage limit that ends by itself: when (the screens say "used up until", not "connect an AI")
    const limitedUntil = usable ? null : aiBackAt(ctx, person)
    // the owner and admins: the ways the team may connect (no secret, nothing about the connections), so the AI step's
    // dialog needs no admin read (review of fix/admin-step-up-qa S3)
    const teamWays = member ? {} : { teamWays: { allowedKinds: [...cc().allowedKinds], anthropicGateway: gateway(), sharedSubscriptions: sharedSubscriptionsAllowed(ctx.db) } }
    return { usable, action, requested: n.aiRequested(auth.user.id), notReadyTold: member && n.aiNotReadyTold(auth.user.id), ...(limitedUntil ? { limitedUntil } : {}), ...teamWays }
  })
  kit.handle(API.requestAiAccess, ({ c, auth }) => {
    const { person, usable } = accessOf(auth)
    if (person.role === 'owner' || person.role === 'admin' || usable) fail('forbidden', ct('aiRequestNotNeeded', loc(c)))
    const n = notificationsOf(ctx)
    if (n.aiRequested(person.id)) return { requested: true as const, already: true }
    // the owner(s) and the admins: all of them can connect the team's AI
    for (const id of admins(ctx.db)) n.onboardingAiRequest(id, person.id)
    return { requested: true as const, already: false }
  })
  // "Trina isn't ready yet" (chat error engine_missing): a member tells the owner(s) and admins, once an hour at most;
  // the owner and admins connect the AI themselves ([Connect AI])
  kit.handle(API.tellAiNotReady, ({ c, auth }) => {
    if (auth.user.role === 'owner' || auth.user.role === 'admin') fail('forbidden', ct('aiRequestNotNeeded', loc(c)))
    return { told: true as const, already: !notificationsOf(ctx).aiNotReady(auth.user.id) }
  })
  kit.handle(API.createMyCredential, async ({ c, body, auth }) => {
    ownAllowed(auth.user.id, loc(c))
    const secret = await unsealOrFail(cc(), body.sealed, 'credential.create', loc(c))
    const r = await createCredential(cc(), { kind: body.kind, label: body.label, secret, assignments: [], priority: 100, ownerUserId: auth.user.id, actor: auth.user.id, acknowledgedPlanNotice: body.acknowledgedPlanNotice }, loc(c))
    changed()
    return r
  })
  kit.handle(API.deleteMyCredential, ({ params, auth }) => { deleteCredential(cc(), params.id, auth.user.id, auth.user.id); changed() })
  kit.handle(API.startMyCredentialLogin, ({ c, body, auth }) => {
    ownAllowed(auth.user.id, loc(c))
    return logins().start({ userId: auth.user.id, locale: loc(c), personal: true, kind: body.kind, label: body.label, assignments: [], priority: 100, reconnectId: body.reconnectId })
  })
  kit.handle(API.myCredentialLoginSlot, () => logins().slot())
  kit.handle(API.getMyCredentialLogin, ({ params, auth }) => logins().get(params.id, auth.user.id, true))
  kit.handle(API.cancelMyCredentialLogin, ({ c, params, auth }) => logins().cancel(params.id, auth.user.id, loc(c), true))
  kit.handle(API.submitMyCredentialLoginCode, ({ c, params, body, auth }) => submitCode(params.id, auth.user.id, body.sealed, loc(c), true))
}
