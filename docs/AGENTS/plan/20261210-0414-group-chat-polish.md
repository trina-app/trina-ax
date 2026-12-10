# Group chat polish after the QA walk of build 1b3997981a

- Date (UTC): 2026-12-10 04:14
- Branch: `fix/group-chat-polish`
- Status: done
- Where: web (chat page, group chat parts, title menu). Why: the group chat (3b) as people saw it on qa.trina.app
- Version impact: patch: fixes and trims of a feature that shipped in this cycle; no new API

## Goal

What QA found in a shared chat: a tapped quote lands with no visible mark; a phone's switch is an icon only; the notice
menu repeats a level and nothing changes on screen after a choice; the title menu has seven items; a phone's header
shows two people icons.

## Scope

In:
1. A tapped quote's original is lit for about 1.5 s: a soft background (`data-flash`). A linked answer keeps no look
   (`data-focused`, owner 2026-11-21).
2. The box's switch at phone width: a short word ("트리나" / "사람들") beside its mark.
3. The notice menu: the three levels, the default marked on its level; the tick says the choice (no toast), and the chat's
   title shows a bell-off mark while my own level is off (review: no toast, no @ mark).
4. The title menu: no "Open in the app" in a shared chat; "Copy link" not where Share (its dialog has Copy link) is
   there; "Hide from my list" only where "Leave" is not offered (one of the two).
5. A phone's header: the people mark beside the title goes where the Share icon is there (one people icon).

Out: the people-mention notice link (another PR); the rail and More menu (another PR).

## Steps

1. CSS for `[data-flash]`; the quote jump sets it.
2. AddressSwitch short words (6 languages).
3. ChatNotifyMenu: default level (own: from my notification preferences and the chat's kind); the title's bell-off mark.
4. ChatTitleMenu trims (the server keeps every route: only where the items show changes).
5. Chat header at phone width.
6. Unit tests, e2e, screenshots at 1440 and 390.

## Decisions

docs/decisions/20261210-group-chat-polish.md (what left the title menu and where it is now).

## Risks

None on the server or in migrations. Tests that list the title menu's items change with it.

## Tests

`bun run typecheck`, `bun run check:prepush`, web unit tests, engine-prompt-pin (the app map, if it changes), the
group-chat, shared-project-chats and chat title e2e specs.

## Result

- All five items done; what left the title menu is in docs/decisions/20261210-group-chat-polish.md and
  changes/group-chat-polish.md.
- The light is on a tapped quote's original only (`data-flash`). An answer a link opens keeps no look (`data-focused`,
  owner 2026-11-21), which chat-threads.spec checks.
- Found on the way: at 390 the switch's short word ran under the engine picker. In a phone's group chat the picker now
  shows only the maker's mark.
- Tests: typecheck, web unit (5287 pass), check:prepush, e2e group-chat, share-chat-people, shared-chat-header-sharer,
  chat-threads, shared-menus, chat-copy-link, phone-ai-chat-header, chat-fork, share-existing-chat,
  shared-project-chats, composer-align, chat-look, engine-choice. One test, "the sharer's account turned off" at 390,
  fails on dev too (two `who-sees` lines), so it is not from this change.
