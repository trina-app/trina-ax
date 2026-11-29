# Outlook mail attaches team files; Always allow carries a team file in a scheduled run

- Date: 2026-11-29
- Status: accepted
- Supersedes: [20261116-mail-attach-team-file.md](20261116-mail-attach-team-file.md) "Where not" and "Left out", for
  scheduled runs only
- Branch: fix/mail-attach-outlook-scheduled (the owner, self-limit audit items A and B)

- **Ask:** the AI attached team files to Gmail mail but not to Outlook mail; and in a scheduled run a team file was
  refused even when the person had pressed Always allow for the mail connection.
- **Rule (A):** the Microsoft 365 connector's `mail_send` and `mail_draft` take `attachments`
  `[{"filename", "content", "content_type"?}]`, the same shape as Gmail's, so the same `team-file:<path>` handle, card
  and checks (connections/team-attach.ts) apply. The mail is made as a draft, each file is added (up to about 2.9 MB in
  one request, a larger one through Graph's upload session, since Graph takes at most 4 MB per request; the session's
  pre-signed address gets no token and must be on Outlook's own hosts), then it is sent. A half-made draft is deleted
  when a file fails, also after the turn was stopped (the cleanup has its own 10 s, never the turn's signal). A send
  Microsoft refuses deletes the complete draft; a send with no answer (a timeout, a lost connection) keeps it and tells
  the AI the mail may have gone, so it does not send it again blindly. The upload address must be https at
  `outlook.office.com` / `outlook.office365.com` (or a sub-host of them), without a user part; a redirect is an error,
  never followed. Microsoft's government and China clouds (`office365.us`, `partner.outlook.cn`) are refused for now,
  as the connector only speaks to the global Graph. An attachment by `url` or `path` is refused.
- **Rule (B):** in a scheduled run, a call with team files goes through the gate as any change does (no card is ever
  shown there) and the files then go only when the task's person's own Always allow covers the call: the tool's Always,
  their own connection's "send without asking", or their own Always on a team connection, while the team lets people
  choose Always allow (Rule A, [20261116-always-allow-final-rule-a.md](20261116-always-allow-final-rule-a.md),
  [20261122-always-allow-holds-everywhere.md](20261122-always-allow-holds-everywhere.md)). The team's "send without
  asking" with the task's card, or the task's pinned recipients alone, still send mail but no team file. Read
  permission, the safety check, the stored-key scan and the size limits stay. Other unattended turns (no person, a
  Slack question) are refused as before.
- **Why:** Always allow is final everywhere (owner); Outlook should do what Gmail does.
- **Left out:** api_request; apps on the computer (not offered in scheduled runs); Outlook attachments larger than one
  mail takes (Exchange's default 35 MB; team-attach.ts already caps at 18 MB).
- **Tests:** tests/unit/c-integrations-microsoft.test.ts (send, reply and draft with a small and an upload-session
  file; bad attachments; a failed upload deletes the draft, also after the turn stopped; a refused send deletes it, one
  with no answer keeps it; hostile upload addresses and a redirect), tests/unit/c-integrations-attach.test.ts (a scheduled run
  with the person's Always sends the file; without it, or under the team's rule with the task's card, refused).
- **Version impact:** patch.
