# Only the owner, admins and the team's skill managers change team and group skills; everyone else proposes

- Date: 2026-12-01
- Status: accepted
- Supersedes: none
- Branch: fix/skill-edit-approvers (the owner's spec for #854, demo rehearsal 2026-12-01)

- **Ask:** in a group's skills folder every member may write the folder, so a member's "수정 제안" saved at once as v2.
  The owner's spec: members propose, only the owner, admins and 팀 스킬 담당 approve.
- **Rule:** approvers of a skill (server/src/skills/versions.ts `approvesSkill`): the owner and admins; for a skill under
  skills/ the people who manage that skills folder (Admin › 팀 스킬 관리); for a group's skill the team's skill managers
  (write on skills/). Only an approver who may also write the skill (`mayChangeSkill`) gets Edit, saves from the editor,
  restores, edits a version's line, reviews and applies an edit suggestion, and is told of one. Anyone else (never a
  guest) gets Suggest edit: a pending proposal, whatever their folder write.
- **The AI:** a write or edit of an existing team or group skill's file in a non-approver's chat saves nothing; the change
  goes as their suggested edit ("Suggested in a chat with Trina"), the same change only once, and the AI tells them it
  waits for approval (chat/turn.ts askSkillWrite → skills/suggestions.ts proposeFromChat).
- **Other AI changes:** a new file inside such a skill, a picture or a made file (make_file, edit_hwp) is refused for a
  non-approver (a suggested edit carries text files only); the AI points them to Suggest edit.
- **Moving and renaming (closed 2026-12-01, fix/skill-move-approvers):** moving a team or group skill to another level
  (Skills › 옮기기, the AI's move_skill) and renaming it or taking files out of it (the AI's skill_files) follow the same
  `mayChangeSkill`: a non-approver's every target says "only the owner, admins and the team's skill managers move or
  rename a team or group skill; send a suggested edit instead", and the AI tells them so. The Skills page hides Move for
  them (the list's `mayChange`). A copy leaves the skill as it is and stays open (to one's own skills, say); a group's or
  project's whole folder renamed stays the admins' (folder rules).
- **Unchanged:** a plain save on the Files screen by someone who may write the folder (it is still recorded as a
  version); project skills (their writers change them); new skills in a group's folder.
- **Display:** the diff's +/− sits in its own column, so a Markdown list line keeps its own "- ".
- **Version impact:** patch.
