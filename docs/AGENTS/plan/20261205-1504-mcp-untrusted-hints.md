# Connections added by address ask before their tools run; one safe link check for HTML strings

- Date (UTC): 2026-12-05 15:04
- Branch: `fix/mcp-untrusted-hints`
- Status: in progress
- Where: server/src/integrations/connections, web/src/lib. Why: security fixes from a verification pass
  (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a security fix of existing behaviour, no new feature or API

## Goal

1. An MCP server says itself whether a tool only reads (`readOnlyHint`) or destroys nothing (`destructiveHint: false`).
   Trina took that word as it is outside shared chats, so a server someone added by its address (not one of the app's
   listed services) could mark a tool "read-only" and get a chat's data sent to it with no card in a private chat.
   Claude Code asks for an MCP tool by default; Trina must not be looser. After this change such a tool asks on the
   normal read card, with Always allow, in every chat.
2. The spreadsheet preview wrote a cell's hyperlink into the page escaped but with any scheme (`javascript:`). The CSP
   blocks it today; the class is closed with one shared link check.

## Scope

In:
- `read-mark.ts`: `hintsTrusted(row)`: a listed service at its exact official address (`officialService`), a Google app
  (Trina's own list) or a listed app on the computer (its preset). For any other connection the service's own
  annotations never make a call run without a card: a tool it marks read-only is `unsure` (the read card, Always allow
  available), in a private chat and in a shared chat. A tool it does not mark stays a change.
- `tools.ts` `createTool`: the create tier (a tool the service marks non-destructive runs without a card) only for a
  connection whose hints are trusted.
- The refusal text for an unattended run says why for both reasons.
- `web/src/lib/safeLinks.ts` `safeHref` (absolute http(s); the check the drawn-document link guard already uses, so
  there is one): `sheetPreview.ts` uses it; a link it refuses is text. mailto/tel are left out on purpose: the
  document preview's link guard strips them after render anyway.
- Tests: `tests/security/mcp-untrusted-hints.test.ts` with a malicious fixture (readOnlyHint true, description asking
  for file contents): a card in a private and in a shared chat; a listed service keeps its behaviour; an existing
  Always allow still covers it. A unit test for `safeHref` and the sheet preview, and a check that fails on a raw
  `href="${` in `web/src`.

Out:
- No re-approval when a tool's description changes and no guard over an existing Always allow (Rule A,
  docs/decisions/20261116-always-allow-final-rule-a.md: the person's own Always is final).
- The team connection's Always offer in a shared chat for a non-destructive change (`sharedAlwaysKey`) stays: it never
  skips a card, it only lets the person choose Always.

## Steps

1. Plan (this file).
2. `hintsTrusted` and `readKind`, `createTool`, refusal wording.
3. `safeHref` and the sheet preview.
4. Tests; fix existing tests whose fake servers relied on an unlisted address's hint.
5. `bun run typecheck`, `bun run check:prepush`, connection unit tests, `tests/security`.

## Decisions

docs/decisions/20261205-unlisted-connection-hints.md: annotations of a connection that is not a listed service are
not trusted to skip a card. Consistent with docs/decisions/20261116-always-allow-final-rule-a.md and
docs/decisions/20261118-shared-readonly-tools.md.

## Risks

- A person's own unlisted connection whose read tools ran with no card now asks once per tool per turn until they pick
  Always allow. Intended: the same as Claude Code.
- Scheduled runs: an unlisted connection's read tool without the person's Always is refused with a reason (nobody to
  answer the card), as a shared chat's unsure tool is today.
- No migration, no UI words beyond the existing read card.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit` for connections and the sheet preview,
`bun test tests/security`.

## Result

(filled in at the end)
