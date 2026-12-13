# The AI makes a project when the person asks, with no card; people go in through change_project_members

- Date: 2026-12-13
- Status: accepted
- Supersedes: none
- Branch: feat/ai-create-project (the owner: "everything must be doable through Trina")

- **Ask:** "프로젝트 만들어줘", "make a project for the Q1 launch with Bob and Alice". Until now the AI said it could not:
  projects were made only on the Projects screen.
- **Rule:** a new AI tool `create_project` (server/src/chat/create-project-tool.ts) makes the project as the person,
  through the same function as the app's New project (server/src/chat/project-create.ts `createProjectAs`, which
  `POST /api/projects` now calls too): the team setting "only admins make team projects", the folder's name and
  rules, one project per folder and the audit row `project.create` (with `via: 'ai'`) are the app's own.
  - Team (the default, as in the API) or personal. A team project starts with only the person in it.
  - No card: a project with only its maker in it opens nothing to anyone, like a new file in the person's own folder
    ("Always allow means done"; the owner prefers fewer cards).
  - People are never passed to `create_project`. The AI adds them right after with `change_project_members` on the new
    project, which already matches names (candidates with ids, the AI asks on a tie), shows its card or skips it when
    the person's own message asked for exactly that change, and audits. One name matcher and one members card, not two.
  - A project of the same name the person already sees in the same place is not made again: the result names it and
    the AI asks whether to use it or which other name to give. A retry in one answer never makes two.
  - Instructions count as the person's own words (runtime.ts `projectTaints`) only when the person typed them word for
    word in their own chat. Otherwise, and always in a shared chat or one others wrote in, they are saved with no
    author: outside content in every turn until the person saves them in the app. A page or a message that steered the
    AI never becomes the person's trusted instructions (independent review of PR #1453).
  - In a shared chat that read team chat rooms it waits behind the room card like any other change (fails closed).
  - Where: the person's own chat and a shared chat (as its asker). In the free-roam demo it is on (server/src/demo/guard.ts FREE_ROAM_TOOLS): a
    folder of the shared fake team with only the visitor in it, like make_file's files; nothing fetched, nobody outside reached. Refused up front in a scheduled run, a question from
    Slack, a confidential chat, a run limited to one task, for a guest and for a sub-agent.
- **Why:** the owner wants everything doable through Trina; reusing the route's function means no second set of
  permission checks to drift.
- **Left out:** renaming, deleting and changing a project's instructions through the AI; making the project's chat room
  (it is made when someone first opens it, as after the app's dialog).
- **Tests:** tests/unit/b-create-project-tool.test.ts.
- **Version impact:** minor (a new AI ability).
