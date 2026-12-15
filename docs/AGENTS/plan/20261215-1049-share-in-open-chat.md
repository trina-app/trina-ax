# The share sheet opens the conversation it sent to

- Date (UTC): 2026-12-15 10:49
- Branch: `fix/share-in-open-chat`
- Status: done
- Where: web/ (the share sheet and the room page). Why: the sheet and the room live in the web app, which the phone
  apps and the Mac and Windows apps all show (see docs/REPOSITORY-RULES.md)
- Version impact: patch: a fix to where one action lands; no API, protocol or app-bridge change

## Goal

The owner (2026-12-15), after sharing a photo from the iPhone's Photos app: "해당 채팅방에 보내고 나면 바로 그 채팅방이
보여야지". Today one tap on a conversation sends and the sheet closes with a toast ("Sent to …" with Open). From now on
the app goes straight to that conversation, at its newest message (the one just sent), as Slack and KakaoTalk do.

## Scope

In: the share sheet (web/src/components/ShareInSheet.tsx), used by the iPhone and Android apps (share-in-v1), the Mac
app's share menu and Windows' Send to. After a successful send: no toast, open `/rooms/<id>`; the room opens at the
bottom with the sent message in sight, also when the room was left part way up a moment ago, when it is the room on
screen behind the sheet, or when that room shows a window around an older message. A failure is unchanged: the sheet
stays with the reason, and a second tap does not upload the files already up.
Out: "Share to conversation" for an AI answer (chat/ShareToRoom.tsx) keeps its toast with Undo and Open: the person
stays in the AI chat there on purpose. No change in mobile/ or desktop/: they hand the share to the page and already
bring the app's window forward.

## Steps

1. ShareInSheet: on success, `finishShareIn()` then `navigateTo('/rooms/<id>')`; drop the toast.
2. Room page: a send of mine that appears while the room is on screen (from its box or from outside) sticks the list to
   the bottom (and back to the newest from a window around an older message); a room opened with a fresh send of mine
   waiting does not go back to the place it was left at.
3. Decision file superseding the toast part of docs/decisions/20261214-share-in-one-tap.md; a changes/ fragment.
4. Tests: web/test/e2e/phone-share-in.spec.ts (lands in the room with the message in sight, no toast; the same room
   already on screen), and a unit test for the kept-place rule.

## Decisions

docs/decisions/20261215-share-in-open-chat.md (supersedes "the toast says where with Open" in
docs/decisions/20261214-share-in-one-tap.md).

## Risks

No migration, no new strings (the toast's strings stay: ShareToRoom uses them). Phone and desktop builds unchanged:
the server's web bundle carries it, so no store build is needed.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests for rooms/share-in, `web/test/e2e/phone-share-in.spec.ts`.

## Result

Built as planned. ShareInSheet opens `/rooms/<id>` after a successful send (in place of the entry when that room is
already on screen) and shows no toast. store/rooms.ts gained `freshSend` and `openingPlace`; pages/Room.tsx sticks
the list to the bottom for a fresh send of mine and skips a kept place when one started after the room was left.
Decision: docs/decisions/20261215-share-in-open-chat.md. No string changes; mobile/ and desktop/ unchanged, so the
server's web bundle carries it (no store build). PR: see the branch's PR into dev.
