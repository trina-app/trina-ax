# The folder panel's content is laid out as T3 Code's thread details card: blocks, no title, no empty sections

- Date: 2026-12-09
- Status: accepted
- Supersedes: the head ("the folder's name in 12 px and a 24 px ✕") in "Rule, the look" of
  [20261209-folder-panel-floating](20261209-folder-panel-floating.md); the headings and the separate Open / Change /
  Unlink rows in "Rule, the sections" of [20261208-folder-side-panel](20261208-folder-side-panel.md) (what each section
  holds, Git, the folder rules, the moment and Open in Finder stay)
- Branch: feat/folder-panel-t3-content (plan: [docs/AGENTS/plan/20261209-0233-folder-panel-t3-content.md](../AGENTS/plan/20261209-0233-folder-panel-t3-content.md))

- **Ask:** the owner (2026-12-09), comparing the floating panel with T3 Code's card: "masih beda banget sama yg t3,
  dari ukuran style" (still very different from T3, in size and style).
- **Rule, the structure:** read from T3 Code's source at commit 6fdafcb2 (`ThreadDetailsPanel.tsx`,
  `ThreadDetailsSection.tsx`, `ThreadDetailsControl.tsx`, `threadDetailsPanelStyles.ts`, `ThreadRelationshipsControl.tsx`,
  `GitActionsControl.tsx`). The card is a list of blocks in a fixed order (workspace, Git, Claude Code sessions,
  Running); each block's renderer returns nothing when it has nothing, and the card only orders them. A block that
  returns nothing is not drawn, and the hairline goes only between drawn blocks. No block shows only a sentence saying
  it is empty. One exception: the app menu's panel ("Folder and running programs") says "Nothing is running", since that
  is what it was opened for.
- **Rule, no title row:** the card starts with its content; Escape and the chip close it. One close button stays for
  the keyboard and screen readers, shown only when it has keyboard focus. The card's name is its aria-label.
- **Rule, the workspace block (no heading):** the computer's plain name (never its hostname) with a 24 px icon action,
  Open in Finder / File Explorer / Files; the folder as T3's split row: its name (the path as the tooltip; pressing it
  opens the folder too) and a 32 px chevron whose menu holds Change and Unlink. The hairline between the two shows only
  on hover or while the menu is open. Escape closes the menu before the panel. No folder: the line on what linking does
  ([20261209-folder-chip-icon](20261209-folder-chip-icon.md)), then "Choose a folder" as a plain row. The first link's question stays the compact notice; the folder sync's and GitHub mode's lines are muted 12 px
  meta aligned with the labels.
- **Rule, Git (no heading):** the branch (↑ ↓ as meta), Changes with +N −N in mono on the right (each muted at 0), and
  the changed files behind T3's "Show N more" / "Show less" (a muted 32 px row with a chevron).
- **Rule, lists:** Claude Code sessions and Running have T3's count heading ("Running · 2": 11 px, muted, in a 32 px
  line) and 32 px rows: an icon, a label cut with an ellipsis, the time (sessions) or a 24 px Stop (running) on the right.
- **Rule, density:** T3's card picks full or compact from its measured height against its room. The main process sends
  the panel's page the tallest the card can be where it is (`term:panel-room`); the page lays the card out in full, and
  when it is taller than that room, lays it out again with the session and running lists cut to their first 2 rows and
  "Show N more". Measured in full every time, so it never flips back and forth.
- **Rule, what stays:** the panel's buttons count a second after it was placed or moved (the toggles too); Stop; a
  session row opens that session; Open in Finder opens only the folder the app knows; the computer's plain name.
- **Why:** T3's card reads calm because it shows only what has content and keeps each thing on one dense row; our card
  repeated the folder's name as a title, labelled every section and kept "nothing here" sentences.
- **Left out:** T3's "Choose what to show" menu (hiding and reordering blocks); PR rows, Create PR and Open in an
  editor (the app has no such data); a time for running programs (not known).
- **Tests:** `desktop/e2e/folder-side-panel.spec.ts`, `desktop/e2e/terminal.spec.ts`, `desktop/e2e/terminal-ai.spec.ts`,
  `desktop/e2e/folder-sync.spec.ts`, `tests/unit/e-run-card.test.ts` (floatPanelRect's room).
- **Version impact:** patch, the same panel and actions in another layout; no protocol change.
