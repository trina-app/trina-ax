# Trina offers a team-worthy personal skill to the team, once, with a button

- Date (UTC): 2026-12-29 09:44
- Branch: `feat/team-skill-offer`
- Status: done
- Where: Trina-ax (server/src/chat, server/src/skills, web/src/components/chat, shared/src/api). Why: personal skills and
  the team suggestion queue are core (see docs/REPOSITORY-RULES.md)
- Version impact: minor (a new user-visible feature and one new endpoint; no migration)

## Goal

The owner, 2026-12-29: when Trina works out something hard it keeps it as a personal skill, but then only that person
has it. When Trina judges such a skill useful for the whole team, the answer should offer it once: one plain line and a
button "팀에 제안" on the skill-save step. Pressing it opens the existing "Suggest as skill" dialog with the skill's text,
so the person sees what goes before anything reaches the people who review team skills. Not automatic, no digest.

## Scope

In:
- Signal: the AI adds `team: suggest` under `metadata:` in the header of a personal skill it saves or fixes on its own.
  The server takes that line out of the saved text and decides whether the step gets `skill.teamOffer: 'open'`.
- Server gate: only a save the AI made on its own (not one the person asked for, which needs the switch anyway), in the
  places auto-save already allows (no guests, side/scheduled/Slack/template/confidential chats); at most once per skill
  per person (an audit row `skill.team_offer`), not when the person already has a waiting suggestion from that skill,
  not when their waiting suggestions are at the limit, not when they can see no team or group skills folder, not when
  a team or group skill of the same name already has the same steps.
- Web: under the step, one line with "팀에 제안" and a close button. "팀에 제안" opens SuggestSkillDialog (source: the
  skill file), which already routes a taken name to "Suggest as an edit". Sent or closed: recorded on the step
  (`POST /api/chats/:id/messages/:messageId/team-offer`), the line goes, also after a reload.
- Prompt: one sentence in the auto-skill rule on when to add the marker.
- Five app languages (en source, ko, ja, zh, es, id).

Out: offering skills the person asked for, a digest, auto submission, a new review screen.

## Steps

1. `takeTeamMark` in skills/personal-guard.ts; beforeSkillWrite strips it (write content, edit new_string), the plan
   remembers it; afterSkillWrite runs the gate and sets `teamOffer`.
2. Step.skill.teamOffer in shared entities; the new endpoint and its handler (chat/step-team-offer.ts); security case.
3. Prompt sentence in autoSkillRule.
4. Web: StepRow line + dialog; i18n keys in all locales.
5. Tests: server gate (once per skill, guests, gated chats, same name, asked save), endpoint (asker only), web step.
6. Decision file, changes note, docs (http-api reference regenerated if needed).

## Decisions

- New: [docs/decisions/20261229-team-skill-offer.md](../decisions/20261229-team-skill-offer.md).
- Builds on 20261125-auto-personal-skills.md and 20261130-team-skill-edit-suggestions.md (unchanged).

## Risks

No migration. A personal skill's private details reach reviewers only after the person's press and their look at the
dialog. Phone width: the line wraps. Desktop shares the web UI.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit/auto-personal-skills.test.ts and the new
tests/unit/team-skill-offer.test.ts, the web unit test for the step.

## Result

Built as planned. Differences: the Chrome extension version moved 0.20.7 → 0.20.8 (`chrome:bump patch`: the Step
schema in shared/src/api/entities.ts is one of its inputs); the engine prompt pins were re-recorded for the one new
sentence; the offer is audited as `skill.team_offer` (with words on the audit screen). PR: see the branch's PR into dev.
