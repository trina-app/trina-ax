# CI gates for the three launch-day misses: fresh-owner walk, new-team template freshness, one-time card placement

- Date (UTC): 2026-12-07 10:17
- Branch: `docs/plan-ci-gates-launch-misses` (this plan only); the work goes in the PRs listed under each item
- Status: draft (plan only, waiting for the owner's answers in "Owner decisions")
- Where: trina-ax (`web/test/`, `desktop/e2e/`, `.github/workflows/`, `scripts/release/`, `shared/src/`) and
  trina-cloud (`src/fleet/`). Why: each miss reached users because nothing automatic looked at it (see
  docs/REPOSITORY-RULES.md)
- Version impact: none for the test, CI and release-script PRs (no app change). The trina-cloud PRs are CP changes
  (the CP has no app version). The registry PR in item C is patch only if it moves a one-time card (a behaviour fix).

## Goal

On launch day (2026-12-07) three problems reached real users. Automation should have caught each of them:

1. **Two-step page during first setup.** A brand-new team owner got the two-step verification (step-up) page while
   going through sign-up → Welcome → connecting the team's Claude → Admin. The server unit tests for the step-up
   existed, but no test walked a fresh owner on a real server with the real UI.
2. **Stale new-team template.** New teams were made from 0.38.3 while v0.43.0 was out, so new customers started five
   releases behind. Nothing raised an alert, and nothing switched the template after the team-image build.
3. **Misplaced desktop card.** The desktop's one-time Auto-mode question (#1200) floated on the empty page and popped
   up in chats at the wrong moment. Desktop e2e never checked where or when it appears.

This plan adds one automatic check for each miss (A, B, C) and a release gate (D) that will not publish without them.

## Scope

In: A, B, C, D below, each with its files, repo, PR split, CI cost and one owner decision.
Out: fixing the product bugs themselves (the 2FA fix, the Korean-at-setup and Welcome-persistence bugs, the card
placement). Those are separate fix PRs. The specs here start red where a bug is still open; see "Rollout of the gates".
Out: the hosted sign-up path through the CP (account.trina.app → owner claim link). A runs on a self-made team server.
Option B3 below covers the hosted path later.

---

## A. Fresh-owner and member walk on a real server (trina-ax)

### What it walks

There are two specs, at **1440×900 and 390×844** (iPhone 14 viewport, touch). Each spec runs once per viewport, as two
Playwright projects.

**`fresh-owner.spec.ts`**, on an empty data folder:

1. Open `/` and get sent to setup. Pick **한국어** in the setup language switcher (Auth.tsx), then fill in the team and
   owner and submit.
2. **Every Welcome step** in order. For each one, do its main action, or press Skip on steps that need an outside
   account (Google, Slack). Steps come from the Welcome's own step list (`web/src/lib/welcome.ts`), not a copy in the
   test, so a new step is walked without a test change.
3. **AI provider connect**: enter a fake Anthropic API key (`sk-ant-api03-test-…`) on the Claude API key form. Either
   answer is accepted: the server refuses the key (CI has no network to Anthropic) or saves it. What must never happen
   is a step-up or a 500. Codex: open "Add account" and close it.
4. **First chat**: send "안녕". With no working AI, the expected answer is the "no AI connection" card (#1215). The
   test checks that card, not an AI reply.
5. **Every Admin page.** The list comes from the app's own route table (`web/src/lib/screens.ts` +
   `web/src/pages/admin/adminScreens.ts`), not a copy in the test. On each page: no error boundary (LoadError), no
   console error, no 5xx, and the page heading is visible.
6. **Every Settings tab** (`web/src/pages/settingsTabs.ts`), with the same checks.
7. Sign out, sign back in, and run steps 5 and 6 again (a new sign-in must not change the answer).

**`member.spec.ts`**: the owner makes a member through the same path a real owner uses (the Welcome's invite or team
link step; if that needs Admin, through Admin › Members after the step-up described below). Then the member, in a
fresh browser context:

- signs in and sets a password;
- walks Home, a new chat, Files, Projects and every Settings tab.

It checks:

- Admin is neither shown nor reachable (`/admin` → the member's refusal page, not a step-up page);
- zero `step_up_required` answers;
- no 5xx;
- the member's language is the team default unless they pick one.

### Assertions (every spec, every viewport)

- **Step-up watch** (a fixture shared by both specs): record every response whose JSON body has
  `params.reason === 'step_up_required'` (server/src/chat/step-up.ts `STEP_UP_REASON`), and every time
  `[data-testid=step-up]` or `[data-testid=step-up-dialog]` is attached. During setup → Welcome → AI connect → first
  chat → Settings, the expected count is **zero**. On a failure the test prints the request path, the screen and a
  screenshot.
- **Admin and the step-up.** By the CASA decision (docs/decisions/20261205-admin-step-up-mfa.md), the Welcome window
  skips the step-up only while the Welcome is open. Admin after the Welcome is management, so it asks once. The owner
  must choose what the test asserts there (owner decision A1). Recommendation: **exactly one** step-up, shown when Admin
  is first opened after the Welcome ends, on the first-method screen, with plain words. The test then enrolls an
  authenticator: it reads the secret from the setup screen and computes the TOTP with the same helper the unit tests
  use. After that, it checks **zero** further step-ups across every Admin page and after a new sign-in on the same
  device (trusted device).
- **Language (from today's QA walk):** after choosing 한국어 at setup, check `document.documentElement.lang === 'ko'`
  and one Korean string on the first page after setup. The same must hold after a reload, in a fresh context after
  sign-in (the account's saved language, `GET /api/me`), and on the Welcome. Today this failed: the choice did not
  apply.
- **Welcome persistence (from today's QA walk):** skip one step, then reload and also open a second browser context.
  The step must still be skipped, and the Welcome must reopen on the same step, judged by the server state
  (`GET /api/onboarding/welcome`) and not only by `localStorage` `mycel.welcome.seen`. Finishing the Welcome must
  stay finished after a sign-out and sign-in. Today the skip did not persist.
- **Screen basics on every page:** no horizontal scroll at 390 px; no text cut off in the page heading; no element
  with `data-testid` of a one-time card outside its anchor (item C's registry, web part).
- **Screenshots:** one full-page shot per page per viewport, uploaded as an artifact
  (`fresh-owner-shots`, 7 days). They are kept for the release list in item D, not compared pixel by pixel.

### Real server, not the mock

- **Start:** a new global setup, `web/test/real/global-setup.ts`, starts the real team server: `bun server/src/main.ts`
  in `dev` mode on 127.0.0.1 with a fresh temporary data folder. It uses a free port (picked at start; never 19787)
  and the web build from `bun run build:web`. No relay is needed.
- **MFA must be on.** The global setup **fails** if `MYCEL_DEV_NO_MFA` is set, and it checks once that a management
  call from a new owner session outside the Welcome answers `step_up_required` (proof that the step-up is live). This
  matters: `bun run demo` and `ai:scenarios` set `MYCEL_DEV_NO_MFA=1`, and a walk on those would pass while the bug is
  live. `scripts/dev.ts` (which today's QA walk used) leaves MFA on.
- **No outside services:**
  - no Claude or Codex login;
  - outbound calls to AI providers fail fast (`MYCEL_TEST_OFFLINE_PROVIDERS=1` if needed: a test-only env, refused
    outside dev mode);
  - Google, Slack and the rest are skipped in the Welcome.
- **Optional later leg:** point Claude Code at `tests/lib/fake-anthropic.ts` so the first chat gets a scripted answer.
  Not in the first version: the no-AI card is the real state of a fresh team.

### Reuse of the existing web e2e harness

- **Same tools:** the same Playwright version, Chromium and the same phone font setup as `web/playwright.config.ts`
  and the `e2e-guard` job (`web/test/e2e/fonts/phone-font.conf`, Roboto as the phone font).
- **Same config base:** a new config, `web/playwright.real.config.ts`, imports the shared `use` block (trace on
  failure, clipboard permissions, `mycel.joinInBrowser` storage) from a small `web/test/e2e/base-config.ts`, split out
  of `web/playwright.config.ts`. Its `webServer` is replaced by the global setup above. Specs live in `web/test/real/`,
  so the mock suite (`test/e2e`, 418 files) and the feature map never pick them up.
- **Same helpers:** navigation and phone helpers from `web/test/e2e/helpers.ts` and `nav.ts`. The step-up watch is a
  new fixture, `web/test/real/fixtures.ts`.
- **Same run summary:** `scripts/ci/web-e2e-summary.ts` writes the summary (a total and the failing `spec:line`),
  exactly as for the guard set.
- **The state-file pattern** of `tests/e2e-ui/lib/dev.ts` (setup token, accounts, `E2E_REUSE` / `E2E_KEEP`), so a
  developer can rerun one step against a running server. It is not the e2e-ui harness itself, because that one needs
  real engine logins.
- **Scripts:** `web/package.json` gets `"e2e:real": "bunx playwright test -c playwright.real.config.ts"`, and the
  root `package.json` gets `"e2e:fresh": "bun run build:web && bun run --cwd web e2e:real"`.

### Where it runs, and its cost

- **Merge queue (every non-docs entry):** a new job, `fresh-owner` ("fresh owner walk"), in `ci.yml`, beside
  `e2e-guard`. Its steps:
  1. checkout;
  2. bun install (the cache restore of `e2e-guard`);
  3. native build;
  4. `build:web`;
  5. Playwright Chromium;
  6. both specs at both viewports.

  Estimate: **~10–12 min per entry, 1 job.** The unit shards take about the same time and run in parallel, so the
  entry's wall time does not grow. A queued entry goes from 12 jobs to 13. With the Team plan's 60 concurrent jobs
  that still leaves room for 4 entries at once. Minutes: the repo is public, so hosted Linux minutes are free.
- **The release call:** `release.yml` calls `ci.yml` with `ref` in mode `full`. The job runs there too, so every
  release commit is walked. That is item D's gate for A, at no extra cost.
- **Pull requests:** not by default (keeps the PR's quick jobs quick). It runs on demand with
  `gh workflow run ci.yml --ref <branch>` (mode full). It also runs on a PR whose paths touch `server/src/auth/**`,
  `server/src/onboarding/**`, `web/src/pages/Welcome.tsx`, `web/src/lib/welcome.ts`, `web/src/pages/admin/**` or
  `web/src/components/stepup/**` (one extra job only on those PRs).
- **Required or advisory:** see owner decision A2.

### Files (trina-ax)

| File | Change |
|---|---|
| `web/test/real/global-setup.ts`, `global-teardown.ts` | New: start and stop the real server on a fresh data folder; MFA-on check |
| `web/test/real/fixtures.ts` | New: step-up watch, console and 5xx watch, page-walk helper over the route table |
| `web/test/real/fresh-owner.spec.ts`, `member.spec.ts` | New specs |
| `web/playwright.real.config.ts`, `web/test/e2e/base-config.ts` | New config and the shared `use` block; `web/playwright.config.ts` imports it |
| `web/package.json`, `package.json` | `e2e:real`, `e2e:fresh` |
| `.github/workflows/ci.yml` | Job `fresh-owner` (merge_group, call, push to dev, path-filtered PR); `check` needs it once it is required |
| `docs/RELEASE-CI.md` | New section "17. Fresh-owner walk (real server)" |
| `tests/unit/ci-fresh-owner.test.ts` | Checks that the spec walks every Admin route and every Settings tab from the route table, and that the job keeps `MYCEL_DEV_NO_MFA` unset |

### PR split (A)

- **A-1:** harness, `fresh-owner.spec.ts` at both viewports, and the `e2e:fresh` script. Run locally; the PR links the
  run's screenshots.
- **A-2:** `member.spec.ts`.
- **A-3:** the `ci.yml` job (advisory), the RELEASE-CI section and the unit test.
- **A-4 (after decision A2):** make it part of `check`.

---

## B. New-team template freshness (trina-cloud first, then trina-ax)

### Why it lagged

Auto mode (`src/fleet/template-sync.ts`, F-U4) already does the right chain:

> feed → verify → install on every host → throwaway check team → switch

But the setting has been **fixed** since 11-29: 0.23.1, then 0.38.3 by hand on 12-05. So nothing moved by itself, and
nothing checks how far a fixed template is behind. Auto also has a second brake: it waits for the release's rollout
(internal wave baked, or wave `all`). With one or two releases a day, each rollout is superseded before it gets far,
so even in auto the template trails.

### Options

- **B1 (recommended): auto switch on image + hosts + check team, without waiting for the rollout.** Turn the setting
  back to `auto`, and change readiness so the new-team template follows:
  1. the release is stable, not halted, not yanked;
  2. its team image (AMI, Lightsail per region, qcow2 for free hosts) is signed and verified;
  3. it is installed on every active paid host (template-guard and template-sync already do this);
  4. the throwaway check team made from it boots, enrolls and reports app and relay healthy.

  It does **not** wait for the existing teams' rollout wave or bake. A new team has no data to lose, and the check
  team is a real canary for exactly that path. The 11-28 template rule still holds: no switch until the template is on
  every active host (template-guard's pending switch). The `setCurrentTemplate` change from #210 (never drop
  `template_auto_current` before the new one is in place) stays as it is.
- **B2 (minimum): blocking alert only.** Keep the switch by hand, and alert when the template lags.

Either way, add the lag alert below. It is the safety net that would have caught 0.38.3 vs 0.43.0 even with B1 off.

### CP lag alert (both options)

- A scheduler task, `template-lag` (every 15 min), in `src/fleet/template-lag.ts`. Let `kit` be the template's kit
  version (`templateKitVersion(currentTemplate(cp))`) and `newest` be `newestStable` from the feed.
- When `kit < newest` for longer than **N hours** after `newest` was published, the task raises a **critical** alert:
  "새 팀 템플릿이 최신 판보다 늦어요: <kit> < <newest>, <h>시간". It uses `cp.alerts.critical`, which reaches Discord
  through the existing alert path.
- The alert stays open until the template catches up, and is raised again every 6 h while it stays open.
- Exempt: the newest release is halted or yanked, or an operator set an explicit hold (`template_hold_until` with a
  reason, shown in ops). The hold makes "deliberately behind" a visible choice, not a silent state.
- N: recommendation **8 h**. The team image takes up to ~3 h, the Lightsail copies ~1–2 h, then install and the check
  team ~30 min, plus slack.
- Ops "새 팀 템플릿" card: show "behind by X releases / Y hours" next to the version.

### Public read for the release side

- `GET /api/public/new-team-template` → `{ templateVersion, kitVersion, mode: 'auto'|'fixed', since }`. It is read
  only, has no team or host data, and is cached 60 s.
- The kit version of new teams is already implied by the public releases, so this leaks nothing new (owner decision
  B2-pub). Without it, the release-side check below needs the ops password, which CI must never hold.

### Release-side check (trina-ax)

- **Post-publish script:** `scripts/release/post-publish.ts` replaces the release session's ad hoc `pp<version>.sh`
  scripts with a script in the repo. It has two subcommands:
  - `artifacts <version>` — today's checks: SHA256SUMS and its signature; feeds vs sums; amd64 bundle sha; DMG
    notarization and staple; exe signature.
  - `template <version> [--within 8h]` — reads the public endpoint and the tag time. It fails with exit 1 and a loud
    `::error` if the template's kit is older than `<version>` after the window, prints "waiting (Xh left)" inside the
    window, and prints ok when it caught up.

  The release checklist (docs/RELEASE-CI.md "1. 배포하는 법") runs `artifacts` right after publish and `template`
  at +8 h.
- **CI workflow:** `.github/workflows/template-freshness.yml`, a cron every hour, modelled on `t1-alert.yml`:
  1. read `updates.trina.app/server/stable.json` and the public template endpoint;
  2. if the newest stable is older than 8 h and the template is behind, open or update **one** issue, "New-team
     template behind stable: <kit> < <newest>", label `template-lag`;
  3. close it when the template catches up.

  It needs no secrets: `issues: write` only, like `t1-alert.yml`. Cost: one ~20 s job per hour, free on a public repo.
- `release.yml` cannot wait 8 h itself: team-image runs hours after `publish`, and a hosted job stops at 6 h. So the
  CI side is the cron workflow, not a step in the release run.

### Files

| Repo | File | Change |
|---|---|---|
| trina-cloud | `src/fleet/template-sync.ts` | B1: readiness = image + hosts + check team; the rollout wave and bake are no longer needed |
| trina-cloud | `src/fleet/template-lag.ts` (new), scheduler registration, `src/http/ops/*` (lag on the card, hold), `src/http/public/*` (endpoint) | Lag alert, hold, public read |
| trina-cloud | `tests/fleet-template-lag.test.ts`, template-sync tests | Lag thresholds, exemptions, the alert reopens, auto switches without a baked rollout, no switch while a host lacks the template (the 11-28 rule) |
| trina-cloud | `docs/runbooks/` new-team template page | Auto vs fixed, hold, the alert |
| trina-ax | `scripts/release/post-publish.ts` (new), `tests/unit/release-post-publish.test.ts` | `artifacts` + `template` |
| trina-ax | `.github/workflows/template-freshness.yml` (new), `scripts/ci/template-freshness.ts` | Hourly issue open and close |
| trina-ax | `docs/RELEASE-CI.md` §1 and §10 | Checklist lines; "the template follows the release within 8 h" |

### PR split (B)

1. **trina-cloud B-1:** lag alert + hold + ops card + public endpoint. Small, and safe to deploy first: it only
   reads. Deploy following the trina-cloud deploy rules (Docker build, backup, a 0-active-jobs gap).
2. **trina-cloud B-2:** the B1 readiness change. Deploy, then switch the setting to `auto` in ops (owner decision B1).
3. **trina-ax B-3:** `post-publish.ts` + `template-freshness.yml` + docs.

### B3 (later, optional)

When template-sync's check team is up, run the fresh-owner spec (A) against it through the real hosted claim link.
That covers the hosted sign-up path and the real template in one go. It needs a Playwright runner the CP can trigger
(a GitHub `workflow_dispatch` with a one-time claim URL). It is out of this plan's first round.

---

## C. One-time cards and prompts: placement and timing (trina-ax)

### Registry

A new file, `shared/src/ui/one-time-cards.ts`, holds one list read by the web app, the desktop app and the tests.
Each entry has:

```ts
{ id: 'desktop.autoModeFirst',                 // stable id
  surface: 'desktop' | 'web',
  testId: 'term-ask', kind?: 'auto-mode',        // how the test finds it ([data-testid][data-kind])
  seenKey: 'autoFirst' | 'autoMode.introSeen',   // where "already shown" is kept (localStorage key, settings key, IPC flag)
  trigger: 'first-run-command',                  // the ONE event that may show it (a name the test fixture can cause)
  anchor: '[data-testid=run-card]',              // the element it must sit on, next to or inside
  placement: 'inside' | 'above' | 'below' | 'overlay-of-anchor',
  never: ['empty-page', 'chat-open', 'chat-scroll', 'navigation', 'app-start'] }
```

First entries, from what exists on dev today:

| Surface | Id | Where in the code | Trigger |
|---|---|---|---|
| desktop | Auto mode's one-time question | `desktop/src/ui/terminal.ts` autoCard, `q.autoFirst`; `desktop/src/main/terminal.ts` | First run question |
| web | Auto-mode intro | `web/src/components/chat/AutoModePill.tsx`, `autoMode.introSeen` | Pill clicked first time |
| web | Me hint | `mycel.meHint.seen` | — |
| web | First web-push ask | `web/src/lib/push-ask.ts`, `mycel.webPush.firstSeen` | — |
| web | Welcome seen | `mycel.welcome.seen` | — |
| web | Team goal done | `mycel.teamGoalDone.*` | — |
| web | Demo limit | `mycel.demo.limitSeen`, demo only | — |

The PR that adds the registry reads each one's real trigger and anchor and writes it down. It does not guess.

**Guard:** the unit test `tests/unit/one-time-cards-registry.test.ts` scans `web/src` and `desktop/src` for new
"shown once" flags:

- localStorage keys matching `/(seen|Seen|dismissed|Dismissed|firstSeen|introSeen|Once)\b/`;
- desktop question fields named `*First`.

It fails when one is not in the registry. A new one-time card cannot ship without a trigger and an anchor.

### One test that walks every registered card

- **Desktop:** `desktop/e2e/one-time-cards.spec.ts` (real Electron, fake team server, made-up home, as the rest of
  the suite). For each desktop entry, with a fresh home:
  1. **Never phase:** open the app to the empty page, open a chat, scroll it, open three other chats, go
     Home → Files → back, and restart the app. After each action, assert the card is **not attached**. Waits use
     `expect.poll` for 2 s after each action, so a late pop-up is caught.
  2. **Trigger phase:** cause the entry's trigger through the fake team server (for the Auto-mode question, a run
     request from the fake engine). Assert it shows **once**.
  3. **Anchor check (bounding box):** the card's box must lie inside the anchor's box (`inside`) or touch its
     top/bottom edge within 16 px (`above`/`below`), and must be fully inside the viewport. It also must not overlap
     the composer or the sidebar unless `overlay-of-anchor`. This catches "floats in the middle of the empty page".
  4. **After phase:** answer the card, repeat the never phase, and assert it never comes back. That includes after a
     restart (the seen flag is stored where the registry says).
  5. **Screenshot:** save one shot of the card with its anchor for the artifact and item D's list. A pixel diff is
     **not** the gate (owner decision C1): Linux and macOS fonts differ, and the bounding box is the stable check.
- **Web:** `web/test/e2e/one-time-cards.spec.ts` does the same walk for the web entries on the mock server. Web cards
  also get item A's "no one-time card outside its anchor" check on the real server.
- **Where it runs:**
  - desktop: in the existing `desktop/e2e/ci.config.ts` (macOS) and `linux.config.ts` (Linux subset; add the spec
    there). Estimate +2–3 min on each existing job, no new job.
  - web: in the `e2e-guard` set (add to `web/package.json` `e2e:guard`), +~1 min.
  - `desktop.yml`'s PR path filter gains `shared/src/ui/one-time-cards.ts` (already covered by `shared/**`).

### Files (C)

| File | Change |
|---|---|
| `shared/src/ui/one-time-cards.ts` | New registry |
| `desktop/e2e/one-time-cards.spec.ts`, `desktop/e2e/helpers.ts` | Walk + box helper (`expectAnchored(card, anchor, placement)`) |
| `desktop/e2e/fake-team-server.ts` | A switch to send one run request on demand (the Auto-mode trigger) |
| `desktop/e2e/linux.config.ts` | Add the spec |
| `web/test/e2e/one-time-cards.spec.ts`, `web/package.json` (`e2e:guard`) | Web walk |
| `tests/unit/one-time-cards-registry.test.ts` | The "every flag is registered" guard |
| `docs/RELEASE-CI.md` §12, §14 | Mention the spec |

### PR split (C)

- **C-1:** registry + registry guard + the desktop spec for the Auto-mode question. It goes red today if the #1200
  placement is not fixed yet; in that case land it together with the placement fix.
- **C-2:** the remaining desktop entries and the web spec.

---

## D. Release gate (trina-ax)

### Hard gate in the release run

- **A is already gated** once the `fresh-owner` job is in `ci.yml`'s call mode. `release.yml`'s `test` job calls
  `ci.yml` on the tag commit, and `publish` needs `test` to succeed. A failing job of a called workflow fails the call.
- **C:**
  1. `desktop.yml` gets `workflow_call` with input `ref`.
  2. `release.yml` gets a job `desktop-e2e` that calls it with the tag's commit and runs only the two e2e jobs
     (input `only: e2e`, so the dmg, Windows and Linux package jobs are not duplicated by the release's own builds).
  3. `publish.needs` gains `desktop-e2e`, and its `if:` requires `needs.desktop-e2e.result == 'success'` for the
     server and office feeds.
  4. Today the Mac app "rides along" when its build fails. The e2e gate does not ride along: a red e2e stops
     publish. A missing macOS runner is a different case (owner decision D1).
- **Cost:** two jobs per release, macOS ~25 min and Linux ~12 min. They run in parallel with the Mac app build, which
  is longer, so the release is not slower. At most 1–2 releases a day.

### "New user-facing UI" list (release checklist step + release notes draft)

- A new script, `scripts/release/ui-changes.ts <lastTag> <ref>`:
  1. Lists the merged PRs between the last stable tag and the release commit (`gh api` compare + the PR of each
     merge commit).
  2. Keeps those that touch user-facing UI: `web/src/**` (not `*.test.*`), `desktop/src/ui/**`,
     `desktop/src/common/i18n.ts`, `mobile/src/**`, `web/src/i18n/**`, `chrome-extension/src/**`.
  3. For each one, prints its number, title and link, the UI files it touched, and the **screenshots**:
     - image links in the PR body or its comments (`![...](...)`, `user-attachments`);
     - the run artifacts of item A (`fresh-owner-shots`) and C (`desktop-e2e-*`) for the release commit;
     - for a PR with **no** screenshot, a `⚠ no screenshot` line.
- **Where it shows:**
  - `release.yml` `prepare` writes the list to the run's step summary;
  - the release session's checklist (`docs/RELEASE-CI.md` §1) says to read it before tagging;
  - the coordinator posts it to the owner.

  A PR with `⚠ no screenshot` does not block (owner decision D2). The list makes it visible.
- **Cost:** one step in `prepare`, about 10 s of API calls. The read-only `GITHUB_TOKEN` is enough (public repo PRs
  and artifacts).

### Files (D)

| File | Change |
|---|---|
| `.github/workflows/desktop.yml` | `workflow_call` (`ref`, `only`) |
| `.github/workflows/release.yml` | Job `desktop-e2e`; `publish.needs`/`if`; the UI-list step in `prepare` |
| `scripts/release/ui-changes.ts`, `tests/unit/release-ui-changes.test.ts` | New |
| `docs/RELEASE-CI.md` §1, §2, §12 | The gate and the checklist step |
| `tests/unit/ci-release-gates.test.ts` | `publish` needs `test` and `desktop-e2e`; `ci.yml`'s call mode includes `fresh-owner` |

### PR split (D)

- **D-1:** `ui-changes.ts` + the summary step. Harmless, can land first.
- **D-2:** the `desktop.yml` call and the release gate. It lands after C-1 is green on dev for a few days.

A change to `release.yml` needs the release owner's review (as `dev-build.yml` does), and it is not batched with
other PRs.

---

## Rollout of the gates (order)

1. **A-1, D-1, B-1 (cloud)** in parallel.
2. **A-2 + A-3, C-1** (with the card fix), **B-2 (cloud)** + switch to auto.
3. **B-3, C-2, D-2.**
4. **A-4** after 20 green queue entries, or at once if the owner says so.

A spec that is red because of a still-open product bug (Korean at setup, Welcome skip) is marked
`test.fail()` with the bug's QA row. The fix PR removes that mark, so it is never silently skipped.

## Owner decisions (one recommendation each)

| # | Question | Recommendation |
|---|---|---|
| A1 | After the Welcome ends, opening Admin asks the new owner for the step-up once (CASA 3.3.1 decision). Should the test require **zero** step-ups (that would mean changing the CASA rule for new teams), or **exactly one**, at Admin entry, then zero? | **Exactly one, at Admin entry, then zero.** Zero during sign-up, Welcome, AI connect, first chat and Settings. Keeps CASA; still catches today's bug (2FA inside the setup path). |
| A2 | `fresh-owner` in the merge queue: required at once, or advisory until ~20 green entries as the guard set was? | **Required in the release call from day one; advisory in the queue until 20 green, then required.** No flaky-start queue jams, and no release without it. |
| B1 | The new-team template: back to `auto` with "image + every host + check team" readiness (no rollout wait), or keep it fixed and rely on the alert? | **Auto with the new readiness (B1), plus the 8 h lag alert.** It was fixed by hand twice and fell five releases behind. |
| B2-pub | May the CP answer `GET /api/public/new-team-template` (version and mode only) without a sign-in, so CI can check it without ops secrets? | **Yes.** The version is already public in the release feed. |
| C1 | Card placement: bounding-box gate only, or also pixel screenshot diffs? | **Bounding box as the gate; screenshots as artifacts only.** Pixel diffs flake on Linux and macOS fonts. |
| D1 | No macOS runner for the release's desktop e2e (GitHub arm64/Intel shortage, as on 11-16): block the publish, or publish on the Linux desktop e2e alone? | **Block on Linux e2e always; for macOS, re-run once, then the release owner may override with a tag line `Desktop-e2e: linux-only`.** It shows in the GitHub Release. |
| D2 | A UI PR with no screenshot: warn in the list, or refuse the release? | **Warn only**, and make "screenshot for UI PRs" a review checklist line in `.github/PULL_REQUEST_TEMPLATE.md`. |

## Decisions

New decision files when the work starts:

- `docs/decisions/<date>-fresh-owner-walk.md` (A1 and A2 answers);
- `docs/decisions/<date>-one-time-card-registry.md`;
- `docs/decisions/<date>-release-e2e-gate.md` (D1 and D2);
- trina-cloud `DECISIONS` entry for B1 (template readiness separated from the rollout) and the lag alert.

This plan changes no older decision. B1 narrows trina-cloud F-U4's readiness rule (2026-11-22).

## Risks

- **A on a dev-mode server:** a plain-http dev server uses `mycel-dev-mfa_device` and not `__Host-` cookies. The
  hosted path (TLS, owner claim) is not covered until B3. The spec states this in its header.
- **Flakes:** one worker, a fresh data folder per run, no outside network. On failure: a trace and the server log as
  artifacts.
- **CI capacity:** +1 job per queue entry, +2 per release; desktop e2e +2–3 min on existing jobs. This is within 60
  concurrent jobs.
- **B1 sends new teams to a release before the existing teams get it.** That is intended (new teams have nothing to
  lose). A halt or yank switches back (template-sync `guardCurrent`, already there).
- **Two CP deploys.** Follow the trina-cloud deploy rules (Docker build, backup, a 0-active-jobs gap, rollback line).
  B-1 only reads.
- **`release.yml` / `desktop.yml` changes** need the release owner's review. Run D-2 once with `workflow_dispatch` on
  a beta tag first.
- **Seen in passing:** `docs/RELEASE-CI.md` repeats sections 11–14 twice (lines ~951–1240). The PRs that edit §12/§14
  should fix the duplicate first.
- **Public repo:** no customer names, addresses or private hosts in specs or artifacts. The test team and accounts are
  fictional (`acme`, `owner@example.test`).

## Tests

- `bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n` (no strings expected).
- The new unit tests listed per item.
- `bun run e2e:fresh` locally at both viewports before A-3. `bunx playwright test -c e2e/ci.config.ts one-time-cards`
  (desktop) on macOS and in the Linux subset before C-1.
- trina-cloud: the Docker build test run (the CP's gate) for B-1 and B-2.
- D-2: one `workflow_dispatch` release run on a beta tag.

## Result

Filled in at the end.
