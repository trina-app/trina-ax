# The Vercel CLI ships as a team CLI tool, read-only, with the scope lookup GET /teams/<id> on its list

- Date: 2026-12-12
- Status: accepted
- Supersedes: none (fills "vercel until its check 3 passes" of [20261210-team-cli-store](20261210-team-cli-store.md))
- Branch: feat/team-cli-vercel-shipped (plan [20261212-1113-team-cli-vercel-shipped](../AGENTS/plan/20261212-1113-team-cli-vercel-shipped.md))

- **Ask:** turn on the Vercel CLI now that the spike's check 3 passed with a real token (vercel 68.9.0, linux/arm64).
- **Rule:**
  1. vercel is `shipped`, read-only like gh, wrangler and supabase: `whoami`, `list`/`ls`, `inspect` (no `--logs`,
     `--json`, `--wait`), `project list` (no `--json`), `domains list`, `teams list`, each with `--scope`
     (`server/src/devenv/team-cli/argv.ts`).
  2. Its HTTP allowlist holds only the GETs those read. The deploy, promote, alias and delete rules written before v1
     became read-only are gone.
  3. `GET /teams/*` (no version in the path) is on the list: the CLI's scope lookup by team id or slug, the team's own
     metadata. One segment only: members, invites and spend under it are denied.
  4. `POST /login/oauth/token/introspect` stays off: the CLI calls it only when the token was refused, and no read
     needs it.
  5. Build and runtime logs and the protection-bypass endpoint are denied as a second wall, as gh's run logs are. A
     project's body (`GET /v9/projects`, `/v9/projects/<id>`, both allowed) also holds its bypass secrets and
     deploy-hook links: only the subcommand list keeps them out of the output (`project list` prints a table). Any
     later `project inspect`, or JSON output of a project, needs a new review.
- **Why:** the old rule `/v*/teams/**` never matched the unversioned lookup, so the spike saw it refused. Team metadata
  holds no secret, and without it the CLI cannot name the team's scope. Vercel tokens have no read-only setting, so the
  proxy's list and the subcommand list are the walls; the admin recipe says so.
