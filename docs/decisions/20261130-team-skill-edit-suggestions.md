# Members suggest edits to team skills; every saved change to a skill is a numbered version

- Date: 2026-11-30
- Status: accepted
- Supersedes: none
- Branch: feat/team-skill-edit-suggestions (the owner, 2026-11-30 "ㄱㄱ")

- **Ask:** "Suggest as skill" worked only for new skills (a same-name skill blocked it), and a skill's changes had no
  numbers. The owner asked for (a) numbered versions with history, an approver restores an earlier one (a new version);
  (b) members propose a change to an existing team skill with a before → after diff; (c) only the owner, admins and the
  people who manage team skills approve, a decline carries a note, the proposer sees the result in 내 제안; (d) personal
  skills stay freely editable by their owner.
- **Rule, edits:** on a shared skill's row ("…" menu) **Suggest edit** for anyone who may read it (never a guest; the
  owner and admins see **Edit**). The dialog shows the skill's text files (the header with its name and description
  stays out of sight and unchanged; pictures stay as they are) and asks one line why. The suggestion waits on the server
  (`skill_suggestions` with `source_detail = 'edit'`, its files in `skill_suggestion_files`) for the people who manage the
  skill's folder (`managesSkillFolder`: write on that team or group skills folder), in the existing 검토 대기 list with a
  diff against the text **now**. Changed since it was written: the review says so (v3 → v4) and still shows what applying
  it does. **Apply** writes the files as the reviewer (their save: folder rules, file history, the change notice) and
  records one version with the reason and the suggester's credit; **Decline** sends the note back (live notice + Inbox
  line "an edit"). The suggester opens their waiting edit in 내 제안 read-only. Project skills take no suggestions (their
  writers change them). Someone who may change the skill saves at once from the same dialog.
- **Rule, same name:** "Suggest as skill" with a name a team or group skill has offers **Suggest as an edit** (its text
  replaces the skill's instructions, the header stays); the reviewer of a waiting new-skill suggestion of that name can
  **Review as an edit** (`POST /api/skills/suggestions/:id/as-edit`, also for a member's skill folder: its text files go
  with it). The plain new-skill path is unchanged.
- **Rule, versions:** every saved change in a shared skill root (skills/, a group's, a project's) is the skill's next
  version (`skill_versions`, files by sha256 in `skill_version_blobs`), hooked on `fileEvent` like the change log, so the
  Files screen, the AI, uploads, an applied suggestion and a restore all count. One AI turn's files, or one person's saves
  within 30 s, are one version. A skill changed for the first time keeps its text before as v1 ("Earlier version"); a
  skill never changed lists its text now as v1. A move keeps the versions. Personal skills are not versioned (their
  owner edits them freely, as before).
- **Rule, the line:** a suggestion's reason, "Restored vN", a person's own line, or else the changed files, which the
  actor's own AI then rewrites from the diff in one no-tools turn (the file picks' marking with material kind
  `skill-note`, small model, low effort, deleted once read); a person's line always wins and people who may change the
  skill edit any line. No AI for that person: the files stay.
- **Rule, restore:** people who may change the skill; the files written back as them, files added since go to the trash,
  one new version; audited (`skills.version_restore`).
- **MCP:** `skills_list` entries carry `version` (the newest number). Suggesting an edit through MCP is left out (a new
  write tool and its exact-list guards).
- **Why:** members improve skills the team already relies on instead of making near-copies; a numbered history with a
  plain line answers "what changed and who" without opening Files.
- **Left out:** adding or deleting files in an edit, branches or staged rollouts, a separate changelog file.
- **Version impact:** minor (new feature, migration 472, new endpoints).
