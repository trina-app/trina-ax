# Chrome side panel: a message sent during an answer waits and goes when it ends

- Date (UTC): 2026-12-21 02:14
- Branch: `feat/chrome-panel-send-queue`
- Status: done
- Where: `chrome-extension/src/` (panel), `server/src/auth/panel-endpoints.ts` and `server/src/realtime/hub.ts` (what a
  panel session may call and hear). Why: the panel is the extension's screen; the queue is the server's (see
  docs/REPOSITORY-RULES.md).
- Version impact: extension **minor** (0.19.3 → 0.20.0: a new thing on the panel's screen); app **minor** (the panel
  session may now use the send-queue routes and hears `chat.queue`).

## Goal

The owner (2026-12-21, screenshot): while Trina was still answering in the Chrome side panel they typed the next
message and pressed Enter; the panel said in red "보내지 못했어요. 다시 시도해 주세요." (`panelSendFailed`). In the web
and desktop chat the same message waits ("답이 끝나면 보낼 메시지") and goes when the answer ends. The panel should do
the same: a message that can wait never shows a failure.

Why it failed: during an answer the panel's box stays enabled and Enter calls `send()`, which posts
`POST /api/chats/:id/messages` while the turn runs. The server refuses it (a turn runs), and the panel shows its generic
failure. The local engines (Claude Code, Codex) refuse it themselves (`busy` → "still answering").

## Scope

In:
- **The team's AI (Trina):** the server's send queue, the same one the web uses
  ([20261207-server-send-queue](../../decisions/20261207-server-send-queue.md)): `POST /api/chats/:id/queued` (files,
  "this page" and the screenshot uploaded first, as a send does), `GET …/queued`, `DELETE …/queued/:itemId`,
  `POST …/queued/send-now`, and `POST …/queued/stop-sends` before Stop (Stop sends them, as on the web). The panel
  session may call these five (`PANEL_ENDPOINTS`) and hears `chat.queue` (`PANEL_EVENTS`). Nothing new on the server's
  queue itself.
- **A team server without those routes yet** (403 to the panel session): the panel holds the message itself and sends
  it as one message when the chat is idle again; never a failure.
- **Claude Code / Codex in the panel:** no server, so the engine holds them in the panel with the same rules (one
  message when the answer ends, texts joined by a blank line, at most 10, Stop sends them, a failed answer pauses them
  with Send now). One small helper (`panel-queue.ts`), used by both holds.
- **Screen (lean, like the web's `QueuedMessages`):** while an answer runs the box stays usable with the web's hint
  ("Sends after this answer"; "Choose above first" while a card waits); the button row shows the clock "Send when the
  answer is done" next to Stop once something is typed. Waiting messages show under the conversation as dimmed bubbles,
  each with "Don't send" (×), and one status line ("Sends when the answer is done." / "N messages go together…" / the
  pause reason) with "Send now" when paused. No edit (take it back and type it again).
- Words: the web's `outbox.*` text, copied into `messages.ts` in all six extension languages (en source, ko, ja, zh,
  es, id).

Out: editing a waiting message in the panel; "others are waiting" in shared chats (the server orders them anyway).

## Steps

1. `panel-engine.ts`: `PanelQueue` type, a `queue` event, engine methods `queued`, `enqueue`, `unqueue`,
   `sendQueuedNow`.
2. `panel-queue.ts`: `HeldQueue` (in-panel hold) + `queueStatus` words helper.
3. `panel-trina.ts`: the server routes, `chat.queue` events, 403 fallback to `HeldQueue`; `cancel` calls stop-sends.
4. `panel-local.ts`: `HeldQueue`, sent from `finish`.
5. `panel.ts`: hint, clock button, Enter queues while running, the waiting list, the status line, Send now.
6. Server: `PANEL_ENDPOINTS` + `PANEL_EVENTS`.
7. `messages.ts` words, `panel.css`, `panel-icons.ts` (clock).
8. Tests, `changes/chrome-panel-send-queue.md`, `bun run chrome:bump minor`.

## Decisions

None new: the panel uses the server queue's rules (20261207-server-send-queue).

## Risks

- Security: five more routes for the panel session; all are the person's own queue in chats they can send in (the same
  checks as `sendMessage`, which the panel already has). `chat.queue` goes only to the author's sessions.
- No migration. Extension wording in six languages.

## Tests

`bun run typecheck`, `bun run check:prepush`, `tests/unit/chrome-panel.test.ts` (allowlist + a queued send through a
panel session), new `tests/unit/chrome-ext-panel-queue.test.ts` (HeldQueue, Trina engine queue and fallback, local
engine), the existing `chrome-ext-*` tests. Walk in the built extension against a local test team if feasible.

## Result

Built as planned. The failure came from Enter in the still-enabled box calling `POST /messages` during the answer
(409 → the generic `panelSendFailed`). Now:
- `panel.ts`: while an answer runs, Enter and the clock button (next to Stop, once something is typed) put the message
  in the engine's queue; the box shows the web's hint; waiting messages show under the conversation with Don't send,
  one status line and Send now when paused. A send that still meets a busy chat (409 that passes by itself) waits too.
- `panel-trina.ts`: the server's queue routes, `chat.queue` events, stop-sends before Stop; a 403 from an older team
  server falls back to the panel's hold. `Refused` now carries `params.reason` (the old `shared_chat_next` check
  compared the code, which is always `conflict`, so it never matched; that case now waits instead).
- `panel-local.ts`: a second message during a CLI answer waits (`HeldQueue`) instead of throwing `busy`.
- Server: five queue routes on `PANEL_ENDPOINTS`, `chat.queue` on `PANEL_EVENTS`.
- `panelSharedWait` removed (unused now); 13 new words in en, ko, ja, zh_CN, es (tú, as the rest of the extension), id.
- Extension 0.19.3 → 0.20.0 (`bun run chrome:bump minor`).

Tests: `tests/unit/chrome-ext-panel-queue.test.ts` (new), `chrome-panel.test.ts` (a queued send through a panel
session), `chrome-ext-local-engine.test.ts` (busy → waits), and a new case in `tests/e2e/chrome-panel.test.ts` that
walks it in the built extension in Chromium against the real server (scripted engine).
