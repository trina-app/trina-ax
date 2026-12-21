# The answer card in AI apps answers, allows and shows files, by tokens only the card holds

- Date: 2026-12-21
- Status: accepted
- Supersedes: none (extends [20261221-mcp-agent-ask](20261221-mcp-agent-ask.md))
- Branch: feat/mcp-apps-answer-card (the owner, 2026-12-21; plan
  [20261221-0955-mcp-apps-answer-card](../AGENTS/plan/20261221-0955-mcp-apps-answer-card.md))

- **Ask:** "persetujuan gpp, kalo di trina gitu ribet doang user harus buka trina terus terusan", "maksudnya itu yg
  minta permission", and to see the pictures and files an answer made without opening Trina.
- **Rule:**
  - While an ask waits on the person, `ask` / `ask_result` put what it waits on in the result's `_meta`
    (`trina/choices`), which MCP Apps gives to the card and not to the model: a one-choice question or confirmation of
    the team's AI (typed text too where the app would take it, never on a server's own safety card), a site for a
    command or the browser (once, always, deny), and, for an owner or admin who may manage now (`isManager`: with the
    step-up on, only after it), the admin decision on their own escalated ask. Each has a one-time token (10 minutes,
    spent by any try). A service to connect has no token: signing in or a key happens in the Trina app.
  - A done answer lists the files it made (`files`, at most 6) and read (`sources`, at most 10), each checked with the
    person's read access now; small web pictures it made go to `_meta` as data URLs (`trina/previews`, 1.5 MB each,
    4 MB together), and every listed file gets a token (`trina/file-tokens`, 30 minutes, 60 uses).
  - Two tools take those tokens: `ask_card_answer` and `ask_file` (one page as a picture through the existing
    LibreOffice and page drawing, Markdown/CSV/text, or the file to save through the host's `ui/download-file`, 20 MB).
    Both carry MCP Apps visibility `['app']`, so hosts hide them from the model; a host that lists them anyway gives the
    model nothing, as it never holds a token. A token is bound to the ask, the request or file, the person and the
    connection; read access is checked again on every call. Answers and saves are audited without their words.
- **Why:** the card is the only place in the AI app the person sees what the team's AI waits on; sending them to the
  Trina app for every OK defeats asking from the AI app. Tokens in `_meta` keep the model from pressing a button or
  reading a file the person did not open, even on a host that ignores visibility.
- **Left out:** a card that asks several things or picks several (in the Trina app), playing video or audio in the card
  (save it), signed download links (the frame has no network; the host saves the file).
- **Tests:** `tests/unit/remote-mcp-agent-card.test.ts`, `web/test/unit/mcp-apps-ask-view.test.tsx`.
- **Version impact:** minor (new things to do in the card, no setting, no migration).
