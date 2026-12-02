# "Connect X" is enough: the AI makes the key on the service's site and moves it into the connection without seeing it

- Date: 2026-12-01
- Status: accepted
- Supersedes: the "Left out" sentence "A key that a page generates stays hidden in text, so the AI cannot copy it
  elsewhere; the person pastes it (the connect card)" of [20261130-browser-like-claude.md](20261130-browser-like-claude.md);
  the "nothing is connected until the person presses the card's button" rule and "call it before you write anything
  about connecting; never announce a connect card" of the chat's connect card (docs/INTEGRATIONS.md "Connecting from a
  chat", AI scenario CON-02)
- Branch: fix/ai-moves-web-key (the owner 2026-12-01, a real run on a team server: "<service> 연결해 줘" → "너가 열어서
  해 줘" → "새 키를 만들어서 넣어, 니가", and Trina showed only the connect card again, with no words; "왜 카드만
  띄우냐"; then: "'X 연결해 줘' 만으로 클로드처럼 끝까지 해야 한다")

- **Ask:** like Claude, connecting a service that takes a key is the AI's to do end to end: open the service's key page
  in the person's browser, sign in, make the key, put it into the connection, check it. The card is only the fallback,
  said in one line. A turn never ends with only a card.
- **Rule, the key moves sealed:** a new AI tool `capture_key` reads the page itself and keeps a key the page shows (an
  element `ref`, the words `near` it, or the only key there) in a **handle** held in the server's memory
  (`server/src/chat/captured-keys.ts`): one answer (turn) of one person, at most 10 minutes, gone when the answer ends or
  once it connected. The AI gets only "captured N characters from <site> (hidden)" and the handle. `connect_service`
  takes the handle (`capturedKey`) and saves the connection through the card's own path (`connectSecret`: service.ts
  create / update, templates.ts connect; the same checks, limits, sealing and audit), with no card.
  - Browsers: the desktop app's browser and the person's Chrome profiles (the server reads the tab's outline and its
    origin through the same relay as any browser call, so the extension and the desktop app need no change), and an app
    on the person's computer that drives their browser (Aside, ego lite: the newest page that app returned in this
    answer; key-like text in such an app's results is now hidden like the other browsers' results).
  - **Where a handle may go with no card (security review):** only a connection on the key's own site (the same
    registrable domain as the tab's origin, as the browser reports it; never words on the page), and only for a service
    the person named in their own words (the site's name, or the service name that is the site's own) or a listed
    service whose own site made the key. Anything else gets the card with its reason on top and the person pastes the
    key: another site, a service the person never asked for (a planted page that sent the AI to its own site), a team
    connection (the admin's own click), a scheduled run (refused). Only a value the AI saw as `[hidden key]` can be
    captured; with several on the page the AI names the one (`near`, `ref`), never a guess by shape.
  - **Never seen, never kept elsewhere:** the value is a private field (no JSON, inspection or string form), never in a
    tool result, a step, tool_events, the audit, a log, an event or the engine's session; it joins the answer's redactor,
    so a service or page that repeats it shows `[hidden key]`. The connection's normal secret store is the only place it
    is written. "AI는 이 키를 볼 수 없어요" on the card stays true.
- **Rule, the AI's words (one general rule, `DO_IT_YOURSELF_RULE` in CONNECT_RULE):** "connect X" is enough, never wait
  for "do it yourself". With a browser: open the key page, sign in as the web rule says, make a new key (a clear name,
  the least access the request needs), `capture_key` before the dialog closes, `connect_service` with `capturedKey`,
  then one real read call and say what it showed. The card only when the AI truly cannot (no browser, the site needs the
  person's own sign-in, phone code or consent, no way to make a key, nothing to capture, a service on another site), with
  one plain line why before it. One plain sentence comes with every card; the AI reports only what the result says
  (connected with which key, saved but not checked, not taken with its reason, closed, still open). The old lines
  "never create a key", "you never read or copy a key off a screen" and "never announce a connect card" are gone.
- **Left out:** the AI pressing Allow on a sign-in (OAuth) consent page in its own browser. The sign-in returns to the
  team's own address, which every AI browser blocks by design (the desktop browser's `browser-block.ts`, the extension's
  `hardBlock`, the server's in-app browser mark); opening that one return path to the AI's browsers is a separate
  security decision. Such a service still gets its card (sign in there), with the line before it. A copy button that
  writes only to the clipboard: the page's value is read from the page, never the clipboard.
- **Tests:** tests/unit/captured-key.test.ts (the vault: one person, one answer, its time, never in JSON or inspection;
  where a key may go; the fake desktop browser: "connect it" ends connected with no card, the key in no answer, event,
  tool_event, audit, log, table as text or file; another site gets the card with its reason; a refused key keeps
  nothing; a handle of another answer is refused; held-out services), tests/e2e/chrome-capture-key.test.ts (the real
  extension: a local test site makes a key on "Create key", the fake service got exactly it, nothing else holds it),
  tests/unit/connect-no-announce.test.ts (a card is never alone), connect-non-developer, connect-lifecycle, page-keys.
- **Version impact:** minor (a new AI tool and a new connect_service input; no API shape for clients, no migration).
  The extension and the desktop app do not change.
