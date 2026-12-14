# A shared chat's work card shows coworkers who has it open now

- Date: 2026-12-10
- Status: accepted
- Supersedes: none
- Branch: feat/shared-chat-3c (plan [20261209-2334-shared-chat-3c](../AGENTS/plan/20261209-2334-shared-chat-3c.md),
  review of #1333)

- **Ask:** the work card's "지금 보고 있는 사람" in a shared chat.
- **Rule:** presence is shown to coworkers: whoever may see a shared chat sees who else has it open in a window in sight
  now (from the window report the app already sends, heard within a minute; a hidden tab or minimized window does not
  count). Each person named must be in the chat's audience and pass its gate; never in a private or confidential chat
  (safe ops on: none), never to someone who cannot see the chat (the 404 of a missing chat). In memory only, 60 asks a
  minute per person.
- **Why:** people working in one chat want to know who is there before they write, as in a shared document.
- **Version impact:** minor (a new endpoint and card).
