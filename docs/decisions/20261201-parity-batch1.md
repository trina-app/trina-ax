# Claude Code parity, batch 1: our text and caps out, tools on demand

- Date: 2026-12-01
- Status: accepted
- Supersedes: parts of 20261118-limits-caps.md (the 150-round caps), 20261125-auto-mode.md (the daily pause), docs/DECISIONS.md "Web links: a bigger budget" (the numbers for watched answers)
- Branch: fix/parity-batch1 (the owner: "Trina behaves like Claude Code; remove our layers, don't add prompt rules";
  the parity audit of 2026-12-01, batch 1)

- **Ask:** the parity audit ran 25 held-out tasks on Trina and on Claude Code. Trina finished them, but its own layer
  showed: a "say hi" turn used about 118,900 input tokens against about 19,500 for Claude Code; a card press reached
  the model as the button's English label, so a Korean chat went on in English (T06, T22); an English working note led
  a Korean answer (T10); prompt lines forbade what Claude Code does.
- **Rule, tools on demand (Claude Code):** our MCP tool list marks the everyday tools with `anthropic/alwaysLoad`; the
  large and rarely needed ones (the API engine's list, engine/api-tools-defer.ts `ON_DEMAND_TOOLS`, plus stop_sharing,
  who_can_open, shared_with_me, room_file, save_room_file and connect_service) are listed by name and loaded with Claude
  Code's own ToolSearch, as Claude Code does with every MCP server (`ENABLE_TOOL_SEARCH=true`, ToolSearch in `--tools`,
  the turn's proxy token and the sub-agents' definitions). Checked against the pinned Claude Code 2.1.305 through a
  proxy that ran the model proxy's request checks. Not with an Anthropic-compatible gateway: its models may not take
  tool references. Codex and the API engine are unchanged. The tools always sent went from about 188,000 to about 65,000
  characters per request (a member, test harness).
- **Rule, a resumed session's context:** the turn context in front of each message of a resumed Claude session leaves
  out a section only when its whole text is the one the session's first instructions held word for word (a key per
  section, kept beside the session's stash as `<sid>.context.json`). A section that changed in any way (a memory
  removed, a folder lost) comes whole; a section that is gone now sends the whole context. The time, the answer's
  language lines and the memory reminders stay with every message. A session whose file is lost gets the whole context,
  as before (independent review H1: the first version compared lines and could not say that something was removed). About 11,100 → 3,200 characters per message (harness).
  The first instructions survive Claude Code's compaction, so nothing said only there is lost.
- **Rule, a card press:** the engine message for a press is the card's answer as data (`<answered_cards>`,
  `<answered_questions>`), never the label. A press is not the person's words for the answer's language: the message
  they typed before it is.
- **Rule, addresses:** a web address, an e-mail address or a path is a name, never words of a language, in the script
  checks (chat/narration.ts `withoutAddresses`).
- **Rule, text:** C1 one more question when no option fits, never the same question twice, no hard stop; C2 an edit,
  move or rename picks the best fit and says which (Undo), share, post and delete still ask which one; C3 one offer to
  share is fine; C4 "change this PDF" changes that PDF as a new version (`replace: true`), `output` for a copy; C5 plain
  words is about wording only; C6 no forced tool order; C11 `request_sites` may come before a failure; C12 the AI may
  open its own dev server; C16 the sub-agent line; A6 no "Stop" in the extension's ask limit; A7 after a no, not the
  same result another way, ask what they want instead.
- **Rule, caps:** no 150-round cap for guests, scheduled runs and Slack (the team's limit applies to every answer); web
  fetch 10 MB and 60 s; the learned-link budget is 200 per answer and 1,000 per chat the person watches (30 and 150
  before; the echo check still asks for an address that carries what the AI sent; a finite number keeps what the
  choice of links can carry bounded), 30 per run nobody watches (8 before); auto mode has no daily count (it stays off
  after other people's words, as its intro tells the person); the person's own Always holds in a question from Slack
  (never offered there), where words of others in the channel can steer the turn, as in a scheduled run (Rule A).
- **Kept:** team permissions (folders, guests, shared-chat audiences), secrets out of logs and transcripts, one ask
  before paying, sending money, deleting for good or posting and sending as the person, and the machine-safety blocks.
- **Left out:** batch 2 (cards that wait inside the call; Undo instead of cards: fix/ai-moves-web-key) and batch 3 (url
  gate per domain, network after scripts, the dev environment's internet default, keys, C13 credentials). D4 (Codex
  live search) changes the model proxy's outbound-web rule: batch 3. D8 (Chrome uploads of 100 MB): base64 of 100 MB is
  over Chrome's 64 MiB message limit, so it needs a chunked transfer first. F6 (file_upload in browser_batch) is a
  feature. B20 (edit access on a share): the person's own Share dialog gives view only on a file as well, so there is no
  human level to match; edit together stays a folder both may edit.
- **Next lever for the prompt:** the rules about tools that now load on demand (about 16,000 characters: PDF, resize,
  zip, past chats, sharing, folder access) can move into those tools' descriptions, which load with them.
- **Tests:** tests/unit/engine-prompt-pin.test.ts (re-recorded; the always/on-demand split), engine.test.ts,
  subagents.test.ts, b-skill-tools.test.ts (ToolSearch through the launch, the init check and the proxy token),
  b-chat.test.ts (the resumed context), b-open-questions.test.ts (a press), narration-hold.test.ts (addresses),
  b-auto-mode.test.ts, b-always-allow.test.ts, b-answer-step-limit.test.ts, b-guests-turn.test.ts,
  api-engine-step-limit.test.ts, c-webfetch.test.ts, the link-budget tests with an operator's budget.
- **Version impact:** minor (the AI's tool list and limits change; no API or data change).
