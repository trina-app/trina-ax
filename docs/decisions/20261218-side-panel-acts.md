# The side panel's AI does it on the page in front; it explains only when asked how

- Date: 2026-12-18
- Status: accepted
- Supersedes: none (adds to "Rule, the AI acts here" of [20261129-chrome-side-panel](20261129-chrome-side-panel.md) and
  to the prompt of [20261129-chrome-local-engines](20261129-chrome-local-engines.md))
- Branch: feat/side-panel-acts (the owner, 2026-12-18; plan
  [20261218-1150-side-panel-acts](../AGENTS/plan/20261218-1150-side-panel-acts.md))

- **Ask:** in the side panel on a site, with "This page" on and the team's AI answering, the owner asked "can I add an MCP
  here?". The AI explained two options and gave a docs link, and did nothing on the page. "여기서 여는건 대부분 바로
  자동화를 원하는건데": someone who opens the panel next to a page wants it done there, the way Claude in Chrome does it.
- **Root cause:** not the tools, the tab or the site. A panel turn already gets the browser tools in that profile, its
  calls carry `run.here` (the tab in front joins the task's group in the person's own window) and `pageSite` (that exact
  host without a card), as decided on 2026-11-29. The AI made no call at all: the panel's prompt said where "here" is,
  never that a question about doing something here means doing it, so it answered the question.
- **Rule:** one rule (`PANEL_ACT_RULE`, `shared/src/local-engine.ts`), in the team AI's panel prompt (`panelRule`) and in
  the local engines' first prompt when they have browser tools: a request or a question about doing something on this
  page ("can I add X here?", "how do I change Y here?") means do it on the page now, step by step, checking each step,
  then say briefly what was done and what is left. A question the page answers: read it and answer. Explain how instead
  only when they ask how it works, ask for steps or an explanation, or the page cannot be used. General: never keyed to a
  site or a kind of task.
- **Rule, what counts as asked (review, 2026-12-18):** such a question or request is the person asking for it. In the
  team AI's panel turn it also asks to open what it needs (the site's settings, a menu, another page of it), in the tab in
  front or a new tab of the task: the "do not navigate their tab away" line no longer stops that. A save, submit or
  confirm that only carries out what they asked is a step they asked for, done after the read-back of its fields; only
  buying, paying, sending a message or post as them and deleting for good wait for their OK before the final click.
  `WEB_ACTION_CHECK_RULE` (`chat/web-action-rule.ts`) is not changed: its read-back holds in the panel too, and every other
  turn keeps "a step the user has not asked for yet: ask"; the panel rule only says what the person has asked for.
- **What stays:** site cards, "Allow all sites in this profile", the banking, payment and crypto asks, hard blocks, the
  "only these sites" limit (no `pageSite` then), Stop. No new ask, setting or security rule.
- **Local engines (Claude Code, Codex):** their MCP calls carry no `run.here`, so they are told to open the page's address
  in the panel's profile with their own tabs and act there (its site asks once, in a tab, as for any MCP app). Giving them
  the tab in front is left to the owner (below).
- **Open question:** bind a local engine's panel run to the tab in front (a per-run key the extension makes, passed by
  the CLI with its browser calls, checked by the extension against its open panel), so Claude Code and Codex act on the
  same tab as the team's AI. It lets an outside MCP session reach the person's live tab, so it waits for the owner.
- **Tests:** `tests/unit/chrome-panel.test.ts` (the rule in a panel turn's prompt only, general words),
  `tests/unit/e-desktop-local-engine.test.ts` (the local prompt with and without browser tools).
- **Version impact:** server and desktop patch (the AI's instructions). The extension 0.18.4 (patch, no behaviour
  change: `shared/src/local-engine.ts` is one of its build inputs; 0.18.3 is #1536's; no `chrome-v` tag).
