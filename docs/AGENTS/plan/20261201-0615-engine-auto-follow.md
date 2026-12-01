# Follow new Claude Code and Codex releases automatically, and make a pin reach the servers

- Date (UTC): 2026-12-01 06:15
- Branch: `feat/engine-auto-follow`
- Status: part 1 built (owner OK 2026-12-01); parts 2 and 3 stay plan items (security review and the owner's choice)
- Where: `.github/workflows/engine-follow.yml` (new), `scripts/ci/engine-follow.ts` (new), `tests/engine/`,
  `native/cmd/mycel-ctl/` (part 2). Why: the Claude Code pin sat at 2.1.305 from 10-21 to 12-01 while 2.1.333 came out,
  and a moved pin never reached an installed server (see docs/REPOSITORY-RULES.md).
- Version impact: part 1 none (CI and tests only; no user-visible change, so no changes/ file). Part 2 patch: installed Linux servers get the kit's pinned engines
  with an app update. Part 3 (optional) minor: the office Mac stops its own Claude Code from updating itself, which
  the person can see.

## Goal

1. Every day CI notices a newer Claude Code or Codex CLI. It runs the part of the engine gate that needs no person and
   no login, then opens either a bump PR (green) or an issue with the failing output (red).
2. A bump that is merged and released reaches potenlab.trina.app and customer servers through the normal update, with
   the same checks the installer uses and a fail-safe way back.
3. Optional: the office Mac can be pinned too.

## What can run in CI and what cannot (the honest version)

How the gate authenticates today:
- `ci.yml` (header): "Real-engine tests (Claude Code / Codex logins, model calls) never run here: they need the
  owner's accounts". No workflow has an Anthropic or OpenAI secret.
- `scripts/linux/ci-local.sh` T3 (installed-mode lockdown) is skipped until L25 exists.

Anthropic's terms (memory: Trina has no Claude login of its own and does not pay for customers' usage) mean CI must
not hold a Claude subscription login or a setup-token. Codex is the same: the real Codex lockdown runs on the owner's
ChatGPT login.

| Gate step | Login? | In CI? |
|---|---|---|
| `lockdown-claude-subagents.ts`, plain and `--oauth` | no: scripted fake model; the subscription token is fake | yes. It runs the real binary under the sandboxed launcher. It runs on macOS (sandbox-exec) today, so first check whether it runs on Linux with bwrap; if not, use a `macos-15` runner |
| `lockdown-claude.ts` (init event, traps, real model) | yes: a real Claude login | **no**, as it is. See the new test below |
| NEW `lockdown-claude-init.ts`: the same init and plugin checks as lockdown-claude.ts against `tests/lib/fake-anthropic.ts`, with the CLAUDE.md / AGENTS.md / settings / hook traps | no | yes. The init event (tools, mcp_servers, skills, slash_commands, plugins, permissionMode) comes before any model answer. On 12-01 this check alone caught `cc-plugin-privacy` and `cc-plugin-verbs` in 2.1.333 |
| `claude-login-real.ts` up to the paste prompt | no: it cancels before sign-in | macOS runner only (sandbox-exec). On 12-01 it caught the short sign-in link in 2.1.330+ |
| one real `setup-token` sign-in | a person | **never** in CI: the PR is labelled for it |
| `lockdown-codex.ts` (real model) | yes: ChatGPT login | **no** |
| `managed-real.ts` (real Codex, fake Responses service) | no | yes, on Linux or macOS. It is red on the current pin (see Risks), so it is fixed first |
| Codex catalog (`lock-engines.ts --codex-models`) | needs a `models_cache.json` fetched with an account | **no**. CI runs `codex debug models --bundled` (no login) and compares its slugs and fields with the locked catalog. A new model or a new tool field shows up as "catalog needs a refresh by a person" in the PR |
| `engine-prompt-pin`, `engine.test.ts`, `turn-*` | no: fake engines | yes, but they do not run the engine binary, so they only guard the code |
| `lock-engines.ts` (gpg manifest, GitHub digests) | no | yes |

So the PR the workflow opens is never "ready". It is labelled `engine-bump` and `needs-human-login-check`. Its body
lists what a person must still run on the office Mac:
- `lockdown-claude.ts` on the real login;
- the one real setup-token sign-in;
- `lockdown-codex.ts`;
- the Codex catalog from a real `models_cache.json`.

The merge rules stay as they are: batch, queue, review.

## Part 1: the daily workflow

`.github/workflows/engine-follow.yml`
- `on: schedule` (daily, 21:30 UTC = 06:30 KST) plus `workflow_dispatch` with an optional engine and version.
- `permissions: contents: read` at the workflow level. A job gets `pull-requests: write` / `issues: write` only where it
  needs it.
- No `uses: ./.github/workflows/…` call, so `workflow-permissions.test.ts` has nothing new to check. Its test of the
  whole set still runs.
- `concurrency: engine-follow`, not cancelled.

Jobs:
1. `check` (ubuntu-24.04, contents: read):
   - `bun scripts/ci/engine-follow.ts check` reads Claude Code from `downloads.claude.ai/claude-code-releases/stable`
     (on 12-01 that was 2.1.330, while `latest` was 2.1.333). It uses the same host as the lock, not npm. Following
     `stable` instead of `latest` is the recommendation: fewer bumps, each one already a week old. Codex comes from the
     GitHub release list; it skips pre-releases and `-alpha`.
   - It compares them with versions.json.
   - It stops quietly when there is nothing new, or when an open PR or issue already names that version.
   - Outputs: `claude`, `codex`.
2. `gate-linux` (ubuntu-24.04, contents: read, needs check):
   - typecheck, the native build, then `lock-engines.ts` into a temporary lock.
   - `managed-real.ts` on the new Codex.
   - The engine-touching unit tests: engine-prompt-pin, engine, turn-*, a-admin, g-bundle-linux, proxy-codex,
     proxy-subscription.
   - `lockdown-claude-subagents.ts`, plain and `--oauth`, if it runs on Linux.
3. `gate-mac` (macos-15, contents: read, needs check, only when Claude moved):
   - `lockdown-claude-init.ts`, `lockdown-claude-subagents.ts` plain and `--oauth`, and `claude-login-real.ts` up to the
     paste prompt.
   - Uses the hosted runner, about 15 min per new Claude version. Memory notes the hosted macOS minutes are short;
     Claude ships almost daily, so ~1 run a day.
4. `report` (ubuntu-24.04, needs gate-*, `if: always()`):
   - green: `engine-follow.ts pr` commits versions.json, engines.lock.json and the docs' pin numbers on
     `chore/engine-follow-<engine>-<version>`. It opens a PR into dev with labels `engine-bump` and
     `needs-human-login-check`. The body has the changelog summary, the risky items (below) and the person's checklist.
   - red: it opens or updates ONE issue per engine version, labelled `engine-bump-blocked`. The issue holds each failing
     check line, cut to 300 characters per detail; tokens and URLs with `code=`/`state=` are blanked.
   - Permissions: `contents: write`, `pull-requests: write`, `issues: write` on this job only.
   - Secrets: none. `GITHUB_TOKEN` only, and nothing is printed from it.
   - Note: a PR opened with `GITHUB_TOKEN` starts no `pull_request` workflows, so `ci.yml` does not run on it.
     Either the person pushes once (or closes and reopens it), or we add a GitHub App token later (a new secret: owner's
     call). This plan uses `GITHUB_TOKEN`.

Changelog summary (`engine-follow.ts summary`):
- Claude Code: `CHANGELOG.md` of anthropics/claude-code between the pins.
- Codex: the GitHub release bodies `rust-v*` between the pins.
- Each item is flagged by keyword families with what they touch:
  - flags we pass (the list is read from `server/src/engine/claude.ts` / `codex.ts`)
  - tool names
  - `built-in` / `plugin` / `mod`
  - `stream-json` / `init`
  - `permission`
  - `compact`
  - `subagent` / `Agent`
  - `WebSearch` / `web`
  - `setup-token` / `sign-in link`
  - `session` / `transcript` / `resume`
  - Codex `models_cache` / `catalog` / `feature` / `sandbox` / `exec`
- No model call. The reviewer reads the flagged list, never only the summary.

Secrets in logs: none are used. The tests already print no tokens (claude-login-real prints the address only). The
report step also blanks `sk-ant-…`, `oat0…` and `code=`.

Not touched: `.github/workflows/dev-build.yml`, `ci.yml`, release workflows.

## Part 2: a pin must reach the servers (the normal update installs the kit's engines)

Today `mycel-ctl update` (the feed or timer) switches the app and root files. It never touches
`app/engines/<name>/current`. Only `install-linux.sh install|update|repair --engine X` replaces an engine
(docs/INSTALL-LINUX.en.md "any engine named with --engine"). So a merged bump reaches only new installs and Docker
image rebuilds, never potenlab.trina.app or a customer server that updates by itself.

Proposal (in `native/cmd/mycel-ctl/update.go`, root side, while the server still runs):
1. After the new bundle verifies (its manifest signs `engines.lock.json`, the codex catalog is in the bundle), for each
   engine in `root/install.json` `engines`:
   - Compare the lock's sha256 with the installed `app/engines/<n>/current/<n>`. Same: nothing to do.
   - Different: stage the engine. Take it from the hosted cache `/var/cache/mycel-engines` (hosted tenants), else
     download the lock's https URL with the same address rule.
   - Check SHA-256 and size against the lock.
   - Check that it is an ELF of this arch.
   - Run `--version` as the engine account in bwrap with no network and `DISABLE_AUTOUPDATER=1`. Same as
     `engine_version` in install-linux.sh, ported to Go.
   - The version must equal the lock's. A hosted tenant refuses a mismatch; a self-install keeps the old engine and says
     so in update status.
   - Write it to `app/engines/<n>/<sha12>/<n>` (axserver:axagent 750, fsync), not yet `current`. Codex also gets the
     bundle's `model_catalog.json` next to it.
2. The switch: when it switches `app/current`, it also flips `app/engines/<n>/current` by an atomic rename
   (`.current-install`, as install-linux.sh). Both happen in the stop window.
   - It keeps the previous `<sha12>` folder and writes `previous` into `root/engines-previous.json`.
3. Fail-safe:
   - The bootstrap's engine check (native/cmd/mycel-bootstrap/enginecheck.go, QA TC-3523) already decides whether the
     new version is kept. If it rolls back the app version, it also flips each engine back to the `<sha12>` in
     `engines-previous.json`.
   - A download, hash or `--version` failure never switches anything: the update goes on with the old engine and
     reports `engine_update_failed` (Admin › System and `mycel-ctl status`).
   - The existing prune keeps the old engine folders a day after `current` moves away. That stays.
4. Outside the update window and during an answer: same rules as the app (it waits for a quiet moment).
5. Docker: unchanged. The entrypoint already runs the installer with `--engine` on a new image.
6. Office Mac and dev: not part 2 (see part 3).
7. Tests:
   - Go unit tests next to update_test.go: same sha means no-op; a bad hash means no switch; a version mismatch keeps
     the old engine (self) and fails a hosted tenant; a rollback flips the engine back.
   - One `tests/install/linux` run: install with the old lock, update to a kit with a new lock, then roll back.
8. Docs: INSTALL-LINUX (en/ko) "Updates" says the engines now follow the kit. CONNECTIONS.md is not touched (no
   connection mode changes).

This is the part that makes a pin matter. It is root update code, so it needs a security review before it merges.

## Part 3 (optional): pin the office Mac

Today `office-install.sh` takes whatever `claude` it finds (scripts/office/office-install.sh:113-133) and never checks
the version. That is the Mac user's own native install, which updates itself whenever the person runs `claude` in
Terminal. The server's own turns pass `DISABLE_AUTOUPDATER=1`, but the binary on disk still moves.

Proposal:
- `office-install.sh` and the office update check `claude --version` against the kit's `app/versions.json`. On a
  mismatch they print the one command that installs the pin (`claude install <pin>` / `install.sh | bash -s <pin>`) and
  stop on a first install. On an update they warn, as Linux self-install does today.
- Turning off the user's autoupdater: write `"autoUpdates": false` with `DISABLE_AUTOUPDATER=1` in the `env` of the
  user's `~/.claude/settings.json`, which `claude` reads. Only with the flag `--pin-claude`; the default stays as today.
  Keep a backup and an `--unpin-claude` that undoes it.
- Cost to the person: their own interactive `claude` on that Mac stops updating itself. They miss fixes and new
  features until the office update moves the pin, and `claude update` by hand would move it again (the next office
  update warns). On a dedicated office Mac (what OFFICE.md asks for) the cost is small. On a person's own Mac it is real,
  so it stays opt-in.

## Steps (after review)

1. Fix the two red checks on the current pin first (Risks), so a green gate means something.
2. `tests/engine/lockdown-claude-init.ts` (fake model, init and plugin checks), plus a unit test of its pure parts.
3. `scripts/ci/engine-follow.ts` (check / summary / pr / issue) with unit tests, run on fixtures, never the network.
4. `.github/workflows/engine-follow.yml`; `workflow-permissions.test.ts` stays green.
5. Part 2 in mycel-ctl, with its tests and the docs, as its own PR.
6. Part 3 only if the owner says yes.

## Decisions

- New: `docs/decisions/20261201-engine-auto-follow.md`. It records that CI never holds a Claude or ChatGPT login, the
  bump PR is never ready without a person's login check, and engines follow the kit on update.

## Risks

- **Two gate checks are red on the current pin 2.1.305 / 0.163.0 already (found 12-01).**
  - `lockdown-claude-subagents.ts` "rounds: a child's 5 rounds under a main limit of 2" (n=2 on 2.1.305, 2.1.330 and
    2.1.333).
  - `managed-real.ts` "only team MCP, web search and inert built-ins": Codex now offers a `web` namespace with `run` in
    `additional_tools`, on 0.163.0 too.
  - An auto-follow gate is worthless while they are red. Fix them first, or have a person decide that each is
    acceptable.
- A daily macOS job uses hosted macOS minutes.
- A bump PR opened by `GITHUB_TOKEN` gets no CI until someone pushes.
- Part 2 changes root update code: security review, and a Linux install test with rollback.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/workflow-permissions.test.ts`, the new unit tests, one
`workflow_dispatch` run on a fork branch before the schedule is on, and Go tests for part 2.

## Result

Part 1, as built:
- `.github/workflows/engine-follow.yml`:
  - runs daily at 21:30 UTC, plus `workflow_dispatch` (force a version; `dry_run` defaults to on);
  - check (ubuntu) → gate (macos-15, one job per engine) → report (ubuntu, the only job with write access).
  - The schedule runs main's copy of the file against dev's pins and code (`TARGET_REF`).
- `scripts/ci/engine-follow.ts`: `check` (Claude `stable`, Codex latest release), `fetch` (checked binaries),
  `prepare`, `summary` and `redact`. `scripts/ci/engine-follow-report.sh` opens the draft PR or the issue.
- **Gate:**
  - Claude: the sub-agent lockdown with and without `--oauth`, the sign-in up to the paste prompt, the engine unit
    tests. A new built-in plugin fails here as well, because the server stops a turn whose init lists one.
  - Codex: `managed-real.ts` and the engine unit tests.
  - Codex catalog: CI has no account, so the catalog comes from `codex debug models --bundled`. The PR says a person
    replaces it with one from an account.
- **`managed-real.ts` was red on the pin 0.163.0** (see Risks). It now allows exactly `web.run`, which this managed turn
  has on purpose, and checks the team namespace against what the server's tool connection actually served the turn,
  captured when the bridge connected, instead of a stale table. 19/19 on 0.163.0 and on 0.172.0.
- **This repository does not let Actions open PRs** (`can_approve_pull_request_reviews: false`, the same setting). The
  report job still pushes the branch, tries `gh pr create --draft`, and otherwise opens an issue with the compare link.
  Either way a person pushes once to start CI, because a GITHUB_TOKEN change starts none. Turning the setting on is the
  owner's call.
- **`workflow_dispatch` needs the file on the default branch (main).** The proof was a temporary `push` trigger on this
  branch, run dry and removed before the PR. It forced Claude Code 2.1.333; the check found Codex 0.172.0 itself.
  - Run 46645057632 showed the pipeline works end to end. Its gates were red because the macOS runner lacked pandoc,
    and the Codex fixtures hard-coded the pin; both are fixed.
  - Run 46651614966: Codex 0.172.0 gate green (managed-real 19/19, engine unit tests 188/0), and the report printed
    the draft PR it would open.
  - Run 46655776511: Claude Code 2.1.333 gate green (sub-agent lockdown 41/41 plain and `--oauth`, sign-in up to the
    paste prompt passed, engine unit tests 188/0). Its Codex job got no hosted macOS arm64 runner ("capacity
    constraints"), which is GitHub's side.
- `lock-engines.ts` sends the job token to GitHub's API: anonymous calls from a hosted runner hit the rate limit (403).
- Not touched: `dev-build.yml`, `ci.yml`, release workflows. Parts 2 and 3 below stay plan items.
