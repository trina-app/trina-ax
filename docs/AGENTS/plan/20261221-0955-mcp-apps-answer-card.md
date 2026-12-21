# Company agent: a better answer card in AI apps (MCP Apps SDK)

- Date (UTC): 2026-12-21 09:55
- Branch: `feat/mcp-apps-answer-card`
- Status: done
- Where: `web/mcp-apps/` (new: the card's page), `web/scripts/` (its build), `server/src/connectors/remote-mcp/agent/`
  (serve the built page, `sources` in the answer).
  Why: the first answer card (PR 1553) was a hand-written page that looked out of place in Claude and ChatGPT.
- Version impact: minor (new things the person can do in the card: answer, allow, see and save files; no setting, no
  migration).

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

Out: any new setting.

Added on the owner's asks during the work (2026-12-21): "nanti kalo saya mau liat hasil gambar dll supoort direct
preview ga?", "persetujuan gpp, kalo di trina gitu ribet doang", "maksudnya itu yg minta permission":
- pictures the answer made, inline (data URLs in the result's `_meta`, never in the model's text);
- answering in the card what the team's AI waits on (a one-choice question or confirmation, typed text where the app
  takes it, a site of a command or the browser, an admin's decision for an owner or admin on their own ask) through a
  page-only tool with one-time tokens; a service to connect stays in the Trina app (sign-in or key);
- the answer's files (made and read) seen in the card: a page as a picture (PDF; Word, Excel, PowerPoint through
  LibreOffice), Markdown/CSV/text, and Save through the host.

## Steps

1. Page and build script; wire into the web build.
2. Server: serve the built file, add `sources`.
3. Tests, `changes/` note, checks: typecheck, unit (all, as the merge queue runs them), i18n guards, prepush.

## Result

- Page `web/mcp-apps/ask-answer/` (view.tsx, viewer.tsx, main.tsx), built by `web/scripts/build-mcp-apps.ts` into
  `web/dist/mcp-apps/ask-answer.html` (about 640 KB, 155 KB br) as part of the web build; the server serves it
  (`agent/ui.ts askUiHtml`), else the old built-in page.
- Server: `agent/outputs.ts` (sources, files made, picture previews), `agent/card-answer.ts` (`ask_card_answer`),
  `agent/file-view.ts` (`ask_file`). Both new tools carry MCP Apps visibility `['app']` and need a token that only the
  result's `_meta` holds. Decision: [20261221-mcp-card-answer](../../decisions/20261221-mcp-card-answer.md).
- Tests: `tests/unit/remote-mcp-agent-card.test.ts`, `web/test/unit/mcp-apps-ask-view.test.tsx`; the UI test reads
  whatever page is served.
- Screenshots of the card (light and dark, every state) were checked with a local host harness and sent in the thread.
