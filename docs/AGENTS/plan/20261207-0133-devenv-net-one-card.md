# Dev environment internet: one card, with "Allow all sites" first

- Date (UTC): 2026-12-07 01:33 (revised 2026-12-07 after the plan review: CHANGES 1-8)
- Branch: `fix/devenv-net-one-card`
- Status: done
- Where: server (`server/src/devenv/`, `server/src/chat/tools.ts`, the admin team-settings row), shared (card schema),
  web (`AskCard.tsx`, `DevEnvSites.tsx`, team settings row label, i18n), `scripts/dev-env/srt/srt-full.mjs`. Why: the
  dev-environment (srt) network path owns this card (docs/REPOSITORY-RULES.md). `server/src/tools/url-gate.ts` and
  `connection-urls.ts` are NOT touched: another builder owns them.
- Version impact: **minor**. A new choice on a card ("Allow all sites") and a changed card flow; older apps keep
  working (the old answers are still accepted, Step 4).

## Goal

The owner asked Trina to fetch the public `last30days` skill and run it. Its script reaches reddit.com,
hn.algolia.com, api.github.com and more. Trina showed one "AI가 api.github.com에 접속하려고 했어요. 허용할까요?" card per
host, and the command was run again and blocked again after each one. Owner: "이게 페이지 마다 다 뜨네??? 말이 되나?"

Plain Claude Code runs the same script with no per-host prompt (`ai-should-match-claude-code`). After this change the
person answers **one** card per command, and can pick "모든 사이트 허용" once and not see this card again.

## Root cause

Three things together make one card per host and one re-run per card:

1. **The server never learns which hosts srt blocked.** With `strictAllowlist: true` (everyone without Full,
   `server/src/devenv/srt/config.ts:324`) srt's proxy answers 403 and the server only sees the command's output.
   `BLOCKED_SITE` (`server/src/devenv/tool.ts:699`) matches the 403 text, and `blockedHint` (`tool.ts:700-702`) tells
   the AI to "call box_shell again … with request_sites set to **the host name**". The AI learns only the host that the
   error text names, usually the first one that failed. Decided in 2026-11-06 (`docs/DECISIONS.md` "Dev environment:
   sites a person allows", "How the AI asks": "srt does not tell the server which host it blocked … So the AI names
   the host"; and "Not done": "a better path is srt's `--control-fd` or a decider for `-c` runs").
   But srt does keep that record itself: in strict mode `filterNetworkRequest` → `denied()` → `recordOutboundDeny`
   writes `deny network-outbound host:port` into `getSandboxViolationStore()` (srt 0.0.81
   `sandbox-manager.js:437,491,534-536`). Nobody reads it.
2. **Known hosts still become one card each.** `askSites` (`tool.ts:651-697`) waits for `h.askSite`
   (`server/src/chat/tools.ts:440-445`) once per host.
3. **The card never offers the real fix.** Full internet exists (`isFull`, `config.ts:224`; `SRT_PATHS.cliFull`,
   `config.ts:23`; `scripts/dev-env/srt/srt-full.mjs`; `server/src/devenv/sites.ts:44-54`), but only behind a switch in
   Settings › AI 작업의 인터넷 (`web/src/components/settings/DevEnvSites.tsx:39-86`). The card
   (`web/src/components/chat/AskCard.tsx:164-185`) offers only 이번만 허용 / 항상 허용 / 허용 안 함 for one host.

Loop: run → 403 on host A → AI asks for A → card → AI runs again → 403 on host B → card → …

## Current behaviour and the decisions behind it

- `docs/DECISIONS.md` "Dev environment: sites a person allows" (2026-11-06): owner + Dion: "Let's follow Claude Code:
  when a site is blocked, ask the user, and the user can allow it (once or always), with no admin step. Plus a Full
  internet option with a clear warning." Built as: AI-named hosts (`request_sites`, max 5), one `dev_env_site` card
  per host (once / always / deny), Full internet per person, **off by default**, only in Settings after a warning
  (`DEV_ENV_FULL_WARNING_VERSION` 1), no admin step for either. No network (team or plan) wins over everything.
- `docs/decisions/20261123-ask-registry-findings.md`: a full own list (2,000) makes the card drop Always and say so,
  and site cards follow the team's Always switch. Kept.
- `docs/decisions/20261122-always-allow-holds-everywhere.md` (Rule A): an Always answer is final. Kept: both "모든 사이트
  허용" and "이 사이트만 허용" are Always answers.
- `docs/decisions/20261206-paste-connect.md`: connector programs on the team server already run in Full internet with
  the deny lists (owner decision 2026-12-06). Unchanged.
- Why the default is an allowlist: 2026-11-06 kept Full off by default because a run can read every file the person
  can read, and Full lets it send them to any site ("The AI can send files you can read to any site").

What this plan **supersedes** (written in the new decision file `docs/decisions/20261207-devenv-net-one-card.md`, not
in `docs/DECISIONS.md`):

- "How the AI asks" (the AI names the host): the server now reads srt's own deny record (Step 1). `request_sites`
  stays for asking up front.
- "The card … once|always|deny" for one host: one card for the set of hosts shown, with "Allow all sites" first.
- "Full internet … only in Settings": the card can turn it on too; it carries the same risk sentence and records
  `DEV_ENV_FULL_WARNING_VERSION`.
- **"no admin step"** (2026-11-06, for Full internet): Full for commands now follows the team's existing "allow all
  websites" admin policy (Scope). Per-site allowing keeps no admin step.

## The new card flow

### What triggers it

1. **After a blocked run (the common case).** People without Full keep `strictAllowlist: true` (unchanged: `isFull`
   is exactly `strictAllowlist === false`, `config.ts:224`, and `runner.ts:890` passes it on). Every open-network run
   already goes through `full.mjs` (with a strict allowlist it acts as `cli.js`). New in `full.mjs`: when the
   environment variable `TRINA_SRT_DENY_RECORD=<file>` is set, it reads it, **deletes it from its own environment
   before it imports `cli.js`** (so the command never sees it), and subscribes to srt's violation store from the start
   of the run. Each `deny network-outbound host:port` entry goes into a set of distinct host names as it arrives (at
   most 200 names, 253 bytes each; then only a count). The store keeps only the last 100 entries and each
   `subscribe()` call hands over that whole tail, so the dedupe set is what keeps the real hosts behind a flood.
   **Each new host is appended to the record file at once** (one line, synchronously), so a run killed by SIGKILL (the
   time limit, OOM, the stop button) still leaves the hosts it was refused. Only the count line (`#count <n>`) is
   written at exit, synchronously in `process.on('exit')`; without it the server counts the lines it has.
   - **Record file:** next to the exit file, in `personLogs` (`runner.ts:884`): `<runId>.hosts`. Not in `@BASE@/run`:
     the run unit cannot reach that (`devenv-run.service.in:56`, `InaccessiblePaths=… @BASE@/run`). The file is named
     in the run's `denyRead` and `denyWrite` (as the exit file is protected); a test proves the command can neither
     read nor write it, under bwrap (Linux) and Seatbelt (macOS: `srt-mac.mjs` imports `full.mjs`).
   - **Version skew:** an env var, not a flag. An old root-installed `full.mjs` ignores the variable, passes nothing
     unknown to `cli.js`, and the run works as today. The server sees no record file and falls back to the 403 text
     and `request_sites` (still one card per call). Never an unknown argv flag.
   - After the command, `srtShell` reads the record (size-capped), checks each host with `userSiteProblem`, drops the
     ones allowed now, and raises **one** card for the rest.
2. **Up front.** `request_sites` (the AI knows the command needs sites): the hosts not allowed yet go on one card.

No card in: No network (team or plan), a sub-agent's call (its result names the hosts for the main AI), a scheduled
run (refused with "allow it in a chat first", as now), a host the person refused in this answer (as now).

### Only the hosts shown are granted

A card grants exactly the hosts it lists, never hidden extras (a prompt-injected script could slip in
`evil.example`). The card lists up to 8 hosts by name. When the record holds more (a browser run reaches dozens), the
first 8 are listed with a count line ("외 {n}곳은 이 사이트만 허용으로 허용되지 않아요" / "{n} more are not covered by
Allow only these sites"), and "이 사이트만 허용" grants only the 8 listed. The remaining hosts are refused in this answer
and named in the tool result; the AI may ask for them in a later call (another card). "모든 사이트 허용" covers all of
them by nature (it is the person's Full switch). The hosts are sorted and deduped; the record count is shown.

### The card (one per command)

Title, one host: `AI 명령이 {host}에 접속하려고 했어요` / `An AI command tried to reach {host}`.
Title, more: `AI 명령이 사이트 {n}곳에 접속하려고 했어요` / `An AI command tried to reach {n} sites`, hosts listed under it.

Body, one line (shell egress can send files, so it says so):
`모든 사이트를 허용하면 AI 명령이 어느 사이트든 접속하고, 내가 읽을 수 있는 파일을 보낼 수도 있어요. 팀 서버와 사내 네트워크는 계속 막혀요.`
/ `With all sites allowed, AI commands can reach any site and can send files you can read. The team server and the
office network stay blocked.`

Buttons (left to right; the first is the primary button):

| Korean | English | What it does |
|---|---|---|
| 모든 사이트 허용 | Allow all sites | Turns on this person's **AI 명령의 인터넷: 모든 사이트** (dev-env Full, `setFullInternet`, warning version recorded, audit `dev_env.full_on` `via: card`). No more site cards for this person while it stays on. |
| 이 사이트만 허용 (n>1: 이 사이트들만 허용) | Allow only this site (n>1: Allow only these sites) | Adds exactly the listed hosts to the person's own list (Always, Rule A; audit `dev_env.site_allowed` scope always). A full list (2,000): this answer only, and the card says so (today's `listFull`). |
| 이번만 허용 | This answer only | Shown **only when the team's Always switch is off** (`teamAllowsAlways` / `roomAlwaysAllow`, `server/src/chat/always-allow.ts:24`), in place of the two Always buttons, the same as the office and browser cards (`noAlways`, `server/src/chat/tools.ts:2319`). The listed hosts count for this answer. |
| 허용 안 함 | Don't allow | Nothing kept; the hosts are refused for the rest of this answer (today's rule). |

With the team's Always switch on: 모든 사이트 허용 / 이 사이트만 허용 / 허용 안 함 (three buttons). With it off:
이번만 허용 / 허용 안 함 (Full is an Always answer, so it is not offered either; the line says the team set it).

When the team's "allow all websites" policy is off (Scope), the first button is hidden and one line says:
`팀에서 모든 사이트 허용을 막아 두었어요. 이 사이트만 허용할 수 있어요.` / `Your team doesn't allow all sites. You can allow
only these sites.`

### No automatic re-run

The server never runs the command again by itself: the first run may already have posted data or written files, and
Claude Code never re-runs on its own either. The tool result says, for example: `The first run was blocked on
reddit.com, api.github.com. The person allowed all sites (or: allowed reddit.com, api.github.com). Run the command
again if it is still needed.` The AI decides. A job or dev server's notice says the same.

## Scope

- **Per person**, as today's switch: "모든 사이트 허용" is the `dev_env_user_net` row that Settings turns on, for all of
  that person's chats. Not per chat (a second card in the next chat is the noise the owner rejected), not per team (one
  person must not widen other people's runs).
- **Two different "allow all" switches, kept separate, named clearly.**
  - Web viewing (`user_web_access`, `server/src/tools/web-allow-all.ts`): the AI opens and reads web pages. Label:
    **웹 보기: 모든 사이트** / **Web viewing: all sites**. Not changed by this PR except its label where this PR
    shows it.
  - Command internet (`dev_env_user_net`): programs the AI runs reach the internet and can send files. Label:
    **AI 명령의 인터넷: 모든 사이트** / **AI command internet: all sites**, with the one plain line about files.
  Settings shows each under its own label; the card names only the command one.
- **Team policy: reuse the existing admin policy** (`browserAllowAll` and `webAllowAll`, Admin › Team settings, on by
  default; `teamAllowsWebAll`). No new switch. The admin row is renamed so it says it covers commands too: "팀원이 '모든
  사이트 허용'을 켤 수 있음 (브라우저, 웹 보기, AI 명령)" / "Members can turn on 'Allow all sites' (browser, web viewing,
  AI commands)", with its hint saying commands can send files.
  - **Checked when read, not only when written.** `fullInternet()` (`sites.ts:44`) counts the row only while the team
    allows it and the row's epoch is the team's current policy epoch, the way `webAllowAll` does (epoch +
    `teamAllowsWebAll`). `dev_env_user_net` gets an `epoch` column (migration 480 in B's range, beside 247 that made the table; first planned as 709, number checked on `dev` before
    writing it). **The migration backfills existing rows with the team's current `web.allowAllEpoch`**: a `DEFAULT 0`
    alone would quietly turn Full off for people on a team whose epoch is above 0. A row written under an older policy never counts, so a policy turned off between a read and a write
    cannot leave Full on. Turning the policy off also turns the rows off and stops runs that started with Full
    (`netNarrowed`).
  - Admins and owners choose it for themselves like anyone else; the policy binds them too.
- **Shared chats.** As today: a run in a shared chat uses the network of the person who owns the turn, and only she can
  answer the card (`ownTurn`). Unchanged.
- **Guests.** No dev environment (`commandMode` refuses guests), so no card.
- **Scheduled runs.** No card. With Full on (and the policy allowing it at read time), their runs have Full (Rule A).
- **Sub-agents.** No card; their result names the hosts so the main AI's call raises the one card.
- **Documents mode / No network.** Never a network; no card. Unchanged.

## Security

- **Still denied with Full**, unchanged: the team server's host names and other Trina hosts, `DENIED_NAMES` (metadata
  names), `DENIED_RANGES` (private, CGNAT, link-local incl. `169.254.169.254`, ULA, loopback), the VM's public IPs,
  IP literals in any spelling and local names (`full.mjs` `fullAllows`). Linux attack cases A12c/A12e/A13f/A14f/A27f
  stay green.
- **The record adds no reach.** Strict mode is unchanged; `full.mjs` only listens to srt's own deny record. The record
  file is out of the command's reach (denyRead + denyWrite, tested on bwrap and Seatbelt); the env var is removed
  before `cli.js` runs. The server caps its size and checks every host with `userSiteProblem` before showing it, so a
  run cannot put an address, a local name or free text on a card.
- **Only listed hosts are granted** (above): a script cannot add a host the person did not see.
- **Exfiltration.** Full lets a run send files the person can read to any public site. That is not new (the Settings
  switch exists since 2026-11-06); the change is that it is one click on a card, so the card says it in one plain line,
  and the team policy is now checked at read time. Compared with Claude Code: Claude Code runs a script with the
  user's whole account and the whole internet, including the user's LAN, metadata and localhost. Trina's Full is
  narrower: the run sees only the folders the person can open, and private/metadata/own-host stay blocked.

## Settings › AI 작업의 인터넷

Today: title "AI 작업의 인터넷", intro, my sites (n/2,000) with Remove, the "모든 사이트 허용" switch with a hint ending
"기본값은 꺼짐이에요" and a warning dialog, the team's sites folded.

After: title **AI 명령의 인터넷** / **AI command internet**; the switch first, labelled **AI 명령의 인터넷: 모든 사이트**, with
the files line; the intro says the chat card can turn it on; then my sites and the team's sites as today. When the team
policy is off, the switch is disabled with the card's line. The confirm dialog from Settings stays. The web-viewing
switch elsewhere is labelled **웹 보기: 모든 사이트** so the two are never confused.

## The default question (separate follow-up)

Should new teams start with command internet on Full (as Claude Code is not sandboxed by default)?

**Recommendation: yes for new teams only, existing teams unchanged**: Claude Code is the floor and has no per-host
prompt; Full keeps private, metadata and own-host blocked, which Claude Code does not; connector programs already run
in Full (2026-12-06). Against: a new team's members would not see the file line on a card. **Not in this PR.** It waits
for the owner's answer and is its own small PR.

## Steps

1. `srt-full.mjs`: `TRINA_SRT_DENY_RECORD` (read, strip from env, subscribe to the violation store, dedupe, cap,
   write at exit); self-test case; `install-srt.sh` runs it. Runner: sets the env var for open-network runs, record
   file `<runId>.hosts` in `personLogs`, in denyRead/denyWrite, removed with the exit file. Foreground commands only:
   jobs and dev servers get no env var (their card would come long after the turn).
2. `tool.ts`: read the record after a foreground run; one card for the set; no re-run, a result that says what was
   allowed; `blockedHint` for the fallback asks the AI to list every blocked host in one call.
3. `sites.ts`: `fullInternet()` checks the team policy and epoch at read time; migration for the `epoch` column;
   `teamPolicyOff` (admin route) also turns dev-env Full rows off (no change in `url-gate.ts` or `connection-urls.ts`).
4. Card schema: `dev_env_site` gets `hosts: string[]` (`host` kept = first host, for older apps), `more: number`,
   `fullOffer: 'yes' | 'team_off' | 'unavailable'`, `noAlways`; answer `decision: 'all' | 'always' | 'once' | 'deny'`
   (the server refuses `all` when not offered and `always` under `noAlways`).
5. Web: `AskCard.tsx` (hosts list, count, buttons by state), `DevEnvSites.tsx` (title, switch first, disabled state),
   the admin row label and the web-viewing label; i18n in all 6 languages with `en.ts` as the source.
6. Docs: `docs/decisions/20261207-devenv-net-one-card.md`, `changes/devenv-net-one-card.md`, `docs/ASKS.md` row
   `dev.site`, `docs/how-permissions-work.md` dev-site lines.

## Tests

- Unit (`tests/unit/dev-env-srt.test.ts`, `dev-env-sites.test.ts`):
  - a command blocked on 3 hosts → exactly one card with 3 hosts; 12 hosts → 8 listed + count, "Allow only these"
    grants exactly the 8, the rest refused and named;
  - "Allow all sites" → Full on, **no re-run**, the next blocked command raises no card;
  - a Full run's settings still deny private ranges, metadata names and the own host;
  - team policy off → card without the first button, a forged `all` refused, Settings switch refused, an existing Full
    row stops counting at read time (epoch);
  - a killed run (no count line) still raises the card for the hosts it appended;
  - migration 480: a team with epoch 2 whose member had Full on keeps it after the migration;
  - team Always off → only 이번만 허용 / 허용 안 함, a forged `always` / `all` refused;
  - record lines with an IP, a local name or junk never reach a card; a 1,000-entry flood keeps the real hosts;
  - an old `full.mjs` (no env support) → runs as today, fallback path;
  - sub-agent / scheduled / No network: no card.
- `full.mjs` self-test; `tests/linux/srt-attack.ts`: the command cannot read or write `<runId>.hosts` and does not
  see `TRINA_SRT_DENY_RECORD` (bwrap); the same on macOS Seatbelt via `srt-mac.mjs` on this Mac.
- Web unit suite, i18n tests, `engine-prompt-pin` (box_shell text changes), touched security tests,
  `bun run typecheck`, `bun run check:prepush`.
- Web e2e (`web/test/e2e/dev-env-sites.spec.ts`): the card (one host, many hosts, team off) and Settings at 390 and
  1440, light and dark; screenshots saved for the owner.

## PR split

One PR (the record, the one card and the read-time team gate are one behaviour; splitting would ship a half that
still loops). The default-to-Full for new teams is a second PR after the owner's answer.

## Result

Built as planned (revision 3). Differences:

- The record holds only hosts srt refused as "host is not on the allow list"; deny-list and resolved-address refusals
  are not shown on a card (nobody can allow them).
- The card is raised whatever the command's exit code (a script that catches its errors exits 0).
- The web-viewing switch keeps its existing labels ("Allow all websites"): this PR does not show it, so it was not
  renamed. The admin row ("Also for web pages the AI opens and commands it runs") and the command switch ("AI command
  internet: all sites") are named.
- Checked by hand with the pinned srt 0.0.81: macOS Seatbelt (the command cannot read or write the record, sees no
  variable; a SIGKILLed run keeps its hosts) and Linux bwrap in the srt image (the same, plus an allowed host works).
  Attack case A13r in `tests/linux/srt-attack.ts` runs it in CI.
- Decision: [20261207-devenv-net-one-card.md](../../decisions/20261207-devenv-net-one-card.md). PR: see the branch's
  pull request into dev.
