# Dev environment internet: one card, with "Allow all sites" first

- Date (UTC): 2026-12-07 01:33
- Branch: `fix/devenv-net-one-card`
- Status: draft (waiting for the owner's plan review; no code yet)
- Where: server (`server/src/devenv/`, `server/src/chat/tools.ts`), shared (card schema), web (`AskCard.tsx`,
  `DevEnvSites.tsx`, i18n), `scripts/dev-env/srt/srt-full.mjs`. Why: the dev-environment (srt) network path owns this
  card (docs/REPOSITORY-RULES.md). `server/src/tools/url-gate.ts` and `connection-urls.ts` are NOT touched: another
  builder owns them.
- Version impact: **minor**. A new choice on a card ("Allow all sites") and a changed card flow, no breaking API for
  older apps (the old `once` answer is still accepted, see Steps 4).

## Goal

The owner asked Trina to fetch the public `last30days` skill and run it. Its script reaches reddit.com,
hn.algolia.com, api.github.com and more. Trina showed one "AI가 api.github.com에 접속하려고 했어요. 허용할까요?" card per
host, and the command ran again and was blocked again after each one. Owner: "이게 페이지 마다 다 뜨네??? 말이 되나?"

Plain Claude Code runs the same script with no per-host prompt (`ai-should-match-claude-code`). After this change the
person answers **one** card, and can pick "모든 사이트 허용" once and never see this card again.

## Root cause

Three things together make one card per host and one re-run per card:

1. **srt does not tell the server which host it blocked.** With `strictAllowlist: true` (the default for every person
   who has not turned Full on, `server/src/devenv/srt/config.ts:324`) srt has no ask callback; its proxy answers 403
   and the server only sees the command's text. `BLOCKED_SITE` (`server/src/devenv/tool.ts:699`) matches the 403
   text, and `blockedHint` (`tool.ts:700-702`) tells the AI "call box_shell again … with request_sites set to **the
   host name**". The AI only learns the host the error text names, usually the first one that failed. Decided so in
   2026-11-06 ("srt does not tell the server which host it blocked … So the AI names the host",
   `docs/DECISIONS.md` "Dev environment: sites a person allows", "How the AI asks"; and under "Not done": "a better
   path is srt's `--control-fd` or a decider for `-c` runs").
2. **One card per host, even when several are known.** `askSites` (`tool.ts:651-697`) loops over `request_sites` and
   awaits `h.askSite` (`server/src/chat/tools.ts:440-445`) once per host, so a command with five hosts is five cards
   in a row.
3. **The card never offers the real fix.** Full internet exists (`isFull`, `config.ts:224`; `SRT_PATHS.cliFull`,
   `config.ts:23`; `scripts/dev-env/srt/srt-full.mjs`; `server/src/devenv/sites.ts:44-54`), but only behind a switch in
   Settings › AI 작업의 인터넷 (`web/src/components/settings/DevEnvSites.tsx:39-86`). The card
   (`web/src/components/chat/AskCard.tsx:164-185`) offers only 이번만 허용 / 항상 허용 / 허용 안 함 for one host. So the
   person cannot say "just let it work" where the question is asked.

Loop: run → 403 on host A → AI asks for A → card → run again → 403 on host B → card → …

## Current behaviour and the decisions behind it

- `docs/DECISIONS.md` "Dev environment: sites a person allows" (2026-11-06): owner + Dion: "Let's follow Claude Code:
  when a site is blocked, ask the user, and the user can allow it (once or always), with no admin step. Plus a Full
  internet option with a clear warning." Built as: AI-named hosts (`request_sites`, max 5), one `dev_env_site` card per
  host (once / always / deny), Full internet per person, **off by default**, only in Settings after a warning
  (`DEV_ENV_FULL_WARNING_VERSION` 1). No admin step for either. No network (team or plan) wins over everything.
- `docs/decisions/20261123-ask-registry-findings.md`: a full own list (2,000) makes the card drop Always and say so (no
  silent once). Kept.
- `docs/decisions/20261122-always-allow-holds-everywhere.md` (Rule A): an Always answer is final. Kept: "모든 사이트
  허용" and "이 사이트만 허용" are both Always answers.
- `docs/decisions/20261206-paste-connect.md`: connector programs on the team server already run in Full internet with
  the deny lists (owner decision 2026-12-06), so Full is already the accepted mode for programs Trina runs. Unchanged.
- Why the default is an allowlist: the 2026-11-06 decision kept Full off by default because a run can read every file
  the person can read, and Full lets it send them to any site ("The AI can send files you can read to any site").

What this plan **supersedes** (written in the new decision file, not in `docs/DECISIONS.md`):

- "How the AI asks" (AI names the host): the server now learns the blocked hosts from srt itself (Step 1). The AI's
  `request_sites` stays for asking up front.
- "The card … decision once|always|deny" for one host: one card for the set of hosts, with "Allow all sites" first,
  and no "Allow once" (Step 3). Lean UI, and Always is the normal answer (Rule A).
- "Full internet … only in Settings": the card can turn it on too; the card carries the same warning sentence and the
  answer records `DEV_ENV_FULL_WARNING_VERSION`.

## The new card flow

### What triggers it

1. **After a blocked run (the common case).** Every open-network run goes through `full.mjs` (it already acts as
   `cli.js` with `strictAllowlist: true`). New: for a person without Full, the runner writes `strictAllowlist: false`
   too, and `full.mjs` gets a `--deny-record <file>` mode: its callback **refuses** every off-list host and appends the
   host name to a record file the run cannot see (in the server's run folder, outside the sandbox; one line per host,
   at most 50 hosts, 253 bytes each). The deny lists still come before the callback, and the callback refuses
   addresses and local names as today. So nothing the run can do widens its network; the server only learns which
   public host names were refused. After the command ends, `srtShell` reads the record: if it holds hosts that pass
   `userSiteProblem` and are not allowed, the tool raises **one** card for all of them.
   Fallback when `full.mjs` is missing (old install): today's 403 text match and `request_sites`, but still one card
   per call.
2. **Up front.** `request_sites` (the AI knows the command needs sites): the hosts that are not allowed yet go on one
   card, not one card each.

No card in: No network (team or plan), a sub-agent's call (it reports the hosts to the main AI, as now), a scheduled
run (refused with "allow it in a chat first", as now), a host the person refused in this answer (as now).

### The card (one per command)

Title, one host: `AI가 {host}에 접속하려고 했어요` / `The AI tried to reach {host}`.
Title, more: `AI가 사이트 {n}곳에 접속하려고 했어요` / `The AI tried to reach {n} sites`, the hosts listed under it
(first 8, then "외 {n}곳" / "and {n} more").

Body, one line: `모든 사이트를 허용하면 내 채팅의 AI 작업이 어느 사이트든 접속해요. 내가 읽을 수 있는 파일을 보낼 수도 있어요. 팀 서버와 사내 네트워크는 계속 막혀요.`
/ `With all sites allowed, the AI's work in my chats can reach any site, and can send files I can read. The team server
and office network stay blocked.`

Buttons (left to right; the first is the primary button):

| Korean | English | What it does |
|---|---|---|
| 모든 사이트 허용 | Allow all sites | Turns this person's Full internet on (`setFullInternet`, warning version recorded, audit `dev_env.full_on` with `via: card`), then the command runs again. No more site cards for this person while it stays on. |
| 이 사이트만 허용 (n>1: 이 사이트들만 허용) | Allow only this site (n>1: Allow only these sites) | Adds the hosts to the person's own list (Always, Rule A; audit `dev_env.site_allowed` scope always), then the command runs again. A full list: the hosts count for this answer only, and the card says so (today's `listFull` line). |
| 허용 안 함 | Don't allow | Nothing is kept; the hosts are refused for the rest of this answer (today's rule); the AI is told which hosts were refused. |

"이번만 허용" is removed from the card (lean: three buttons, and Always is what people mean). An older app's answer
`once` is still accepted and treated as today (this answer only), so a stale window does not break.

When the team does not allow it (see Scope), the first button is not shown and one line replaces the body:
`팀에서 모든 사이트 허용을 막아 두었어요. 이 사이트만 허용할 수 있어요.` / `Your team doesn't allow all sites. You can allow
only these sites.`

### The re-run

**Automatic, once, in the same tool call**, for a foreground command: the person just said yes, and the AI would run
the same command again anyway (that is what made the loop visible). The tool result says
`The first run was blocked on reddit.com, api.github.com; the person allowed all sites; this is the second run.`, with
the second run's output. If the second run is blocked again (a new host appears only after the first ones work), a
second card is possible only if Full is still off; with Full on there is none. At most one automatic re-run per call.

A job or dev server is not re-run by the server (it may have been running for long and have side effects): its notice
and the tool result tell the AI the hosts were allowed and to start it again.

## Scope

- **Per person**, as today's switch: "모든 사이트 허용" is the same `dev_env_user_net` row that Settings turns on, for
  all of that person's chats. Not per chat (a second card in the next chat is the noise the owner rejected), not per
  team (a person must not widen other people's runs).
- **Team policy.** Today there is no team rule for dev-env Full; only No network. The team already has one policy for
  "allow all websites" (`browserAllowAll` and `webAllowAll`, Admin › Team settings, both on by default;
  `server/src/tools/web-allow-all.ts` `teamAllowsWebAll`). **Recommendation: use the same team policy** — one admin
  answer for "may members let the AI reach every website", no new switch (lean). When the admin turns it off, every
  member's dev-env Full is turned off in the same transaction (today's `teamPolicyOff` pattern; the runs that started
  with it stop: `netNarrowed`), the card hides the first button and says so, and the Settings switch is disabled with
  the same line. Admins and owners pick it for themselves like anyone else; the policy binds them too (the desktop
  policy does). Question for the owner: OK to share the policy, or a separate dev-env switch?
- **Shared chats.** As today: a run in a shared chat uses the network of the person who owns the turn (her Full or her
  sites), and only she can answer the card (`ownTurn`). Unchanged.
- **Guests.** No dev environment (`commandMode` refuses guests), so no card. Unchanged.
- **Scheduled runs.** No card. With Full on, their runs have Full (Rule A: an Always holds in scheduled runs too, as
  the person's sites do today). Without, refused with "allow it in a chat first".
- **Sub-agents.** No card; their refusal names the hosts so the main AI's next call raises the one card.
- **Documents mode / No network.** Never a network; no card. Unchanged.

## Security

- **Still denied in Full**, unchanged: the team server's host names and other Trina hosts, `DENIED_NAMES` (metadata
  names), `DENIED_RANGES` (private, CGNAT, link-local and `169.254.169.254`, ULA, loopback), the VM's own public IPs,
  IP literals in any spelling and local names (`full.mjs` `fullAllows`). Tests prove a Full run still cannot reach
  them (Linux attack cases A12c/A12e/A13f/A14f/A27f stay green).
- **The record mode** adds no reach: its callback always refuses; it only writes names to a file outside the run. The
  file is read with a size cap and each line is checked with `userSiteProblem` before it is shown, so a run cannot put
  an address, a local name or text on a card.
- **Exfiltration.** Full lets a run send files the person can read to any public site. That risk is not new (the
  Settings switch has existed since 2026-11-06); what changes is that it is one click on a card. The card says it in
  one plain line (above). Compared with Claude Code: Claude Code runs a script with the user's whole account and the
  whole internet, and reaches the user's own LAN, metadata and localhost too. Trina's Full is narrower: the run sees
  only the folders the person can open, and private/metadata/own-host stay blocked.

## Settings › AI 작업의 인터넷

Today: intro, my sites (n/2,000) with Remove, the "모든 사이트 허용" switch with a hint ending "기본값은 꺼짐이에요" and a
warning dialog, the team's sites folded.

After: the same section, with the switch first (it is now the main choice), its hint without "기본값은 꺼짐이에요", and
the intro saying the chat card can turn it on. When the team policy is off: the switch is disabled with the same line as
the card. The dialog when turning it on from Settings stays.

## The default question

Should new teams start with dev-env internet on Full (as Claude Code is not sandboxed by default)?

**Recommendation: yes for new teams, per person on by default, team policy on; existing teams unchanged.** Reasons:
(1) Claude Code is the floor and it has no per-host prompt; (2) Full already keeps private, metadata and own-host
blocked, which Claude Code does not; (3) connector programs already run in Full (2026-12-06); (4) with one card the
allowlist start costs only one click, so this is a smaller win than the card fix and is not needed to stop the loop.
Against: a new team's members would never see the exfiltration line. **This plan does not change the default**; it
waits for the owner's answer. If yes, it is a small follow-up PR (a default for rows that do not exist yet, only on
teams created after the release, plus a line in the admin's dev-env warning).

## Steps

1. `srt-full.mjs`: `--deny-record <file>` mode (refuse + record), self-test case; `install-srt.sh` self-test runs it.
   Runner: every open-network run uses `full.mjs`, `strictAllowlist: false` plus the record flag for non-Full; record
   file in the run's server folder; cleaned with the run.
2. `tool.ts`: read the record after a foreground run; `askSites` asks once for the set; automatic re-run once;
   `blockedHint` says the person was asked (or, in the fallback, to list **every** blocked host in one call).
3. Card: `dev_env_site` gets `hosts: string[]` (`host` kept for older apps = first host), `fullOffer:
   'yes' | 'team_off' | 'unavailable'`; answer `decision: 'all' | 'always' | 'deny'` (`once` still accepted).
   `chat/tools.ts` `askSite` → `askSites(hosts, …)`.
4. Team policy: `teamAllowsWebAll` gates dev-env Full (`fullInternet`); turning the policy off turns rows off
   (admin.ts calls the dev-env off too; no change to `url-gate.ts` or `connection-urls.ts`).
5. Web: `AskCard.tsx` card (three buttons, hosts list, team-off line), `DevEnvSites.tsx` order and disabled state;
   i18n in all 6 languages with `en.ts` as the source.
6. Docs: `docs/decisions/20261207-devenv-net-one-card.md`, `changes/devenv-net-one-card.md`, `docs/ASKS.md` row
   `dev.site`, `docs/how-permissions-work.md` lines on dev sites.

No migration (existing tables `dev_env_user_net`, `dev_env_site_grants`).

## Tests

- Unit (`tests/unit/dev-env-srt.test.ts`, `dev-env-sites.test.ts`): a command blocked on 3 hosts → exactly one card
  with 3 hosts; "Allow all sites" → Full on, re-run once, a second blocked command raises no card; Full run's settings
  still deny private ranges, metadata names, own host; team policy off → card without the first button, a forged
  `all` answer refused, Settings switch refused; record file lines with an IP or local name never reach a card;
  sub-agent / scheduled / No network get no card.
- `full.mjs` self-test and `tests/linux/srt-attack.ts`: record mode refuses everything and never allows a host.
- Web unit suite, i18n tests, `engine-prompt-pin` (the box_shell text changes), security tests touched,
  `bun run typecheck`, `bun run check:prepush`.
- Web e2e (`web/test/e2e/dev-env-sites.spec.ts`): the card at 390 and 1440, light and dark; screenshots saved for the
  owner.

## PR split

One PR (the card, the record mode and the team policy are one behaviour; splitting would ship the half that still
loops). The default-to-Full change, if the owner says yes, is a second small PR.

## Result

(Filled in at the end.)
