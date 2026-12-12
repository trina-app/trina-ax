# Team CLI tools: Vercel CLI ships (read-only in v1)

- Date (UTC): 2026-12-12 11:13
- Branch: `feat/team-cli-vercel-shipped`
- Status: done
- Where: `server/src/devenv/team-cli/`, the admin page's recipe, tests. Why: the Vercel CLI was held back until the
  spike's check 3 passed (plan [20261210-1714-team-cli-tools](20261210-1714-team-cli-tools.md), PR 2
  [20261211-0010-team-cli-run](20261211-0010-team-cli-run.md)); it has now passed.
- Version impact: minor. An owner or admin can add a fourth team CLI tool (Vercel), a new user-visible feature.

## Goal

Owners and admins can add the Vercel CLI as a team tool, and the AI can read the team's Vercel deployments, projects and
domains through it, like gh, wrangler and supabase today: read-only, the token added at the proxy only.

Check 3 passed on linux/arm64 with a real token (vercel 68.9.0); checks 1-7 all pass. The requests the CLI made:
`GET api.vercel.com /v2/user` (injected), `GET /v6/deployments` (injected), `GET /teams/team_<id>` (refused: not on the
list), `GET vercel.com /.well-known/openid-configuration` (plain, no header), `POST /login/oauth/token/introspect`
(refused).

## Scope

In:
- `shipped: true` for vercel, with v1 read-only subcommands in `argv.ts` (until now vercel had none, so it could never
  run): `whoami`, `list`/`ls` (a project name, `--all`, `--environment`, `--status`, `--meta`, `--limit`, `--next`,
  `--json`), `inspect <deployment>` (not `--logs`, `--json`, `--wait`), `project list|ls` (no `--json`),
  `domains list|ls`, `teams list|ls` (so the AI can find the slug for `--scope`). `--scope <team>` (`-S`) on each, so a token that reaches more than one team can pick one.
- The HTTP allowlist cut to reads, like the other three: the deploy, promote, alias and delete rules (written before v1
  was read-only) go; the GET rules narrow to the paths these subcommands read.
- The admin page's Vercel recipe (Account Settings › Tokens; scope one team; 90 days) with a warning like Supabase's:
  Vercel tokens have no read-only setting.
- Tests, docs/CONNECTIONS.md, a `changes/` note.

Out: deploys and every other write (they need folder access, a later PR), `vercel logs` and `inspect --logs`, `env ls`.

## Decisions on the allowlist

- `GET /teams/*` (no version prefix) is **allowed**. The CLI resolves its scope (`getScope`: the user's
  `defaultTeamId`, or `--scope`) with `GET /teams/<id or slug>`; the old rule `/v*/teams/**` never matched this path, so
  the spike saw it refused. It returns the team's own metadata (id, slug, name, plan, the caller's membership): no
  secret, read-only, and the scope lookup is what makes `ls` and `project ls` show the team's resources by name. Only
  one segment: `/teams/<id>/members` (email addresses), `/spend`, `/request` stay off. `GET /v*/teams` and
  `/v*/teams/*` stay for the same lookup on versioned paths; the old `/v*/teams/**` narrows to those.
- `POST /login/oauth/token/introspect` stays **refused**. The CLI calls it only when `GET /v2/user` says the token is
  invalid, to see whether it is an app (OAuth) token; a team token from the recipe is a personal-scope token, so the
  read commands passed without it. Allowing it would send the real header to a token endpoint no read needs.
- `vercel.com` stays a plain host (no header): the CLI reads its OpenID configuration there.
- Second-wall denies added for the reads v1 leaves out, as gh's run logs are denied: build and runtime logs
  (`/v*/deployments/*/events`, `/v*/projects/*/deployments/*/runtime-logs`), the protection-bypass endpoint
  (`/v*/projects/*/protection-bypass`), team members and the team's spend. A project's body (allowed for `project
  list`) holds its bypass secrets and deploy-hook links too: only the subcommand list (a table, no `--json`) keeps them
  out, so a later `project inspect` or project JSON needs a new review.

## Steps

1. This plan (first commit).
2. `catalog.ts`: shipped, the narrowed allowlist and denies. `argv.ts`: the vercel subcommands. `tool.ts`: one prompt
   line (no linked project: name the project; `--scope` for the team).
3. Admin recipe and warning in six languages; tests (catalog, argv, admin, run, web e2e count); CONNECTIONS.md;
   `changes/team-cli-vercel-shipped.md`.
4. Rerun the spike on linux/arm64 with the real token and the extra reads (`project ls`, `domains ls`, `inspect` of the
   first deployment, if any) to confirm the narrowed list.

## Risks

- A Vercel token cannot be limited to reads: the proxy's allowlist and the subcommand list are the only walls. Both hold
  (checks 6 and 7), and the recipe says so.
- No migration.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `tests/unit/team-cli-*.test.ts`,
`CHROME_BASE=origin/dev MIGRATIONS_BASE=origin/dev bun run check:prepush`, the spike on linux/arm64.

## Result

Built as planned, plus a decision file ([20261212-team-cli-vercel-shipped](../../decisions/20261212-team-cli-vercel-shipped.md)).
The spike, rerun on linux/arm64 with the narrowed list and the real token: checks 1-7 pass. Check 3 read `whoami`,
`ls`, `project ls`, `domains ls` and `teams ls`: `GET /v2/user`, `/teams/team_<id>` (now injected), `/v6/deployments`, `/v2/teams`,
`/v9/projects`, `/v5/domains`. The introspection POST appeared only in check 2 (the canary token, which Vercel refuses),
as the CLI's source says, and stayed refused. The test account has no deployment, so `inspect` was not run; its paths
(`/v13/deployments/<id or host>`, `/builds`) come from the CLI's source. Review: `teams list` added for `--scope`,
`inspect --wait` and the unused `/aliases` rule dropped.
