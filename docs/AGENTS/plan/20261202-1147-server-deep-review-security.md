# Server deep review (2026-12-02): card answers are not the person's typing, room file access, secret scrub, AI file types, DNS failure

- Date (UTC): 2026-12-02 11:47
- Branch: `fix/server-deep-review-security`
- Status: in progress
- Where: server/src (chat, tools, rooms, uploads, realtime). Why: security fixes from the deep server review of dev 8baed2ca8b
- Version impact: patch (security fixes; no API, migration or UI change)

## Goal

Close five findings of the read-only server review (P1-1, P3-1 … P3-4). The 2FA/password finding (P2-1) is handled in
another PR and is not touched here.

## Scope

In:
1. P1-1. An answer to the AI's cards is stored as the person's message, but with several questions it holds the AI's
   question text and option labels (and with one, the AI's label). The web address gate counted URLs and sites in it as
   "typed by the person" (tools/url-gate.ts typedUrls, chatSites), so a prompt-injected `ask_user` question could make
   web_fetch / the browser open an attacker's address without the address card. Fix: `answersToSave` keeps, per
   answer, the text the person typed into the card (`own`); a new `chat/typed-text.ts` gives the typed part of any
   user message (a card answer: only `own`; an older card answer row without it: nothing; a skill draft's rewrite
   request: nothing). Every check that trusts "the person typed it" reads through it: typedUrls, chatSites, askerText
   (explicit asks for share/post/move/folder access/project members/stop sharing), explicitPlaceAsk, askedToSave,
   the own-folder save check, a connection write's explicit ask, own paste, the project members' red mark, auto
   memory's own words, alias learning.
2. P3-1. Room file download, thumbnail, HWP preview and save-to-team skip the room's closed states. Use one rule
   (`roomClosed`: a trashed project's room, a DM whose guest no longer shares a place) in Rooms.mine and RoomFiles.member.
3. P3-2. scrubSecrets misses client_secret, clientSecret, refreshToken, private_key, GOCSPX-, 1//0 refresh tokens,
   xapp-, sk_live_, glpat-, hf_, npm_, PEM private keys and more. Extend, with no false positives on ordinary text.
4. P3-3. Files the AI makes or unpacks (placeProduced: make_file, unzip_file, save_url, …), writes as text and renames
   skip the upload type check. Apply `uploadTypeProblem` there.
5. P3-4. isPrivateHost treats a DNS failure as public. Fail closed: a name the server cannot look up asks the
   office-network card.

Out: the 2FA/password finding; the relay WebSocket and push remove_hash notes (not security).

## Steps

1. typed-text.ts + answersToSave `own`; switch every "person typed" reader to it.
2. roomClosed in rooms/files.ts, used by RoomFiles.member, save-to-team and Rooms.mine.
3. secret-scrub.ts rules.
4. producedTypeProblem in uploads/file-type.ts; placeProduced, writeBytes, renameOne.
5. private-net.ts fail closed.
6. Regression tests for each; independent security review.

## Decisions

none (each fix follows an existing rule: "only the person's own words", "the room's access is the file's", the CASA
upload check, "asks first when unsure").

## Risks

- A card answer whose typed text named a site no longer opens it without a card when saved before this change (older
  rows carry no `own`): one more card, never one fewer.
- Hosted servers that cannot resolve a public name (a typo, a dead domain) now show the office-network card for it.
- No migration.

## Tests

`bun run typecheck`, `bun run check:prepush`, the unit tests of url-gate, open questions, explicit asks, rooms files,
step record, uploads, browser/private-net; new tests in tests/unit and tests/security.

## Result

(at the end)
