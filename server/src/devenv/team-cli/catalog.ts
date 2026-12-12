// The catalog of team CLI tools (docs/AGENTS/plan/20261210-1714-team-cli-tools.md): the only tools an owner or admin
// can add for the team in v1. Each entry holds where the program comes from (its pin is in pins.json, written by
// scripts/team-cli/catalog-bump.ts), the token's environment name and the fixed FAKE token the tool's process gets in
// its place, the fixed environment (base URLs, telemetry and update checks off), the hosts a run may reach, the vendor
// hosts it never may, and the HTTP allowlist under which the sandbox's proxy sets the real Authorization header
// (srt-tool.mjs toolDecision). The allowed subcommands and their flags come with the run path (PR 2).
//
// A tool that fails the spike (tests/linux/team-cli-spike.ts, the seven checks of the plan's section 5) is not listed
// here as `shipped`; there is no mode that puts the real token into a tool's environment.

export type CatalogId = 'vercel' | 'wrangler' | 'gh' | 'supabase'
export type ToolPlatform = 'linux-x64' | 'linux-arm64'
export const TOOL_PLATFORMS: readonly ToolPlatform[] = ['linux-x64', 'linux-arm64']

export type ToolSource =
  | { type: 'npm'; package: string; /** the program, relative to the install folder */ bin: string }
  | {
    type: 'binary'
    assetUrl: (version: string, platform: ToolPlatform) => string
    checksumsUrl: (version: string) => string
    /** the repository whose GitHub artifact attestations sign the archives, or null when the vendor publishes none */
    attestationRepo: string | null
    /** the program inside the unpacked archive */
    bin: (version: string, platform: ToolPlatform) => string
  }

/** One rule of a tool's HTTP allowlist: a method (or '*') and a path pattern. In a pattern `*` is one path segment
 * (no `/`) and a trailing `**` is any rest; the query is never part of the match. */
export interface HttpRule { method: string; path: string }

export interface CatalogEntry {
  id: CatalogId
  name: string
  source: ToolSource
  /** the environment variable the tool reads its token from */
  tokenEnv: string
  /** a well-formed fake token: the tool's own format checks pass, printing it reveals nothing; the same everywhere */
  fakeToken: string
  /** set in every tool run, so neither a planted .env nor the caller can redirect the API or turn telemetry on */
  fixedEnv: Record<string, string>
  /** names removed from a tool run's environment */
  unsetEnv: string[]
  /** the hosts the proxy sets the real Authorization header for (HTTPS only, and only on httpAllow) */
  injectHosts: string[]
  /** every host a tool run may reach (injectHosts included) */
  hosts: string[]
  /** vendor hosts that are user-controlled sinks: refused even if a tool asks */
  refusedHosts: string[]
  /** method+path rules that get the real header; anything else to an inject host is refused with 403 */
  httpAllow: HttpRule[]
  /** rules that win over httpAllow */
  httpDeny: HttpRule[]
  /** the tool's GraphQL endpoint on an inject host: a POST there gets the header only when its body only reads
   * (srt-tool.mjs graphqlReadOnly) */
  graphql?: string
  /** the hosts its install reaches */
  installHosts: string[]
  /** a read-only command that proves a token works (Replace token tries it before saving) */
  check: string[]
  /** false until the spike passed on linux-x64, linux-arm64 and the Docker direct path */
  shipped: boolean
}

// The pins and the npm tools' committed lockfiles are imported, so the server bundle carries them (a release bundle has
// no server/src/devenv/team-cli/ folder to read at run time: 0.48.1-dev, every admin and AI call failed with ENOENT).
// The lockfiles come in as text: install.ts checks their bytes against the pin's SHA-256 and writes them as they are.
// scripts/team-cli/catalog-bump.ts writes these files (in the source tree, never at run time).
import PINS_DATA from './pins.json' with { type: 'json' }
import VERCEL_PACKAGE from './locks/vercel/package.json' with { type: 'text' }
import VERCEL_LOCK from './locks/vercel/package-lock.json' with { type: 'text' }
import WRANGLER_PACKAGE from './locks/wrangler/package.json' with { type: 'text' }
import WRANGLER_LOCK from './locks/wrangler/package-lock.json' with { type: 'text' }

/** An npm tool's committed package.json and package-lock.json, byte for byte (catalog-bump.ts writes them) */
export const LOCKFILES: Readonly<Partial<Record<CatalogId, { packageJson: string; lock: string }>>> = {
  vercel: { packageJson: VERCEL_PACKAGE as unknown as string, lock: VERCEL_LOCK as unknown as string },
  wrangler: { packageJson: WRANGLER_PACKAGE as unknown as string, lock: WRANGLER_LOCK as unknown as string },
}

export interface Pin {
  version: string
  /** npm: the root package's dist.integrity, the same as the lockfile's */
  integrity?: string
  /** npm: SHA-256 of locks/<id>/package-lock.json */
  lockSha256?: string
  /** binary: the archive per platform */
  assets?: Partial<Record<ToolPlatform, { url: string; sha256: string }>>
}
export type Pins = Partial<Record<CatalogId, Pin>>

const NO_TELEMETRY = { NO_UPDATE_NOTIFIER: '1', DO_NOT_TRACK: '1', CI: '1' }
// the registry, and Sigstore's TUF root that `npm audit signatures` needs to verify provenance attestations (without it:
// "Failed to download", spike 2026-12-10)
const NPM_INSTALL_HOSTS = ['registry.npmjs.org', 'tuf-repo-cdn.sigstore.dev']
const GITHUB_RELEASE_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']

export const CATALOG: readonly CatalogEntry[] = [
  {
    id: 'gh',
    name: 'GitHub CLI',
    source: {
      type: 'binary',
      assetUrl: (v, p) => `https://github.com/cli/cli/releases/download/v${v}/gh_${v}_linux_${p === 'linux-x64' ? 'amd64' : 'arm64'}.tar.gz`,
      checksumsUrl: (v) => `https://github.com/cli/cli/releases/download/v${v}/gh_${v}_checksums.txt`,
      attestationRepo: 'cli/cli',
      bin: (v, p) => `gh_${v}_linux_${p === 'linux-x64' ? 'amd64' : 'arm64'}/bin/gh`,
    },
    tokenEnv: 'GH_TOKEN',
    fakeToken: `ghp_${'0'.repeat(36)}`,
    fixedEnv: { ...NO_TELEMETRY, GH_HOST: 'github.com', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', GH_PROMPT_DISABLED: '1', GH_SPINNER_DISABLED: '1', GH_TELEMETRY: 'false' },
    unsetEnv: ['GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_REPO', 'GH_EDITOR', 'GH_BROWSER', 'GH_PAGER', 'GH_DEBUG'],
    // v1 reads only: no uploads.github.com (release assets are uploaded there; nothing read-only needs it)
    injectHosts: ['api.github.com'],
    hosts: ['api.github.com'],
    refusedHosts: ['gist.github.com', 'gist.githubusercontent.com', 'raw.githubusercontent.com', '*.github.io', 'objects.githubusercontent.com', 'codeload.github.com'],
    // a first cut; the spike records the paths the allowed subcommands use and this list becomes exactly those
    // v1 gh only reads (docs/AGENTS/plan/20261211-0010-team-cli-run.md): GETs, and GraphQL documents that only query
    httpAllow: [
      // the API root: `gh auth status` reads the token's scopes from its headers
      { method: 'GET', path: '/' },
      { method: 'GET', path: '/user' },
      { method: 'GET', path: '/repos/*/*' },
      { method: 'GET', path: '/repos/*/*/**' },
      { method: 'POST', path: '/graphql' },
    ],
    graphql: '/graphql',
    httpDeny: [
      { method: '*', path: '/gists' },
      { method: '*', path: '/gists/**' },
      { method: '*', path: '/user/keys' },
      { method: '*', path: '/user/keys/**' },
      { method: '*', path: '/user/gpg_keys/**' },
      { method: '*', path: '/repos/*/*/actions/secrets' },
      { method: '*', path: '/repos/*/*/actions/secrets/**' },
      { method: '*', path: '/repos/*/*/actions/variables' },
      { method: '*', path: '/repos/*/*/actions/variables/**' },
      { method: '*', path: '/repos/*/*/hooks' },
      { method: '*', path: '/repos/*/*/hooks/**' },
      { method: '*', path: '/repos/*/*/keys/**' },
      { method: '*', path: '/repos/*/*/actions/workflows/*/dispatches' },
      { method: 'DELETE', path: '/repos/*/*' },
      { method: 'GET', path: '/repos/*/*/actions/runs/*/logs' },
      { method: 'GET', path: '/repos/*/*/actions/jobs/*/logs' },
      { method: 'GET', path: '/repos/*/*/actions/runs/*/attempts/*/logs' },
      { method: '*', path: '/repos/*/*/actions/organization-secrets' },
      { method: '*', path: '/repos/*/*/actions/organization-secrets/**' },
      { method: '*', path: '/repos/*/*/actions/organization-variables' },
      { method: '*', path: '/repos/*/*/actions/organization-variables/**' },
      { method: '*', path: '/repos/*/*/environments/*/secrets' },
      { method: '*', path: '/repos/*/*/environments/*/secrets/**' },
      { method: '*', path: '/repos/*/*/environments/*/variables' },
      { method: '*', path: '/repos/*/*/environments/*/variables/**' },
      { method: '*', path: '/repos/*/*/dependabot/secrets' },
      { method: '*', path: '/repos/*/*/dependabot/secrets/**' },
      { method: '*', path: '/repos/*/*/codespaces/secrets' },
      { method: '*', path: '/repos/*/*/codespaces/secrets/**' },
    ],
    installHosts: GITHUB_RELEASE_HOSTS,
    check: ['auth', 'status'],
    // the spike passed on linux-arm64 and linux-x64 (#1373); read-only in v1
    shipped: true,
  },
  {
    id: 'vercel',
    name: 'Vercel CLI',
    source: { type: 'npm', package: 'vercel', bin: 'node_modules/.bin/vercel' },
    tokenEnv: 'VERCEL_TOKEN',
    fakeToken: '0'.repeat(24),
    fixedEnv: { ...NO_TELEMETRY, VERCEL_TELEMETRY_DISABLED: '1' },
    unsetEnv: ['VERCEL_ORG_ID', 'VERCEL_PROJECT_ID', 'NOW_TOKEN', 'VERCEL_API'],
    injectHosts: ['api.vercel.com'],
    hosts: ['api.vercel.com', 'vercel.com'],
    refusedHosts: ['*.vercel.app', '*.now.sh'],
    // v1 reads only (docs/AGENTS/plan/20261212-1113-team-cli-vercel-shipped.md): exactly what whoami, list, inspect,
    // project list, domains list and teams list read. A project's body (GET /v9/projects, /v9/projects/<id>) holds its
    // protection-bypass secrets and deploy-hook links: only the subcommand list keeps them out (project list prints a
    // table, no --json); a later project inspect or JSON output of a project needs a new review. The CLI resolves its scope (the user's default team, or --scope) with
    // GET /teams/<id or slug>, without a version: the team's own metadata, nothing secret; never its members or spend.
    // POST /login/oauth/token/introspect (only after /v2/user calls the token invalid) stays off the list.
    httpAllow: [
      { method: 'GET', path: '/v*/user' },
      { method: 'GET', path: '/teams/*' },
      { method: 'GET', path: '/v*/teams' },
      { method: 'GET', path: '/v*/teams/*' },
      { method: 'GET', path: '/v*/deployments' },
      { method: 'GET', path: '/v*/deployments/*' },
      { method: 'GET', path: '/v*/deployments/*/builds' },
      { method: 'GET', path: '/v*/projects' },
      { method: 'GET', path: '/v*/projects/*' },
      { method: 'GET', path: '/v*/domains' },
    ],
    httpDeny: [
      { method: '*', path: '/v*/env' },
      { method: '*', path: '/v*/env/**' },
      { method: '*', path: '/v*/projects/*/env' },
      { method: '*', path: '/v*/projects/*/env/**' },
      { method: '*', path: '/v*/user/tokens' },
      { method: '*', path: '/v*/user/tokens/**' },
      { method: '*', path: '/v*/integrations/**' },
      // a project's bypass-secret endpoint (the project body itself: see above); build and runtime logs (they may print a secret, as gh's run logs are denied)
      { method: '*', path: '/v*/projects/*/protection-bypass' },
      { method: '*', path: '/v*/projects/*/protection-bypass/**' },
      { method: 'GET', path: '/v*/deployments/*/events' },
      { method: 'GET', path: '/v*/deployments/*/events/**' },
      { method: '*', path: '/v*/projects/*/deployments/*/runtime-logs' },
      // a team's members (their email addresses), invites and spend
      { method: '*', path: '/teams/*/**' },
      { method: '*', path: '/v*/teams/*/**' },
    ],
    installHosts: NPM_INSTALL_HOSTS,
    check: ['whoami'],
    // checks 1-7 passed on linux-arm64 (check 3 with a real token, vercel 68.9.0); read-only in v1
    shipped: true,
  },
  {
    id: 'wrangler',
    name: 'Cloudflare Wrangler',
    source: { type: 'npm', package: 'wrangler', bin: 'node_modules/.bin/wrangler' },
    tokenEnv: 'CLOUDFLARE_API_TOKEN',
    fakeToken: '0'.repeat(40),
    fixedEnv: { ...NO_TELEMETRY, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_API_BASE_URL: 'https://api.cloudflare.com/client/v4'},
    unsetEnv: ['CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL', 'CF_API_TOKEN', 'CF_API_KEY', 'CF_EMAIL', 'WRANGLER_LOG_PATH', 'CLOUDFLARE_ENV'],
    injectHosts: ['api.cloudflare.com'],
    hosts: ['api.cloudflare.com'],
    refusedHosts: ['*.workers.dev', '*.pages.dev', 'dash.cloudflare.com', 'sparrow.cloudflare.com'],
    // v1 reads only (docs/AGENTS/plan/20261211-0010-team-cli-run.md): deploys need folder access, a later PR
    httpAllow: [
      { method: 'GET', path: '/client/v4/user' },
      { method: 'GET', path: '/client/v4/user/tokens/verify' },
      { method: 'GET', path: '/client/v4/memberships' },
      { method: 'GET', path: '/client/v4/accounts' },
      { method: 'GET', path: '/client/v4/accounts/*' },
      // exactly what the v1 subcommands read (the spike's request log, 2026-12-11): the Worker list (names), a
      // Worker's version list, the KV namespaces and their key names (never a value), D1's databases
      { method: 'GET', path: '/client/v4/accounts/*/workers/scripts' },
      { method: 'GET', path: '/client/v4/accounts/*/workers/scripts/*/versions' },
      { method: 'GET', path: '/client/v4/accounts/*/storage/kv/namespaces' },
      { method: 'GET', path: '/client/v4/accounts/*/storage/kv/namespaces/*/keys' },
      { method: 'GET', path: '/client/v4/accounts/*/d1/database' },
      { method: 'GET', path: '/client/v4/accounts/*/d1/database/**' },
    ],
    httpDeny: [
      { method: '*', path: '/client/v4/user/tokens' },
      // every change of a token, and its value; `wrangler whoami` reads GET /user/tokens/verify (allowed above)
      { method: 'POST', path: '/client/v4/user/tokens/*' },
      { method: 'PUT', path: '/client/v4/user/tokens/*' },
      { method: 'PATCH', path: '/client/v4/user/tokens/*' },
      { method: 'DELETE', path: '/client/v4/user/tokens/*' },
      { method: '*', path: '/client/v4/user/tokens/*/**' },
      { method: '*', path: '/client/v4/accounts/*/tokens/**' },
      { method: '*', path: '/client/v4/accounts/*/workers/scripts/*/secrets' },
      { method: '*', path: '/client/v4/accounts/*/workers/scripts/*/secrets/**' },
      // a Worker's settings and a version's details hold its plain_text bindings (and its code): never with the header
      { method: '*', path: '/client/v4/accounts/*/workers/scripts/*/settings' },
      { method: '*', path: '/client/v4/accounts/*/workers/scripts/*/script-settings' },
      { method: 'GET', path: '/client/v4/accounts/*/workers/scripts/*/versions/*' },
      { method: 'GET', path: '/client/v4/accounts/*/workers/scripts/*/versions/*/**' },
      { method: 'GET', path: '/client/v4/accounts/*/workers/scripts/*/content' },
      { method: 'GET', path: '/client/v4/accounts/*/workers/scripts/*/content/**' },
      { method: '*', path: '/client/v4/accounts/*/workers/services/*/environments/*/settings' },
      { method: 'GET', path: '/client/v4/accounts/*/workers/services/*/environments/*/content' },
      { method: '*', path: '/client/v4/accounts/*/storage/kv/namespaces/*/values/**' },
      { method: '*', path: '/client/v4/accounts/*/storage/kv/namespaces/*/bulk/**' },
      { method: 'PATCH', path: '/client/v4/accounts/*/pages/projects/*' },
    ],
    installHosts: NPM_INSTALL_HOSTS,
    check: ['whoami'],
    // checks 1-7 passed on linux-arm64 (check 3 with a real read-only token) and 1, 2, 4-7 on linux-x64; read-only in v1
    shipped: true,
  },
  {
    id: 'supabase',
    name: 'Supabase CLI',
    source: {
      type: 'binary',
      assetUrl: (v, p) => `https://github.com/supabase/cli/releases/download/v${v}/supabase_${v}_linux_${p === 'linux-x64' ? 'amd64' : 'arm64'}.tar.gz`,
      checksumsUrl: (v) => `https://github.com/supabase/cli/releases/download/v${v}/checksums.txt`,
      attestationRepo: 'supabase/cli',
      bin: () => 'supabase',
    },
    tokenEnv: 'SUPABASE_ACCESS_TOKEN',
    fakeToken: `sbp_${'0'.repeat(40)}`,
    fixedEnv: { ...NO_TELEMETRY, SUPABASE_TELEMETRY_DISABLED: '1', SUPABASE_INTERNAL_TELEMETRY_DISABLED: '1' },
    unsetEnv: ['SUPABASE_API_URL', 'SUPABASE_DB_PASSWORD', 'SUPABASE_PROJECT_ID', 'SUPABASE_PROFILE'],
    injectHosts: ['api.supabase.com'],
    hosts: ['api.supabase.com'],
    refusedHosts: ['*.supabase.co', '*.supabase.in', 'supabase.com'],
    // v1 reads only. `supabase secrets list` stays out: GET /v1/projects/*/secrets returns 64-hex digests, not values
    // (checked with a real token, 2026-12-11), but v1 has no need for it
    httpAllow: [
      { method: 'GET', path: '/v1/projects' },
      { method: 'GET', path: '/v1/projects/*' },
      { method: 'GET', path: '/v1/projects/*/functions' },
      { method: 'GET', path: '/v1/projects/*/functions/*' },
      { method: 'GET', path: '/v1/projects/*/types/typescript' },
      { method: 'GET', path: '/v1/projects/*/branches' },
    ],
    httpDeny: [
      { method: '*', path: '/v1/projects/*/api-keys' },
      { method: '*', path: '/v1/projects/*/api-keys/**' },
      { method: '*', path: '/v1/projects/*/secrets' },
      { method: '*', path: '/v1/projects/*/secrets/**' },
      { method: '*', path: '/v1/projects/*/database/**' },
      { method: '*', path: '/v1/organizations/**' },
    ],
    installHosts: GITHUB_RELEASE_HOSTS,
    check: ['projects', 'list'],
    // checks 1-7 passed on linux-arm64 (check 3 with a real read-only token) and 1, 2, 4-7 on linux-x64; read-only in v1
    shipped: true,
  },
]

export const catalogEntry = (id: string): CatalogEntry | null => CATALOG.find((e) => e.id === id) ?? null

/** the pins (pins.json, bundled with the server) */
export function pins(): Pins {
  return PINS_DATA as Pins
}
export const pinOf = (id: CatalogId): Pin | null => pins()[id] ?? null

/** The policy srt-tool.mjs reads for one run (a JSON file in the run folder the sandbox cannot see): never the token. */
export function toolPolicy(e: CatalogEntry) {
  return { tool: e.id, injectHosts: e.injectHosts, httpAllow: e.httpAllow, httpDeny: e.httpDeny, ...(e.graphql ? { graphql: e.graphql } : {}) }
}
