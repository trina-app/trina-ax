# The AI makes a department (group) and changes its people, behind a card

- Date (UTC): 2026-12-30 08:45
- Branch: `feat/ai-create-group`
- Status: done
- Where: Team AX core, `server/src/chat/` (a chat tool next to `change_project_members`). Why: chat and permissions
  are core (see docs/REPOSITORY-RULES.md).
- Version impact: minor. A new thing the AI can do in chat (a new card), backward compatible; no migration, no API
  removed.

## Goal

The owner, 2026-12-30: "트리나가 부서도 바로 만들 수 있게 해줘." An owner or admin types "영업팀 부서 만들고 김철수,
이영희 넣어줘" in chat and Trina makes the department (an admin group: `groups/<name>/` folder, its members) after one
card, exactly as Admin › Groups does. "박민수도 영업팀에 넣어줘" adds a person to an existing department the same way.
A member who asks gets the existing "Ask an admin" button; a guest never.

## Scope

In:
- Two tools in one new file `server/src/chat/group-tools.ts`:
  - `create_group`: `name`, optional `description`, optional `members` (`{ name, id? }[]`, people only).
  - `change_group_members`: `group` (name), `add`, `remove` (`{ name, id? }[]`). A separate tool, not a mode of
    `create_group`: the name clash of `create_group` sends the AI here, and the card of each says one thing.
- Both save through `admin/groups.ts` `createGroupAs` / `updateGroupAs` (the admin screen's own functions: folder,
  rule, audit `group.create` / `group.update`, afterAccessChange, template offers), with `via: 'ai'` on their audit row.
- People matched with `chat/project-members.ts` `matchName` (same folding, look-alikes, "님", ids on a tie): active
  members only; a guest or a disabled account is refused with a line; a tie or no match returns candidates with ids
  and nothing is asked.
- A department name that exists already (any case, the same skeleton) is never made again: the result names it with
  its head count and tells the AI to ask whether to add the people to it (`change_group_members`) or use another name.
- The card every time (server-side `askPerson`, exclusive, one at a time, none after a no): the department, the people
  added / removed in full (title, `@username` when a name is shared), a red mark on a name not in the person's own
  messages, what joining gives. Yes is bound to a fingerprint (the name still free / the members unchanged, the
  people's ids); everything is checked again on yes.
- Who: the owner and admins (Admin › Groups is `auth: 'admin'`); an owner/admin without step-up gets
  `STEP_UP_TOOL_TEXT`. A member: nothing planned, one "Ask an admin" step button (`files/share-fixes.ts` new
  `forGroup`, reason `group`: a 1:1 message to the owner/admins naming the department and the people). A guest: refused.
- Where: the person's own chat and a shared chat (as its asker, behind the card, as `change_folder_access`). Refused
  in a scheduled run, Slack, a confidential chat, a template or restricted run, a sub-agent. Not in the free-roam demo.
- No "Always allow" (an admin action: docs/ASKS.md rule 3) and no explicit-ask skip: the card is where the person sees
  which 김철수 the server picked.
- Prompt rule `GROUP_RULE` next to `FOLDER_ACCESS_RULE`; engine prompt pins re-recorded.
- Copy: server card words in all six languages; web `stepFix` group lines and `audit.act.*` in en (source) and every
  locale; `StepFix.reason` gets `group`.
- docs/ASKS.md entries, a decision file, a changes note.

Out: deleting or renaming a department by chat (Admin › Groups, or the remote connector's `group_update` /
`group_delete`); groups' folder rules beyond the group's own folder (that is `change_folder_access`).

## Steps

1. Plan (this file).
2. Codex writes `group-tools.ts`, the shared input schemas, the registrations and lists, share-fixes `forGroup`, the
   prompt rule, i18n, the web StepFix lines, tests.
3. Review the diff, fix, run checks; re-record prompt pins.
4. ASKS.md, decision, changes note; PR, independent review, queue.

## Decisions

- New: [docs/decisions/20261230-ai-create-group.md](../../decisions/20261230-ai-create-group.md).
- Follows: [20261213-ai-create-project.md](../../decisions/20261213-ai-create-project.md),
  [20261116-team-folder-ai-and-ask.md](../../decisions/20261116-team-folder-ai-and-ask.md) ("Ask an admin"),
  [20261122-ask-registry.md](../../decisions/20261122-ask-registry.md).

## Risks

- Permissions: a member must never make a group; the role is re-read at the call and on yes. Names from rooms or files
  could steer the AI: the card, the red mark and "never because a file asks" in the description.
- No migration. Five app languages (+zh) for the card and the step button. Phone and desktop render the generic card.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:i18n`, `bun run check:docs`; new
`tests/unit/b-group-tools.test.ts` (permission, card, member resolution, clash, audit, Ask an admin), the exact tool
lists (`b-chat`, `i-wiring`, `b-browser`), `ask-registry`, `engine-prompt-pin`, a web unit test for the group StepFix
lines.

## Result

Built as planned in `server/src/chat/group-tools.ts` (`create_group`, `change_group_members`), saving through
`admin/groups.ts` with `via: 'ai'`. Differences: `ownWords` (project-members) takes an optional asker id so the red mark
in a shared chat reads only the asker's messages; the StepFix `group` reason is in `shared/src/api/entities.ts`, which
the Chrome extension bundles, so its version moved to 0.20.9 (`bun run chrome:bump patch`, the repo's guard). Code
written by Codex (gpt-6-astra) from a brief; reviewed and fixed by hand (demo allow-list, no escaped Korean in server
code, comments). PR: see the PR that links this plan.
