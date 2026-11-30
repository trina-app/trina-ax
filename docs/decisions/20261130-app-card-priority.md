# An Other app's card can carry a priority and short labels

- Date: 2026-11-30
- Status: accepted
- Supersedes: none
- Branch: feat/app-card-priority (a team that sends its own recommendations into a conversation)

- **Ask:** a team posts recommendation cards into a conversation through an Other app's Webhook URL and wants people to
  see at a glance which card matters most and where it came from ("Google #3", "ChatGPT"), not only as words in the
  title.
- **Rule:** an Other app's JSON may send `priority` ("high", "medium" or "low", any case) and `labels` (strings; the
  first 3 distinct, each one line of at most 40 characters). Anything else in them is dropped without refusing the
  message. They are kept on the card (`RoomAppCard.priority`, `RoomAppCard.labels`). The web card shows the priority as
  a badge (high in the accent colour, medium soft, low plain) and the labels as neutral chips, in place of the kind
  line. The kind line itself says the same words in the team's language ("High priority · Google #3 · ChatGPT"), so
  search, push, export, the AI, the phone apps and older web builds read it as text.
- **Why:** a sender may say how important a card is and tag it, but never how it looks: the badge's words and colours are
  Trina's, so no message can dress up as a warning or a Trina notice, and labels get the same cleaning as a detail line
  (no control or bidi characters, no Markdown, never a link).
- **Left out:** priority for Sentry, GitHub and the service presets (they have their own kind and status lines); sorting
  or filtering a conversation by priority; badges drawn by the phone apps.
- **Tests:** tests/unit/b-room-apps-card-priority.test.ts.
- **Version impact:** minor (a new optional field a room app may send).
