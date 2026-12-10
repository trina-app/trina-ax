# Trina keeps "how to do this task for this person" as a personal skill on its own; memory keeps standing facts

- Date: 2026-11-25
- Status: accepted (the own-words check, and the caps on a save the person asked for, are superseded by [20261207-memory-no-provenance-gate](20261207-memory-no-provenance-gate.md))
- Supersedes: "Skills are saved only when the user asks" for personal skills (chat/prompt.ts skillsSection before this
  change). [20261122-auto-memory.md](20261122-auto-memory.md) stays as it is for memory.
- Branch: feat/auto-personal-skills (the owner, 2026-11-25)
- Plan: [docs/AGENTS/plan/20261125-1136-auto-personal-skills.md](../AGENTS/plan/20261125-1136-auto-personal-skills.md)

- **Ask:** the owner: keep the words "memory" and "skill", but people should not need to know the difference; Trina
  decides on its own, saves, fixes and removes what it learned, with no offers and no asking. Keep it simple.
- **Rule (routing, prompt):** one-line facts and preferences go to memory, as before. How the person wants a kind of
  task done is a personal skill, saved in the same answer without asking. When the person corrects a task a personal
  skill covered, that skill is fixed in place; one that turned out wrong or that the person no longer needs is deleted.
  One thing goes to one store. The wording follows Hermes Agent's review prompts (NousResearch/hermes-agent,
  `agent/background_review.py` `_MEMORY_ROUTING_BLOCK`, `_LESSON_LAYER_BLOCK`).
- **Rule (origin):** a skill Trina saves on its own carries `metadata: origin: auto` in its header (the server writes
  it). Trina changes or deletes on its own only those. Any AI change or delete of another personal skill (the person
  wrote it or asked for it) goes through a server card, as team skill saves do: the card shows the change (or what is
  deleted), and the file layer holds the approval for exactly those bytes. Never team, group, project or pack skills
  this way. A skill the person asked for has no origin line. Accepted gap: a person who edits the file by hand and keeps the line
  leaves it "auto" (undo and the trash cover mistakes).
- **Rule (server guard):** an AI-side write into `users/<id>/skills/**` is only `<name>/SKILL.md`, UTF-8 text with a
  header that loads, no `#!` first line and no secret. Code blocks are allowed (text). Every other file, and every
  other tool that saves files, is refused there: a personal skill's scripts run in box_shell, so an AI-written script
  never lands there. The turn's gate applies the auto-memory rules: the switch "자동으로 기억하기", no saving on its own
  in side, scheduled, Slack, template or confidential chats or for guests (there only when the person's own message
  asks for a skill), the asker's own words only, 2 per answer and 6 different skills a day (refining one skill again the same day counts once: real-AI QA of #606 hit the limit refining one skill; the cap is about how many skills change, not how many saves). (Superseded by [20261207-memory-no-provenance-gate](20261207-memory-no-provenance-gate.md): the own-words check is gone, and the caps hold only
  for saves the AI makes on its own; "turn this SOP into a skill" is saved, and an ask is never capped.)
  The person's explicit ask only gets past the switch when it is off.
- **Rule (delete):** delete_files moves a personal SKILL.md (its folder holds nothing else) to the trash: one with
  `origin: auto` with no card, any other after the person's yes on a card that names it. Every other skill path stays
  refused by delete_files.
- **Why a card and not words (review of #594):** telling from the person's words whether they asked to change one of
  their own skills leaked in every form tried (a common-word name such as "report", "save this as a new skill. I liked
  the weekly sales report"). The card is the same mechanism team skill saves use, and "Always allow skill saves"
  covers it (Rule A).
- **Rule (step):** "스킬 저장함 / 고침 / 지움: <name>" with 보기 and 되돌리기, like a memory, through the file routes
  people already have (remove, restore a version, restore from the trash). The name is the skill's title, else its
  first heading, else its folder name; a file step on one's own SKILL.md reads "내 스킬 '<name>'", never its path (QA of
  #606). After a save the reply says at most one plain line and never the "/" command, file or path.
- **DS3 does not apply:** [DS3](../DECISIONS.md) forbids auto-adding pack skills of unknown origin and a "new skills,
  add them?" prompt. These skills come from the person's own words in their own chat, only they see them, and nothing
  is asked.
- **Left out:** a background review pass, a curator (stale and archived skills), a repeated-task offer, a "used this
  skill" line.
- **Version impact:** minor.
