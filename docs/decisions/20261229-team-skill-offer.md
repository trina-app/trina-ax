# Trina offers a team-worthy personal skill to the team, once, and the person sends it

- Date: 2026-12-29
- Status: accepted
- Supersedes: none (adds to [20261125-auto-personal-skills](20261125-auto-personal-skills.md) and
  [20261130-team-skill-edit-suggestions](20261130-team-skill-edit-suggestions.md))
- Branch: feat/team-skill-offer (the owner, 2026-12-29)
- Plan: [docs/AGENTS/plan/20261229-0944-team-skill-offer.md](../AGENTS/plan/20261229-0944-team-skill-offer.md)

- **Ask:** "트리나에서 뭔가 어려운 문제를 해결하면 좀 저장해두지 않아? 그게 팀 스킬로 가면 좋을 것 같으면 팀 스킬로 제안해
  줬으면 좋겠어. 안그럼 개인한테만 남으니깐." The owner picked: when Trina saves or fixes a personal skill on its own and
  judges it useful for the whole team, the answer offers it once, one plain line and a button "팀에 제안" on that skill
  step. Not automatic submission, not a weekly digest.
- **Rule (signal):** the AI adds `team: suggest` under `metadata:` in the header of the personal skill it writes or edits
  (prompt `TEAM_SKILL_MARK`: a general way of working teammates would repeat; never one about the person's own
  accounts, private preferences, one customer or person, or with personal data). The server takes the line out before
  the file is written (`skills/personal-guard.ts takeTeamMark`; in an edit, from `new_string`), so it never stays in the
  file and never travels into a suggestion. An edit that adds the line runs as the whole new text without it (no blank
  header line left behind); an edit that would only add the line is refused with nothing changed (the mark goes with a
  real change, or when the skill is written). Why a header line and not a tool argument: every engine writes the skill
  with its own write or edit tool, and the header is the one part all of them carry; the save's own arguments are
  already where the server writes `origin: auto`. Why not the AI's words: the server, not prose, decides whether the
  button shows.
- **Rule (gate, `chat/team-skill-offer.ts teamOfferFor`):** the step gets `skill.teamOffer: 'open'` only when all hold:
  the save is one the AI made on its own (the person did not ask for it, so the switch "자동으로 기억하기" is on); the
  place allows a save on its own at all (no guest, side, scheduled, Slack, template or confidential chat: the save
  itself is refused there); the person is not a guest; this skill was never offered to this person before (an audit row
  `skill.team_offer` per skill path, written when the offer lands on the step; a later fix does not offer again,
  whatever they did with the first offer; a skill saved again under another folder name is another skill); they
  have no waiting or registered suggestion from this skill file; their waiting suggestions are under
  `CONTRIBUTE_LIMITS.open`; they can see at least one team or group skills folder; and no team or group skill of the
  same name already has the same steps (same name, other steps: offered, see the next rule).
- **Rule (the press):** "팀에 제안" opens the existing "Suggest as skill" dialog with the skill's file as its source, the
  same one Drive opens for a personal skill. The person reads and can edit the name, description and steps before
  anything leaves; nothing goes without their press. A name a team or group skill already has shows "Suggest as an
  edit" there, as today. The suggestion waits in 검토 대기 for the people who manage that folder; the proposer gets
  내 제안 and the decline note as before. No new review screen.
- **Rule (people who may write team skills):** owners, admins and skill managers get the same button and the same
  dialog. Their suggestion lands in the queue they review themselves (createSuggestion already counts a manager's own
  suggestion for them), so registering it is one more press there and leaves the usual record (who, version, notice to
  the others). A direct save from the chat was left out: it would bypass the look at the text that keeps private
  details of a personal skill out of the team folder.
- **Rule (after):** the dialog sent (a suggestion or an edit) or the line closed (×): the web records it on the step
  (`POST /api/chats/:id/messages/:messageId/team-offer`, `teamOffer` → `sent` / `dismissed`, the answer's asker only),
  so the line does not come back after a reload or in their other windows. Cancel in the dialog keeps the offer. The
  line shows only on the asker's own answer once it ended (while it streams, the turn's last save of its steps would
  write the offer back as open), and not on a deleted or undone skill (`Step.skill` is the asker's only).
- **Copy:** en "Your teammates could use this too." · "Suggest to team"; ko "팀원들도 쓰면 좋을 방법이에요." · "팀에 제안".
  No path, file name or "/" command. The answer itself says nothing about it (the prompt forbids it).
- **Left out:** an offer for skills the person asked for, a digest, sending without the dialog, an MCP path.
- **Version impact:** minor (new user-visible feature and one endpoint; no migration).
