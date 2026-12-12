# Phone lists keep their place when you come back from a chat

- Date (UTC): 2026-12-12 02:54
- Branch: `fix/mobile-list-scroll-restore`
- Status: done
- Where: web/ (lib + the phone list screens). Why: the phone layout is the web app's (docs/REPOSITORY-RULES.md)
- Version impact: patch, a bug fix in existing screens with no new feature or setting

## Goal

On a phone (the app's WebView and a phone browser), scroll down a list, open a chat, come back: the list starts at the
top again. It should come back where it was, with the row you opened still in sight, as Slack and KakaoTalk do. Lists:
the 트리나 history (☰ drawer), 대화 (rooms and DMs), 프로젝트 and a project's chats, 알림 and a Drive folder.

## Root cause (confirmed: the new e2e fails with the hook off, scrollTop 0 after Back)

A phone shows one screen at a time: each list is a route page (or the ☰ drawer) whose own element scrolls. Opening a
chat replaces the route, so the list's page unmounts and its scrolling element goes with it; Back mounts a new one at
scrollTop 0. Nothing kept the place (the window never scrolls in the app shell, so the browser's own scroll
restoration does not apply).

## Scope

In: one hook (`useKeptScroll(key)`, `web/src/lib/keptScroll.ts`) on each list's scrolling element. Phone only. It keeps,
in memory for the session, each list's scrollTop and the row last tapped (its link and how far from the top it was).
When the list mounts again it puts the tapped row back at that spot, else the scrollTop, and keeps doing so while the
list fills in (data that arrives late, new rows on top) until the person scrolls or the list settles.
Drive keys the place by folder, so each folder keeps its own.
Out: the computer layout (its lists stay mounted beside the page); the chat and room message lists (they have their own
stick-to-bottom rules).

## Steps

1. `lib/keptScroll.ts`: the pure place math + the hook; unit tests.
2. Use it on: TrinaDrawer's history scroller, Rooms (phone), Projects (phone list), a project's page (phone), Activity,
   Files' list (keyed by folder).
3. Web e2e at 390 px: history list and 대화 list: scroll, open, Back, place and row in view.

## Decisions

none (a bug fix; follows docs/DECISIONS.md "Phone navigation: four tabs").

## Risks

Desktop: the hook does nothing at 768 px and above. A list restored over data that changed a lot: the tapped row is
only used when it is still there; else the scrollTop, clamped by the browser.

## Tests

`bun run typecheck`, the new unit test, the new e2e, `bun run check:prepush`.

## Result

Built as planned: \`web/src/lib/keptScroll.ts\` and one ref on each list's scroller (TrinaDrawer, Rooms, Projects'
phone list, a project's page, Activity per tab and search, Files per folder; not while a file is picked out with
\`?select=\` or the folder is searched). The tapped row is found again by its \`data-row-key\` (알림's notices, Drive's rows) or its link, and gets the focus
(\`preventScroll\`). After review: the places are dropped when nobody is signed in or another person is (App.tsx
\`placesBelongTo\`; a sign-out loads no page), at most 200 lists are kept (oldest first), the hook follows the 768 px line
as the window turns, and a slow first load is waited for (the still moment counts only once the place can be shown).
Unit test
\`web/test/unit/kept-scroll.test.ts\`; e2e \`web/test/e2e/phone-list-place.spec.ts\` (Chromium and WebKit, 390 px).
