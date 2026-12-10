# Share with people and groups: the press shares, also while an answer runs

- Date (UTC): 2026-12-10 10:01
- Branch: `fix/people-share-just-shares`
- Status: done
- Where: server/src/chat (people-share, turn), web (ChatShareDialog, WideningDraftHost). Why: the press is the
  approval (docs/decisions/20261210-answer-share-just-sends.md)
- Version impact: patch: the people/groups share saves on one press; no migration, no API shape change (an old
  `confirmKey` is accepted and ignored for adds)

## Goal

Owner (2026-12-10, screenshot of the Share dialog adding the group "leads"): "뭔가 ux가 좀 이상한데? 공유 눌러도 저게
나오니깐?". The dialog showed "아직 이 채팅을 확인하지 못했어요. 공유하기 전에 무엇이 공개되는지 보여 드릴게요." and, in red,
"답변이 아직 진행 중이에요. 끝난 뒤에 공유해 주세요."; pressing 공유 only refused.

## Scope

In:
- Server: no busy refusal for adds (a running or queued answer goes on; the added people get the rest of it live and
  the whole chat on opening). No confirm/key for adds (the press saves). The running answer's private session is not
  kept once the chat is shared mid-turn (its memories never reach the shared chat). The record marks a still-running
  answer "not all known" for people added later.
- Web: no preview step, no pending line, no in-place warning or widening list; 공유 saves at once with a toast that has
  Undo (the people before the save back) beside Copy link. "Share the files too" stays, from the audience's list.
- Kept: permissions (creator only, guests, side-chat rules), confidential/safe-ops stop, redaction, audit row, the
  record's "not all known" for later members.
- Dead i18n keys in 6 locales, tests (unit, security, share-chat e2e), docs/ASKS.md, the decision file.

Out: the side chat's room share dialog and the project share keep their flows; the preview endpoint stays for the side
chat dialog.

## Steps

1. people-share.ts: drop the busy refusal and the add confirm; files key from the audience's list; x for running answers.
2. turn.ts: a turn that started private does not stash its session once the chat is shared; live text for the added.
3. ChatShareDialog.tsx: remove preview/warning/listing; toast with Undo.
4. Tests, docs, decision, changes/.

## Decisions

docs/decisions/20261210-answer-share-just-sends.md (appended)

## Result

Done as planned. Server: no busy refusal and no key for adds; files key from the audience's list (or a preview's);
running answers marked "not all known"; a turn whose chat was shared mid-run keeps no session and its rest goes live
to the people added. Web: the dialog lost its preview, warning, widening list and draft; the toast has Undo beside
Copy link. The access request's Share approves at once (same save). Dead keys removed in 6 locales; the share-warning
screenshot and its docs reference removed. Decision appended to docs/decisions/20261210-answer-share-just-sends.md.
