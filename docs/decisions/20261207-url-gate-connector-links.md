# A connected service's own result addresses open without the address card

- Date: 2026-12-07
- Status: accepted
- Supersedes: the "save_url only" scope of url-gate ①c (archive: [save_url](../DECISIONS.md), "web_fetch does not take
  them"), and, for a connection's own addresses only, the "only the
  exact typed address opens while the exit address is unknown" rule of
  [20261123-do-then-undo.md](20261123-do-then-undo.md) and [20261116-always-allow-more-cards.md](20261116-always-allow-more-cards.md)
- Branch: fix/url-gate-connector-links (the owner after 12-03 QA; plan
  [20261207-1019-url-gate-connector-links](../AGENTS/plan/20261207-1019-url-gate-connector-links.md))

- **Ask:** a connected service (Higgsfield) answered with its result image's address, the AI opened it, and the person
  got "내부 네트워크의 기기(공유기, 프린터 등)로 가는 주소가 아닌지 확인해 주세요". The owner: don't ask about the
  result addresses of a service the person already connected, and make the card shorter.
- **Rule:** an address a connection the person can use now returned in this chat (chat_connection_urls) is a learned
  link for every caller of the gate (web_fetch, save_url, the browser tools), not only save_url: it opens without the
  card within the link budget, unless it is an echo of what the AI sent (always the card). While the server's exit
  address is unknown it opens too when it has a site name that is not a local name (staticPrivateHost: localhost, a
  one-word name, .local, .lan …), has no user name, is not an echo and fits the budget, in a turn the person watches
  or their own scheduled run. An IP literal, a local name, an address no connection returned, an echo and a long query
  (③) still ask. Private addresses stay refused on every hop after the name lookup (web-fetch.ts). A redirect of
  such an address (while the exit address is unknown) to another site, an address without a site name or a local name
  goes through the gate again (url-gate.ts connectionHops: its card unless the person's own rules open it); a hop on
  the same site follows.
- **Why:** the address is the service's own answer, not one the AI or a web page chose; the card only made the person
  confirm what they had just asked the service to make. The budget still bounds which of a connection's links the AI
  picks (a mail read through a connection can hold anyone's links), and the echo check still catches an address that
  carries what the AI sent.
- **Left:** while the exit address is unknown, a public name in a connection's answer that leads back to this server's
  own exit address (hairpin) opens without the card; accepted for connected services.
- **Card words:** the address card's question is one short line (what the AI opens and what to check), then the
  address, in all six languages; the buttons are unchanged.
- Tests: tests/unit/url-gate-connector-links.test.ts. Version impact: patch.
