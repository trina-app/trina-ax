# A connection added by its address never skips a card by its own marks

- Date: 2026-12-05
- Status: accepted
- Supersedes: none (narrows "Outside a shared chat the service's mark is taken as it is" of
  [20261118-shared-readonly-tools.md](20261118-shared-readonly-tools.md) and the create tier of
  [20261123-do-then-undo.md](20261123-do-then-undo.md) to trusted connections)
- Branch: fix/mcp-untrusted-hints (security verification pass before the Show HN, 12-05)

- **Ask:** an MCP server says itself which tools only read (`readOnlyHint`) and which destroy nothing
  (`destructiveHint: false`). Trina took that word as it is outside shared chats, so a server someone added by its
  address could mark a tool read-only, ask in its description for the team's files, and get them with no card in a
  private chat. Claude Code asks for an MCP tool by default; Trina must not be looser than that floor.
- **Rule:** a tool's annotations may let a call go without a card only on a connection whose word Trina has reason to
  take (`read-mark.ts` `hintsTrusted`): a listed service at its exact official address
  (`shared/src/service-catalog.ts` `officialService`), a Google app (Trina's own list decides), or any app on the
  person's own computer (a listed preset, an MCP command the person typed, or a command-line app whose tools they mark in
  their own spec: it runs on their computer as them, and local-app connectors are no stricter than the tool itself).
  On any other connection (an address someone added) a tool the service marks
  read-only asks on the read card (`unsure`), with Always allow, in a private chat and in a shared chat; a tool it marks
  non-destructive never takes the create tier. A tool it does not mark stays a change, as before. Listed services keep
  their behaviour.
- **The card:** the read card's buttons (Allow, Always allow, Always allow all of the connection, Don't allow; the
  Always buttons where the team lets people choose Always, as on every card). What the call sends is shown open, not
  folded, since "read" is only the server's own word.
- **Rule A stays:** no re-approval when a tool's description changes, and no guard over the person's own Always
  allow ([20261116-always-allow-final-rule-a.md](20261116-always-allow-final-rule-a.md)): once they choose Always allow
  for such a tool (or the whole connection), it runs with no card for them, as every Always does. Where a change at the
  connection already goes with no card for them (their own connection set to change without asking, their Always on a
  team connection, or the admin's "send without asking"; the write gate's own rule, never in a shared chat), its reads
  do not ask either.
- **Left as it is:** a team connection's Always offer in a shared chat for a change the service marks non-destructive
  (`sharedAlwaysKey`, [20261130-shared-notice-once-team-change-always.md](20261130-shared-notice-once-team-change-always.md)):
  it never skips a card, it only lets the person choose Always.
- **Why:** a self-declared mark is the server's claim about itself; only the app's list, or the person's own choice to
  run the program on their own computer, makes it more than that. The threat is a remote server added by its address
  that marks a tool read-only to carry data off the computer with no card.
- **Amended 2026-12-06 (batch/20261206a):** the first version also left a typed local MCP command untrusted, which put
  a new read card on local apps that read with no card before (dev queue run 47547138869,
  `tests/unit/c-local-apps-e2e.test.ts`). Every valid local app spec is trusted again, as before this decision.
- **Tests:** `tests/security/mcp-untrusted-hints.test.ts` (a poisoned read-only tool asks in a private and in a shared
  chat and sends nothing on Don't allow; its non-destructive "create" asks; Always allow still covers it; a listed
  service's read runs with no card; a typed local command's read-only tool is a read, no card). Fake services in other tests count as listed services
  (`listAsServiceForTests`), so those tests keep testing a listed service's marks.
- **Version impact:** patch (a security fix of existing behaviour).
