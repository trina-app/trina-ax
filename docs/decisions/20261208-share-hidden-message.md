# A share blocked by hidden earlier answers says which room, how many people, and what to do

- Date: 2026-12-08
- Status: superseded by [20261210-answer-share-just-sends](20261210-answer-share-just-sends.md)
- Supersedes: none
- Branch: fix/share-hidden-message (the owner, 2026-12-08)

- **Ask:** The owner sent an answer from their own AI chat to a 4-person room and got only "이 대화의 일부 사람에게 가려진
  예전 답이 이 답에 쓰여서 보낼 수 없어요." ("이게 뭔 모호한 잡소리여"): no room, no people, no next step. Two of the four
  had one old answer hidden from them in some other room ("지난 대화").
- **Rule (wording):** `answer_share_hidden` (the 대화방에 보내기 button and post_to_room) names the rooms behind it by the
  title the sender sees in their own sidebar, only rooms the sender is in now (the rest are counted: "외 N곳"), at most
  three; says how many of the people it goes to cannot see part of their earlier answers; and says what works: ask again
  in a new chat without that room, or write the message yourself. Two cases, two sentences: the answer read a known
  room (`why: 'read'`), or the chat read rooms without a record of which and a recipient has hidden answers in the named
  rooms (`why: 'unseen'`). The 409 carries `params` `why`, `rooms` (names, one a line), `moreRooms`, `people` for clients
  and the AI's next step. The project share (`chatShareHidden`) and Slack's "Post to channel" (`postHidden`) say what to
  do too.
- **Never who:** a count of people, never names. docs/DECISIONS.md "지난 대화" keeps the reason ("never who: it would tell
  their access"): naming the person would tell the sender that this teammate lacks access to something the old answer
  used.
- **Not changed (the rule):** the "rooms read, which not recorded" case stays a hard stop and is not moved to the
  confirm card. "지난 대화" says such a share is refused "confirmed or not … (any room may be in it)", and
  docs/decisions/20261118-dm-own-paste.md "Not changed" says "a confirm still cannot carry it": the sender cannot see
  what is hidden from the recipient, so their yes decides nothing. A narrower check (only rooms the sender is in now)
  was looked at and left out: membership rows are deleted on leave, so a room read before leaving would be missed.
  Reopen with the owner if the block itself should change.
- **Tests:** tests/unit/b-rooms-history.test.ts (both cases: message, params, Korean text, a room the sender is not in
  counted and not named).
- **Version impact:** patch: refusal wording and params only; no migration, no API shape change.
