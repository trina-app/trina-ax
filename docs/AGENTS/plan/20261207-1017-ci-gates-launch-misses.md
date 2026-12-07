# CI gates for the three launch-day misses: fresh-owner walk, new-team template freshness, one-time card placement

- Date (UTC): 2026-12-07 10:17. Revised after review: 2026-12-07
- Branch: `docs/plan-ci-gates-launch-misses` (this plan only). The work goes in the PRs listed in "PR split"
- Status: draft, review round 2. The coordinator settled the decisions for the owner on 2026-12-07 (see "Decisions
  taken")
- Where: trina-ax (`web/test/`, `desktop/e2e/`, `.github/workflows/`, `scripts/release/`, `shared/src/`) and
  trina-cloud (`src/fleet/`). Why: each miss reached users because nothing automatic looked at it (see
  docs/REPOSITORY-RULES.md)
- Version impact: none for the test, CI and release-script PRs (no app change). The trina-cloud PRs are CP changes
  (the CP has no app version). If the registry PR in item C has to move a one-time card, that move is a patch (a
  behaviour fix).

## Goal

On launch day (2026-12-07) three problems reached real users. Automation should have caught each of them:

1. **Two-step page during first setup.** A brand-new team owner got the two-step verification (step-up) page while
   going through sign-up → Welcome → connecting the team's Claude → Admin. The step-up had server unit tests, but no
   test walked a fresh owner on a real server with the real UI.
2. **Stale new-team template.** New teams were made from 0.38.3 while v0.43.0 was out, so new customers started five
   releases behind. Nothing raised an alert, and nothing switched the template after the team-image build.
3. **Misplaced desktop card.** The desktop's one-time Auto-mode question (#1200) floated on the empty page and popped
   up in chats at the wrong moment. Desktop e2e never checked where or when it appears.

This plan adds one automatic check for each miss (A, B, C) and a release gate (D) that will not publish without them.

## Scope

In: A, B, C and D below, each with its files, repo, CI cost and decision; the PR split is at the end.

Out:
- Fixing the product bugs themselves (Korean at setup, Welcome persistence, the card placement, and anything new these
  specs find). Those are separate fix PRs. While a bug is still open, its spec is red; see "Rollout and red specs".
- Walking the phone app's and the Chrome extension's one-time cards. They are in the registry and its guard (item C),
  but their walk is a later PR.

---

## A. Fresh-owner and member walk on a real server (trina-ax)

### Rule it enforces (decision A1, #1214)

Since docs/decisions/20261207-step-up-google-data-only.md (#1214), only contract endpoints tagged
`stepUp: 'google-data'` ask an owner or admin for a step-up. (`stepUp: 'method'` also asks: those are changes to the
person's own step-up methods, which the walk never touches.)

So the walk requires:
- **zero** `step_up_required` everywhere in setup, the Welcome, AI connect, the first chat, Admin and Settings;
- **exactly one expected step-up**, at the team Google-data action in step 6.

### The server: one per Playwright project, Drive seeded as "set up"

- **One server per project.** The worker fixture `realServer` (scope `worker`) starts its own team server for each
  Playwright project, with its own fresh data folder and a free port (never 19787). The server is
  `bun server/src/main.ts` in `dev` mode on 127.0.0.1, using the web build. Playwright never reuses a worker across
  projects, so every project starts from an empty database. The projects are:

  | Project | Spec | Viewport | Server |
  |---|---|---|---|
  | `owner-1440` | `fresh-owner.spec.ts` | 1440×900 | own server, own data folder |
  | `owner-390` | `fresh-owner.spec.ts` | 390×844 (touch) | own server, own data folder |
  | `member-1440` | `member.spec.ts` | 1440×900 | own server, own data folder |

  `workers: 1`, so the projects run one after another.
- **Step-up is on.** The fixture refuses to start when `MYCEL_DEV_NO_MFA` or `MYCEL_ADMIN_STEP_UP=off` is in its
  environment. (`bun run demo` and `ai:scenarios` set `MYCEL_DEV_NO_MFA=1`; a walk on those would pass while the bug is
  live.) Step 6 is the in-walk proof that the step-up is on.
- **Google Drive is seeded as set up (must-fix 1, option "seed").** The fixture writes a fake operator Drive client
  (`client.json` with a made-up client id and secret) and starts the server with `MYCEL_GOOGLE_DRIVE_CLIENT_FILE`
  pointing at it. The page then shows the Drive as "set by the server", as on a hosted server, where the hosting
  service's broker makes Drive configured from the start.
  - Before any test runs, the fixture checks once through the API that `driveAdminStatus.configured === true` and
    stops with a clear error otherwise.
  - If the client file alone does not make a 127.0.0.1 server "configured", the builder adds a test-only HTTP
    wrapper around `tests/lib/fake-drive-broker.ts` and sets `MYCEL_GOOGLE_DRIVE_BROKER_URL` to it instead. Either
    way the outcome is fixed: Drive configured, no network to Google.
  - Why seed, and not "Set up" (`setDriveClient`): the "Set up" form is refused without a public https address, so on
    127.0.0.1 it only proves the step-up through an error path. Seeding also matches a hosted team's real state, and
    in that state `useGoogleTeam()` calls `listDriveShares`. Two callers matter:
    - the Welcome's Tools step (`web/src/components/onboarding/ToolsStep.tsx` → `GoogleTeam.tsx:25`);
    - the chat's connect card (`ConnectCard.tsx`).

    **If those calls ask for the step-up, then a hosted new owner still gets the step-up page inside the Welcome
    after #1214.** The seeded walk tests exactly that case. On the code it looks likely, but nobody has seen it yet:
    the builder checks it first on a local server, and a hit gets its own fix PR (see "Rollout and red specs").
- **Nothing outside the machine.** No Claude or Codex login. AI-provider calls fail fast (no network in the job), and
  Slack and similar steps are skipped in the Welcome.

### `fresh-owner.spec.ts` (projects `owner-1440` and `owner-390`)

1. **Setup.** Open `/` and get sent to setup. Pick **한국어** in the setup language switcher, then fill in the team and
   the owner and submit.
2. **Every Welcome step**, in the order of the Welcome's own step list (`web/src/lib/welcome.ts`), so a new step is
   walked without a test change. Do each step's main action, or press Skip where it needs an outside account. The Tools
   step runs with Drive configured (see above).
3. **AI provider connect.** Enter a fake Anthropic API key on the Claude API-key form. Either a refusal or a save is
   fine; a step-up or a 5xx is not. Then open and close Codex's "Add account".
4. **First chat.** Send "안녕". With no working AI, the expected answer is the "no AI connection" card (#1215).
5. **Every Admin page and every Settings tab.** The list comes from the app's route tables:
   `web/src/lib/screens.ts`, `web/src/pages/admin/adminScreens.ts` and `web/src/pages/settingsTabs.ts`. The pages that
   read team Google data are left out here and visited in step 6. On each page check:
   - no LoadError boundary;
   - no console error;
   - no 5xx;
   - the heading is visible;
   - no horizontal scroll at 390.

   Take one screenshot per page, as an artifact.
6. **The one action that must ask.** Open Admin › Connectors › Google Drive. Its shares list calls `listDriveShares`
   (`GET /api/admin/google-drive/shares`, `stepUp: 'google-data'`). Check that:
   - the call answers 403 with `params.reason === 'step_up_required'`;
   - `[data-testid=step-up-dialog]` opens, with the first-time setup (the owner has no method);
   - after Cancel, the page still works.

   Steps 1–5 are not walked again after a new sign-in (cut in review).

### `member.spec.ts` (project `member-1440` only; 390 cut in review)

- **Owner fixture (must-fix 2).** The worker fixture `ownerReady` gets the team to the state it is in after a real
  owner's Welcome, using the API, never the UI. It runs on the `member-1440` project's own server and does this:
  1. reads the setup token the server printed at start (as `tests/e2e-ui/lib/dev.ts` does);
  2. posts the setup with a fictional team and owner (`acme`, `owner@example.test`, password from `crypto.randomUUID()`);
  3. signs the owner in;
  4. ends the Welcome (`POST` of the Welcome's done state);
  5. creates the member through the same endpoint Admin › Members uses (no step-up since #1214; the fixture fails if
     it gets one);
  6. returns `{ baseURL, owner, member: { username, firstPassword } }`.

  The spec does not depend on `fresh-owner.spec.ts` or on any run order.
- **The member walk**, in a fresh browser context:
  - sign in and set a new password;
  - Home, a new chat, Files, Projects, every Settings tab.

  It checks:
  - `/admin` shows the member's refusal page (not a step-up page);
  - zero `step_up_required`;
  - no 5xx;
  - the team's default language.

### Checks on every project

- **Step-up watch** (fixture `stepUpWatch`, shared by both specs). It records every response whose JSON has
  `params.reason === 'step_up_required'` and every time `[data-testid=step-up]` or `[data-testid=step-up-dialog]` is
  attached.
  - The allowed list is the contract's `stepUp: 'google-data'` endpoints, read from `shared/src/api/*`, not copied.
  - The only allowed hit is step 6's `listDriveShares`.
  - Any other hit fails the test, printing the endpoint name, the screen and a screenshot.
- **Language (today's QA walk).** After 한국어 at setup:
  - `document.documentElement.lang === 'ko'`, and one Korean string on the first page after setup;
  - the same after a reload, in a fresh context after sign-in (the account's language, `GET /api/me`), and on the
    Welcome.
- **Welcome persistence (today's QA walk).** Skip one step, then reload and open a second context. The step is still
  skipped, judged by the server's `GET /api/onboarding/welcome` and not only by localStorage `mycel.welcome.seen`.
  Finishing the Welcome stays finished after signing out and in again.
- **Contract guard (unit).** `tests/unit/step-up-scope.test.ts` fails when an endpoint outside #1214's Google-data list
  (or `method`) gets a `stepUp` tag. It runs in the unit shards.

### Flakes (must-fix 5)

- **Retries.** Playwright `retries: 1` in call mode (the release) and in the merge queue; `retries: 0` locally and on
  pull requests.
- **Reporting.** A test that passes only on its retry is **flaky**. The job stays green, and
  `scripts/ci/web-e2e-summary.ts` lists it under "Flaky" in the run summary, with its trace as an artifact.
- **In the release run:** a flaky test does not stop the release. The release owner reads the list and opens a QA row
  for each flaky test.
- **Second red:** a test that fails again on its retry is red, and nothing overrides it (see D).

### Reuse of the existing web e2e harness

- **Same setup as today's web e2e:** the same Playwright version, Chromium and phone fonts as
  `web/playwright.config.ts` and the `e2e-guard` job (`web/test/e2e/fonts/phone-font.conf`).
- **Shared base config:** the `use` block (trace on failure, clipboard, `mycel.joinInBrowser` storage) moves into
  `web/test/e2e/base-config.ts`, which both configs import.
- **Separate specs:** the new specs live in `web/test/real/`, so the mock suite and the feature map never load them.
- **Same helpers:** `web/test/e2e/helpers.ts`, `nav.ts` and the summary script `scripts/ci/web-e2e-summary.ts`.
- **Native build from the artifact.** The job does not rebuild the native code: it `needs: static` and downloads the
  `native-bin` artifact that `static` already uploads (`ci.yml`, about line 241).
- **Scripts:** `web/package.json` gets `"e2e:real": "bunx playwright test -c playwright.real.config.ts"`, and the
  root `package.json` gets `"e2e:fresh": "bun run build:web && bun run --cwd web e2e:real"`.

### Where it runs, and its cost

| Where | When | Gate |
|---|---|---|
| Merge queue (`merge_group`, non-docs entries) | every entry | advisory until 20 green in a row, then in `check` (decision A2) |
| Release (`ci.yml` called by `release.yml` with `ref`) | every release commit | **blocks** from day one: a failing called job fails `test`, and `publish` needs `test` |
| Push to dev | every push | report only |
| Pull request | only with `workflow_dispatch`, or paths: `server/src/auth/**`, `server/src/onboarding/**`, `server/src/integrations/google-*/**`, `shared/src/api/**`, `web/src/pages/Welcome.tsx`, `web/src/lib/welcome.ts`, `web/src/components/onboarding/**`, `web/src/components/integrations/**`, `web/src/pages/admin/**`, `web/src/components/stepup/**` | advisory |

- **Cost:** one job, `fresh-owner`, about **8–10 min** (no native build: the artifact). It starts after `static`
  and ends near the unit shards, so the queue's wall time does not grow. A queued entry goes from 12 jobs to 13, within
  the 60 concurrent jobs. Hosted minutes are free (public repo).

### Two extra legs (nice-to-haves taken)

- **Self-host leg (release only).** In call mode only, the `linux-install` job (T2, amd64 leg) runs `e2e:real` one
  more time, against the server it just installed with `install-linux.sh`: systemd, production mode, no dev flags.
  - It runs the `owner-1440` project only (`--project owner-1440`), with `E2E_BASE_URL` set so the fixture uses that
    server instead of starting its own.
  - Before the walk, the installed server gets a seeded Drive client through the same client-file variable.
  - Cost: about +4 min on a job that already runs in every release.
- **Hosted leg (after each QA deploy).** A new workflow, `.github/workflows/fresh-owner-qa.yml`, runs after a
  successful dev-build (`workflow_run`) and on `workflow_dispatch`. It walks qa.trina.app (QA-Acme, fictional) as an
  existing team: real TLS, `__Host-` cookies and the relay.
  - It skips setup and the Welcome, and runs steps 3–6 plus the member walk with QA-Acme test accounts.
  - The accounts come from environment `qa` secrets (`QA_OWNER_USER`, `QA_OWNER_PASSWORD`, `QA_MEMBER_USER`,
    `QA_MEMBER_PASSWORD`), set by the owner.
  - It is advisory and leaves no data behind (no shares are made; step 6 is cancelled).
  - The release checklist asks for its last run to be green on the commit being released, or on a newer one.
  - `dev-build.yml` itself is not changed.

### Files (trina-ax, A)

| File | Change |
|---|---|
| `web/test/real/fixtures.ts` | New: `realServer` (per project, Drive seed, MFA-on guard, `E2E_BASE_URL`), `ownerReady`, `stepUpWatch`, route-table walk |
| `web/test/real/fresh-owner.spec.ts`, `web/test/real/member.spec.ts` | New |
| `web/playwright.real.config.ts`, `web/test/e2e/base-config.ts` | New config with the three projects; `retries` from `CI_MODE`; shared `use` block |
| `web/package.json`, `package.json` | `e2e:real`, `e2e:fresh` |
| `.github/workflows/ci.yml` | Job `fresh-owner` (needs `static`, uses `native-bin`); the release-only step in `linux-install` |
| `.github/workflows/fresh-owner-qa.yml` | New (hosted leg) |
| `scripts/ci/web-e2e-summary.ts` | "Flaky" section |
| `tests/unit/step-up-scope.test.ts`, `tests/unit/ci-fresh-owner.test.ts` | Step-up contract guard; the job keeps both MFA variables unset, and the spec walks the route tables |
| `docs/RELEASE-CI.md` | New section "17. Fresh-owner walk" |

---

## B. New-team template freshness (trina-cloud first, then trina-ax)

### Why it lagged

Auto mode (`src/fleet/template-sync.ts`) already runs this chain:

> feed → verify → install on every host → throwaway check team → switch

But the setting has been **fixed** since 11-29: 0.23.1, then 0.38.3 by hand on 12-05. Nothing checks how far a fixed
template is behind. Auto mode also waits for the release's rollout (internal wave baked, or wave `all`), and with
releases every day each rollout is superseded before it gets that far.

### B1 (decided): auto mode with new readiness

Set the setting back to `auto`. A release becomes the new-team template only when **all** of these hold:

1. it is stable, not halted, not yanked;
2. its team image is signed and verified (AMI, Lightsail for each region, qcow2);
3. it is installed on **every active paid host**: `templatesOnEveryHost`, the 11-28 rule (no switch before every host
   has it);
4. **(must-fix 4)** it is installed on **every active free-pool host** too. Today the qcow2 for the free Proxmox host
   is a side pass (`installQcowOnFreeHosts`), which `templatesOnEveryHost` does not count (`template-sync.ts` header,
   lines ~29–35). A switch could therefore send new free teams to `template_missing`.
   - New: the switch step requires `freeHostsHave(candidate)`. It is true when the plan has no active free host
     (`CP_FREE_PLAN` off, or no host in the free pool), or when every active free-pool host reports the template.
   - The free side pass keeps installing as now. While it has not succeeded, the candidate waits in `verifying`/`held`
     with the reason "무료 호스트에 템플릿이 아직 없어요". It is never switched.
   - A failed free install raises a warning, as today. The lag alert below then catches a long wait.
5. the throwaway check team boots, enrolls, and reports app and relay healthy.

It no longer waits for the existing teams' rollout. A new team has no data to lose, and the check team is a real
canary for that path. A halt or a yank switches back (`guardCurrent`, already there).

### Lag alert (CP)

- **Task:** a scheduler task `template-lag` runs every 15 min. Let `kit` be
  `templateKitVersion(currentTemplate(cp))` and `newest` be `newestStable`.
- **When it fires:** `kit < newest` for more than **8 h** after `newest` was published.
- **What it says:** a critical alert, "새 팀 템플릿이 최신 판보다 늦어요: <kit> < <newest>, <h>시간". It goes through
  `cp.alerts.critical`, which reaches Discord.
- **Repeats:** it stays open, is raised again every 6 h while it lasts, and resolves itself when the template catches
  up.
- **Exemptions:**
  - the newest release is halted or yanked;
  - an operator set `template_hold_until`, with a reason. **Capped at 72 h** (nice-to-have taken): the API refuses a
    longer hold, a renewal needs a new reason, and the alert comes back when the hold ends.
- **Ops card:** "새 팀 템플릿" shows "behind by X releases / Y hours" and any hold with its reason and end.

### Public read (decision B2)

- **Endpoint:** `GET /api/public/new-team-template` → `{ templateVersion, kitVersion, mode, since }`.
- **Limits:** read only, no team or host data, cached 60 s.
- **Who reads it:** only the post-publish check below. The hourly GitHub cron was cut in review: the CP alert is the
  standing check.

### Release-side check (trina-ax)

- **Script:** `scripts/release/post-publish.ts template <version> [--within 8h]` reads the endpoint and the tag time.
  - If the window is over and the template's kit is still older than `<version>`, it exits 1 with a loud `::error`.
  - Inside the window it prints "waiting (Xh left)".
  - The `artifacts` subcommand was cut in review; the release session keeps its own artifact checks.
- **When it runs:** the release checklist (docs/RELEASE-CI.md §1) runs it at tag + 8 h.

### Files (B)

| Repo | File | Change |
|---|---|---|
| trina-cloud | `src/fleet/template-lag.ts` (new), scheduler registration, ops routes and card, public route | lag alert, hold capped at 72 h, endpoint |
| trina-cloud | `src/fleet/template-sync.ts` | readiness without the rollout wait; `freeHostsHave` before the switch |
| trina-cloud | tests for template-lag and template-sync | thresholds, exemptions, hold cap, alert reopens; auto switches without a baked rollout; **no switch while a paid or an active free host lacks the template**; free plan off = no wait |
| trina-cloud | new-team template runbook | auto vs fixed, hold, alert |
| trina-ax | `scripts/release/post-publish.ts` (`template` only), `tests/unit/release-post-publish.test.ts` | new |
| trina-ax | `docs/RELEASE-CI.md` §1, §10 | checklist line; "the template follows the release within 8 h" |

---

## C. One-time cards: placement and timing (trina-ax)

### Registry

A new file, `shared/src/ui/one-time-cards.ts`, holds one list. Each entry is:

```ts
{ id, surface: 'desktop' | 'web' | 'mobile' | 'extension',
  testId, kind?,                 // how a test finds it
  seenKey,                       // the storage-key CONSTANT that records "shown" (imported, not a string copy)
  trigger,                       // the one event that may show it
  anchor, placement: 'inside' | 'above' | 'below' | 'overlay-of-anchor',
  never: ['empty-page', 'chat-open', 'chat-scroll', 'navigation', 'app-start'] }
```

- **First entries:**
  - desktop: the Auto-mode one-time question (`desktop/src/ui/terminal.ts` `autoCard`, `q.autoFirst`);
  - web: the Auto-mode intro (`autoMode.introSeen`), the me-hint, the first web-push ask, the Welcome, the team goal,
    the demo limit.

  The PR reads each card's real trigger and anchor from its code.
- **Scope:** `web/src`, `desktop/src`, `mobile/src` and `chrome-extension/src` are all in the registry and its guard.
  Walking the `mobile` and `extension` cards is out of scope for now: their entries carry `walk: 'later'`, and the guard
  allows that only for those two surfaces.

### Registry guard (nice-to-have taken: storage-key constants, not a regex)

`tests/unit/one-time-cards-registry.test.ts` uses the TypeScript compiler API.

1. **Find the keys.** It finds every module-level string constant that the four source trees pass to a storage call:
   - `localStorage` / `sessionStorage` `getItem` and `setItem`;
   - the app's settings helpers;
   - the desktop's stored-state calls;
   - `AsyncStorage` / `SecureStore` on the phone;
   - `chrome.storage` in the extension.

   It also flags a storage call with an inline string literal. Such keys must become constants, so nothing hides from
   the scan.
2. **Classify each key.** Every key constant must be either:
   - a `seenKey` in the registry, or
   - in an explicit `NOT_ONE_TIME` list in the same file, each with a one-line reason (for example "a draft", "a
     language").

A new one-time card cannot ship without its trigger and anchor.

### One spec that walks every registered card

Steps for each entry, on a fresh home or data folder:

1. **Never phase.** Open the empty page, open a chat, scroll it, open three other chats, go Home → Files → back, and
   restart. After each action, check with `expect.poll` for 2 s that the card is **not attached**.
2. **Trigger.** Cause the entry's trigger (for the Auto-mode question, a run request from the fake team server). It
   must show **once**.
3. **Bounding box (decision C1, the only gate).**
   - `inside`: the card's box lies inside the anchor's box.
   - `above`/`below`: it touches the anchor's top or bottom edge within 16 px.
   - Always: fully in the viewport, and not over the composer or the sidebar unless `overlay-of-anchor`.

   One screenshot is saved as an artifact; there are no pixel diffs.
4. **After.** Answer the card, repeat the never phase including a restart, and check that it never comes back.

Where it runs:

| Surface | Spec | Runs in | Cost |
|---|---|---|---|
| desktop, macOS | `desktop/e2e/one-time-cards.spec.ts` | existing `e2e-mac` (`ci.config.ts`) | +2–3 min |
| desktop, Linux | same | existing Linux subset (`linux.config.ts`) | +2–3 min |
| **desktop, Windows (must-fix 7)** | same, plus `smoke.spec.ts` | **new** job `e2e-windows` in `desktop.yml` (`windows.config.ts`) | ~15 min (one new job; PRs that touch the desktop, and dev push) |
| web | `web/test/e2e/one-time-cards.spec.ts` | the `e2e-guard` set | +~1 min |

- **The Windows job** runs on windows-2025, as the existing `windows-install` job does. It gets the fake team names by
  appending to `C:\Windows\System32\drivers\etc\hosts`, a throwaway user data folder (`MYCEL_DESKTOP_USER_DATA`), and
  the same web build and fixtures.
- **Anything Mac-only in the spec is a bug** (owner, 12-03 rule), not a skip.

### Files (C)

| File | Change |
|---|---|
| `shared/src/ui/one-time-cards.ts` | New registry |
| `tests/unit/one-time-cards-registry.test.ts` | New guard (compiler API) |
| `desktop/e2e/one-time-cards.spec.ts`, `desktop/e2e/helpers.ts` (`expectAnchored`) | Walk and box helper |
| `desktop/e2e/fake-team-server.ts` | Sends one run request on demand |
| `desktop/e2e/linux.config.ts`, `desktop/e2e/windows.config.ts` (new) | Add the spec; the Windows subset |
| `.github/workflows/desktop.yml` | Job `e2e-windows` |
| `web/test/e2e/one-time-cards.spec.ts`, `web/package.json` (`e2e:guard`) | Web walk |
| `docs/RELEASE-CI.md` §12, §14 | Mention the spec and the Windows job; first remove the duplicate copy of sections 11–14 (lines ~951–1240) |

---

## D. Release gate (trina-ax)

### Calling jobs (must-fix 3)

`desktop.yml` gets `workflow_call` with the inputs `ref` and `only: e2e-linux | e2e-mac | e2e-windows`. `release.yml`
gets three calling jobs, one per OS, each running only its e2e job:

| Job in `release.yml` | Calls | Can the tag line skip it? |
|---|---|---|
| `desktop-e2e-linux` | `desktop.yml` `only: e2e-linux` | **never** |
| `desktop-e2e-windows` | `desktop.yml` `only: e2e-windows` | **never** |
| `desktop-e2e-mac` | `desktop.yml` `only: e2e-mac` | yes, with `Desktop-e2e: linux-only` (decision D1) |

- **What `publish` needs:** `publish.needs` lists all three. Its `if:` requires success for Linux and Windows, and for
  macOS it requires success **or** `needs.prepare.outputs.desktop_e2e_mac_required == 'false'`.
- **How the tag line works:**
  - The macOS e2e gets one "Re-run failed jobs" first. If it is still red, or gets no runner, the release owner may
    put the line `Desktop-e2e: linux-only` with one line of reason in the tag message.
  - `prepare` reads it as it reads `Windows: yes|no`, and sets `desktop_e2e_mac_required=false`.
  - A tag already pushed is moved to the same commit with the line (admin-only), which starts a new run.
  - The GitHub Release says "macOS desktop e2e was not run: <reason>".
- **Unit test:** `tests/unit/ci-release-gates.test.ts` checks that:
  - `publish.needs` always has `desktop-e2e-linux`, `desktop-e2e-windows` and `test`;
  - the `if:` never lets the tag line skip Linux or Windows;
  - `ci.yml`'s call mode includes `fresh-owner`.
- **Cost:** per release, macOS ~25 min, Linux ~12 min, Windows ~15 min, in parallel with the Mac app build, which takes
  longer. 1–2 releases a day.

### `office_only` reruns (must-fix 6)

`release.yml`'s `office_only` dispatch skips `test` and `build-linux` (lines ~251, ~549) and republishes only the
office feed (the desktop apps). The rules:

- **The desktop gates run in `office_only` too.** All three calling jobs have no `office_only` skip, and `publish`
  needs them in both modes. An `office_only` run is exactly a desktop publish, so it must pass the desktop e2e.
- **Fresh-owner (A) is proven by the first run.** In `office_only`, `prepare` checks that the server feed for the tag's
  channel already names this version (`server/stable.json` or `server/beta.json` `version == VERSION`). That file is
  written only by a non-`office_only` `publish`, and that `publish` needed `test`, which included `fresh-owner`. If it
  does not match, `prepare` fails with "office_only before the first release run passed its tests". So a dispatch can
  never publish an untested commit.
- `tests/unit/ci-release-gates.test.ts` covers both rules.

### When a gate finds a real bug at release time (must-fix 5)

- **No override.** The only allowed skip is the macOS line above; there is none for A, C-Linux or C-Windows.
- **Fix path:** the release is not published. A fix PR goes to dev through the normal queue, then a **new tag** (the
  next patch number) is cut from dev. The red tag is never moved to a fixed commit, and the gate is never turned off for
  one release.
- **Flaky vs red:** a test that passes on its retry is flaky. It is listed in the summary and gets a QA row, and the
  release goes on (see A, "Flakes").

### UI list (D2, cut to a checklist line)

- **Release checklist:** docs/RELEASE-CI.md §1 gets one line. Before tagging, the release owner lists the PRs since the
  last tag that touch `web/src`, `desktop/src/ui`, `mobile/src` or `chrome-extension/src`, and opens their screenshots:
  `gh pr list --search "merged:>=<last tag date>" ...`, the command written out in the doc.
- **PR template:** `.github/PULL_REQUEST_TEMPLATE.md` gets "UI change: screenshots at 1440 and 390 are in this PR".
- **Never a block:** a missing screenshot does not block the release (decision D2).
- **No script:** `ui-changes.ts` and its screenshot scraping were cut in review.

### Files (D)

| File | Change |
|---|---|
| `.github/workflows/desktop.yml` | `workflow_call` (`ref`, `only`) |
| `.github/workflows/release.yml` | Three calling jobs; `publish.needs`/`if`; `prepare` reads `Desktop-e2e:` and the `office_only` feed check |
| `tests/unit/ci-release-gates.test.ts` | New |
| `docs/RELEASE-CI.md` §1, §2, §6, §12 | Gates, `office_only`, red-release procedure, checklist line |
| `.github/PULL_REQUEST_TEMPLATE.md` | Screenshot line |

The release owner reviews the changes to `release.yml` and `desktop.yml`. They are not batched with other PRs, and the
first run is a `workflow_dispatch` on a beta tag.

---

## PR split (final)

The PRs run in four waves. PRs in the same wave can be built in parallel.

### Wave 1 (no dependencies)

| PR | Repo | Content | Est. size |
|---|---|---|---|
| **A-1** | trina-ax | `web/test/real/` fixtures (per-project server, Drive seed, MFA guard, `ownerReady`, `stepUpWatch`), `fresh-owner.spec.ts` on `owner-1440` and `owner-390`, `member.spec.ts` on `member-1440`, `step-up-scope.test.ts`, configs and scripts. Local run; the PR links screenshots | L |
| **C-1** | trina-ax | Registry, compiler-API guard (all four source trees), desktop `one-time-cards.spec.ts` (Auto-mode question) in the mac and Linux configs. Lands **with** the placement fix if #1200 is still misplaced | M |
| **B-1** | trina-cloud | `template-lag` alert, 72 h hold cap, ops card, public endpoint. Read-only behaviour; deployed by the trina-cloud deploy rules | M |

### Wave 2 (needs wave 1)

| PR | Repo | Needs | Content | Est. size |
|---|---|---|---|---|
| **A-2** | trina-ax | A-1 | `ci.yml` `fresh-owner` job (merge_group advisory, call, dev push, path-filtered PR), `native-bin` reuse, `retries: 1` in call/queue + "Flaky" summary, `ci-fresh-owner.test.ts`, RELEASE-CI §17 | M |
| **C-2** | trina-ax | C-1 | `desktop.yml` `e2e-windows` + `windows.config.ts`; web `one-time-cards.spec.ts` in `e2e:guard`; the remaining desktop and web entries; RELEASE-CI §12/§14 (with the duplicate-section cleanup) | M |
| **B-2** | trina-cloud | B-1 deployed | Readiness without the rollout wait; **`freeHostsHave` before the switch**; tests. Deploy, then set the template to `auto` in ops | M |

### Wave 3 (needs wave 2)

| PR | Repo | Needs | Content | Est. size |
|---|---|---|---|---|
| **D-1** | trina-ax | A-2, C-2 | `desktop.yml` `workflow_call`; `release.yml` three calling jobs, `publish` needs/if, `Desktop-e2e:` line, `office_only` feed check; `ci-release-gates.test.ts`; RELEASE-CI §1/§2/§6; PR template line. Release owner reviews; beta-tag dispatch first | M |
| **A-3** | trina-ax | A-2 | Self-host leg (`linux-install` release-only step) + `fresh-owner-qa.yml` (hosted leg; needs the owner's `qa` environment secrets) | S |
| **B-3** | trina-ax | B-1 deployed | `post-publish.ts template` + test + RELEASE-CI §1/§10 | S |

### Wave 4

| PR | Repo | Needs | Content | Est. size |
|---|---|---|---|---|
| **A-4** | trina-ax | 20 green queue entries in a row | `fresh-owner` into `check` | XS |

**Fix PRs found by the specs** are separate PRs, as they come. Expected now: Korean at setup and Welcome persistence.
Possible: the hosted Welcome Tools step asking for a step-up.

## Rollout and red specs

- **A spec red on a known open bug:** mark only that test `test.fail()`, with the bug's QA row in the reason. The fix
  PR removes the mark. Nothing is skipped silently.
- **A spec red on a new bug the builder finds** (for example the Tools step step-up): report it, open a fix PR, and use
  the same `test.fail()` rule until it merges.
- **Before a release:** a `test.fail()` mark on a step-up check blocks the release from the release call (the gate's
  point), unless the owner accepts that bug for that release in writing.

## Decisions taken (coordinator for the owner, 2026-12-07)

| # | Decision |
|---|---|
| A1 | **Zero** `step_up_required` in setup, Welcome, AI connect, first chat, Admin and Settings (#1214). One team Google-data action must ask; it is `listDriveShares` on the seeded Drive. |
| A2 | Blocks releases from day one; advisory in the merge queue until 20 green in a row. |
| B1 | Auto mode with readiness = image + every active paid **and free** host + check team; 8 h lag alert. |
| B2 | Public read-only template endpoint. |
| C1 | Bounding-box checks only. |
| D1 | Linux and Windows desktop e2e always required; macOS gets one retry, then the tag line `Desktop-e2e: linux-only` (with a reason) may skip only the macOS job. |
| D2 | Warn only: a checklist line plus a PR-template line. |
| Review | Must-fixes 1–7 taken as written. Nice-to-haves taken: `native-bin`, constant-based guard, mobile and extension in scope, hosted leg on qa.trina.app, self-host leg, hold cap. Cuts: `template-freshness.yml`, `post-publish artifacts`, `member.spec` at 390, the step-7 re-walk, `ui-changes.ts`. |

New decision files when the work starts:
- `docs/decisions/<date>-fresh-owner-walk.md` (A1, A2, the flake rule, the red-release procedure);
- `docs/decisions/<date>-one-time-card-registry.md`;
- `docs/decisions/<date>-release-e2e-gate.md` (D1, D2, `office_only`);
- the trina-cloud decisions entry for B1 (readiness without the rollout, free hosts, lag alert, hold cap).

## Risks

- **The hosted Welcome may still ask for the step-up.** With Drive configured, the Tools step calls `listDriveShares`.
  A-1 may therefore go red on day one. That would be a real, live bug, not a test problem.
- **The Drive seed on 127.0.0.1:** whether the client file makes Drive "configured" on a local server is not proven.
  The fallback is a test-only HTTP wrapper around `fake-drive-broker.ts`, and the fixture fails fast either way.
- **Dev-mode cookies.** The A server uses the plain-http dev cookie (`mycel-dev-mfa_device`). The self-host leg
  (production install) and the hosted leg (TLS) cover the real cookies.
- **CI capacity:**
  - +1 job per queue entry;
  - +3 calling jobs per release;
  - +1 Windows job on desktop PRs and dev pushes;
  - +2–3 min on the existing desktop jobs.

  This is within 60 concurrent jobs.
- **B2 sends new teams to a release before the existing teams.** That is intended, and a halt or yank reverts. Free
  teams are protected by `freeHostsHave`.
- **Two CP deploys** (B-1, B-2), each by the trina-cloud deploy rules: Docker build, backup, a 0-active-jobs gap, a
  rollback line.
- **Public repo.** No customer data in specs or artifacts; teams and accounts are fictional (`acme`,
  `owner@example.test`, QA-Acme). The QA secrets live only in the `qa` environment.

## Tests

- **Every PR:** `bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, plus the new unit tests per item.
- **A-1:** `bun run e2e:fresh` locally, all three projects.
- **C-1 and C-2:** the desktop spec on macOS, in the Linux subset, and in `windows.config.ts` on a Windows runner or
  the Windows QA PC.
- **B-1 and B-2:** the trina-cloud Docker build test run.
- **D-1:** one `workflow_dispatch` release run on a beta tag, plus one `office_only` dispatch, which must be refused
  before the first run passed.

## Result

Filled in at the end.
