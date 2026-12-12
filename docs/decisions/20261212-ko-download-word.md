# Korean says 다운로드, never 내려받기

- Date: 2026-12-12
- Status: accepted
- Supersedes: the word 내려받기 in [20261212-ux-cuts-places.md](20261212-ux-cuts-places.md) (the ⋯ items and their
  order stay: 채팅에 추가, 드라이브에서 열기, 공유, 다운로드, PDF로 저장)
- Branch: feat/download-progress (the owner, on the file viewer's ⋯ menu)

- **Ask:** the ⋯ menu said 내려받기; the owner wants 다운로드. Korean mixed both (내려받기 in menus and hints,
  다운로드 in "다운로드 폴더에 저장했어요", ".txt 다운로드", "CSV 다운로드").
- **Rule:** every Korean text people or admins read says 다운로드 (noun, label) and 다운로드하다 (verb): files, apps,
  updates, models. 내려받는 중 → 다운로드 중, 내려받아서 → 다운로드해서, 내려받은 → 다운로드한, and so on. Words with 받다
  alone (올리거나 받지, 받음) mean receive and stay. The other five languages already say Download / Unduh / ダウンロード /
  Descargar / 下载.
- **Where:** the web and desktop dictionaries, the Korean texts of the server and shared code, the code comments that
  quote a label, the Korean docs and guides (docs/site/ko, the HTML guides, the install and office docs), the engine
  prompt pins. Not history: `CHANGELOG.md`, `docs/DECISIONS.md`, `docs/decisions/`, `docs/AGENTS/plan/`,
  `docs/THIRD-PARTY-NOTICES.md`.
- **Guard:** `tests/unit/ko-download-word.test.ts` fails when 내려받 appears in any tracked text file outside that
  history.
- **Left out:** the website repository (trina.app, ax.trina.app) follows in its own PR.
- **Version impact:** minor, with the download progress of the same PR (visible words).
