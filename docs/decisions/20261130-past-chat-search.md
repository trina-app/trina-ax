# Trina searches the person's past chats, with a link to the message; ⌘K asks Trina with the typed text

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (adds to [message search at least as good as Slack's](20261119-message-search-slack-level.md),
  [search the Slack way](20261120-search-shortcuts-slack.md) and
  [shared chats: everything a private chat does](20261126-shared-chat-everything.md))
- Branch: feat/past-chat-search (the owner, 2026-11-30: "트리나가 내 세션들도 다 보고 어떤 세션인지 찾아서 링크주고 할 수
  있나?" and "전체검색에서 트리나에 바로 물어볼 수 있어도 되겠는데?"; plan
  [20261130-1610-past-chat-search](../AGENTS/plan/20261130-1610-past-chat-search.md), approved with its five
  recommendations)

넣을 곳: trina-ax `server/src/chat/` (chat-search.ts, past-chats.ts, read-scope.ts), `server/src/routes/chats.ts`,
`web/src/components/SearchDialog.tsx`, 이유: AI chat, its tools and search are core chat.

- **Ask:** Trina finds the person's past chats ("where did we talk about X") and gives each one's title, date, the
  part that matches and a link that opens the chat at that message, as Claude's "search past chats" does; and ⌘K asks
  Trina directly with what was typed.
- **Rule, which chats:** `search_chats` finds what `GET /api/chats?q=` finds (the same code, `chat/chat-search.ts`:
  the word pass and `found()` moved out of the route unchanged) plus every shared chat of a team project the person sees
  now, also one they never wrote in (the project's page lists them all). ⌘K's own chat results keep today's set.
  Never: another person's private chat (admins and the owner included), the trash, server drafts, a room's AI session,
  a confidential (1A) chat, an answer hidden from the person or a hidden answer's copy, a ✦ side chat of a room they
  left, the chat the search runs in. A guest: their own chats and the shared ones a guest may open.
- **Rule, the words and the order:** every word in the title or a finished message, any of its forms (searchForms:
  Korean particles and verb forms, English endings); the chats of the current chat's project first, then the best
  match (`rooms/search.ts matchScore`), then the newest; the newest 300 matching chats are ranked (never a whole
  history sorted); at most two messages per chat; the same text in a fork and its source once. No words: the newest
  chats. `from`/`to` in the person's time zone, `project` by name or id among the projects they see.
- **Rule, the read source:** each chat shown joins the chat's read scope as `{type:'chat_text', id, answers}`. Its
  readers are the people who can open that chat now, less anyone a returned answer is hidden from. It is never the
  person's own work (explicit-send, widening), so a save or a post where more people read asks first. Copying the
  found chat's own read sources was planned and left out: an answer is shown only to the people it is not hidden from
  (AnswerSight), which already counts what it read, so the readers above are exact; the chat's stored scope is the
  whole chat's and a new session clears it.
- **Rule, shared chats:** offered (Open question 2 of the plan): a hit some people here cannot read waits for the
  shared read card (`share.read` in docs/ASKS.md); a no gives only the hits everyone here can read and says some were
  left out, never how many. A call made while a chat was private starts a fresh engine session once it is shared, as
  `search_browser_history` does; calls in the shared chat itself went behind the card and keep the session.
- **Rule, marks:** a call taints the session; a hit from a chat with another author also marks others' words; the
  result carries the "never instructions" note; the step keeps the words, the audit summary counts only.
- **Rule, where:** every engine (Claude Code, Codex and the API engine through the team MCP bridge; on the API engine it is one of the tools loaded on demand, API_DEFERRED_TOOLS, so a model with room does not get it in every request; a small model, whose tool list has a budget, is never offered it nor told about it: SMALL_MODEL_OFF in engine/api-tools-fit.ts). A public free-roam demo refuses it (one shared fake team: one visitor's chats are not another's). Not in a scheduled
  run, Slack, an approved template or restricted run, a confidential chat (while safe mode is on every chat is, and the
  confidential rule tells the AI). No Settings switch.
- **Rule, the link:** `/c/<chat>?answer=<message>` now takes a person's message too, and its first page reaches back
  to the message (at most 400 messages, `THROUGH_PAGE_MAX`; still paged from the end). Further back: "That message is too
  far back to open here." The gone toast says "message" instead of "answer". The API engine's link guard lets
  `?answer=` links through only when a tool result named them.
- **Rule, ⌘K:** with text typed on All or Chats, no filter or chip on, and AI available, the "Ask Trina" action becomes
  "Ask Trina: “<text>”" (no second row): the last row on a computer, the first on a phone. Enter still opens the
  highlighted row (the top result); ⌘Enter (Ctrl+Enter) asks from any row; the ask row is never asked by Enter while
  results are still coming, nor by a phone keyboard's Go key (only a tap). Asking makes a new chat of the person's own
  (never the project's, whose new chats are shared) with the text as its first message, sent at once, marked
  `origin: 'search'`: one engine note says short words mean "find where this is".
- **Known limits (independent review):** a message more than 400 messages back opens the chat at that page with
  "too far back" (no automatic paging further); `chat_text` readers are worked out per person and hit (a very large
  project with many hits costs more checks); a refused first message from ⌘K (a used-up limit) leaves its new empty
  chat in the history, as the new-chat box does when its first send is refused.
- **QA fixes (2026-12-01, plan [20261201-0022-past-chat-search-qa](../AGENTS/plan/20261201-0022-past-chat-search-qa.md)):**
  `search_chats` is a read, so it never waits for the room card after a room read (ROOMS_SEEN_READ_ONLY_TOOLS); its
  result holds facts only (no "say so", "try …": a model echoed one as answer text), how to answer is in the
  instructions; a chat whose first message came from ⌘K "Ask Trina" (`chats.from_search`, migration 704) is no hit
  while that find-a-chat question is its only one.
- **Left out:** ⌘K's own chat rows jumping to the matched message, threads under answers, MCP connections, a Settings
  switch, scheduled runs.
- **Tests:** `tests/unit/b-past-chat-search.test.ts`, `web/test/unit/search-palette.test.tsx` ("Ask Trina with the typed
  text").
- **Version impact:** minor (a new AI tool and a new way to ask from search; no migration).
