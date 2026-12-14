# Notices by Slack DM, and Send to Slack cards

- Date: 2026-12-10
- Status: accepted
- Supersedes: none
- Branch: feat/slack-first-5bc (plan Phase 5 b and c, `docs/AGENTS/plan/20261209-0655-simple-member-ui.md`)

- **Ask:** a team that lives in Slack gets Trina's notices there and sends Trina's answers and files into a channel,
  without a second app to watch (mockup `?s=slack&v=dm|send|askwarn`, `?s=settings`).
- **Rule, notices:** a per-person choice "Where to get notices": Trina (default) or a Slack DM, offered only to someone
  whose Slack account is linked. Exactly one place gets each notice: a notice for Slack is kept in Trina as a quiet
  record (no number, sound, push or desktop notice) and goes back to ringing in Trina whenever the DM cannot go (link
  ended, Slack off, Slack refused, a day old). The DM comes from the team's app in the person's own DM, never a channel,
  and its preview is the push's line (the same per-viewer withheld, secret and confidential checks). A reply in the
  DM's thread is a people message of that person in that chat, through the same gate as a send from the app; only the
  notice's own person, linked now, may reply, and it is untrusted plain text. Room notices go too; a reply to one says
  "reply in Trina" (a room message from Slack would need its own audience rules).
- **Rule, Send to Slack:** in ⋯ under a finished answer or on a file, for someone with a linked Slack account: a channel
  that person and the app are both in (never Slack Connect), the same check as Post to channel before anything goes (a
  warning naming the places when something narrower was used; only its key posts; a confidential chat never), and a
  card with plain text and one "Open in Trina" link to the item's own address. Nothing in Trina is shared by it.
- **Abuse and availability (security review):** notices of one chat or room merge into one DM per unread run (as one
  push), so a chatty chat cannot fill the tick; notice DMs go after the answers asked for in Slack and each on its own;
  the channel list and sends have a per-person limit (60 and 30 in 15 minutes) and the picker's list is kept 30
  seconds; `slack_notice_dms` rows done with are swept after the Slack requests' 7 days.
- **Why a link, not the file:** uploading the file into Slack would hand its content to everyone in the channel and to
  Slack's own retention, outside Trina's access; a card that opens Trina keeps one rule for who sees what. A picture's
  thumbnail is the one exception, only when the owner gives the app `files:write` (not in the manifest).
- **Left out:** card buttons (5d), project ↔ channel links, reading Slack files, the Marketplace listing (5a, owner),
  thread-reply notices and work notices by Slack, a reply from Slack into a room.
- **Tests:** `tests/unit/c-slack-notices.test.ts`, `tests/unit/c-slack-send.test.ts`,
  `tests/security/slack-notice-reply.test.ts`, `tests/security/slack-share-card.test.ts`, the permission matrix
  (`tests/security/lib/slack-cases.ts`).
- **Version impact:** minor (a new setting, two endpoints, new behaviour; nothing existing changes unless chosen).
