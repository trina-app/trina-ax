// Route module "onboarding-welcome" (docs/DECISIONS.md "W — Welcome steps", "X — Lean onboarding", "M — One meeting
// note, everyone's own tasks", "W6 — Onboarding v6"). Implements WELCOME
// (shared/src/api/onboarding-welcome.ts): the progress of the welcome steps, every team's start (the team group, once),
// 회사 소개's brand materials, and the one suggestion under a result.
import { API } from '@mycel/shared/api'
import { fail, HttpError } from '../http/errors'
import { dismissSuggestion, resultSuggestion } from '../onboarding/suggestions'
import { markWelcomeOpened, readWelcome, setupWelcomeTeam, updateWelcome, welcomeOut, welcomeRowThere, welcomeWouldFinish } from '../onboarding/welcome'
import { brandOnRead, placeBrand } from '../onboarding/welcome-result'
import { brandPicture, brandPreview } from '../onboarding/brand-preview'
import { ICON_CSP } from './web-static'
import { getChatRuntime } from '../chat/runtime'
import { startOnboardingIconAi } from '../admin/team-icon-site'
import type { AppContext } from '../context'
import { canManage } from '../auth/mfa'
import { theOwner, welcomeSetupOpen } from '../onboarding/welcome-open'
import type { RouteModule } from './module'

/** The team's start and the brand action fail quietly on the welcome steps (the owner is never held there, and the team
 * files step falls back to shared/). An unexpected error is logged by the app's error handler ("unhandled error" with
 * the path, app.ts); a refusal (HttpError) is an ordinary answer there and leaves no line, so it is logged here as a
 * warning with its code (QA: a hosted team's team files step had no folder). Thrown on as before. */
function logged<T>(ctx: AppContext, what: string, userId: string, run: () => T): T {
  try { return run() } catch (err) {
    if (err instanceof HttpError) ctx.log.warn(`${what} was refused in the welcome steps`, { err, userId, code: err.code })
    throw err
  }
}

export const onboardingWelcomeRoutes: RouteModule = {
  name: 'onboarding-welcome',
  owner: 'B',
  register(kit, ctx) {
    // every answer that carries the progress carries the facts the screens read with it (deckStarted, landingSkill).
    // A read first puts in the brand materials of an old row whose profile was saved without a deck, once (brandOnRead)
    kit.handle(API.getWelcome, ({ auth }) => {
      // 'own' is the owner's: an admin who has not confirmed gets what a member sees (no progress)
      if (!theOwner(auth.user) && !canManage(auth)) return { progress: null }
      brandOnRead(ctx)
      return { progress: welcomeOut(ctx, readWelcome(ctx)) }
    })
    // 'own' (the admin step-up; QA 2026-12-05, its review B1/B2): outside the setup window a sign-in that has not
    // confirmed it's them writes only the owner's own progress (a step done or put off, the team type, the website, the
    // deck's chat, the invite or end screen seen, a ✕). Never: finishing the Welcome (which opens the end screen's hour of
    // setup reads), a step that would finish it, reopening it after a ✕, `landing` (it reaches people who join), or
    // making a row the team does not have.
    kit.handle(API.updateWelcome, ({ body, auth }) => {
      if (!canManage(auth) && !welcomeSetupOpen(ctx, auth.user)) {
        const refuse = (): never => fail('forbidden', undefined, { params: { reason: 'step_up_required' } })
        if (body.landing !== undefined || body.dismissed === false || body.finish) refuse()
        if (!welcomeRowThere(ctx)) refuse()
        if (welcomeWouldFinish(ctx, body)) refuse()
      }
      return { progress: welcomeOut(ctx, updateWelcome(ctx, auth.user.id, body)) }
    })
    kit.handle(API.setupWelcomeTeam, ({ auth, c }) => {
      // the team folder is made as the owner through the file layer (their folder rules)
      try { ctx.files.principal(auth.user.id) } catch { return fail('forbidden') }
      const r = logged(ctx, 'the team start', auth.user.id, () => setupWelcomeTeam(ctx, auth.user.id, c.get('locale')))
      return { ...r, progress: welcomeOut(ctx, r.progress)! }
    })
    kit.handle(API.welcomeBrand, ({ auth, c, body }) => {
      // the pictures and 회사 소개.md are written as the owner through the file layer (their folder rules)
      try { ctx.files.principal(auth.user.id) } catch { return fail('forbidden') }
      markWelcomeOpened(ctx)
      // the team's AI checks the website's icon and finds the logo in the background when the owner's AI answers them
      // (admin/team-icon-site.ts); else the staged icon as before
      let rt: ReturnType<typeof getChatRuntime> | null = null
      try { rt = getChatRuntime(ctx) } catch { rt = null }
      const ai = (staged: Parameters<typeof startOnboardingIconAi>[4]) => startOnboardingIconAi(ctx, rt, auth.user, c.get('locale'), staged)
      const r = logged(ctx, 'the brand action', auth.user.id, () => placeBrand(ctx, auth.user.id, c.get('locale'), body, { siteIcon: true, ai }))
      return { ...r, progress: welcomeOut(ctx, readWelcome(ctx))! }
    })
    // 회사 소개's company card (docs/decisions/20261213-company-profile-card.md): what the latest website reading kept,
    // the stored copies only (onboarding/brand-preview.ts)
    kit.handle(API.welcomeBrandPreview, ({ auth }) => {
      try { ctx.files.principal(auth.user.id) } catch { return fail('forbidden') }
      return brandPreview(ctx, auth.user.id)
    })
    kit.handle(API.welcomeBrandPicture, ({ auth, c, query }) => {
      // for this app's own pages: a request another site starts is refused (like /api/brand/logo)
      const site = c.req.header('sec-fetch-site')
      if (site !== undefined && site !== 'same-origin') fail('forbidden', undefined, { params: { reason: 'cross_site' } })
      try { ctx.files.principal(auth.user.id) } catch { return fail('forbidden') }
      const pic = brandPicture(ctx, auth.user.id, query.n)
      if (!pic) return fail('not_found')
      return new Response(new Uint8Array(pic.bytes), {
        headers: { 'content-type': pic.type, 'content-security-policy': ICON_CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-cache' },
      })
    })
    kit.handle(API.getResultSuggestion, ({ query, auth }) => ({ suggestion: resultSuggestion(ctx, auth.user.id, query.chatId, query.messageId, getChatRuntime(ctx), { phone: query.phone === '1' }) }))
    kit.handle(API.dismissSuggestion, ({ body, auth }) => { dismissSuggestion(ctx, auth.user.id, body.key) })
  },
}
