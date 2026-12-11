// The team's CLI tools (docs/AGENTS/plan/20261210-1714-team-cli-tools.md section 7, docs/AGENTS/plan/20261211-0342-
// team-cli-admin.md): an owner or admin adds a catalog tool (GitHub CLI, Cloudflare Wrangler, Supabase CLI) once for
// the team with the team's token and an access rule; members' AI runs it on the team server (the AI tool team_cli).
// Admin › Connected apps › CLI tools manages them; Settings › Connectors lists, read-only, the ones a person may use.
// The token is sealed in the browser (shared/src/api/credentials.ts SealedSecret, purpose 'integration.secret') and is
// never sent back.
import { z } from 'zod'
import { endpoint, empty } from './endpoint'
import { SealedSecret } from './credentials'
import { IntegrationAccess } from './integrations'

/** The catalog's tools (server/src/devenv/team-cli/catalog.ts). 'vercel' is in the catalog but not shipped yet: it is
 * never listed, and adding it is refused. */
export const TeamCliToolId = z.enum(['gh', 'wrangler', 'supabase', 'vercel'])
export type TeamCliToolId = z.infer<typeof TeamCliToolId>
export const TeamCliState = z.enum(['installing', 'ready', 'failed', 'removing'])
export type TeamCliState = z.infer<typeof TeamCliState>

/** Why this server runs no team CLI tool now: `flag` the server has no dev environment, `off` the team's dev environment
 * is off (an admin turns it on in Admin › Team settings), `platform` this server cannot run them (not Linux x64 or arm64,
 * or its sandbox is not ready). */
export const TeamCliUnavailable = z.enum(['flag', 'off', 'platform'])
export type TeamCliUnavailable = z.infer<typeof TeamCliUnavailable>

/** A catalog tool an admin may add: its id, its name, the service whose token it runs as, its pinned version and the
 * plain (non-secret) values it takes. */
export const TeamCliCatalogItem = z.object({
  id: TeamCliToolId,
  name: z.string(),
  vendor: z.string(),
  version: z.string(),
  plainFields: z.array(z.string()),
})
export type TeamCliCatalogItem = z.infer<typeof TeamCliCatalogItem>

/** The tool's last run (from the audit log): who, when, which words, how it ended. */
export const TeamCliLastRun = z.object({
  at: z.string(),
  by: z.string().nullable(),
  command: z.string(),
  /** the exit code; null when it timed out or was refused */
  exit: z.number().nullable(),
  refused: z.boolean(),
})
export type TeamCliLastRun = z.infer<typeof TeamCliLastRun>

/** What the tool's check command (`gh auth status`, `wrangler whoami`, `supabase projects list`) printed, cleaned of the
 * token. `ok`: it ended with exit code 0. */
export const TeamCliCheck = z.object({ ok: z.boolean(), output: z.string(), refused: z.string().nullable() })
export type TeamCliCheck = z.infer<typeof TeamCliCheck>

/** One team tool as an owner or admin sees it. Never its token. */
export const TeamCliAdminTool = z.object({
  id: TeamCliToolId,
  name: z.string(),
  vendor: z.string(),
  state: TeamCliState,
  /** the installed (or being installed) version */
  version: z.string(),
  /** the catalog's pinned version: Update when it differs */
  catalogVersion: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  /** why the install failed, in the install's words */
  error: z.string().nullable(),
  access: IntegrationAccess,
  addedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  addedAt: z.string(),
  plain: z.record(z.string(), z.string()),
  lastRun: TeamCliLastRun.nullable(),
  /** the check command tried once with the token right after the tool was added (kept until the server restarts, the
   * token is replaced or the tool is installed again); null when there is none */
  addCheck: TeamCliCheck.nullable(),
})
export type TeamCliAdminTool = z.infer<typeof TeamCliAdminTool>

export const TeamCliAdminList = z.object({
  /** null: this server runs the team's tools now; else why not (and nothing can be added) */
  unavailable: TeamCliUnavailable.nullable(),
  catalog: z.array(TeamCliCatalogItem),
  tools: z.array(TeamCliAdminTool),
})
export type TeamCliAdminList = z.infer<typeof TeamCliAdminList>

/** A tool a person may ask the AI to use: read-only for them. `addedBy`: the name of the admin whose token it runs as. */
export const TeamCliMemberTool = z.object({ id: TeamCliToolId, name: z.string(), vendor: z.string(), addedBy: z.string().nullable() })
export type TeamCliMemberTool = z.infer<typeof TeamCliMemberTool>

const PlainValues = z.record(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/), z.string().trim().min(1).max(128))
export const TeamCliAddInput = z.object({ tool: TeamCliToolId, token: SealedSecret, plain: PlainValues.default({}), access: IntegrationAccess.optional() }).strict()
export type TeamCliAddInput = z.input<typeof TeamCliAddInput>


/** Why an admin action was refused (params.reason of the 4xx): the web says it in the person's language. */
export const TEAM_CLI_REFUSALS = ['unavailable', 'not_shipped', 'exists', 'not_found', 'busy', 'token_line', 'token_check', 'plain'] as const
export type TeamCliRefusal = typeof TEAM_CLI_REFUSALS[number]

export const TEAM_CLI = {
  myTeamCliTools: endpoint({ method: 'GET', path: '/api/team-cli-tools', auth: 'user', owner: 'B', response: z.object({ items: z.array(TeamCliMemberTool) }), summary: 'The team\'s CLI tools I may ask the AI to use (read-only; none for a guest or while the team\'s dev environment is off). Never a token.' }),
  teamCliTools: endpoint({ method: 'GET', path: '/api/admin/team-cli-tools', auth: 'admin', owner: 'B', response: TeamCliAdminList, summary: 'The team\'s CLI tools with their state, version, who may use them and their last run; the catalog an admin may add from; why this server cannot run them, if it cannot. Never a token.' }),
  addTeamCliTool: endpoint({ method: 'POST', path: '/api/admin/team-cli-tools', auth: 'admin', owner: 'B', status: 201, body: TeamCliAddInput, response: TeamCliAdminTool, summary: 'Add a catalog tool for the team with its token (sealed for integration.secret), its plain values and who may use it; it installs in the background (state installing, then ready or failed). Audited.' }),
  installTeamCliTool: endpoint({ method: 'POST', path: '/api/admin/team-cli-tools/:tool/install', auth: 'admin', owner: 'B', response: TeamCliAdminTool, summary: 'Install the catalog\'s pinned version again: Update when it differs from the installed one, Try again after a failed install. In the background. Audited.' }),
  replaceTeamCliToken: endpoint({ method: 'PUT', path: '/api/admin/team-cli-tools/:tool/token', auth: 'admin', owner: 'B', body: z.object({ token: SealedSecret }).strict(), response: TeamCliCheck, summary: 'Replace the tool\'s token: tried first with the tool\'s check command on the team server, saved only when that works (else the old token stays and the output says why). Audited.' }),
  setTeamCliAccess: endpoint({ method: 'PUT', path: '/api/admin/team-cli-tools/:tool/access', auth: 'admin', owner: 'B', body: z.object({ access: IntegrationAccess }).strict(), response: TeamCliAdminTool, summary: 'Change who may use the tool (groups and people that exist). Audited.' }),
  testTeamCliTool: endpoint({ method: 'POST', path: '/api/admin/team-cli-tools/:tool/test', auth: 'admin', owner: 'B', response: TeamCliCheck, summary: 'Run the tool\'s check command with the team\'s token on the team server and return what it printed, cleaned of the token. Audited as a run.' }),
  removeTeamCliTool: endpoint({ method: 'DELETE', path: '/api/admin/team-cli-tools/:tool', auth: 'admin', owner: 'B', response: empty, status: 204, summary: 'Remove the tool: its token, install and every person\'s Always for it. Audited.' }),
} as const
