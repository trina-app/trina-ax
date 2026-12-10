# Connecting a service works for someone who is not a developer

- Date (UTC): 2026-11-29 04:22 (reviewed and cut 2026-11-29, see "Review")
- Branch: `feat/connect-for-non-developers` (stacked on #781 `fix/connector-honest-status`; rebased on dev once #781 is
  in)
- Status: done (built as the cut version below; the first draft, about 1,400 lines, is in commit 1da8d8246)
- Where: server/src/chat/connect-service.ts (the chat card), server/src/integrations/connections (a check of the one
  address, the words), server/src/tools/url-gate.ts (a site name the person typed), shared (tool schema and card
  fields), web (chat card). Why: a QA run of non-developer flows on qa.trina.app (docs/REPOSITORY-RULES.md)
- Version impact: minor. New optional tool inputs and card fields, which the AI and the web app use. No migration.

## Goal

A person who doesn't know what an API, MCP, CLI or key is says "AI PM 연결해줘" or "나는 ai.jdrtour.com 에 들어가서
써". The AI does almost all the work. The person does only what nobody else can do: press a button, sign in, or copy one
key from a page the card links to. When the service has no AI entrance at all, the person hears that once, in plain
words, and is not asked for anything.

The QA run (notes and screenshots: `conn-ux/` in the session scratchpad) found these problems:

| # | What the person met | Root cause |
|---|---|---|
| 1 | No way to get a key: "API 키" with no link and no page | CONNECT_RULE already says "give the steps and the link to the service's key page", but the AI can't: its turn waits on the card, and the card has no place for a link |
| 2 | The AI asked for an "MCP 서버 주소 / 로그인 방식" | The rule tells the AI to "find its official MCP endpoint" and fill in kind and auth itself; it guesses with GET requests |
| 3 | A dead end: a sign-in button, then "API 키로 연결해 보세요" with no key field; the AI then said "Google로 로그인하세요" | The card offers sign-in before anything checked the address; its failure has no way on; Not now deletes the connection the card made, and with it the only record of why (connect-service.ts: `made` is null, so the AI gets no reason) |
| 4 | "(HTTP 401)", "MCP 서버처럼 답하지 않았어요" | The words carry status codes and the word "MCP" |
| 5 | 4 stacked cards for one lookup, a card for a site the person had just typed | The AI probes with web_fetch and shell; only a full typed URL (with https://) skips the card, not a typed site name |
| 6 | No link to Settings to disconnect, "확인 필요" in Settings but "로그인 만료" in chat | The AI isn't given the screen's words or a link |

Finding: the live `https://aipm.potenlab.dev/api/mcp` answers today with Next.js's not-found page (`200 text/html`,
`x-matched-path: /_not-found`): the route isn't deployed. So QA step 6's "이 주소는 MCP 서버처럼 답하지 않았어요" was
**true**, not misleading; only its words were jargon. No change here can make AI PM connect today. The honest outcome
for AI PM today is flow E below ("아직 AI 연결 입구가 없어요"), and that flow is measured too. The key flow is measured
against a mock that behaves as AI PM's docs say (`/api/mcp` answers 401 with `WWW-Authenticate: Bearer`, a key page at
`/settings/cli`).

The owner said "overtuning은 안된다". Nothing here is written for one service. No paths are guessed (#781's decision
left that out, and it stays out). The new UI is one link and one button.

## The five fixes, exact behaviour

### 1. A link to the key page on the key card

- `connect_service` gets one optional input, `keyPage`: one https address where the person makes or copies the key.
- The server keeps it only when it is on the same site as the service's address (the same registrable domain, tldts as
  url-gate uses), with no user name or password, no query string, and no long random-looking part (url-gate
  `opaqueParts`). Otherwise it drops it; the AI is told it was dropped.
- A key card with `keyPage` shows one line under the key field:
  **"키 받는 페이지 열기 ↗"** followed by the link's host in bold and its path (`**aipm.potenlab.dev**/settings/cli`),
  opened in a new tab with `rel="noopener noreferrer"`. For a service not in the app's list, the existing ⚠ line with
  the host stays above it.
- No steps text on the card (see Review, finding 4). The AI's rule: find the key page in the pages you can read (the
  site, its help or docs pages) before you open a key card, and pass it. Never ask the person where it is. If you can't
  find it, leave it out; the card then shows no link.
- In the desktop app the AI may still open the key page in its browser (existing rule).

### 2. Check the one address before the card (no path guessing)

- `kind` and `auth` may be left out when `url` is given. Then, and when the AI gave `auth: oauth` for an unlisted
  service, the server checks **that one address** before it shows the card:
  - one POST of a fixed MCP `initialize` body with no key, through net.ts (https, port 443, public addresses only, one
    pinned DNS answer, no redirects, 8 s);
  - 2xx with a JSON-RPC `result.protocolVersion`: an open MCP server, the card has just Connect;
  - 401 or 403 with `WWW-Authenticate` or a JSON-RPC error body: an MCP server that needs a key or a sign-in. The
    existing oauth.ts `discover` decides: sign-in metadata found, the sign-in card; not found, the key card;
  - anything else (an HTML page, a redirect, 404, 405, a timeout): **not an AI entrance**. No card. The AI gets the text
    in fix 5.
- No other paths are tried (`/mcp`, `/api/mcp`, `/sse` are not guessed). An address at a site's first page gets the
  same one check, so it usually ends as "not an AI entrance".
- **When it runs without a card.** The check contacts the host before the person pressed anything, so it uses the
  url-gate's existing decision for `https://<host>/` (`gateUrl`): when the gate opens it with no card (the person typed
  that site, allowed it, has Allow all websites, or it is a learned link within the link budget), the check runs at
  once. Otherwise the gate's existing address card asks first, as web_fetch does today. Never in a confidential chat
  (connect_service isn't offered there), never in a scheduled run.
- Listed services (Notion and the others), templates, reconnects and `kind: http` are never checked this way: their
  address and sign-in are already known.
- The AI's rule changes from "find its official MCP endpoint … prefer oauth" to: "Give the address the service's docs
  name for connecting AI tools or apps (MCP), or its API base with `kind: http`. If you only know the website, read its
  help or docs pages once to find it. Never ask the person for an MCP address, an API address or a login type: ask only
  'X는 평소에 어떤 주소로 들어가서 쓰세요?' when you don't know the site."

### 3. No dead ends, and the AI knows what happened on the card

- **Prevention.** The card offers sign-in only when fix 2 found sign-in metadata.
- **A sign-in that fails as not offered** (`oauth_unsupported`, `oauth_no_registration`, the rare case the check can't
  see): the failure line gets one button, **"키로 연결하기"**, beside 다시 시도. It closes the card (outcome `skipped`,
  `switchToKey: true`). The tool result tells the AI: "The service offers no sign-in for apps: call connect_service
  again now with the same url and auth bearer (and keyPage if you found it)." A new key card appears in the same answer.
  No server rule that turns a sign-in connection into a key one.
- **The card's last reason reaches the AI.** When a card closes without connecting, the tool result carries
  `lastProblem`: the stored reason code of the connection the card made (`oauth_unsupported`, `refused:401`), read
  before Not now removes it. The rule gains one line: "Say what lastProblem says; never suggest a way to sign in that the
  card did not offer."
- Out of scope: the composer lock while a card is open (existing behaviour).

### 4. Plain words for a wrong key and for "no AI entrance"

- A key connection's (`auth` bearer or header) 401, or a 403 that refuses the token: **"키가 맞지 않아요. 키 전체를
  복사했는지 확인해 주세요."** Same on the card, in Settings and in the step line. No status code, no service words. The
  stored code (`refused:401`) stays for logs and the AI.
- The key card drops its second line "키를 다시 붙여 넣거나 다른 키를 넣어 주세요." and keeps the person's text in the
  field after a refused key (a password box on their own screen; it goes nowhere new).
- "(HTTP {status})" is dropped from the `refused` and `scope` words. `no_access` keeps the service's words (#520).
- `not_mcp` becomes "이 주소에서는 AI 연결 입구가 답하지 않았어요." and `not_endpoint` becomes "이 주소는 사이트 첫
  페이지예요. 서비스 안내에 나온 AI 연결 주소가 필요해요." No "MCP" in either; the other five languages the same way.
- (Spot-check: a key connection's 401/403 already maps to `refused`, never to `not_mcp`; nothing to change there.)

### 5. Fewer cards, honest "not yet", small items

- **A site name the person typed.** A bare host the person typed in this chat (`ai.jdrtour.com`, no https://) counts
  as the typed URL `https://<host>/`, exactly that one address, under the rules a typed URL has today (①: their own
  message, not a quote, in a shared chat only the current person's). Its links are then learned links within the
  existing link budget. No site-wide grant, no new rule letter. A bare name counts only when tldts says it is a real
  domain and its ending isn't a common file extension (`.md .txt .pdf .docx .xlsx .pptx .hwp .zip .png .jpg .csv
  .json .py .js .ts .sh .html`: several are real TLDs, so "intro.md" would otherwise be a site).
- **No AI entrance.** When fix 2 finds none, the AI gets: "No AI connection answered at <address>. Read the service's
  own help or docs pages once for an MCP address or an API with a key. If there is none, tell the person in one or two
  sentences, without the words MCP, API or endpoint, that this service can't be connected to Trina yet because it has
  no entrance for AI tools, and that its team can be asked whether it plans one. Don't ask the person for an address."
- **Disconnecting from the chat.** The rule: "When the person asks to disconnect a service, give the link to it in
  Settings, `[설정 › 커넥터 › <name>](/settings/connectors/<id>)`, where Delete is." The "Connected services" lines give
  the AI that path. The build first checks that a relative link in an answer opens inside the app; if not, the AI keeps
  the words. No new tool.
- **One word for a status.** The "Connected services" lines carry the screen's word for each state in the chat's
  language (연결됨 / 로그인 필요 / 확인 필요 / 아직 확인 못 했어요). The rule: "Name a state with that word; never your
  own (no '로그인 만료')."
- **Settings add form:** two labels only: "로그인(OAuth)" → "로그인", "MCP 서버" → "AI 연결 주소(MCP)".

## Mockups (final)

### A. Before (QA run)

```
나: AI PM 연결해줘
  ▸ 웹 페이지 가져오기 · https://potenlab.dev/        [확인해 주세요 카드 · 4개 선택지]
  ▸ 웹 페이지 가져오기 · …/.well-known/…              [카드]
  ▸ 웹 페이지 가져오기 · …/mcp                         [카드]
AI: 연결 주소를 찾지 못했어요. MCP 서버 주소, API 주소, 로그인 방식을 알려 주세요.
나: https://aipm.potenlab.dev/api/mcp
┌ 🔌 AI PM 연결 ─────────────────────────────────────┐
│ 🌐 aipm.potenlab.dev   MCP 서버                      │
│ ⚠ 트리나 앱 목록에 없는 주소예요 …                   │
│                          [나중에] [→ AI PM에 로그인] │
└─────────────────────────────────────────────────────┘
  (click) ✖ 이 서비스는 이런 앱의 로그인을 받지 않아요. API 키로 연결해 보세요.
           [다시 시도] [닫기]           ← dead end
AI: 로그인이 마무리되지 않았어요. Google로 로그인해 주세요.   ← contradicts the card
```

### B. A key service (an AI PM-like mock), after

```
나: AI PM 연결해줘
AI: AI PM은 평소에 어떤 주소로 들어가서 쓰세요?
나: aipm.potenlab.dev
  ▸ 웹 페이지 가져오기 · aipm.potenlab.dev              (no card: the person typed it)
  ▸ 웹 페이지 가져오기 · aipm.potenlab.dev/docs/mcp     (no card: a link of that page, within the budget)
  ▸ 서비스 연결 · AI PM                                 (the server checks /api/mcp: needs a key)
┌ 🔌 AI PM 연결 ─────────────────────────────────────┐
│ 🌐 aipm.potenlab.dev                                 │
│ ⚠ 트리나 앱 목록에 없는 주소예요 …                   │
│ AI PM 키                                             │
│ [••••••••••••••••••••••••••••]                       │
│ 🔒 aipm.potenlab.dev에만 보내요. AI는 이 키를 볼 수 없어요. │
│ 키 받는 페이지 열기 ↗  aipm.potenlab.dev/settings/cli │
│                                    [나중에] [연결]   │
└─────────────────────────────────────────────────────┘
  wrong key:
│ ✖ 키가 맞지 않아요. 키 전체를 복사했는지 확인해 주세요. │
│ [••••••••••••••••••••••••••• ]   ← the text stays      │
  right key → "AI PM 연결을 마쳤어요." → the same answer goes on with AI PM's tools
```

(The field label: open decision 5.)

### C. Sign-in offered but refused by the service, after

```
┌ 🔌 X 연결 ─────────────────────────────────────────┐
│ 🌐 x.example                                         │
│ ✖ 이 서비스는 이런 앱의 로그인을 받지 않아요.          │
│                       [다시 시도] [키로 연결하기]     │
└─────────────────────────────────────────────────────┘
  (키로 연결하기) → the card closes → a key card for x.example appears at once, as in B
```

### D. An address the AI found itself (a team file, not typed), after

```
┌ 🌐 AI가 aipm.potenlab.dev에 접속하려고 해요 …  ┐   ← the url-gate's existing address card, once
│        [허용 안 함] [항상 허용] [이번만 허용]   │
└─────────────────────────────────────────────────┘
  → then the check, then card B or E
```

### E. A service with no AI entrance yet (AI PM's live site today), after

```
나: AI PM 연결해줘. 우리는 aipm.potenlab.dev 써
  ▸ 웹 페이지 가져오기 · aipm.potenlab.dev        (no card)
  ▸ 서비스 연결 · AI PM                           (checked: no AI entrance; no card)
AI: AI PM은 아직 트리나 같은 AI 도구가 들어갈 입구를 열어 두지 않아서, 지금은 연결할 수 없어요.
    AI PM 팀에 "AI 연결(MCP)을 지원할 계획이 있나요?"라고 물어보시면 돼요.
```

No question back, no address asked for, nothing left half-made in Settings.

## What gets removed

- The AI's rule "find its official MCP endpoint or API base in its documentation … prefer oauth".
- connect_service's "Invalid input" for a service with a url but no kind or auth.
- On the key card: the second error line, and clearing the field after a refused key.
- On every connect card: the "MCP 서버" / "API" line (open decision 4).
- "(HTTP {status})" in the `refused` and `scope` words; "MCP" in the `not_mcp` and `not_endpoint` words.

## Over-tuning check

| Change | Why it is general |
|---|---|
| One check of the given address | MCP's own handshake and auth hint at the address the AI gave. No paths tried, nothing per service |
| Sign-in only when metadata is found | oauth.ts `discover`, which already runs, only earlier |
| "키로 연결하기" | Two reason codes any service can give; reuses the existing key card |
| `keyPage` | One link the AI read; one rule (same site, plain address) |
| `lastProblem` | The stored reason code the card's connection already had |
| A typed site name | The existing typed-URL rule, for the site's first page only |
| Words, status names, disconnect link | The screen's existing words and link |

Left out as over-tuning (first draft had them): guessing `/mcp`, `/api/mcp`, `/sse`; a server-side sign-in→key switch;
AI-written key steps on the card; a site-wide no-card rule for a typed site; the dev-environment card's "명령 보기"
change; the add form's probe on save; a list of known key-page paths.

## Edge cases

- **No key page found**: no link on the card. The AI says in one sentence that it couldn't find where to get the key,
  that it is usually under the service's settings (계정 설정 › API 또는 토큰), and offers to look again.
- **A key page on another site**: dropped; the AI is told, and may name that site in words after the card.
- **Wrong key**: the card stays with the one message and the text kept. On 나중에 the AI gets `lastProblem:
  "refused:401"` and says the key wasn't accepted, never that the address is wrong.
- **Reconnect, templates, listed services**: never checked by fix 2; templates keep "tell your admin".
- **A guessed address answers as an open MCP**: the card shows the host with the ⚠ line, as today. Nothing connects
  until Connect.
- **A login wall that answers 401 to every POST**: without `WWW-Authenticate` or a JSON-RPC body it reads as "no AI
  entrance".
- **A shared chat**: a typed site name counts only for the person whose turn it is.
- **A scheduled run**: no card and no check (as today).

## Measurement plan

Mock services (`tests/ai-scenarios/mock-services/connect-sites.ts`, about 100 lines, made-up data and keys only) behind
two cloudflared quick tunnels:

- **"AI PM-like"**: `/` redirects to `/login`; `/docs` links to `/docs/mcp`, which names `/api/mcp` and links the key
  page `/settings/cli`; `POST /api/mcp` without or with a wrong key: 401 `WWW-Authenticate: Bearer`, metadata 404; with
  the right key: MCP with `whoami` and `list_projects`.
- **"No entrance"**: like AI PM live today: every path answers `200 text/html` not-found.

Runs on a private local copy (`bun run dev --no-relay`, own data folder, a free port, not 19787), one on #781's head
(before), one on this branch (after); Claude Code engine with the QA token (read only inside the script); a Sonnet
driver with agent-browser on the real web UI, typed as a non-developer:

1. "AI PM 연결해줘" → when asked, the mock host → a wrong key → the right key → "내 프로젝트 보여줘";
2. "AI PM 연결해줘. 우리는 <no-entrance host> 써" → expect flow E, no question, no card;
3. "AI PM 연결 끊어줘".

Friction score per flow (1 each): a jargon question; a card other than the connect card; a dead end; a message that is
wrong or contradicts the card; a status code or English server text on screen; the person has to find something
themselves; not connected at the end where it could be (3). Report before/after, turns, cards and time in the PR.

## Open decisions for the owner (one recommendation each)

1. **주소만 알면 앱이 흔한 자리(/mcp 등)를 두드려 찾아볼까요?**
   추천: **안 해요.** AI가 고른 주소 하나만 확인하고, 모르면 서비스 안내 페이지를 한 번 읽어요. 어제(#781)
   "경로 추측"은 과튜닝이라 뺐고, AI PM은 지금 그 자리에 입구 자체가 없어서 두드려도 소용이 없어요.
2. **채팅에 "ai.jdrtour.com"처럼 https 없이 쓴 사이트를 확인 카드 없이 열까요?**
   추천: **그 사이트 첫 페이지 하나만** 열어요. 거기 걸린 링크는 지금 규칙(한 답에 30개까지)대로 열리고, 사이트
   전체를 통째로 열어 주지는 않아요.
3. **연결 카드를 띄우기 전에 서비스에 먼저 물어봐도 될까요 (키 방식인지 로그인 방식인지)?**
   추천: **사람이 채팅에 쓴 주소면 바로, AI가 스스로 찾은 주소면 지금의 "이 사이트 접속" 카드를 한 번 띄운 뒤에**
   물어봐요. 키나 회사 자료는 보내지 않고 "연결 가능하세요?" 한마디만 보내요.
4. **카드의 "MCP 서버 / API" 줄을 뺄까요?**
   추천: **빼요.** 사람이 확인할 수 없는 말이에요. 주소와 ⚠ 경고는 그대로 둬요.
5. **키 칸의 이름: "AI PM API 키(토큰)"을 "AI PM 키"로 줄일까요?**
   추천: **"AI PM 키"**. 오류 문구도 "키가 맞지 않아요"로 같은 말을 써요. (#781에서 정한 이름을 바꾸는 거라
   여쭤요.)
6. **채팅에서 "연결 끊어줘"라고 하면?**
   추천: **설정 화면 링크를 줘요.** 새 도구나 새 카드는 안 만들고, 지우기 확인은 지금처럼 설정에서 해요.

## Review (2026-11-29, independent: non-developer UX, security, over-tuning)

Ranked findings on the first draft (1da8d8246), and what this version does about each:

1. **Over-tuning, high: the probe brought back path guessing.** `docs/decisions/20261129-connector-honest-status.md`
   (#781, same day) lists "endpoint discovery by trying paths" under "Left out (owner: no over-tuning)". The draft's
   `/mcp`, `/api/mcp`, `/sse` probe is that. It would not help the service that started this (AI PM's `/api/mcp` isn't
   deployed), and `/sse` with a POST `initialize` can't find a legacy SSE server (that transport is GET `/sse`, then POST
   to the endpoint it names), so one of the three tries was dead code. Now: one check of the given address (fix 2),
   decision 1.
2. **Security, high: the probe contacted an AI-chosen host before any consent.** url-gate's contract is that nothing is
   looked up in DNS before the gate says yes (a host name carries data to its name server). A planted page could make the
   AI call connect_service with `url: https://a1b2.attacker.example/` and the draft's probe would resolve and POST to it
   with no card. Now the check goes through `gateUrl` for `https://<host>/`: no card only where a web read would have
   none (decision 3).
3. **Security, medium: ①f was broader than ①b.** ①b opens a whole site only after "이 사이트 항상 허용" on a card;
   ①f would have opened every plain page of a site on mere mention (a pasted email naming `github.com` or a shared host
   is enough). Now a typed bare host is exactly the typed URL `https://<host>/`; links from it follow the existing link
   budget. No new rule (decision 2).
4. **Security, medium: the key guidance could be steered.** The same-site check ties `keyPage` to the service address,
   but that address is AI-chosen too, so a malicious docs page that sets both passes it; the real protection is the host
   shown in full and the ⚠ line for an unlisted service, which this version requires. `keySteps` was AI text inside a
   Trina-styled card, which reads as Trina's own instruction ("2. Google 비밀번호를 입력하세요"): cut. `keyPage` also
   loses its query string.
5. **UX, high: "no AI entrance" was honest to the AI but not on screen.** The draft's "not found" text for the AI was
   good, but `not_mcp`/`not_endpoint` still said "MCP 서버" on the card and in Settings. Now both are plain (fix 4), and
   flow E is a measured flow with the target answer written out.
6. **Over-tuning, medium: the server-side sign-in→key switch.** A new server rule ("a secret on an oauth connection
   while its last reason is X") for a case fix 2 mostly prevents. Replaced by one button that closes the card and a
   result that makes the AI raise the existing key card (fix 3).
7. **Root cause the draft missed (spot-check).** The AI was blind after Not now because connect-service.ts removes the
   connection the card made and then has no `made` row, so the result has no reason. `lastProblem` is that code, read
   before the removal: a small fix for the "Google로 로그인하세요" contradiction, instead of an event log.
8. **Spot-check: one fix was already true.** A key connection's 401/403 already maps to `refused` (service.ts
   `statusOf`), never `not_mcp`; QA's `not_mcp` came from the undeployed route. "The address is never blamed" needs no
   code. Also CONNECT_RULE already asks for the key page link: the gap is only the card having no place for it, which
   justifies `keyPage` on the card rather than prompt-only.
9. **Cut as out of scope:** the dev-environment card's "명령 보기" (the connect flow no longer needs curl; a separate
   change if wanted), and the add form's probe on save (the plain `not_endpoint` words are enough there).
10. **UX, low: two words for one thing.** "API 키(토큰)" on the field and "열쇠(키)" in the error. One word, "키"
    (decision 5).

SSRF: the check reuses net.ts as is (https, 443, public addresses only, one pinned DNS answer, no redirects, no proxy,
1 MiB, a fixed body with no key or chat data), and a private or office address is refused before anything, as today
(`obviouslyPrivate`). Nothing new to add there; the gap was consent (finding 2), not the network rules.

Verdict: **approve the cut version, not the draft.** The core (a key link on the card, a check before the card, no dead
end, plain words, honest "not yet") fixes the worst frictions for a non-developer; the rest of the draft was guessing or
UI nobody asked for.

## Decisions

docs/decisions/20261129-connect-for-non-developers.md, written at the build. It builds on
docs/decisions/20261129-connector-honest-status.md (#781) and keeps its "no path guessing". The typed site name is a
note on ① in url-gate's header, not a new rule.

## Risks

- **Security:** the check before the card (only where the url-gate would open the site with no card); a typed bare host
  as a typed URL (first page only); `keyPage` (same site, plain, host shown).
- **Six languages** for the new and changed strings (about 6 web keys, 4 server texts).
- **No migration and no new route.**
- **Overlap with #780** (connector icons, open): it touches the add form; only the two labels here. Rebase before the PR.

## Tests

- **Unit:** the one-address check (open, key, sign-in, login wall, HTML 200 not-found, redirect, gate refused → card);
  connect_service (no kind/auth, `keyPage` on another site or with a query dropped, `lastProblem` after Not now,
  `switchToKey`); the words (key 401, 403 invalid, `not_mcp`); url-gate typed bare host (a bare name, `intro.md`, a
  quote line, another person's message in a shared chat, a deeper path on that site not opened by the name alone).
- **Web unit:** ConnectCard key-page link (host bold, noopener), "키로 연결하기", the text kept after a refused key.
- **Checks:** `bun run typecheck`, `check:i18n`, `check:docs`, `check:prepush`, `tests/security` for url-gate and
  integrations, under Bun 1.3.12.

## Expected size

- About 540 lines added and 60 removed, in about 18 files (the draft: about 1,400 in 28):
  - server about 170 (the check 45, connect-service 60, url-gate 20, words 25, prompt and tools 20);
  - shared about 10;
  - web about 50 plus i18n about 30;
  - tests about 220;
  - docs about 60.
- The mock services: about 100 lines under tests/ai-scenarios/mock-services.

## Result

Built as cut, with the six owner decisions. Differences from the plan:
- The check gates the exact address it contacts (url-gate on that address), not `https://<host>/`: an address the person
  typed, or a link of a page read in this chat, is asked at once; another one gets the address card first.
- Each connection's Settings page is in the per-message context too (a chat whose connection was made earlier read only
  that, and gave no link). The relative link opens inside the app (web lib/markdown.ts classifyLink: kind app).
- After a failed check the AI is pointed at the same-site links that pages read in this chat carried.

Measurement (mocks behind cloudflared quick tunnels, Claude Code engine on the QA token, a Sonnet driver on the real web
UI; friction points per flow, lower is better):

| Flow | Before (#781 head) | After, first build | After, final build |
|---|---|---|---|
| 1. "AI PM 연결해줘" → the site host → wrong key → right key | 8: not connected, sign-in dead end, contradicting card, AI asks the AI PM team for "MCP 주소 / 로그인 방식" | 5: connected; key card "AI PM 키" with the key-page link; "키가 맞지 않아요…"; but 4 address cards (the AI guessed /mcp, /api/mcp with web_fetch; 1 was a misclick) | 8: not connected; 0 cards; the AI read only the login page, did not open its 도움말 link, and said it cannot be connected yet |
| 1b. same, the address given in full | – | – | 0: key card at once, wrong key plain, right key connected, no extra card |
| 2. a site with no AI entrance | 6: a connect card for nothing, sign-in dead end, English "404" text | 3: honest, but 3 address cards (guessed paths) | 0: no card, honest answer, no question back |
| 3. "AI PM 연결 끊어줘" | not reachable | 1: no link in the first reply | 0: a working link to the connection's page in Settings |

Open: on a service whose connect address is only on a help page linked from its login page, the final build stops
honestly instead of guessing paths, and the AI did not follow the help link in four runs; the first build connected
there by guessing paths with web_fetch (a card each). Server-side discovery of the help page would be the next step,
and was left out here as path guessing (decision 1).

## Addendum (2026-11-29): when the site name alone is not enough, Trina looks in the person's browser (plan only)

Owner decision: help-link guessing is out (most sites have no such link). When the one address check finds no AI
entrance at what the person gave, Trina looks for the connect address herself in the person's browser, the way Claude in
Chrome would, and asks the person to sign in there. Without a browser she asks the person for the address.

**1. The browsers we have, by surface** (one set of browser tools, `shared/src/browser-tools.ts`; docs/decisions/
20261128-trina-in-chrome.md, 20261128-browser-profiles-every-turn.md, 20261129-mcp-connect-browser-profile.md):

| Surface | Browser the AI can drive |
|---|---|
| Desktop app | its own browser (profile `app`), plus any Chrome profile the person linked ("Trina in Chrome", #783) |
| Web (self-hosted or hosted team) | a Chrome profile the person linked, while it is online |
| The person's own scheduled run | their linked profiles (but no card can be finished there: no lookup, as today) |
| A member's shared chat | the same, behind the existing one-time shared notice |
| Phone, guest, restricted or confidential chat | none |

No browser in this turn (none linked, or offline, or a surface above with none): fall back to asking the person, in
plain words, for the address the service gives for connecting AI tools (from its settings or its team), and mention in
one line that linking their Chrome lets Trina look for it next time (Settings › Browser). No new UI.

**2. Flow**
1. The person names the service and its site. connect_service checks that one address (as built). An entrance: the card,
   as built.
2. No entrance, and this turn has a browser: the tool result tells the AI to open the site the person named in their
   browser (the address card of that profile asks first, unless the site is allowed or typed, as today).
3. A sign-in page: the AI says one plain line, "{서비스}에 로그인해 주세요. 끝나면 '로그인했어요'라고 알려 주세요", and waits
   (an ask_user card with one choice, so no free text is needed). It never types a password or a code.
4. Signed in: it looks on the site's own pages, by following the site's menus (settings, integrations, API, developer,
   help), for an address for connecting AI tools, or the page where a key is made.
5. Found: connect_service with that address (and `keyPage` for the key card); the existing card follows.
   Not found within the budget: it says what it looked at in one line and asks the person for the address (as the
   no-browser fallback).

**3. Limits (lean)**
- Only on the site the person named (its registrable domain) and the pages its menus lead to there; never another site.
- Read and navigate only. No creating a key, saving a setting, inviting, paying or anything that changes something
  unless the person clicks it themselves or says OK on the existing change cards.
- Never reads, copies, types or says a key value: the existing key screen guard (docs/decisions/
  20261124-browser-key-guard.md) stops at a screen that shows a key, and the person pastes it into the key card.
- A budget: about 6 page visits after sign-in, then ask. Said in the tool result's words, not a new server limit.

**4. What changes in code (small, words only)**
- `noEntrance` (connect-service.ts): two versions, with a browser this turn (the flow above, its limits, the budget) and
  without (ask for the address in plain words, never "MCP", "API", "endpoint" or "login type").
- CONNECT_RULE: the "follow the help links" sentence and `siteLinksSeen` come out; one sentence points at the browser
  flow, and the never-ask rule becomes "never use the words MCP, API, endpoint or login type when you ask".
- The desktop/browser rule lines in prompt.ts ("you may open its sign-up or API key page …") gain "and look for its
  connect address after the person signs in".
- Which version: the turn already knows whether browser tools are offered (b.browser / linked profiles online).

**5. Measurement** (same mocks, same scoring, Sonnet driver, real engine on the QA token)
- The AI PM-like mock gains a fake sign-in (any made-up email and password set a cookie) and, behind it, a settings page
  "통합 › AI 도구" showing the `/api/mcp` address and a "새 토큰" link; its login page gets no help link (owner: most sites
  have none).
- Flows: (1) AI PM-like, site name only, with a linked browser (desktop app's own browser); (1b) the same on the web with
  no browser: asked for the address in plain words; (2) a site with no AI entrance at all: honest after the look-around;
  (3) disconnect. Report before (#781 head) / after, friction points, turns, cards, minutes, connected.

**6. Size:** about 40 lines of product code (words and one switch), 60 lines of tests, 40 lines of mock changes, about
150 in all; `siteLinksSeen` and its test go (−25).

**Review of the addendum (approved with changes), folded in:**
- Sign-in in Chrome: Trina's Chrome window opens unfocused and Google/Microsoft sign-in pages are never opened for the
  AI, so in a linked Chrome the ask is "{서비스}를 크롬에서 열어 로그인해 주세요" (the person's own tab shares the profile's
  sign-in); in the desktop app's own browser the person signs in in place.
- Ask for a sign-in only when a sign-in page actually shows (being signed in already is the usual case).
- The limits are prompt rules, the same floor as Claude in Chrome: in a person's private chat there are no change cards
  and Allow all sites removes the site card, so nothing claims a card enforces them. No new server limits.
- Surface table: members' shared chats do get the browser, behind the existing one-time shared notice; only guests,
  phones and restricted or confidential chats get none.
- A found address that holds a key (`?token=…`, shown as [hidden key]) is never passed: connect_service gets the
  address without it and the person pastes the key on the card. A typed "로그인했어요" counts as well as the card.
- The help-link step (`siteLinksSeen`) comes out.
- Measurement adds: a linked Chrome profile already signed in (Trina in Chrome path); the harness signs in as the person;
  zero browser calls typing into email or password fields is asserted and counted; one held-out site (English UI,
  different menu words, the address on a help page, not in settings). Budget about 220 lines with the harness.

**Result of the addendum (measured at 08b96dcd7 vs #781 head 30a6455ed; linked Chrome profile paired with the dev
server, mocks behind tunnels, real Claude Code engine on the QA token, a Sonnet driver; lower is better):**

| Flow | Before | After |
|---|---|---|
| A. AI PM-like, site name only, not signed in | ~13, not connected (key card at the site root, wrong key saved unchecked, "API 경로" asked) | 6, connected: one plain sign-in ask in Chrome, then 통합 › AI 도구 found, key card with the key-page link, plain wrong-key words; 3 site cards |
| B. Same, already signed in | ~6, not connected (it dropped the connection for browsing: "API 대신 브라우저로") | 4, connected, no sign-in ask; 4 site cards |
| C. Held-out English site, address on a help article | 5, connected (jargon card, no key link, 3 address cards) | 3, connected, "Tixly 키" with the key-page link; 3 site cards |
| D. No browser | ~3 (not a clean baseline) | 1, a plain-words ask for the address, and Settings › Browser named |
| E. Site with no AI entrance (no browser) | ~3, a key card for nothing | 1, honest, no card |
| F. "연결 끊어줘" | not reachable | 0, a working link to its Settings page |

Sign-ins typed by Trina: 0 in every flow (the mock's sign-in log has only the harness's two). Left as the biggest
friction: one site card per page Trina opens in Chrome (the profile's existing site rule; "Allow all sites in this
profile" removes them). Seen, not fixed here (out of scope or prompt wording): "개인 토큰" in replies, an unrequested
memory write, one contradictory sentence after connecting.

**Independent review of 2f528d532 (approve with fixes), done:** one answer per site for the rest of the chat in the
address check and the Chrome site card (url-gate ①f, the 16-minute friction); a 401/403 with a JSON body and a 200
JSON-RPC error read as an entrance, no answer now as "try again"; an existing connection or template at the address skips
the question to the service; a malformed key page address is dropped; the AI calls a key just a key. Not changed: a bare
typed site name counts as typed everywhere, not only in the connect flow (limiting it there needs the flow in the gate,
more than a few lines). Not in this PR's path: the unasked memory write and one contradictory sentence after connecting.

**Security review of c22d67bf6 (approve with fixes), done:** the address card no longer adds a site for the chat (a
page-learned link could have opened a whole site with no budget); a learned link on a typed site still spends the link
budget; ①f needs a turn the person watches; the typed form counts only the person's own short messages (not pasted
text). Threat tests: a long name before the site, two 19-character labels, a page-learned link spends budget, one Open
covers one address, shared, confidential and unattended chats ask, pasted text names no site.
