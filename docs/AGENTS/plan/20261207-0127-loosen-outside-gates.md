# Loosen two "outside content" gates: folder access shows its card, auto mode keeps approving

- Date (UTC): 2026-12-07 01:27
- Branch: `fix/loosen-outside-gates`
- Status: done
- Where: server/src/chat. Why: the owner wants Trina to stop blocking what Claude Code would simply do (Claude Code
  parity; the card or auto mode's own floor is the safeguard)
- Version impact: patch, two refusals become the normal card / auto-mode path; no API, setting or migration change

## Goal

1. `change_folder_access`: after the chat read a web page, a file someone else wrote, the screen or a room, and the
   admin's "Always allow" is off, the tool refuses and asks the admin to retype the folder and the person. Show the
   normal confirm card instead: the card names the folder, the person and the change, and the admin decides there.
2. Auto mode (`autoHere`): once anything from outside was read, the `auto-if` kinds stop going without a card. Drop
   the `r.outside` part. The call's own floor (`floorFree`: only the person's own sources, nobody outside the team sees
   the target, nobody loses access) and the "other people's words" stop stay.

## Scope

In: the two conditions, their tests, a decision file, a `changes/` note, the docs that describe the rules.
Out: the guest-in-shared-chat refusal of folder access (kept); a scheduled run with outside content under Always
(kept: nobody sees a card there); memory and personal-skill gates (another PR).

## Steps

1. `folder-access-tool.ts` `whoOf`: `mustName` = guest in a shared chat, or outside content where no card can be
   shown (a scheduled run, or a turn not in a live app with Always off).
2. `always-allow.ts` `autoHere`: `auto-if` needs only `floorFree`.
3. Update `tests/unit/c-folder-access-tool.test.ts` (M8) and `tests/unit/b-auto-mode.test.ts`; add one test each.
4. Decision file superseding the "outside" part of 20261125-auto-mode.md; `changes/loosen-outside-gates.md`.

## Decisions

`docs/decisions/20261207-loosen-outside-gates.md`. Changes [Auto mode](../../decisions/20261125-auto-mode.md) (the
outside read rule for `auto-if`) and M8 of the folder access tool.

## Risks

Prompt injection from a page or file could ask for a folder change; the admin still sees and answers the card, as in
Claude Code. Auto mode's `auto-if` kinds only ever move or save the person's own files to a place open only to teammates, never
guests or outsiders, and nobody loses access. They can make a file visible to more teammates, as they could without
the read.

## Tests

`bun run typecheck`, the two unit files, `tests/security`, `bun run check:prepush`.

## Result

Built as planned. Folder access: `mustName` is now a guest in a shared chat, or outside content where no card is seen
(a scheduled run, or a non-live client without Always); the live app shows the normal card. Auto mode: `auto-if`
needs only `floorFree` and no other people's words. Neither rule was a fix from the auto mode security review (the
outside rule was a design choice of its plan, section 11). PR: fix/loosen-outside-gates into dev.
