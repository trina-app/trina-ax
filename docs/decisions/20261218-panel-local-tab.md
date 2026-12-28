# Claude Code and Codex in the side panel act on the tab in front, by a one-time key per send

- Date: 2026-12-18
- Status: accepted
- Supersedes: "Local engines" and "Open question" of [20261218-side-panel-acts](20261218-side-panel-acts.md) (they
  worked in tabs of their own); "Rule, the browser tools" of [20261129-chrome-local-engines](20261129-chrome-local-engines.md)
  for the tab only (sites, approvals and the CLI's limits are as there)
- Branch: feat/panel-local-tab (the owner, 2026-12-18: "YES, Claude Code and Codex in the panel should act on the tab in
  front, like Trina AX does"; plan [20261218-1311-panel-local-tab](../AGENTS/plan/20261218-1311-panel-local-tab.md))

- **Ask:** in the side panel the team's AI works on the tab the person is looking at (`run.here`,
  [20261129-chrome-side-panel](20261129-chrome-side-panel.md)). The person's own Claude Code or Codex in the same panel
  reach the browser through the team's MCP, as an outside AI app, so they got a window of their own and the page's site
  asked. The same panel should act the same way whichever AI answers.
- **Rule, the key:** for each send to a local engine the panel asks the extension's worker for a key (`panel.key` with
  the chat and the panel's window). The worker notes the tab in front of that window and makes the key in one step
  (`notePanelKey`: 128 random bits, `crypto.getRandomValues`), only for a local engine's chat (`local-<32 hex>`), only
  when the team server's hello said `panelKeys` (an older server would drop the key), one live key per chat (a new send
  ends the older one), at most 20 kept. A note first drops the chat's earlier tab, so a failed lookup leaves no tab and
  no key: a key is never made for a tab an earlier message noted (security review, #1539).
- **Rule, the path:** the panel sends the key with `engine.run` only to a desktop app whose status said `panelKey: true`
  (an older app's strict request schema would refuse it). The app writes it into the CLI's stdin prompt, never argv:
  "pass `panel` with every browser tool call; only as that argument, never anywhere else", with the act-on-this-page rule
  of #1538 (a request here counts as asking to open the settings or another page, in that tab or a new tab of the
  task), and a fallback: if `tabs_context` does not list the tab, open the page's address in that profile and act there. The team's MCP browser tools take an optional `panel` argument (pattern `^[0-9a-f]{32}$`); the server takes it
  out of the tool's arguments and sends it as `run.panelKey` (with `pageSite` unless the profile is limited to its own
  sites, as for `run.here`) only to an extension that announced `panel-key`. A `panel` inside `browser_batch`'s steps is
  not a key and is removed from the step. Nothing logs it (the call's audit has the
  tool, profile and host only).
- **Rule, the tab:** the extension gives a call with `run.panelKey` the tab in front (the same `hereRun`: that tab joins the
  task's group in the person's own window; new tabs of the task open there) only when all hold: the key is one it made
  and has not ended, it is less than 16 minutes old (a local answer runs at most 15), that window's panel is still open
  (closing it ends its keys), and the call's run is the first run that used the key (bound at first use; any other run
  gets nothing from it). The key ends with the answer (done, error, Stop, the app gone). Otherwise the call runs as
  before, in the run's own window. `pageSite` is that exact host, never a banking, payment, office or hard-blocked one
  (`panelPageSite`, unchanged).
- **Security reasoning:**
  - *Who can present a key:* only an AI that was given it. It exists in the worker, the panel page, the native message to
    the desktop app, the CLI's stdin and its session history on the person's own computer, the MCP call over TLS to the
    team server, and the call to the extension. No other AI app is told it; the team server never makes one and only
    forwards one an MCP call carries to the profile that call goes to.
  - *What a key gives:* exactly what the team's own panel turn already gets ([20261129-chrome-side-panel](20261129-chrome-side-panel.md),
    accepted with its residual risk): the one tab the person had in front when they sent, its exact host without a card,
    while they keep the panel open. It adds no site, no profile, no tool, no ask answer; sites other than that host, the
    hard blocks, payment fields, "only these sites", Stop and the person's own Claude Code / Codex limits are unchanged.
  - *A leaked key:* it is bound to the first run that uses it, and the local engine's first browser call is that use, so a
    key seen later (an injected page talking the AI into typing it somewhere) gives another app nothing. Before that
    first call the AI has read only the page's title, address and selection; even then a leaked key needs another AI app
    the same person connected to the team's MCP, calling in the same profile, within the answer's minutes, while the panel is open, and gives it
    one tab the person was looking at. The prompt tells the AI never to write the key anywhere but the argument.
  - *Guessing:* 128 random bits, a few live at a time, each for minutes: not guessable.
  - *Another program of the same OS user:* it can already start the CLIs through the app's socket (residual risk of
    20261129-chrome-local-engines); it cannot mint a key (only the extension's own pages reach the worker) and the
    panel's port check stands.
  - *Clients without an MCP session id:* their calls share one run per AI app connection (`runIdOf` with an empty session
    key), so a key bound to that run serves every conversation of that app while it lives. Each still needs the key,
    which only the panel's CLI is given, and the run gets only the one tab and host of that send, while the panel is
    open and the answer runs. A CLI that sends a session id binds the key to that one session; one that does not, to
    its connection's shared run: the same person's same app, which the person connected themselves.
  - *Older pieces:* an older app gets no key (its status lacks `panelKey`); an older extension gets no `run.panelKey`
    (no `panel-key` feature) and the server strips `panel` anyway; an older server never sends one and never says `panelKeys`, so the extension makes none and the AI is not told to
    look for a tab it would not get. Each case is the
    behaviour of #1538: the AI works in tabs of its own.
- **Left out:** other MCP apps (claude.ai, Codex outside the panel) get no key and keep their own windows; the team's own
  panel turn is unchanged (`run.here`).
- **Tests:** `tests/unit/chrome-ext-panel.test.ts` (noted and made in one step, only with a server that takes keys; a
  failed tab lookup leaves no key and no earlier tab; bound to the first run; a new send, the answer's end, time and the
  panel closing end it), `tests/unit/chrome-final-qa.test.ts` (`callHere`: a resolving key gives the tab and the exact
  page site; an unknown or another run's key neither), `tests/unit/chrome-link.test.ts` (the relay drops `panelKey`
  next to `here` and a malformed one), `tests/unit/chrome-ext-local-engine.test.ts` (asked and sent
  only with an app that takes it and the browser tools; ended with the answer), `tests/unit/e-desktop-local-engine.test.ts`
  (in every message's prompt, never in argv, a malformed key refused; status says `panelKey`),
  `tests/unit/remote-mcp-browser.test.ts` (`panel` stripped, also inside a batch's steps; `run.panelKey` with or
  without the page site, only with `panel-key`; hello says `panelKeys`).
- **Version impact:** minor: a new capability (desktop app, server's MCP tools gain an optional argument), the extension
  0.19.0 (a new feature it announces). No `chrome-v` tag.
