# The AI makes a department and changes its people, behind a card every time, owner and admins only

- Date: 2026-12-30
- Status: accepted
- Supersedes: none
- Branch: feat/ai-create-group (the owner, 2026-12-30: "트리나가 부서도 바로 만들 수 있게 해줘.")

- **Ask:** "영업팀 부서 만들고 김철수, 이영희 넣어줘". Until now departments (admin groups) were made only on
  Admin › Groups, or by an admin's own Claude through the remote connector's `group_create`.
- **Rule:** two AI tools in `server/src/chat/group-tools.ts`:
  - `create_group` (name, optional description, optional people) and `change_group_members` (a department by name, people
    to add and to take out). Two tools, not one with modes: the name clash of `create_group` sends the AI to
    `change_group_members`, and each card says one thing.
  - Both save through `admin/groups.ts` `createGroupAs` / `updateGroupAs`, the functions Admin › Groups and the remote
    connector call: the group's folder `groups/<name>/` and its rule, the guest and disabled-account checks,
    afterAccessChange, template offers and the audit rows `group.create` / `group.update` (now with `via: 'ai'`). No
    second copy of any of it. One more audit row per call, `groups.ai`, says how the call ended.
  - Who: the owner and admins, as Admin › Groups (`auth: 'admin'`); an owner or admin whose sign-in has not stepped up
    hears the step-up answer. A member gets nothing planned and one "Ask an admin" button under the step (the existing
    one of [20261116-team-folder-ai-and-ask.md](20261116-team-folder-ai-and-ask.md), `files/share-fixes.ts` `forGroup`,
    reason `group`): the person's own 1:1 message to the owner and admins, written by the server. A guest is refused.
  - People are matched with `change_project_members`' matcher (folding, look-alikes, "님", candidates with ids on a tie;
    a name another account shares shows its `@username` on the card). Only active team members; a guest named is
    refused with a line. Anything unclear: nothing is asked, the AI gets the candidates.
  - A department whose name matches an existing one (any case, spaces or look-alike letters) is never made again: the
    result names it and its head count, and the AI asks whether to add the people to it or use another name.
  - The card every time: the department, the people added or taken out in full, a red mark on a name the person's own
    messages do not hold, what joining gives. The yes is bound to what the card showed (the name still free, the
    department's members unchanged, the same people), checked again with the role before the save.
  - No "Always allow" and no "you already asked" skip ([20261210-asks-person-already-asked.md](20261210-asks-person-already-asked.md)
    covers folder access and project members only): making or changing a department is an admin action (docs/ASKS.md
    rule 3), it changes who opens every folder given to the department, and the card is where the person sees which
    김철수 the server picked.
  - Where: the person's own chat and a shared chat (as its asker), behind the card. Refused in a scheduled run, a
    question from Slack, a confidential chat, a run limited to one task, for a sub-agent, and off in the free-roam demo
    (it would change the shared demo team for every visitor). Every engine gets both tools (not deferred in the API
    engine: the prompt routes everyday words to them).
- **Why:** the owner wants everything doable through Trina. Reusing the admin screen's functions keeps one set of
  checks; the card keeps a department, which opens folders and connections to people, from being made by a page or a
  room message that steered the AI.
- **Left out:** renaming and deleting a department through the AI (Admin › Groups, or the remote connector), and giving
  a department access to other folders (that is `change_folder_access`).
- **Tests:** tests/unit/b-group-tools.test.ts, web/test/unit/group-step-fix.test.tsx.
- **Version impact:** minor (a new AI ability and card).
