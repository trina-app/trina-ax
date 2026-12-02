# Technical deep-dive: how one server keeps many people's AI apart

- Date (UTC): 2026-12-02 03:23
- Branch: `docs/how-permissions-work-one-server`
- Status: done
- Where: docs/, README files. Why: engineers ask how a single-user CLI (Claude Code, Codex) is shared safely on one server; the answer is spread over code and decision files.
- Version impact: none, documentation only.

## Goal

One English document for skeptical engineers (Hacker News readers) that explains the process model, the identity
binding, the single permission check, the Linux sandbox, shared chats, prompt injection and the honest limits, with
file:line citations to the code on `dev`.

## Scope

In: `docs/how-permissions-work.md`, one diagram (light and dark PNG at 2x, rendered from HTML with headless Chrome),
one line with a link in "How it's built" of README.md and the 5 translated READMEs.
Out: code changes. Translating the document itself.

## Steps

1. Read the engine, turn, MCP socket, bridge, permission and sandbox code and the related decisions and tests on dev.
2. Write the document: TL;DR, sections 1-8, a threat-model table, short code excerpts.
3. Render the diagram in the style of docs/images/readme/v5/architecture-*.png.
4. Add the README lines. Run `bun run check:docs` and `bun run check:prepush`.

## Decisions

none

## Risks

Claims beyond the code. Every claim cites file:line; anything that could not be verified is left out.

## Tests

`bun run check:docs`, `bun run check:prepush`.

## Result

Added `docs/how-permissions-work.md` (TL;DR, threat-model table, sections 1-8 with file:line references), the
diagram in `docs/images/how-permissions-work/` (light and dark PNG at 2x, rendered from HTML with headless Chrome),
and one link line in "How it's built" of README.md and the 5 translated READMEs. Differs from the brief: a shared chat
keeps one engine session per person (docs/decisions/20261123-shared-chat-own-session.md), not one session across
people; the document says what the code does.
