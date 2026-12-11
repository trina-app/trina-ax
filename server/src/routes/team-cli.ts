// The team's CLI tools in the app (shared/src/api/team-cli.ts; docs/AGENTS/plan/20261211-0342-team-cli-admin.md):
// Admin › Connected apps › CLI tools (an owner or admin: list, add with the token sealed in the browser, install again,
// replace the token after its check command worked, change who may use it, test, remove) and Settings › Connectors'
// read-only list of the tools a person may ask the AI to use. Registered by the dev environment's route module
// (routes/dev-env.ts), whose feature these tools are. Every action is an owner's or admin's (auth 'admin', and the role
// read again from the database in devenv/team-cli/service.ts); the install runs in the background.
import { API, type TeamCliAdminTool, type TeamCliCheck, type TeamCliLastRun, type TeamCliToolId, type TeamCliUnavailable } from '@mycel/shared/api'
import type { Database } from 'bun:sqlite'
import type { AppContext } from '../context'
import type { RouteKit } from '../http/route'
import { fail, HttpError } from '../http/errors'
import { runUnmanaged } from '../auth/manage-context'
import { credentialsOf } from '../credentials/store'
import { unsealOrFail } from '../credentials/service'
import { integrationsOf } from '../integrations/connections/service'
import { accessOf } from '../integrations/connections/store'
import { devEnvUi } from '../devenv/setting'
import { runPlatform, srtConfig, srtProblem } from '../devenv/srt/runner'
import { CATALOG, catalogEntry, pinOf, type CatalogId } from '../devenv/team-cli/catalog'
import { toolPlatform, type InstallContext } from '../devenv/team-cli/install'
import { teamToolsOn, type ToolRunResult } from '../devenv/team-cli/run'
import { checkReinstall, checkTeamTool, installTeamTool, removeTeamTool, replaceTeamToken, resetInterruptedInstalls, setTeamToolAccess, shippedCatalog, startAddTeamTool, TeamCliError } from '../devenv/team-cli/service'
import { getTool, isToolManager, listTools, PLAIN_ENV, type TeamCliTool } from '../devenv/team-cli/store'
import { cliToolsFor, VENDOR } from '../devenv/team-cli/tool'

/** what the admin page shows for a check run: at most this much of its output */
const CHECK_OUTPUT_MAX = 8000

/** this server's tool platform: Linux x64 or arm64, else null (the dev environment's own reading of the platform, so a
 * test's srt system stands for Linux as it does for every run) */
const serverToolPlatform = () => toolPlatform(process.arch, runPlatform())

/** Why this server runs no team tool now, or null. */
export async function teamCliUnavailable(db: Database): Promise<TeamCliUnavailable | null> {
  if (!devEnvUi()) return 'flag'
  if (!teamToolsOn(db)) return 'off'
  if (!serverToolPlatform()) return 'platform'
  const why = await srtProblem().catch((e) => String(e))
  return why ? 'platform' : null
}

const userName = (db: Database, id: string | null) => (id ? (db.query('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | null)?.name ?? null : null)

/** the tool's last run (the AI's or a test), from the audit log */
function lastRun(db: Database, id: string): TeamCliLastRun | null {
  const r = db.query("SELECT actor_id, detail, at FROM audit_log WHERE target = ? AND action = 'team_cli.run' ORDER BY id DESC LIMIT 1").get(id) as { actor_id: string | null; detail: string | null; at: string } | null
  if (!r) return null
  let d: { sub?: string; args?: string; exit?: number | null; refused?: string } = {}
  try { d = JSON.parse(r.detail ?? '{}') } catch { /* an odd row: words left out */ }
  const command = typeof d.args === 'string' ? `${id} ${d.args}` : typeof d.sub === 'string' ? (d.sub.startsWith(`${id} `) ? d.sub : `${id} ${d.sub}`) : id
  return { at: r.at, by: userName(db, r.actor_id), command: command.slice(0, 200), exit: typeof d.exit === 'number' ? d.exit : null, refused: typeof d.refused === 'string' }
}

export function adminToolView(db: Database, t: TeamCliTool, addCheck: TeamCliCheck | null = null): TeamCliAdminTool {
  const e = catalogEntry(t.catalogId)!
  const by = t.addedBy ? userName(db, t.addedBy) : null
  return {
    id: t.catalogId as TeamCliToolId, name: e.name, vendor: VENDOR[t.catalogId], state: t.state, version: t.version, catalogVersion: pinOf(t.catalogId)?.version ?? null,
    sizeBytes: t.sizeBytes, error: t.error, access: t.integrationId ? accessOf(db, t.integrationId) : { everyone: false, groups: [], users: [] },
    addedBy: t.addedBy && by ? { id: t.addedBy, name: by } : null, addedAt: t.addedAt, plain: t.plainEnv, lastRun: lastRun(db, t.catalogId), addCheck,
  }
}

/** a refusal of the service in the person's language (the web reads params.reason) */
function refusal(err: unknown): never {
  if (err instanceof HttpError) throw err
  if (err instanceof TeamCliError) {
    if (err.reason === 'forbidden') fail('forbidden')
    const code = err.reason === 'not_found' ? 'not_found' : err.reason === 'exists' || err.reason === 'busy' ? 'conflict' : 'validation'
    fail(code, undefined, { params: { reason: err.reason } })
  }
  return fail('validation', undefined, { params: { reason: 'token_line' } })
}

const checkView = (r: ToolRunResult): TeamCliCheck => {
  const out = [r.stdout ?? '', r.stderr ?? ''].map((s) => s.trim()).filter(Boolean).join('\n')
  return { ok: r.ok, output: out.length > CHECK_OUTPUT_MAX ? `${out.slice(0, CHECK_OUTPUT_MAX)}\n…` : out, refused: r.refused ?? null }
}

export function registerTeamCliRoutes(kit: RouteKit, ctx: AppContext) {
  const db = ctx.db
  // an install a restart cut short: failed with plain words, so its page offers Try again instead of waiting for ever
  resetInterruptedInstalls(db)
  /** the check command tried right after an add, by tool (this process only) */
  const addChecks = new Map<string, TeamCliCheck>()
  const view = (t: TeamCliTool) => adminToolView(db, t, addChecks.get(t.catalogId) ?? null)
  const svc = () => integrationsOf(ctx)
  const installCtx = (): InstallContext => { const c = srtConfig(); return { base: c.base, id: c.id, teamRoot: ctx.config.teamRoot, system: c.system, platform: serverToolPlatform() } }
  const runCtx = () => { const c = srtConfig(); return { base: c.base, id: c.id, teamRoot: ctx.config.teamRoot, system: c.system, platform: serverToolPlatform() } }
  /** the tool of an address, as the admin page names it */
  const toolOf = (id: string): CatalogId => {
    const e = catalogEntry(id)
    if (!e || !getTool(db, e.id)) fail('not_found', undefined, { params: { reason: 'not_found' } })
    return e!.id
  }
  const mustRun = async () => { const why = await teamCliUnavailable(db); if (why) fail('unavailable', undefined, { params: { reason: 'unavailable', why } }) }
  /** the install in the background: outside this request's managing context, never failing the request */
  const installLater = (id: CatalogId, by: string, tryToken = false) => {
    addChecks.delete(id)
    runUnmanaged(() => {
      void (async () => {
        const t = await installTeamTool(db, installCtx(), id, by)
        // a new tool: its token tried once with the check command (runTool's check mode, every gate), shown on its page
        if (tryToken && t?.state === 'ready') {
          try { addChecks.set(id, checkView(await checkTeamTool(db, { ...runCtx(), token: (rowId, env) => svc().cliToken(rowId, env) }, { byUserId: by, catalogId: id }))) } catch { /* no check to show */ }
        }
      })().catch(() => { /* the row says failed */ })
    })
  }

  kit.handle(API.myTeamCliTools, ({ auth }) => ({
    items: cliToolsFor(db, auth.user.id).map((t) => ({ id: t.entry.id as TeamCliToolId, name: t.entry.name, vendor: VENDOR[t.entry.id], addedBy: userName(db, t.tool.addedBy) })),
  }))

  kit.handle(API.teamCliTools, async ({ auth }) => {
    if (!isToolManager(db, auth.user.id)) fail('forbidden')
    const unavailable = await teamCliUnavailable(db)
    return {
      unavailable,
      catalog: shippedCatalog().map((e) => ({ id: e.id as TeamCliToolId, name: e.name, vendor: VENDOR[e.id], version: pinOf(e.id)!.version, plainFields: [...PLAIN_ENV[e.id]] })),
      // the tools the team has, in the catalog's order (an unshipped one an older build added stays, to be removed)
      tools: CATALOG.flatMap((e) => listTools(db).filter((t) => t.catalogId === e.id)).map(view),
    }
  })

  kit.handle(API.addTeamCliTool, async ({ c, auth, body }) => {
    const locale = c.get('locale')
    const e = catalogEntry(body.tool)
    // refused before the token is opened: not an admin, an unshipped tool, a server that cannot run tools
    if (!isToolManager(db, auth.user.id)) fail('forbidden')
    if (!e?.shipped) fail('validation', undefined, { params: { reason: 'not_shipped' } })
    await mustRun()
    const token = (await unsealOrFail(credentialsOf(ctx), body.token, 'integration.secret', locale)).trim()
    let t: TeamCliTool
    try { t = startAddTeamTool(db, svc(), { byUserId: auth.user.id, catalogId: e!.id, token, plainEnv: body.plain, access: body.access, locale }) } catch (err) { return refusal(err) }
    installLater(e!.id, auth.user.id, true)
    return view(t)
  })

  kit.handle(API.installTeamCliTool, async ({ auth, params }) => {
    const id = toolOf(params.tool)
    await mustRun()
    let t: TeamCliTool
    try { t = checkReinstall(db, { byUserId: auth.user.id, catalogId: id }) } catch (err) { return refusal(err) }
    installLater(id, auth.user.id)
    return view({ ...t, state: 'installing', error: null })
  })

  kit.handle(API.replaceTeamCliToken, async ({ c, auth, params, body }) => {
    const id = toolOf(params.tool)
    if (!isToolManager(db, auth.user.id)) fail('forbidden')
    // the team's dev environment off, or a server that cannot run tools: said in words first (runTool refuses too)
    await mustRun()
    const token = (await unsealOrFail(credentialsOf(ctx), body.token, 'integration.secret', c.get('locale'))).trim()
    try {
      const r = checkView(await replaceTeamToken(db, svc(), runCtx(), { byUserId: auth.user.id, catalogId: id, token }))
      if (r.ok) addChecks.delete(id)
      return r
    } catch (err) { return refusal(err) }
  })

  kit.handle(API.setTeamCliAccess, ({ c, auth, params, body }) => {
    const id = toolOf(params.tool)
    try { setTeamToolAccess(db, svc(), { byUserId: auth.user.id, catalogId: id, access: body.access, locale: c.get('locale') }) } catch (err) { return refusal(err) }
    return view(getTool(db, id)!)
  })

  kit.handle(API.testTeamCliTool, async ({ auth, params }) => {
    const id = toolOf(params.tool)
    if (!isToolManager(db, auth.user.id)) fail('forbidden')
    await mustRun()
    try { return checkView(await checkTeamTool(db, { ...runCtx(), token: (rowId, env) => svc().cliToken(rowId, env) }, { byUserId: auth.user.id, catalogId: id })) } catch (err) { return refusal(err) }
  })

  kit.handle(API.removeTeamCliTool, ({ auth, params }) => {
    const id = toolOf(params.tool)
    try { removeTeamTool(db, svc(), srtConfig().base, { byUserId: auth.user.id, catalogId: id }) } catch (err) { return refusal(err) }
    addChecks.delete(id)
  })
}
