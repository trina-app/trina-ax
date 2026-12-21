# An outside AI app may ask the team's AI (company agent over MCP), behind a switch that is off

- Date: 2026-12-21
- Status: accepted
- Supersedes: none
- Branch: feat/mcp-agent-ask (the owner, 2026-12-21; plan [20261221-0628-mcp-agent-ask](../AGENTS/plan/20261221-0628-mcp-agent-ask.md))

- **Ask:** a company sets up its agent on its team server once; each employee's own AI app (Claude, Claude Code,
  ChatGPT, Codex, Cursor) connects to the team's MCP address and talks to that agent. A gate in front of it filters what
  employees' agents ask (allow, refuse, escalate, route), with a fast decision model (Jev by TypeSafe). The answer shows
  inside the client (MCP Apps). The agent may act, with a person's OK for anything risky. It must be easy to remove.
- **Rule:**
  - **Switch.** Admin › AI apps, "AI apps may ask the team's AI", off by default and for every existing team. One JSON
    setting (`companyAgent`), no change to the team settings' schema. While off: no consent box, `mcp:agent` is not in
    `scopes_supported`, `ask` is not listed and answers that the team has not opened its AI, no decision model is
    called. Turning it off hides the tools again from connections that have the scope.
  - **Scope `mcp:agent`.** Its own box on the consent page ("Ask the team's AI"), unticked at first, offered only while
    the switch is on; never a guest's (no guest has a grant). A grant made before it never gains it (a refresh only
    narrows). A build without this feature drops the scope on the next refresh (unknown scopes are filtered).
  - **`ask` / `ask_result`.** An allowed question is one normal chat turn of the person, started as a question from
    Slack is (`clientKind: 'mcp'`): their folders, skills, connections, engine, budget, usage and audit, in a new chat
    of theirs (or the chat of an earlier ask, `follow_up_of`) that they can open and continue in the app. The text is
    not counted as typed by the person (`typed: ''`): no card is skipped for "the person asked for it in their own
    words". Like Slack, cards wait inside the call (`questionsWaitInCall`), the person's own Always allow holds and is
    never offered, a cut-off answer is not continued by itself, and past-chats search is off. A card is answered in the
    app through the chat's link (`status: needs_you`), never over MCP: an outside model cannot answer it (the rule for
    skills and rooms). One call waits up to 45 s (Codex ends a tool call at 60 s), then `{ status: "running", ask_id }`
    and the app calls `ask_result`. The call runs outside the connection's file queue.
  - **Gate.** Layer 1, fixed rules: questions per person per hour (default 30), blocked words (case ignored), the AI
    budget (`budgetBlock`). Layer 2, the decision model, modes off (default) / log only (decides and is recorded, never
    blocks) / enforce. In enforce, no answer or a low confidence (below the threshold, default 0.7) escalates to an
    admin: it fails closed. Escalated questions wait for an owner or admin in Admin › AI apps, who allows (the turn
    starts as the person) or refuses; the question text is kept only while it waits.
  - **Jev.** One Choice question over allow / deny / escalate (and route:<skill>), the state the question, the asker's
    role and group names and the team's policy text. The key is stored as a team secret, never sent back. When it is
    on, those go to TypeSafe: the admin page says so, and it is off until an admin turns it on.
  - **MCP Apps.** `ask` and `ask_result` link one `ui://` page (`text/html;profile=mcp-app`) that shows the answer, its
    status and an "Open in Trina" link. The page only displays: it never calls tools, since the server cannot tell a
    person's click there from the model.
  - **Audit.** `remote_mcp.agent.ask` per ask (decision, who decided, reason code, confidence), `remote_mcp.agent.decided`
    for an admin's decision, `company_agent.settings` for changes: never the question, the policy text or the words.
  - **Removal.** The code is one folder (`server/src/connectors/remote-mcp/agent/`) plus a few hooks; the migration only
    adds a table (`146_a_mcp_agent_asks`). Reverting the PR removes the feature; older builds ignore the table.
- **Why:** the connector already gives outside AI apps the person's files under their permissions; the turn path
  Slack uses already runs a question as the person with every check. Reusing both keeps one permission model. The gate
  adds a company's own filter on top and never widens anything.
- **Left out:** several company agents per team; a read-only turn (one scope; risky actions wait for the person's card
  in the app); approvals by group leads; the decision model choosing among skills by itself without names given.
- **Tests:** `tests/unit/remote-mcp-agent-ask.test.ts`, `remote-mcp-agent-jev.test.ts`, `remote-mcp-agent-escalate.test.ts`,
  `remote-mcp-agent-ui.test.ts`, the web tests of the consent page and the admin page.
- **Version impact:** minor (a new feature behind a switch that is off; one additive migration).
