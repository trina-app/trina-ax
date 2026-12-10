# Outgoing tools get no stored-key check: the same as Claude Code

- Date: 2026-12-10
- Status: accepted
- Supersedes: none (closes the proposals in PR #22 and PR #23, TC-3096 and TC-3097)
- Branch: docs/no-outbound-key-gate (the owner 2026-12-10: "클로드 코드랑 똑같이 해")

- **Ask:** PR #23 would refuse a `web_fetch`, browser or `box_shell` call whose outgoing part holds one of the team's
  stored connection keys, and refuse every such call while the stored keys cannot be read (fail closed). PR #22 would
  catch a stored key split by line breaks in more places.
- **Rule:** do what Claude Code does. Claude Code checks no outgoing request, browser input or shell command for
  secrets, and it does not stop working when it cannot check. So Trina adds no stored-key check to `web_fetch`, the
  browser tools (the desktop app's browser, the person's Chrome, the MCP browser tools) or `box_shell`, and nothing is
  refused because stored keys cannot be read.
- **Kept:** what is already on dev stays as it is: the person's stored keys stay hidden from the model's view
  ([20261207-loosen-web-gates.md](20261207-loosen-web-gates.md)), calls to connected services keep their hiding, and
  records and logs keep their redactors. This decision only stops new outgoing gates; it removes nothing.
- **Why:** [20261207-loosen-web-gates.md](20261207-loosen-web-gates.md) set the direction: Trina stops blocking what
  Claude Code and Claude in Chrome simply do. A fail-closed gate would stop the browser and web fetches whenever the key
  store has a fault, for a leak path Claude Code does not guard either.
- **Version impact:** none (docs only).
