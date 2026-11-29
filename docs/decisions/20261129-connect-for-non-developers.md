# Connecting a service: the app asks the one address, the card links the key page, no dead ends

- Date: 2026-11-29
- Status: accepted
- Supersedes: none
- Branch: feat/connect-for-non-developers (a QA run of non-developer flows; the owner: "overtuning은 안된다")

- **Ask:** someone who does not know what an API, MCP or key is asks Trina to connect a service they use. The QA run met
  no key link, questions about an "MCP 서버 주소 / 로그인 방식", a sign-in button that ended at "API 키로 연결해 보세요"
  with no key field (and an AI that then said to sign in with Google), "(HTTP 401)" and "MCP" in the words, and a card
  for a site the person had just typed.
- **Rule:**
  - **The one address is asked before the card.** When the AI gives an MCP address without kind or sign-in (or guesses a
    sign-in for an unlisted service), the server POSTs one MCP `initialize`, with no key, to exactly that address
    (`connections/entrance.ts`, through net.ts). An initialize answer: no key. A 401/403 with `WWW-Authenticate` or a
    JSON-RPC error: a key, or a sign-in when its sign-in metadata is found. Anything else: no AI entrance there, no card,
    and the AI says so in plain words without asking for an address. **No other paths are tried** (the "no path
    guessing" of docs/decisions/20261129-connector-honest-status.md stands). The host is contacted only where the
    url-gate opens `https://<host>/` without a card, else after its address card. Listed services, templates,
    reconnects and HTTP APIs are not asked.
  - **The key page on the card.** `connect_service` takes `keyPage`; the card links it ("키 받는 페이지 열기", its host in
    bold, a new tab without the opener) only when it is a plain https page on the service's own site with no query.
    No AI-written steps on the card.
  - **No dead end.** A sign-in that fails as not offered (`oauth_unsupported`, `oauth_no_registration`) offers
    **"키로 연결하기"**: the card closes and the AI raises the key card at once. The tool result after a card closed
    without connecting carries `lastProblem` (the stored reason, read before Not now removes the connection), and the
    AI says that, never another way to sign in.
  - **Plain words.** A refused key of a key connection: "키가 맞지 않아요. 키 전체를 복사했는지 확인해 주세요." No status
    code in the refused and scope words, no "MCP" in "no AI entrance" words. The key field reads "{name} 키". The card
    has no "MCP 서버 / API" line. A refused key stays in the field.
  - **A typed site name.** "ai.jdrtour.com" typed without https:// counts as the typed address `https://<host>/` (a
    real domain, not a file name or an e-mail).
  - **A site the person typed covers its pages (url-gate ①f).** A site the person typed themselves in a short message
    of the chat (a link or a bare name; not pasted text over 300 characters) covers its plain addresses and subdomains
    for the rest of that chat, in a turn they watch. A link a page carried there still spends the link budget. Never an
    echo, a random-looking part or a long name before the site; not in a shared or confidential chat or an unattended
    run. A card never adds a site (an AI-chosen or page-learned address could be steered: security review). The
    person's Chrome site card keeps its own answer per site for the chat, so its pages and subdomains do not ask again.
    Residual risk, accepted: on a site the person allowed in their own Chrome, that answer lasts the chat, so the AI
    could type into forms there for the rest of the chat; the person allowed that site in their own browser. While the
    server does not know its own exit address yet, ①f does not apply: only the exact typed address opens (the fail-safe).
  - **When the address is not enough.** No AI entrance at the address: the AI looks in the person's browser on the site
    they named (sign-in asked only when a sign-in page shows, read and navigate only, about 6 pages, never typing into
    sign-in fields, never passing a key on), else asks in plain words. An address that does not answer now is "try
    again", never "cannot be connected". A connection or template already at the address is used as it is, with no
    question to the service first.
  - **Small.** "연결 끊어줘": the AI links the connection's page in Settings (no disconnect tool). The AI names a state
    with the words Settings shows. The add form says "로그인" and "AI 연결 주소(MCP)".
- **Why general:** MCP's own handshake and auth hint at the address the AI gave; the sign-in discovery the app already
  runs, earlier; two reason codes any service can give; one link the AI read, with one rule. Nothing names a service.
- **Left out (over-tuning):** guessing `/mcp`, `/api/mcp`, `/sse`; a server-side sign-in→key switch; key steps on the
  card; a site-wide no-card rule for a typed site; a probe in the add form; a list of known key-page paths.
- **Version impact:** minor (new optional tool input, card field and result fields; no migration, no new route).
