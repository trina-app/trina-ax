# Memory keeps what the person asks, also facts read from a file, picture or page (no provenance gate)

- Date (UTC): 2026-12-07 01:17
- Branch: `fix/memory-no-provenance-gate`
- Status: done
- Where: server/src/chat (remember/forget tools, memory prompt lines). Why: the owner's screenshot case (see Goal)
- Version impact: patch (a refusal is removed; no new screen, setting or API)

## Goal

The owner sent a screenshot of their Google Search Console numbers and asked Trina to remember them. The save was
refused as "read from an attachment" (outside content), and Trina explained that the app blocks content from files,
web pages or images going into memory. Claude Code and Claude.ai have no such gate: the model writes what the person
asks it to remember, including facts read from an image or file they shared. Claude Code is the floor
(ai-should-match-claude-code, auto-memory-no-asking), so the gate is a bug.

## Scope

In:
- `remember` (server/src/chat/tools.ts): drop the provenance checks (copiedFromOutside, outsideAddress,
  contactNotOwn, the "unchecked content" address check, the one-retry address refusal). Kept: secret refusal, the
  switch-off rule, the 200-character line for automatic saves, "memory full" for automatic saves, near-duplicate
  merge, shared-chat privacy marks, the visible "기억함 … 되돌리기" step.
- `forget`: drop the 2-per-answer cap after outside content (Claude Code has none; every forget step has 되돌리기).
- Prompt lines (AUTO_MEMORY_RULE, AUTO_MEMORY_REMINDER, sharedMemoryRule, the remember tool description): no "never
  from tool output"; facts from shared files, pictures and pages may be kept; never tell people outside content
  cannot go into memory.
- New decision file superseding the provenance parts of 20261122-auto-memory and 20261125-auto-memory-shared-chats.
- Tests: replace the gate tests with "kept" tests, add one for a fact read from an attached picture / file.
  Re-record engine-prompt pins if they change.

- Personal skills (coordinator, 2026-12-07, the owner's "없애 ㄱㄱ"): drop ownWordsProblem (a skill from a file, page
  or picture is saved; secret check stays); the caps (2 per answer, 6 a day) only for saves the AI makes on its own.
  Skill rule line in prompt.ts. Decision lines of 20261125-auto-personal-skills, 20261201-undo-not-cards and
  20261201-no-taint-cards marked superseded.
- The in-memory tool-output record (OutsideText) and the copy/address helpers lose their last reader: removed.

Out: the session taint marks used by sharing and cards (unchanged).

## Steps

1. Plan (this commit).
2. tools.ts remember/forget; prompt.ts lines; tool description.
3. Decision file; old decisions' Status lines; changes/ file.
4. Tests; typecheck; tests/unit memory shards; tests/security; web unit; i18n; check:prepush.
5. PR into dev (not enqueued).

## Decisions

docs/decisions/<date>-memory-no-provenance-gate.md (supersedes the copy/address/forget-cap parts of
[20261122-auto-memory](../../decisions/20261122-auto-memory.md) and
[20261125-auto-memory-shared-chats](../../decisions/20261125-auto-memory-shared-chats.md)).

## Risks

A hidden instruction in a page could make the AI write a memory. Same as Claude Code; the visible step with undo and
the memory block's "facts, not permissions" framing stay. No migration.

## Tests

typecheck, tests/unit auto-memory*, b-outside-content, tests/security, web unit, check:i18n, check:prepush.

## Result

Built as above; memory and personal skills in one PR (the scope grew mid-task). The PR link is in the PR.
