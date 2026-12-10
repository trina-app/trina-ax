// The team invite link (contract: shared/src/api/team-links.ts), registered by the admin route module (owner A). The
// admin endpoints make, show and revoke the one open link; the two public ones are what its join page calls, with the
// token in the request body (it travels in the address's #fragment, never in a path: server/src/auth/team-links.ts).
import { API } from '@mycel/shared/api'
import type { AppContext } from '../context'
import type { RouteKit } from '../http/route'
import { fail } from '../http/errors'
import { canManage } from '../auth/mfa'
import { welcomeSharedSkills, welcomeStartedAt, welcomeTeamGroupId } from '../onboarding/welcome-open'
import { createTeamLink, getTeamLink, joinTeamLink, revokeTeamLink, teamLinkInfo, updateTeamLink } from '../auth/team-links'
import { startGoogleJoin, withTeamLinkGoogle } from '../auth/google-signup'

export function registerTeamLinkRoutes(kit: RouteKit, ctx: AppContext): void {
  kit.handle(API.getTeamLink, ({ c }) => getTeamLink(c, ctx))
  kit.handle(API.createTeamLink, ({ c, body }) => createTeamLink(c, ctx, body))
  // 'setup' endpoints (the Welcome's invite step): from a sign-in that has not confirmed it's them (the owner's Welcome
  // window) only what that step does: add the Welcome's own team group, point the link at a skill the Welcome shared, and
  // turn off a link made since the Welcome started. Replacing the groups, or anything else, needs the step-up (review of
  // fix/admin-step-up-qa S2).
  const refuse = (): never => fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
  kit.handle(API.updateTeamLink, ({ c, auth, body }) => {
    if (!canManage(auth)) {
      const team = welcomeTeamGroupId(ctx.db)
      if (body.groupIds !== undefined) refuse()
      if (body.addGroupIds?.some((id) => id !== team)) refuse()
      if (body.skillPath !== undefined && body.skillPath !== null && !welcomeSharedSkills(ctx.db).includes(body.skillPath)) refuse()
    }
    return updateTeamLink(c, ctx, body)
  })
  kit.handle(API.revokeTeamLink, ({ c, auth }) => {
    if (!canManage(auth)) {
      const started = welcomeStartedAt(ctx.db)
      const open = ctx.db.query('SELECT created_at FROM team_links WHERE revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').get() as { created_at: string } | null
      if (open && (!started || Date.parse(open.created_at) < Date.parse(started))) refuse()
    }
    return revokeTeamLink(c, ctx)
  })
  kit.handle(API.teamLinkInfo, ({ c, body }) => withTeamLinkGoogle(c, ctx, teamLinkInfo(c, ctx, body.token)))
  kit.handle(API.joinTeamLink, ({ c, body }) => joinTeamLink(c, ctx, body))
  // Join with Google (auth/google-signup.ts): the join's checks, then Google; its return makes the account
  kit.handle(API.startGoogleJoin, ({ c, body }) => startGoogleJoin(c, ctx, body))
}
