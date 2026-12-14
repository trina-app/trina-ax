# Team CLI tools are catalog tools: pinned installs in their own sandbox, a fake token in the tool, the real header at egress

- Date: 2026-12-10
- Status: accepted (PR 1 of the plan: storage, install, spike; the run path and the admin page follow)
- Supersedes: none (fills the "Left out: team-wide CLI installs" of [20261206-paste-connect](20261206-paste-connect.md))
- Branch: feat/team-cli-store (plan [20261210-1714-team-cli-tools](../AGENTS/plan/20261210-1714-team-cli-tools.md), PR #1369;
  the owner, 2026-12-11: "검수하고 만들자"; reviews B- and B+ by the coordinator)

- **Ask:** an owner or admin adds a command-line tool once for the team, with its token, and every member's AI can run
  it on the team server with no install (the owner, 2026-12-11).
- **Rule:**
  1. v1 is a catalog of four tools: GitHub CLI, Vercel CLI, Cloudflare Wrangler, Supabase CLI
     (`server/src/devenv/team-cli/catalog.ts`). No custom npm package or binary in v1.
  2. Each is pinned in `server/src/devenv/team-cli/pins.json` by `scripts/team-cli/catalog-bump.ts`: npm tools by a
     committed lockfile (trust on first use: what the bump PR's reviewer saw), checked against the registry's integrity
     and `npm audit signatures`; binaries by sha256 per platform, checked against the vendor's checksums file and
     GitHub's artifact attestation (gh and supabase both publish one).
  3. A tool installs in an srt run of its own (`install.ts`): network only to the source's hosts, writing only a
     staging folder, `npm ci --ignore-scripts` from the committed lockfile or the pinned archive; the server then
     checks the sha256 or the lockfile, refuses links out of the tree, setuid bits and non-files, caps the size
     (400 MB a version, 2 GB for all), runs `--version` with no network, and only then moves it read-only into
     `<base>/devenv/team-tools/<id>/<version>`.
  4. A tool's process gets a fixed, well-formed fake token. `srt-tool.mjs` (srt's `network.filterRequest`, with
     `tlsTerminate`, `requireHostMatch`, `ambiguousRequestTarget: 'refuse'`, `stripResponseHeaders: ['set-cookie']`,
     `refuseOpaqueTunnels`, no plaintext header set) sets the real `Authorization` header only for the tool's inject
     hosts and only for a method and path on the tool's HTTP allowlist, with explicit denies that win (gists, keys,
     Actions secrets and variables, hooks, deleting a repository, token and env endpoints). srt's mask mode is not
     used: it would also rewrite request bodies. `tlsTerminate` is marked experimental in srt.
  5. A tool that fails any of the plan's seven spike checks on linux-x64, linux-arm64 or the Docker direct path is not
     shipped (`shipped: false` until then). There is no mode with the real token in a tool's environment.
  6. The table `team_cli_tools` (migration 710) holds install state; the token and access rule live in the tool's
     team connection, linked by the run path.
  7. Spike findings that bind the run path (PR 2): srt's `denyRead` does not reach `/proc/self/environ` inside its
     mount namespace, so the fake token is the only thing there (the host-side srt and wrapper are in another PID
     namespace and not readable); gh's reads and writes go through `POST /graphql`, which a method+path list cannot
     split into queries and mutations, so the run path parses GraphQL bodies and allows only the operations the
     allowed subcommands need; `npm audit signatures` needs Sigstore's TUF host (`tuf-repo-cdn.sigstore.dev`) in the
     install profile; wrangler tries `registry.npmjs.org` for its update check (refused) and `WRANGLER_LOG=warn`
     hides `--version`, so it is not set.
- **Why:** anyone who can make a general-purpose CLI run can usually read its token (templates, aliases, extensions,
  uploads, build hooks). A token the tool never holds, an allowlist of API calls the header is set for, and a short
  reviewed catalog keep the team token's reach to what the admin's token scope and the allowed calls permit.
- **Left out:** custom tools, per-member tokens, running a team tool on the person's own computer or a Mac team server,
  Supabase's `<ref>.supabase.co` hosts, `gh workflow run`, roll back, a registry "newer version" check.
- **Tests:** `tests/unit/team-cli-store.test.ts`; the spike `tests/linux/team-cli-spike.ts`
  (`bun tests/linux/team-cli-spike-run.ts linux/arm64`).
- **Version impact:** minor (a new table and a new kind of install; nothing visible until the admin page ships).
