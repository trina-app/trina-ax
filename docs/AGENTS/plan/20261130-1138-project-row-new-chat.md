# A project row's hover action starts a new chat in the project; the chat room moves into its ⋯ menu

- Date (UTC): 2026-11-30 11:38
- Branch: `feat/project-row-new-chat-button`
- Status: done
- Where: web/ (the Projects list beside the rail and the phone's Projects tab). Why: the owner expected the row's
  quick action to start a new chat in the project, as ChatGPT and Claude projects do (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a visible change to what a project row's quick action does

## Goal

The owner, looking at the Projects list: hovering a project row shows a chat-bubble icon that opens the project's chat
room, and "⋯". They expected "New chat" there. In ChatGPT and Claude Projects the project's quick action starts a new
chat inside it; chats are the unit. Our project chats are shared with the project's members by default, so a new
chat is the normal way in.

## Scope

In:
- The hover icon on a project row becomes **New chat / 새 대화** (pencil icon, tooltip): it opens the project's page
  with its new-chat box focused (the same way as + on a project's header in Trina history).
- **Open chat room / 대화방 열기** moves into the row's ⋯ menu (also right-click and long press), with the unread
  count as its hint. The project page's **Chat room** button and the AI chat header's stay. Rooms and their data stay.
- Phone (no hover): **New chat** is in the row's ⋯ sheet as well.
- Docs (6 languages) that describe the row's chat icon; unit and e2e tests.

Out: removing project rooms; any change to the room itself.

## Steps

1. Menu kinds `newChat` and `openRoom` in components/menus/entityMenu.tsx; useProjectMenuItems takes them as options.
2. ProjectsPanel: ProjectRowNewChat replaces ProjectRowRoom at the row's end; the menu gets the two items.
3. i18n (en, ko, ja, es, id, zh), docs/site, a decision file, a changes/ note.
4. Unit test of the row menu; e2e: hover → New chat → the project's page with the box focused; phone menu.
5. ui-polish screenshots at 1440/390, light/dark, ko/en.

## Decisions

docs/decisions/20261130-project-row-new-chat.md (the Projects row's way into the room, from
docs/decisions/20261120-project-is-room.md, is now its ⋯ menu).

## Risks

None to data or permissions: navigation only. A guest with no AI and a project I manage without being in it get no
New chat (as Trina history's + has it).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, web unit tests for the panel and menus, the web e2e
for the projects panel.

## Result

Built as planned. The pencil (lucide SquarePen, test id `projects-panel-row-new-chat`) replaces the row's chat-room
icon; ProjectRowRoom is gone from rooms/ProjectRoomButton.tsx. Menu kinds `newChat` and `openRoom` in entityMenu.tsx;
useProjectMenuItems takes `onNewChat` and `room`. Korean says 새 대화, the word the row's own "대화 N개" uses. The row
lost the room's unread dot (one quick action per row); the ⋯ item shows the count, and the room stays in the Chats list.
Tests: projects-panel.spec.ts (hover → New chat → that project's page with the box focused, again from its own page;
⋯ → the room; a phone's sheet), project-rename.spec.ts menus updated. Usage of project rooms on potenlab.trina.app is
in the PR description.
