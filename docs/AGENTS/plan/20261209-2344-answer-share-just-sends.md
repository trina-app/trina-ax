# Sending an answer to a room just sends it

- Date (UTC): 2026-12-09 23:44
- Branch: `fix/answer-share-just-sends`
- Status: done
- Where: server/src/chat (answer-share, post-to-room, i18n), web (ShareToRoom, SendHere). Why: the owner's press is the approval (see docs/REPOSITORY-RULES.md)
- Version impact: patch: the send-to-room button sends on one press; no migration, no API shape change (old request fields are accepted and ignored)

## Goal

The owner pressed "send this answer to a room" in a private chat and was refused twice ("이 대화는 전에 대화방 내용을
읽었는데, 어느 방인지 기록이 없어요 …"). Owner (2026-12-10): "그냥 이 메세지를 전달하겠다는데 저 방으로. 왜케 뭐가 많아?"
and "내가 승인을 하니깐 전달을 하는거지". One press sends it, like forwarding a message in Slack.

## Scope

In:
- The button (대화방에 보내기, and a room side chat's "send here"): no preview/confirm step, no hard stop for hidden
  answers ('read' or 'unseen'), no provenance line. Links stay links (no copy offer). What the answer made (artifacts)
  still goes with it; the redactor, room membership, thread root and sending budget stay. Undo in the toast.
- post_to_room: its one card stays (it is the person's approval of the AI's action); the hidden-answers refusal and
  the "N people can't see some sources" lines go.
- Dead code, i18n keys and tests of the removed checks; docs that describe them.
- New decision docs/decisions/20261210-answer-share-just-sends.md superseding 20261208-share-hidden-message.md.

Out: project-chat share (chatShareHidden) and Slack "Post to channel" keep their checks; post_to_room's explicit-ask
skip rule (the floor) is unchanged.

## Steps

1. Server: shareAnswerToRoom prepares and sends at once (no confirm, no hidden refusal); remove hiddenRefusal,
   madeHereOnly, the `direct` computation; post_to_room drops the provenance lines and the hidden refusal handling.
2. Web: ShareToRoom and SendHere send on the press with an Undo toast; remove the confirm step (ShareConfirm).
3. Tests: assert a direct send (private chat, a chat that read rooms with late #전체 members, a room with real hidden
   answers); drop tests of the removed checks.
4. Decision file, changes/ note, docs.

## Decisions

docs/decisions/20261210-answer-share-just-sends.md

## Result

Done as planned. The button and SendHere send on the press (Undo toast); post_to_room keeps its card without the
sources line or the hidden refusal; old request fields are ignored. Removed: hiddenRefusal, madeHereOnly, the `direct`
path, the attach/confirm UI, 20+ web and 14 server i18n keys, the ASKS.md rows `dialog.answer.room`, `ui.share.room`,
`ui.share.roomSideChat`. Decisions 20261208-share-hidden-message and 20261120-send-to-room-who-can-see are marked
superseded. The rooms-seen recording fix was dropped: nothing needs it now.

Review B (2026-12-10): the main chat's toast has Open beside Undo; SendHere shows no toast (its sent line is the
notice); an older server's "confirm" is a toast; post_to_room's card-approved-once skip keeps a hidden-source condition
without showing the line (test in b-card-approved-once); the room/budget checks run before the render wait; legacy
attach/confirmKey copy nothing (HTTP test); dead readSharedFolder and stale comments removed.
