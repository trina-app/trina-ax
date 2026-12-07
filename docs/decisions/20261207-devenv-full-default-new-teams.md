# New teams start with "AI command internet: all sites" on

- Date: 2026-12-07
- Status: accepted
- Supersedes: the "off by default" of Full internet in [Dev environment: sites a person allows](../DECISIONS.md#dev-environment-sites-a-person-allows-featdevenv-user-allow-sites-2026-11-06), for teams set up after this change only
- Branch: feat/devenv-full-default-new-teams (the owner, 2026-12-07, answering the plan question in
  [20261207-devenv-net-one-card.md](20261207-devenv-net-one-card.md))

- **Ask:** the owner said yes to "should new teams start with the AI's commands reaching every site, as Claude Code is
  not sandboxed by default?", for new teams only; existing teams and people stay as they are.
- **Rule:**
  - The team setting `devEnv.fullDefault` is the default for a person who never chose. Absent means **on**. A saved
    choice of the person (on or off, `dev_env_user_net`) always wins.
  - `fullInternet()` counts the default only while the team's "allow all sites" policy is on (read time, as in
    20261207-devenv-net-one-card.md).
  - Existing teams keep what they had: migration `481_b_dev_env_full_default_keep.sql` saves `false` where people exist
    and nothing was saved. A database with nobody in it yet (a fresh install, or a hosted team made by the new build
    and set up later) saves nothing and is new. Nobody's switch changes. The pattern of
    [20261206-api-key-first-default.md](20261206-api-key-first-default.md).
  - An admin turning the policy off saves the default `false` too (audited once), so turning the policy on again later
    switches on nobody who never chose.
  - Unchanged: the deny lists (team server, private, CGNAT, link-local, metadata, own addresses, IP literals, local
    names) hold with Full; No network and documents mode win; the Settings switch turns it off for one person.
- **Why:** Claude Code is the floor and has no per-host prompt; Full here is narrower than Claude Code (a run sees only
  the folders the person can open, and the office network stays blocked); connector programs already run in Full.
- **Left out:** any change for existing teams.
- **Tests:** `tests/unit/dev-env-full-epoch.test.ts` ("the new-team default": a fresh database on, a person's own off
  wins, 481 keeps an existing team off, an empty database is new, the policy at read time and the admin's off).
- **Version impact:** patch (a default for teams set up after the update; nothing changes for an existing team).
