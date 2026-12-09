# The folder panel's content is laid out as T3 Code's thread details card: blocks, no title, no empty sections

- Date (UTC): 2026-12-09 02:33
- Branch: `feat/folder-panel-t3-content`
- Status: done
- Where: `desktop/src/ui` (terminal.ts, ui.css), `shared` i18n. Why: the folder panel is the desktop app's own view
  (docs/REPOSITORY-RULES.md).
- Version impact: patch, the same panel and the same actions in another layout; no protocol change.
- Base: `origin/fix/folder-panel-floating` (#1282, in the merge queue, not merged yet when this branch was made).

## Goal

The owner compared the floating folder panel with T3 Code's thread details card: "masih beda banget sama yg t3, dari
ukuran style". The card still has a title row and a ✕, headings over every section ("This computer", "Git"), a
column of separate rows for Open, Change and Unlink, and sections that only say "nothing here". T3's card starts with
its content, has headings only where a section has a status or count, and hides what is empty.

## Scope

In:
- A list of named blocks in a fixed order (T3's ThreadDetailsPanel / threadDetailsItems): `computer`, `folder`,
  `sync`, `git`, `claude`, `running`. Each block's renderer returns null when it has nothing; the card orders them and
  puts a hairline only between blocks that render.
- No title row and no ✕ in the card. Escape and the chip close it, as before; a close button stays reachable by the
  keyboard only (visible on focus).
- Top block, no heading: the computer row with a 24 px icon action that opens the folder in Finder / Explorer / Files;
  the folder row as T3's split row (primary: the folder's name with its path as the tooltip; a 32 px chevron opens a
  small menu with Change and Unlink); the sync line as muted meta; the first-link question as the compact notice.
- Git block, no heading: the branch row (ahead / behind as meta), Changes with +N −N; the changed files behind T3's
  "Show N more" toggle.
- Claude Code sessions and Running: hidden when empty; a small heading with a count ("Running · 2") and 32 px rows
  with the time on the right.
- Density, simply: when the card would scroll (taller than the room the main process gives), the sessions and running
  lists show their first 2 rows and "Show N more".

Out: right-click "Choose what to show" and reordering; PR rows, Create PR, Open in an editor (we have no such data).

## Steps

1. Plan (this commit).
2. terminal.ts: block renderers, split row with a menu, more-toggle, count headings, compact density; i18n keys in
   every locale.
3. ui.css: split row, icon action, menu, more-toggle, focus-only close.
4. e2e: folder-side-panel spec for the new anatomy (no empty sections, the chevron menu, show more); screenshot.
5. Decision file, changes note.

## Decisions

`docs/decisions/20261209-folder-panel-t3-content.md`: changes "Rule, the look" of
[20261209-folder-panel-floating](../../decisions/20261209-folder-panel-floating.md) and "Rule, the sections" of
[20261208-folder-side-panel](../../decisions/20261208-folder-side-panel.md).

## Risks

- Behaviour and security rules stay: the panel's buttons count a second after it moved (panelSettled, lockPanel), Stop,
  the session rows' open action, the computer's plain name (never its hostname), fromPanel.
- Five app languages: every new string in every locale (`bun run check:i18n`).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun run check:docs`, `bun run check:i18n`; desktop e2e
folder-side-panel, terminal, terminal-ai, folder-sync; unit e-git-summary, e-run-card.

## Result

Built as planned, in `desktop/src/ui/terminal.ts` (blocks), `ui.css`, and a small main-process message
(`term:panel-room`, `floatPanelRect`'s `room`) for the density. Differs: the app menu's panel keeps "Nothing is
running" (it is opened to see what runs); the folder row's main part also opens the folder; running rows have no time
(not known). Decision: [20261209-folder-panel-t3-content](../../decisions/20261209-folder-panel-t3-content.md).
