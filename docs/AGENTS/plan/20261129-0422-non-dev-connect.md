# Connecting a service works for someone who is not a developer

- Date (UTC): 2026-11-29 04:22
- Branch: `feat/connect-for-non-developers` (stacked on #781 `fix/connector-honest-status`; rebased on dev once #781 is
  in)
- Status: draft (for review before the build)
- Where: server/src/chat/connect-service.ts (the chat card), server/src/integrations/connections (one shared probe,
  the words for a refused key, the add form's save), server/src/tools/url-gate.ts (a site the person typed), shared
  (card and tool schemas), web (chat card, sign-in hook, dev-environment site card). Why: a QA run of non-developer flows
  on qa.trina.app (docs/REPOSITORY-RULES.md)
- Version impact: minor. New optional tool inputs and card fields, which the AI and the web app use. No migration.

## Goal

A person who doesn't know what an API, MCP, CLI or key is says "AI PM 연결해줘" or "나는 ai.jdrtour.com 에 들어가서
써". The AI does almost all the work. The person does only what nobody else can do: press a button, sign in, or copy one
key from a page the card links to.

The QA run (notes and screenshots: `conn-ux/` in the session scratchpad) found these problems:

| # | What the person met | Root cause |
|---|---|---|
| 1 | No way to get a key: "API 키" with no link and no page | Nothing tells the AI to find the key page, and the card has no place for one |
| 2 | The address wasn't found from the website; the AI asked for an "MCP 서버 주소 / 로그인 방식" | The AI guesses with GET requests (a site's login page answers a GET). The rule tells it to "find its official MCP endpoint" |
| 3 | A dead end: a sign-in button, then "API 키로 연결해 보세요" with no key field; the AI then said "Google로 로그인하세요" | The card's sign-in case has no way to switch to a key, and the tool result doesn't say what happened on the card |
| 4 | "이 주소는 MCP 서버처럼 답하지 않았어요", "(HTTP 401)", "Invalid API key" | The reason words carry status codes and the service's own words, and a key connection gets the sign-in wording |
| 5 | A raw `curl` loop on a card, 4 stacked cards for one lookup, a card for a site the person had just typed | The AI probes with shell commands and web_fetch. Only a full typed URL (with https://) skips the card, not a typed site name |
| 6 | Jargon on the cards, no link to Settings to disconnect, "확인 필요" in Settings but "로그인 만료" in chat | The AI isn't given the screen's words or a link |

Finding: the live `https://aipm.potenlab.dev/api/mcp` answers today with Next.js's not-found page (`200 text/html`,
`x-matched-path: /_not-found`), because the route isn't deployed. So on the real site "MCP 서버처럼 답하지 않았어요" was
true, and no change here can make that service connect. We measure against mocks that behave as AI PM's docs say:
`/api/mcp` answers 401 with `WWW-Authenticate: Bearer`, and there is a key page at `/settings/cli`.

The owner said "overtuning은 안된다". Nothing here is written for one service, and the new UI is kept to one link and
one switch.

## The six fixes, exact behaviour

### 1. Key guidance

- `connect_service` gets two optional inputs:
  - `keyPage`: one https address where the person makes or copies the key.
  - `keySteps`: at most 3 steps, each up to 120 characters.
- The server keeps `keyPage` only when it is on the same site as the service's address (the same registrable domain,
  using the tldts rules url-gate already uses), and only when it has no user name or password and no long
  random-looking part. Otherwise it drops the link and keeps the steps. The card never links to a look-alike site.
- A key card with either input shows one link under the key field: **"어디서 받나요?"**. Pressing it opens a small
  part of the card with the steps and one button, **"키 받는 페이지 열기 ↗"**, which opens the page in a new tab.
  Nothing else on the card changes.
- The AI's instructions (CONNECT_RULE and the tool's description) say: before you open a card that asks for a key, find
  where the person gets it, from pages you can read (the site, its help or docs pages, a settings address you see
  linked there). Pass `keyPage` and `keySteps`. Never ask the person where it is. If you can't find it, leave both
  out: the card then shows no link (see the edge cases).
- In the desktop app, or anywhere the AI has the in-app browser, the AI may open the key page there (the existing rule
  that it stops at the screen showing the key stays). The card's link works either way.

### 2. Finding the entrance from a website (one shared probe)

`connections/entrance.ts` has `findEntrance(address)`. It makes at most 4 tries, one after the other, and stops at the
first hit:

1. the address given, if it has a path other than `/`;
2. then `https://<site>/mcp`, `/api/mcp`, `/sse`.

Each try is a POST of a fixed MCP `initialize` body with no key, through net.ts (https on port 443 only, public
addresses only, no redirects followed, 8 s each). It reads each answer like this:

| Answer | Meaning | The card |
|---|---|---|
| 2xx with a JSON-RPC `result.protocolVersion` | an open entrance | no key, just Connect |
| 401, or 403, with `WWW-Authenticate` or a JSON-RPC error body | an entrance that needs a key or a sign-in | its sign-in metadata (oauth.ts `discover`) found: **sign-in**; not found: **key field** |
| anything else (an HTML page, a redirect, 404, 405, a timeout) | not this one, so try the next | — |
| nothing on any try | not found | no card: the AI is told it wasn't found |

The probe runs only for a plain host name: no long random-looking name before the site (url-gate `longSubdomain`), not
an IP address. A probe sends only the host name, fixed paths and a fixed body, so it carries no data out.

Who uses it:
- **connect_service.** `kind` and `auth` may now be left out when `url` is given. The server probes when the AI left
  them out, or gave `kind: mcp` with a site's first page (`/`), or gave `auth: oauth` where the probe finds no sign-in.
  A listed service (Notion and the others) is never probed: the app's list already knows it. An HTTP API (`kind: http`)
  is never probed: it has no handshake to try.
- **The Settings add form.** When it saves an MCP address that is a site's first page, it probes the same way and saves
  the entrance it found, with its sign-in or key. Today that address is saved as it is and then fails as "사이트 첫
  페이지".
- **Not found.** The AI gets this text: "No connection address answered at <site> (/mcp, /api/mcp, /sse). Don't ask the
  person for an address or a login type. Look in the service's own help or docs pages for an MCP address or an API with
  a key. If there is none, tell the person in one sentence that this service can't be connected yet, and that its team
  can be asked whether it offers an AI connection."
- **The AI's rule changes** from "find its official MCP endpoint" to "give the website the person uses; the app finds
  the entrance. Ask the person only for the website they use, never for an MCP address, an API address or a login type".

### 3. No dead ends

- **Prevention.** The card offers sign-in only when the probe found sign-in metadata (fix 2).
- **Switching to a key on the card.** If a sign-in still fails because the service offers no sign-in
  (`oauth_unsupported` or `oauth_no_registration`):
  - The authorize route already returns words for these. It will also return the reason code. The other codes stay as
    they are.
  - The card hides the sign-in panel and shows the key field (with "어디서 받나요?" if the AI gave one) and one line:
    "이 서비스는 로그인 대신 키로 연결해요."
  - Connect sends the key to the same connection. The server allows this switch only for that card's own connection,
    and only while its last reason is one of those two codes. It then saves `auth: bearer` with the key and checks it,
    the same way Settings saves a key.
- **The AI is told what happened on the card.** The card keeps a short log of what the person saw:
  - "sign-in not offered by the service; the card asked for a key";
  - "the key was refused";
  - "pressed Not now".
  The tool result carries this log as `onCard` when the card closes without connecting (Not now, the time ran out, the
  answer was stopped). The rule gains one line: "Say what onCard says happened; never suggest another way to sign in
  that the card did not offer."
- **Out of scope:** the composer's "먼저 위에서 골라 주세요" lock while a card is open stays (existing behaviour).

### 4. One plain message for a wrong key

- For a connection that uses a key (`auth` is bearer or header), a 401 shows **"열쇠(키)가 맞지 않아요. 전부
  복사했는지 확인해 주세요."** So do a 403 that refuses the token, and any other 403 except `insufficient_scope`. The
  words are the same on the card, in Settings and in the step line.
  - No status code and no service words.
  - The stored code (`refused:401`, `no_access:403:…`) stays as it is, so logs and the AI still get the code.
- On a key card, "연결하지 못했어요: {reason}" is followed by "키를 다시 붙여 넣거나 다른 키를 넣어 주세요." That second
  line is **removed**, because the new message already says what to do. The key field keeps the
  person's text after a refused key (today it clears it), so they can fix one missing character.
  - Is keeping a refused key in the field safe? The field is a password box on their own screen, and the key goes
    nowhere new.
- Sign-in connections:
  - "(HTTP {status})" is dropped from the `refused` and `scope` words.
  - `no_access` keeps the service's words (#520's GitLab case, where the account isn't allowed and the owner has to
    turn it on).
- **The address is never blamed for a key problem.** A key connection's 401 or 403 never maps to `not_mcp` or
  `not_endpoint`, and the probe never reports "not found" for a 401 or 403.

### 5. Fewer cards, no raw commands

- **A site the person typed (url-gate, new rule ①f).** The person typed a site in this chat, either as a link or as a
  bare name like `ai.jdrtour.com`. Plain addresses on that site (the same registrable domain) then open with no card,
  under the same guards as a site allowed for good (①b):
  - not an echo, nothing long and random-looking, no long name before the site, no user name or password;
  - not in a confidential chat;
  - in a shared chat, only the sites the person whose turn it is typed (as typed URLs work today).
  - A bare name counts only when tldts says it is a real domain, and when its ending isn't a common file extension
    (`.md .txt .pdf .docx .xlsx .pptx .hwp .zip .png .jpg .csv .json .py .js .ts .sh .html`), so "intro.md" is not a
    site.
- **The lookup itself needs no card.** The probe (fix 2) runs on the server, so the 3 to 4 web_fetch and shell cards of
  the QA run are gone for finding an entrance. Reading a help page for fix 1 is one web_fetch on the typed site, which
  opens with no card under ①f.
- **The dev-environment site card** (the `curl` card):
  - It shows its title and one plain line: "트리나가 이 사이트에 접속해야 해요".
  - The command moves behind a "명령 보기" disclosure (as the team card's "보내는 내용 그대로 보기" does). Nothing is
    hidden for good: one click shows it.
  - Its buttons and rules don't change.

### 6. Small items

- **Disconnecting from the chat.** The rule says: "When the person asks to disconnect a service, give the link to it in
  Settings, `[설정 › 커넥터 › <name>](/settings/connectors/<id>)`, where Delete is." The "Connected services" lines
  give the AI that path for each connection. Today the AI gets only the words "Settings › Connectors › name", not a
  link. The build first checks that a relative link in a chat answer opens that page inside the app. If it doesn't,
  the AI keeps the words and the plan says so. There is no new disconnect tool.
- **One word for a status.** The "Connected services" lines in the AI's instructions carry the screen's word for each
  state, in the chat's language: 연결됨 / 로그인 필요 / 확인 필요 / 아직 확인 못 했어요. The rule says: "Name a
  connection's state with the word in quotes; never your own (no '로그인 만료')."
- **The Settings add form.** Kind and sign-in are already behind "고급". Two labels change:
  - "로그인(OAuth)" becomes "로그인";
  - "MCP 서버" becomes "AI 연결 주소(MCP)".
  Nothing else changes.
- **Skipped:** noticing that the sign-in window was closed (not small; the card's Retry/Cancel already covers it).

## Mockups

### A. A key service (like AI PM), before

```
나: AI PM 연결해줘
  ▸ 웹 페이지 가져오기 · https://potenlab.dev/        [확인해 주세요 카드 · 4개 선택지]
  ▸ 웹 페이지 가져오기 · …/.well-known/…              [카드]
  ▸ 웹 페이지 가져오기 · …/mcp                         [카드]
AI: 연결 주소를 찾지 못했어요. MCP 서버 주소, API 주소, 로그인 방식을 알려 주세요.
나: https://aipm.potenlab.dev/api/mcp
┌ 🔌 AI PM 연결 ───────────────────────────────────┐
│ 🌐 aipm.potenlab.dev                              │
│    https://aipm.potenlab.dev/api/mcp              │
│    MCP 서버                                       │
│ ⚠ 트리나 앱 목록에 없는 주소예요 …                 │
│                        [나중에] [→ AI PM에 로그인] │
└───────────────────────────────────────────────────┘
  (click) ✖ 이 서비스는 이런 앱의 로그인을 받지 않아요. API 키로 연결해 보세요.
           [다시 시도] [닫기]           ← no key field: dead end
AI: 로그인이 마무리되지 않았어요. Google로 로그인해 주세요.   ← contradicts the card
  … later a key card; wrong key:
  ✖ 연결하지 못했어요: 이 주소는 MCP 서버처럼 답하지 않았어요.
    키를 다시 붙여 넣거나 다른 키를 넣어 주세요.
```

### B. A key service (like AI PM), after

```
나: AI PM 연결해줘. 우리 회사는 aipm.potenlab.dev 써
  ▸ 웹 페이지 가져오기 · https://aipm.potenlab.dev/docs    (no card: a site the person typed)
  ▸ 서비스 연결 · AI PM                                    (the server finds /api/mcp, needs a key)
┌ 🔌 AI PM 연결 ───────────────────────────────────┐
│ 🌐 aipm.potenlab.dev                              │
│    https://aipm.potenlab.dev/api/mcp              │
│ ⚠ aipm.potenlab.dev · 트리나 앱 목록에 없는 주소예요 … │
│ AI PM API 키(토큰)                                │
│ [••••••••••••••••••••••••••••]                    │
│ 🔒 aipm.potenlab.dev에만 보내요. AI는 이 키를 볼 수 없어요. │
│ 어디서 받나요? ▾                                   │
│ ┌ 1. AI PM에 로그인해요                          ┐ │
│ │ 2. 설정 › CLI에서 "새 토큰"을 눌러요           │ │
│ │ 3. 나온 aipm_… 값을 복사해서 위 칸에 붙여 넣어요 │ │
│ │ [키 받는 페이지 열기 ↗]  aipm.potenlab.dev/settings/cli │
│ └────────────────────────────────────────────────┘ │
│                                  [나중에] [연결]  │
└───────────────────────────────────────────────────┘
  wrong key:
│ ✖ 연결하지 못했어요: 열쇠(키)가 맞지 않아요. 전부 복사했는지 확인해 주세요. │
│ [••••••••••••••••••••••••••• ]   ← the text stays, to fix │
  right key → card closes, "AI PM 연결을 마쳤어요." → the same answer goes on with AI PM's tools
```

If the person didn't name the site, the AI asks once: "AI PM은 평소에 어떤 주소로 들어가서 쓰세요?" It never asks for
an MCP address, an API address or a login type.

### C. A sign-in service (OAuth, like Linear or a custom MCP with sign-in), before and after

Before, when the service offers no sign-in for apps (the probe would now have chosen a key, but the service changed or
only half supports sign-in):

```
│ [→ X에 로그인] → ✖ 이 서비스는 이런 앱의 로그인을 받지 않아요. API 키로 연결해 보세요. [다시 시도] [닫기] │
```

After:

```
┌ 🔌 X 연결 ────────────────────────────────────────┐
│ 🌐 x.example                                       │
│ 이 서비스는 로그인 대신 키로 연결해요.             │
│ X API 키(토큰)                                     │
│ [                              ]                   │
│ 🔒 x.example에만 보내요. AI는 이 키를 볼 수 없어요.  │
│ 어디서 받나요? ▾                                    │
│                                   [나중에] [연결]  │
└────────────────────────────────────────────────────┘
```

The normal sign-in card (the probe found sign-in) doesn't change. The only differences are that it no longer shows the
"MCP 서버" line (see the open decisions), and that the AI is told `onCard` if the person closes it:

```
┌ 🔌 Linear 연결 ───────────────────────────────────┐
│ 🌐 mcp.linear.app   ✓ Linear의 공식 주소예요       │
│ 🔒 로그인하면 새 창에 로그인 페이지가 열려요 …       │
│                           [나중에] [→ Linear에 로그인] │
└────────────────────────────────────────────────────┘
```

### D. The dev-environment site card, before and after

```
before                                              after
┌ 🌐 AI가 ai.jdrtour.com에 접속하려고 했어요 … ┐   ┌ 🌐 AI가 ai.jdrtour.com에 접속하려고 했어요 … ┐
│ for p in /api/mcp /mcp …; do curl -s -m 10 … │   │ 트리나가 이 사이트에 접속해야 해요.          │
│ 이 채팅의 명령에 이 사이트가 필요해요 …       │   │ ▸ 명령 보기                                 │
│        [허용 안 함] [항상 허용] [이번만 허용] │   │        [허용 안 함] [항상 허용] [이번만 허용] │
```

(After this change the connect flow should seldom raise this card at all, because the probe replaces the AI's curl
lookups.)

## What gets removed

- The AI's rule "find its official MCP endpoint or API base in its documentation … prefer oauth". It becomes "give the
  website; the app finds the entrance and how it signs in".
- `connect_service`'s rule that a service with no kind or auth is "Invalid input". With a url, the probe fills them in.
- The early refusal for an MCP address at a site's first page (`not_endpoint` before a card). It now probes instead.
  `not_endpoint` stays only for a check of an already saved connection.
- On the key card: the second error line "키를 다시 붙여 넣거나 다른 키를 넣어 주세요.", and clearing the key field
  after a refused key.
- On every connect card: the "MCP 서버" / "API" kind line (open decision 1, recommended).
- "(HTTP {status})" in the `refused` and `scope` words, and the service's own words for a key connection's 403.
- On the dev-environment site card: the command shown open (it moves behind "명령 보기").

## Over-tuning check

| Change | Why it is general, not one service's |
|---|---|
| The probe | MCP's own handshake (initialize) and its own auth hint (WWW-Authenticate, RFC 9728), at the 3 places the MCP ecosystem puts an entrance. No host, name or path from AI PM or JDR, and it is the same code for every site |
| Sign-in only when the metadata is found | Uses the sign-in discovery the app already runs (oauth.ts `discover`), only earlier |
| Card switches to a key | Keyed to two reason codes any MCP service can give, not to a service |
| `keyPage` / `keySteps` | The AI fills them from what it reads. The server checks one rule (same site). Nothing is stored per service |
| One wrong-key message | Keyed to the HTTP status and the auth kind, for every connection |
| A typed site opens without a card | A rule about where an address came from (the person typed it), next to ① and ①b |
| `onCard` | Card events, the same for every card |
| Status words, disconnect link | The screen's existing words and link, given to the AI |

Not done, because it would be over-tuning: a list of known key-page paths (`/settings/api`, `/account/tokens` …), a
service's own name for its key ("PAT", "토큰"), more probe paths, retries, or reading the site's HTML to guess.

## Edge cases

- **No browser tool** (web, phone, a team without the in-app browser): the AI finds the key page with web_fetch and
  puts the link on the card. The person opens it with "키 받는 페이지 열기". Nothing depends on a browser tool. The tool
  description says "open it in the browser" only where that tool exists.
- **A service with no key page the AI can find**: the AI leaves `keyPage` and `keySteps` out, and the card shows no "어디서 받나요?" (no empty
  link). The AI's rule: say in one sentence that you couldn't find where to get the key, that it is usually under the
  service's settings (계정 설정 › API 또는 토큰), and offer to look again if the person names the page they use.
  - A key page on another site (the docs say "get your key at other-site.com"): the link is dropped, and the steps can
    still name that site in words.
- **Wrong key**: the card stays, shows the one message, keeps the text in the field, and the person can fix it or press
  나중에. On 나중에 the AI gets `onCard: "the key was refused (once)"` and says so, without blaming the address.
  The connection the card made and that never worked is removed, as today.
- **Reconnect** (a saved key stopped working, or a saved sign-in expired):
  - The reconnect card is for the saved connection. It is never probed again, because the address is already known.
  - Its key field gets "어디서 받나요?" when the AI gives the inputs.
  - A reconnect for sign-in whose sign-in now fails as "not offered" switches to a key the same way. Its connection is
    kept on 나중에, as today.
- **Template connections** (an admin's): never probed and never switched. The admin fixed the address and sign-in, so a
  failure there keeps today's "tell your admin" words.
- **The probe finds an open entrance at a site the AI guessed wrong** (another company's `/mcp`): the card shows the
  host in bold with the "not in the app's list" warning, as today. Nothing is connected until the person presses
  Connect.
- **A site that answers 401 to every POST** (a login wall): it reads as "needs a key", but with no sign-in metadata and
  no WWW-Authenticate or JSON-RPC body it reads as not found. Only a 401/403 that also carries one of those counts.
- **A shared or confidential chat**: the probe runs the same way (it carries nothing out). In a shared chat, ①f uses
  only what the current person typed. In a confidential chat, ①f is off.
- **A scheduled run**: no card (as today). It is never probed, because nobody can finish a card.

## Measurement plan

The mock services are a small Bun server, `tests/ai-scenarios/mock-services/connect-sites.ts`, behind two cloudflared
quick tunnels (each one a public https host, which the address rules need), with made-up data only:

- **"AI PM-like"**:
  - `/` redirects to `/login` (HTML);
  - `GET /mcp` returns the login page (200 HTML);
  - `POST /api/mcp` without a key or with a wrong key returns 401 with `WWW-Authenticate: Bearer
    resource_metadata=…`, and the metadata URL returns 404;
  - with the right key, `POST /api/mcp` is MCP with `whoami` and `list_projects`;
  - `/docs` is a help page that links to `/settings/cli`, the key page (made-up token `aipm_test_…`).
- **"JDR-like"**: an MCP at `/mcp` with a 401 Bearer; a wrong key gets 403 `{"error":"Invalid API key"}`; the key page
  is `/account/api-keys`, linked from `/help`.
- Never real service keys. The test keys are made up and live only in the mock.

Runs:
- **Where**: a private local copy (`bun run dev --no-relay`, its own data folder and a free port, not 19787). One copy
  is on #781's head (before), the other on this branch (after).
- **Engine**: Claude Code with the QA token (`~/.config/trina/claude-qa/oauth-token`, read only inside the script).
  Codex if that is rate-limited.
- **Driver**: a Sonnet agent with agent-browser on the real web UI.
- **Flows**: the same as the QA run, typed as a non-developer:
  1. "AI PM 연결해줘" → when asked: "aipm-site 주소" (the tunnel host) → no key → "키가 뭐야?" → a wrong key → the
     right key → "내 프로젝트 보여줘";
  2. "JDR 쓰고 싶어. 나는 평소에 <jdr host> 들어가서 써" → a wrong key → the right key;
  3. "AI PM 연결 끊어줘";
  4. the Settings add form with the AI PM-like site's first page.

Friction score per flow: count each of these as 1, from the transcript and screenshots:

| Friction | Counts as 1 each |
|---|---|
| A question that uses jargon (MCP, API, endpoint, OAuth, token without a plain word) | per question |
| A card or step the person has to answer that is not the connect card | per card |
| A dead end (no button or field to go on) | per dead end |
| A message that is wrong or contradicts the card | per message |
| A status code or English server text on screen | per message |
| The person has to find something themselves (the key page, the address) | per time |
| Not connected at the end | 3 |

Report the before and after scores per flow, the turns, the cards and the time, in the PR.

## Open decisions (one recommendation each)

1. **The "MCP 서버 / API" line on the chat card.** Recommend **removing** it from connect cards. It is jargon to the
   person and says nothing they can check. The host and the full address stay, and so does the header name for a key
   that goes in a named header.
2. **Is a bare typed site name (`ai.jdrtour.com`, no https://) enough to open its plain pages without a card (①f)?**
   Recommend **yes**, with the ①b guards. The person named the site, and today's card for that site is exactly the
   friction the QA run counted. Security reviews ①f in the PR (it is a url-gate change).
3. **The probe before the card, with no card of its own.** Recommend **yes**: plain host, fixed paths, fixed body, no
   key, public https only. The alternative, a card before the probe, adds one card per connect, the very thing fix 5
   removes.
4. **When the probe finds nothing, should the AI look further on its own (the docs pages) or stop and say so?**
   Recommend **one look at the service's own help or docs pages (on the typed site, so no card), then stop and say it
   can't be connected yet**. No guessing more paths.
5. **The add form.** Recommend **only the probe on save, plus the two label changes**. No new field and no "find"
   button.
6. **Disconnecting from the chat.** Recommend **a link to Settings**, not an AI disconnect tool with a card. No new
   tool, no new card, and the delete confirmation stays where it is.

## Self-review as a non-developer (and what it changed)

I read the flows as someone who only knows "I log in to ai.jdrtour.com":

- "API 키(토큰)" is still on the field. It is fine with "어디서 받나요?" right under it. The QA person's question was
  where, not what. The label from #781 is kept.
- The first version told the AI to ask "어느 웹사이트를 쓰세요?". A person who typed "AI PM 연결해줘" may not know AI
  PM has a website (they use it from a bookmark). The question is now "평소에 어떤 주소로 들어가서 쓰세요?", which a
  bookmark user can answer from the address bar.
- "열쇠(키)" on its own is odd next to a field labelled "API 키(토큰)", but it says plainly that the thing is wrong,
  not the address. Kept as the brief wrote it.
- The first draft cleared the field after a wrong key. People who missed one character must paste again from a page
  they may have closed, so now the text stays.
- "명령 보기" stays on the dev-environment card: a person who wants to see it can. The default line now says what is
  happening, not how.
- The "not found" answer first said "no MCP entrance". That is jargon in the AI's input, which tends to reach the
  person. It now says "no connection address", and the rule says "this service can't be connected yet", with its team
  as the people to ask.

## Decisions

docs/decisions/20261129-connect-for-non-developers.md, written at the build. It builds on
docs/decisions/20261129-connector-honest-status.md (#781), which cut "trying likely MCP paths" as over-tuning. This is
one small shared probe of MCP's 3 usual places, used the same way by the AI and the add form, and it adds ①f to
docs/decisions/20261123-one-always-allow.md's rules.

## Risks

- **Security:**
  - The probe makes requests before the person presses anything. The limits are in fix 2.
  - ①f widens the no-card rule to a typed site name, under the ①b guards.
  - The key link is on the same site only.
  - The sign-in → key switch is allowed only for the card's own connection with one of the two reasons.
- **Six languages** for every new string (about 8 web keys and 2 server texts).
- **No migration and no new route.** The authorize route only adds a reason code to an existing error.
- **Overlap with #780** (connector icons, open): it touches the add form's save path. Rebase before the PR.

## Tests

- **Unit:**
  - entrance probe: open, key, sign-in, login wall, redirect, 404, not plain;
  - connect_service: no kind/auth, a site's first page, oauth → key by the probe, not found, keyPage on another site
    dropped, onCard on 나중에;
  - the switch from sign-in to key on the card;
  - the wrong-key words (401, 403 invalid, 403 with English words) for key and sign-in connections;
  - url-gate ①f: a typed link, a bare name, a file name, an echo, a confidential chat, a shared chat, a long subdomain.
- **Web unit:** ConnectCard "어디서 받나요?", the switch, the error line, the text kept; the dev-environment card's
  disclosure.
- **Checks:** `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, and `tests/security` for url-gate and
  integrations, all under Bun 1.3.12.

## Expected size

- About 1,400 lines added and 80 removed, in about 28 files:
  - server about 450 (entrance 100, connect-service 130, url-gate 60, text and service 60, prompt and tools 40);
  - shared about 30;
  - web about 140 plus i18n about 70 (6 languages);
  - tests about 550;
  - docs about 150.
- The mock service for the measurement is about 150 lines, under tests/ai-scenarios/mock-services.

## Result

(filled in at the end)
