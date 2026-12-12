# A catalog picker is one compact grid of tiles, with chips for its categories

- Date: 2026-12-12
- Status: accepted
- Supersedes: the room's 앱 추가 picker as a list of rows with group headings, "필요: …" lines, a "다른 서비스 더 보기"
  fold and a "다른 방법" section (plan [20261114-0900-room-apps.md](../AGENTS/plan/20261114-0900-room-apps.md) screen 1,
  and the presets' groups)
- Branch: feat/catalog-picker-grid (the owner, 12-12, about 앱 추가: "야 전체적으로 이런 세로로 김 ui 가 좋아보이진
  않는데.."; the same day about the long "이 채팅의 파일" list, [#1425](20261212-ux-cuts-chat.md))

- **Ask:** 앱 추가 was a column of 17 rows of two or three lines (name, what it posts, "필요: …"), four headings, a
  "더 보기" link, a "다른 방법" section and an email footnote: taller than a laptop screen. Fix it everywhere, not in one
  dialog.
- **Rule: a "pick one of many" screen of services, connectors, plugins or templates is the shared CatalogPicker**
  (`web/src/components/catalog/CatalogPicker.tsx`). Nothing else draws a catalog.
  - A tile: the item's mark, its name and **at most one short line**, cut to one line (the whole name and line on hover).
  - **2 columns on a phone, 3 in a dialog, 4 where there is room** (by the picker's own width, so a dialog and a page
    agree).
  - **A search field on top past 8 items.** It looks in every category, a fold too.
  - **Categories are one row of chips** (전체 first, a chip only for a category with items), never stacked headings.
  - **A fold ("더 보기") is a chip at the end** (`inAll: false`): its items are behind it and in the search, not under 전체.
  - **A catch-all ("다른 앱", 이메일) is a tile that closes every view** (`pinned`), not a section of its own.
  - **What an item needs, long descriptions, who sees what it posts and footnotes are the next step's** (its guide, its
    connect page), never on every tile.
  - **In a dialog the picker has one height** whatever is shown (`fixed`): a chip or a search never makes the dialog jump,
    only the grid scrolls. A guide's Back returns to the same chip and scroll (QA TC-2386).
- **Rule: plain lists keep one-line rows.** Files, people, rooms and chats are lists to read, not catalogs: the shared
  `ListRow` (`components/list/List.tsx`, one line, as in #1425).
- **Guard:** `web/test/unit/catalog-picker.test.tsx` lists the catalog pickers (`CATALOG_PICKERS`); each must render
  `<CatalogPicker` and none of the old row markup (`ListRow`, `ConnectionRow`, group headings, "show more", "Needs").
  A new catalog picker is added to the list.
- **What 앱 추가 lost:** the four group headings (now chips), the "필요: …" line on Stripe, Shopify, Notion, Zendesk, Jira
  and HubSpot (its guide still says it first), the "다른 서비스 더 보기" link (a chip), the "다른 방법" heading and its
  divider (이메일 and 다른 앱 are the last tiles), the lead "앱이 보내는 메시지는 …의 모든 사람에게 보여요" (now the
  guide's first line), and the footnote "이메일을 쓰려면 이 서버가 트리나 서비스에 연결되어 있어야 해요" (the 이메일 tile
  stays; its screen says why it cannot be added and, for an admin, where to turn it on). The words
  `roomApps.showMore` and `roomApps.group.other` are gone.
- **The other catalog pickers on it** (second PR), and what each lost:
  - **Admin › 연결한 서비스 › 추가** (팀 서비스 추가, `IntegrationDialog.tsx`): a column of about 45 one-line rows is a
    grid of 3 a row with one height. **직접 추가 (주소 입력)** stays a row under the grid, always in sight (not a tile). The search also finds a service by its other names (노션, 지라).
  - **Discover in 설정 › 커넥터 and Admin › 연결한 서비스** (`ConnectorsView.tsx DiscoverGrid`): two columns of rows are
    tiles, each with its one + (or an admin's 설정) at its right on a computer; on a phone (two columns) there is no
    control row: the whole tile opens the service's page, whose main button is 연결 (or 설정), so tiles stay short
    and the page (what it does, 대화에 앱 추가) stays reachable on a phone. **대화에 앱 추가** under Sentry, Notion, Stripe and
    Atlassian moved to the service's own page (`ConnectionPage.tsx ListedServicePage`); why one cannot be connected
    ("아직 설정 안 됨", "요청 보냄") is the tile's line, up to two lines (never only on hover), instead of words at its right. The page's own search filters it
    (`searchable={false}`).
  - **Admin › 플러그인's Discover** (`Plugins.tsx DiscoverGrid`): cards with a two-line description, a publisher line
    and the official check are tiles with one line; the publisher, the version and the whole description are on the
    plugin's page (everything in that list is official). Installed plugins stay cards: they are the team's own, with
    their switch and menu, not a catalog.
  - **A team CLI tool's 추가** (`TeamCliAdmin.tsx`): its tool choice is the same tiles, still a radio group
    (`selected`: role radiogroup, each tile a radio with aria-checked, the arrow keys move the choice).
- **Left as they are, and why:** the artifact template ask card (`chat/TemplatePicker.tsx`: its preview pictures are how
  one chooses), the skill catalog (`skills/PackRows.tsx`: a checklist that puts several in at once, each with 예시), the
  model picker (`chat/ModelPicker.tsx`: a listbox with shortcuts and effort levels), and form choices of two to six
  options (an AI provider's kind, where a program runs, a schedule's template).
- **Version impact:** patch (the same choices on a shorter screen).
