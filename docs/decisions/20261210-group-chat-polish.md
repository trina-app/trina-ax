# A group chat's title menu kept short; its notice level, quotes and phone switch made visible

- Date: 2026-12-10
- Status: accepted
- Supersedes: none (a trim of [20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md); "Open in the
  app" in a chat's menu was QA TC-2266)
- Branch: fix/group-chat-polish (QA walk on qa.trina.app, build 1b3997981a)

- **Ask:** in a shared chat a tapped quote landed with nothing lit; a phone's box switch was an icon only; the notice
  menu said "모든 메시지" twice and nothing on screen changed after a choice; the title menu had seven items; a phone's
  header showed two people icons.
- **Rule:**
  - A tapped quote's original is lit with a soft background for about 1.5 s (`[data-flash]` in web/src/index.css), as
    the group chat decision says ("jumps and highlights"). An answer a link, a notice or a thread opens keeps no look,
    only the place (`data-focused`, the owner's rule of 2026-11-21, kept).
  - The box's switch at phone width shows a short word beside its mark: the AI's name, or "사람들" / "People". To make
    room, the engine picker in a phone's group chat shows only the maker's mark (its accessible name keeps the model).
  - The notice menu lists the three levels, the one in force ticked and the default's level marked "기본값". Picking the
    default's level goes back to the default (it follows Settings again). The menu's tick says the new level (no toast,
    reviewer cut), and the title shows a bell crossed out while my own level is 끄기 (멘션만 has no mark).
  - The chat's title menu, what left it and where it is now (the server and its routes are unchanged):
    - "Open in the app": not in a shared chat's menu (still in my own chats' menu, a project's and a room's).
    - "Copy link": not in the menu of a chat I shared with people, where the header's Share opens a dialog with "Copy
      link". Everyone else keeps it in the menu.
    - "Hide from my list" and "Leave": Hide stays in the menu (everyone a chat reached may hide it); Leave, for someone
      it was shared with by name, is in the who-sees dialog that the line under the box opens (its footer had it already).
  - A phone's header: the people mark beside the title is left out where the Share icon is at the right.
- **Why:** each of these was seen on the QA server as a dead end or noise; the menu trims keep every action reachable
  from one place.
- **Left out:** the chat list row's "⋯" keeps its items; the people-mention notice link (its own PR).
- **Tests:** web/test/unit/group-chat.test.tsx, shared-menus-guard.test.tsx; e2e group-chat.spec.ts.
- **Version impact:** patch.
