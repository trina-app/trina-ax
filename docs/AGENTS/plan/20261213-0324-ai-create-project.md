# The AI creates a project when the user asks

- Date (UTC): 2026-12-13 03:24
- Branch: `feat/ai-create-project`
- Status: done
- Where: server (`server/src/chat/`), shared tool schema. Why: the AI tools live in the core chat server (see
  docs/REPOSITORY-RULES.md).
- Version impact: minor. A new AI ability (a new tool), nothing removed or changed for existing callers.

## Goal

Owner, 2026-12-13: "everything must be doable through Trina". Today a person who asks the AI "프로젝트 만들어줘" or
"make a project for the Q1 launch with Bob and Alice" hears that it cannot; projects are made only in the app
(Projects › New project). The AI gets a `create_project` tool that makes the project the same way the app does.

## Scope

In:
- `create_project` (server/src/chat/create-project-tool.ts): name, `scope` (team, the default as in the API, or personal),
  optional instructions. It acts as the person with their own rights: the same service as `POST /api/projects`
  (moved out of the route into one function both use), so the same checks (Admin › Team settings "only admins make
  team projects", folder name rules, one project per folder), the same audit row `project.create`, the same rules on
  the new folder. No card: a new project with nobody else in it opens nothing to anyone (as a new file in the person's
  own folder).
- A project of the same name the person already sees in the same place (team or personal) is not made again: the
  result names it, so the AI offers to use it or asks for another name (a retry never makes two).
- People: never passed to create_project. After it, the AI adds them with `change_project_members` on the new
  project, which already resolves names (candidates and ids, ask the user on a tie), shows its card or skips it when the
  person's own message asked for exactly this change, and audits. No second name matcher and no second members card.
- Where: the person's own chat and a shared chat (as the asker). Refused in a template or restricted run, a
  confidential chat, for a guest and for a sub-agent.
- Registries: shared tool schema, step label, sub-agent list, shared-chat list, own-words lists, prompt rule,
  feature scope (projects.list now "acts"), docs/site runtime table.

Out: a project's chat room is still made when someone first opens it (as after the app's dialog). Renaming,
deleting or changing instructions of a project through the AI.

## Steps

1. Move the body of the `createProject` route into `createProjectAs()` (server/src/chat/project-create.ts); the route
   calls it.
2. `create_project` tool + registrations; prompt rule; pins.
3. Unit tests: happy path (team and personal), admins-only team setting refusal, same name, then members added with
   change_project_members on the new project; the route still works (existing project tests).
4. Docs: decision file, changes note, runtime table.

## Decisions

docs/decisions/20261213-ai-create-project.md: no card for making a project; people only through
change_project_members.

## Risks

No migration. Permissions: same function as the route, so no new path around a check. Prompt injection: the worst a
page can do is make an empty project only the person sees (adding people still goes through change_project_members'
card or the person's own words). Five languages: the step label.

## Tests

`bun run typecheck`, `bun test` for the new tool test, the project route tests, the prompt pin, `check:prepush`.

## Result

Built as planned: `createProjectAs` (server/src/chat/project-create.ts) is the one path for `POST /api/projects` and the
tool `create_project` (server/src/chat/create-project-tool.ts). Different from the plan: no shared step label (the
Chrome extension bundles shared/src/step-labels.ts, so a new entry would force an extension release); the tool's own
label gives the step its words. The site's "Make a project" step and docs/PERMISSIONS.md say the AI can do it.
Tests: tests/unit/b-create-project-tool.test.ts.
