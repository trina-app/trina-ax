# One site card per AI command, with "Allow all sites" first

- Date: 2026-12-07
- Status: accepted
- Supersedes: in part [Dev environment: sites a person allows](../DECISIONS.md#dev-environment-sites-a-person-allows-featdevenv-user-allow-sites-2026-11-06)
  ("How the AI asks", the one-host card with once / always / deny, Full internet only in Settings, and "no admin
  step" for Full internet)
- Branch: fix/devenv-net-one-card (the owner, 2026-12-07: "이게 페이지 마다 다 뜨네??? 말이 되나?"; plan
  [20261207-0133-devenv-net-one-card.md](../AGENTS/plan/20261207-0133-devenv-net-one-card.md), two plan reviews)

- **Ask:** the owner had Trina fetch and run the public `last30days` skill. Its script reaches reddit.com,
  hn.algolia.com, api.github.com and more; Trina showed one "AI가 api.github.com에 접속하려고 했어요" card per host, and
  the AI ran the command again after each one. Claude Code is the floor: it runs such a script with no per-host prompt.
- **Root cause:** srt never told the server which hosts it refused, so the AI named them from the error text, one at a
  time (`request_sites`), and every named host got a card of its own. The real fix, Full internet, was only in
  Settings.
- **Rule:**
  - **The server reads srt's own deny record.** People without Full keep `strictAllowlist: true`. For a foreground
    command the runner sets `TRINA_SRT_DENY_RECORD` (an environment variable, never an argv flag: an older `full.mjs`
    passes argv on to `cli.js`, and an unknown flag there would fail every run). `full.mjs` takes it out of its own
    environment before `cli.js` loads, subscribes to srt's violation store and appends each new host refused as "not on
    the allow list" to `<runId>.hosts` next to the exit file at once (a run killed by SIGKILL keeps them), at most 200,
    then a `#count` line at exit. The store keeps only its last 100 entries and hands over that tail on each change, so
    the dedupe set keeps the real hosts behind a flood. A run that asks for a record goes through `full.mjs` on every
    system (a systemd unit, a scope, a direct run and the Mac's `mac.mjs`; it acts as `cli.js` with a strict list), and
    only where `full.mjs` is installed. The file is in the run's `denyRead` and `denyWrite`: the command can neither
    read nor write it (attack case A13r with bwrap; checked under Seatbelt on macOS). Jobs and dev servers get no
    record.
  - **One card per command.** After a foreground command (whatever its exit code) the hosts in the record, checked
    with `userSiteProblem` and not allowed now, go on ONE `dev_env_site` card (`hosts`, at most 8 listed, `more` for the
    rest). `request_sites` with several hosts is one card too.
  - **The buttons:** "Allow all sites" / 모든 사이트 허용 (the person's "AI command internet: all sites", audited
    `dev_env.full_on` with `via: card`), "Allow only this site (these sites)" / 이 사이트만 허용 (exactly the listed hosts on
    the person's own list), "Don't allow" / 허용 안 함. With the team's Always switch off (`roomAlwaysAllow`): "This
    answer only" / 이번만 허용 and "Don't allow", as the office and browser cards (`noAlways`). An answer the card did not
    offer counts as no answer.
  - **Only the hosts shown are granted.** A host the card does not list is never allowed by "only these sites" (a
    prompt-injected script could slip in its own host); it stays blocked and the AI may ask for it in a later call.
  - **No run again by the server.** The first run may have posted or written already; the result says what the
    person allowed and "run the command again if it is still needed". Claude Code never re-runs on its own either.
  - **Team policy, read every time.** Full internet for commands follows the team's existing "allow all sites" policy
    (`browserAllowAll` and `webAllowAll`, Admin › Team settings; no new switch; the row now says it covers the AI's
    commands too). `fullInternet()` counts a row only while the policy is on and the row's epoch is the policy's current
    epoch (as `webAllowAll`). Turning the policy off turns every row off, audited. Migration 480 (B's range, beside 247 that made the table) adds the epoch and
    fills it with the team's current `web.allowAllEpoch`, so nobody loses Full by the update; on a team whose policy is
    off at the update, a row that is on is turned off (audited), so turning the policy on later gives Full to nobody
    who did not turn it on again. While the policy is off
    the card shows "Your team doesn't allow all sites" and no "Allow all sites"; Settings shows the switch off and
    disabled with the same reason.
  - **Names.** The Settings section is "AI command internet" / AI 명령의 인터넷, its switch "AI command internet: all
    sites" / AI 명령의 인터넷: 모든 사이트, with one line saying commands can send files you can read. The web-viewing
    switch ("Allow all websites", `user_web_access`) stays a separate switch.
- **Unchanged:** Full internet still refuses the team server, other Trina hosts, private, CGNAT, link-local, metadata
  and the VM's own addresses, IP literals and local names. Scope is per person; a shared chat uses the turn owner's
  network; guests have no dev environment; No network wins over everything.
- **Not done:** defaulting new teams to Full (a question for the owner, recommended yes for new teams only; a
  separate PR if so).
- **Tests:** `tests/unit/dev-env-srt.test.ts` ("sites a person allows": one card for several hosts, 8 listed and the
  rest never granted, a killed run, "Allow all sites" then no card and the deny lists in force, the team policy off,
  the Always switch off, a scheduled run), `tests/unit/dev-env-full-epoch.test.ts` (migration 480 with epoch 2, the
  read-time policy check, the record format), `full.mjs --self-test`, `web/test/e2e/dev-env-sites.spec.ts`.
- **Version impact:** minor (a new choice on a card and a changed card flow).
