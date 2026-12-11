# Rooms, Projects, the file panel and Drive drop controls that do nothing or repeat another

- Date: 2026-12-12
- Status: accepted
- Supersedes: in part, the Projects page's cards and their "…" (pages/Projects.tsx since
  [20261116-project-rename-in-place.md](20261116-project-rename-in-place.md): a computer's page is now one line; the
  menu stays on each row of the list beside it)
- Branch: feat/ux-cuts-places (the owner delegated these picks to the developer and an independent UX reviewer, 12-11;
  screenshots d- at 1440, m- at 390)

- **Ask:** the 12-11 UX review found controls that did nothing on a tap or said the same thing twice.
- **Rule: a project's room has no folder mark at the left of its header.** It looked like a button and did nothing;
  **프로젝트 열기** at the right goes to the project (an icon alone on a phone). Other rooms keep their mark.
- **Rule: a computer's Projects page is one line, like 대화's.** "목록에서 프로젝트를 고르거나 새 프로젝트를 만드세요."
  (`projects.pick`; a guest, who makes no projects: `projects.pickOnly`), in all six languages. No title row, no card grid:
  the 프로젝트 list beside it has every project, its **새 프로젝트**, its sections (**다른 팀 프로젝트** too) and each row's
  "···" (the same items: `useProjectMenuItems`). A row of a project I only manage says **멤버만** in place of when and how
  many chats (`projectRowMeta`). With no projects the page keeps its empty state. A phone's 프로젝트 tab is unchanged.
  The cards' words `projects.desc`, `projects.noInstructions` and `projects.cardMembersOnly` are gone.
- **Rule: the file panel's header is ✦ 트리나에게 묻기 · ✎ · ⋯ · ⤢ · ✕ at every width.** 채팅에 추가, 드라이브에서 열기,
  공유, 내려받기 and PDF로 저장 are items of the ⋯ (in that order), on a computer as on a phone; no separate paperclip,
  PDF, folder or download buttons. A phone still edits prose from the ⋯ (고치기 first) and has no ⤢.
- **Rule: a phone's 팀 폴더 in Drive does not fold.** No ▸, always open; its label stays the row "팀 폴더 ›" to the team
  folder's top. A computer keeps its ▸ (`ListSection` `foldable`).
- **Left out:** the room list's own marks, the file panel's body, a phone's project list.
- **Tests:** web/test/e2e/ux-cuts-places.spec.ts (1440 and 390); unit tests that opened the cards' menu open the list
  rows' menu (project-list-menu, project-leave, optimistic-projects-files, desktop-list-cache); final-qa-b-1204 (a
  section that does not fold, 멤버만, the new words in six languages).
- **Version impact:** patch (UI only).
