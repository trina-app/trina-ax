# Company agent: a better answer card in AI apps (MCP Apps SDK)

- Date (UTC): 2026-12-21 09:55
- Branch: `feat/mcp-apps-answer-card`
- Status: in progress
- Where: `web/mcp-apps/` (new: the card's page), `web/scripts/` (its build), `server/src/connectors/remote-mcp/agent/`
  (serve the built page, `sources` in the answer).
  Why: the first answer card (PR 1553) was a hand-written page that looked out of place in Claude and ChatGPT.
- Version impact: patch (the same feature looks better; no new setting, no migration).

## Goal

The card that shows the company agent's answer of `ask` / `ask_result` inside AI apps that support MCP Apps is built
with the official SDK `@modelcontextprotocol/ext-apps` (React). It takes the host's theme (colors, fonts, light or
dark), shows the answer as proper markdown, the files the answer read as chips, a clear status (running, waiting for
you, waiting for an admin, refused, failed) and an "Open in Trina" button that the host opens.

## Scope

In:
- `web/mcp-apps/ask-answer/`: a React page (react-markdown + remark-gfm, Tailwind, lucide icons) using `useApp`,
  `useHostStyles` and `useDocumentTheme` from `@modelcontextprotocol/ext-apps/react`. Display only, as before: it never
  calls a tool; links and the button go through the host (`openLink`).
- Build: one self-contained HTML file (script and CSS inline, no outside request) at
  `web/dist/mcp-apps/ask-answer.html`, part of `bun run --cwd web build`.
- Server: `resources/read` returns that file when it exists, else the current built-in page (dev without a web
  build, tests). `ask` / `ask_result` add `sources` (the answer's file paths, at most 10) to a done answer.
- Tests for the server side; a unit test of the card's view.

Out: actions in the card (answering a card, allowing an escalation); any new setting.

## Steps

1. Page and build script; wire into the web build.
2. Server: serve the built file, add `sources`.
3. Tests, `changes/` note, checks: typecheck, unit (all, as the merge queue runs them), i18n guards, prepush.

## Result

(at the end)
