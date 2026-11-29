# Browser tools: an action on the same page returns only what changed; a closed profile's site does not block an open one

- Date: 2026-11-29
- Status: accepted
- Supersedes: none
- Changes: the action-result rule of docs/decisions/20261129-browser-page-outline.md (the whole outline after every
  action) and the pinned-profile rule of docs/decisions/20261128-trina-in-chrome.md (a site of a closed profile refused)
- Branch: feat/browser-outline-delta (plan docs/AGENTS/plan/20261129-1416-browser-outline-delta.md)

- **Ask:** after every action returned the page outline (up to 16 000 characters), Trina's cost on the final 40-task
  benchmark went from $6.54 to $11.64 (Aside $11.29) at the same success. Most of it was the same page said again.
- **Rule (same document):** the page script's refs hold for a document, and its outline carries a document id. When
  an action leaves the tab on the document of the last outline this session (an MCP session, or a chat turn) got for
  that tab, the result lists only the lines that changed, are new or moved (the lines that kept their order are the
  longest run of them in the old order, so a list sorted again is listed and an inserted notice moves nothing else; a
  moved line comes with what is inside it), under their unchanged parent lines (plain wrappers left out), how many
  elements are gone with a few of their top lines (none counted when the read reached its 400 000-character limit),
  and the focused element. No change: one line saying so. More than half the lines changed, the list is over the cap,
  or 15 change lists in a row on that tab: the whole outline. A `read_page` of the whole page (not cut, default depth)
  is what the next change list compares with. A run that ends (`run.end`) or a tab closed forgets its outlines; the
  extension keeps 6 million characters of outlines at most (the oldest sessions' first).
- **Rule (another document):** the whole outline, where a banner, navigation or footer of at least 6 lines that the
  session already got whole on an earlier page (the same lines but for their refs; a block the cap cut is not counted)
  is one line with its ref and how to list it (`read_page` with `ref_id`); its search and text fields stay. Sub-agents
  of one MCP session share what it got (the line says how to list the block).
- **Rule (cap):** over 16 000 characters, the outline keeps dialogs and the focused element first, then the main
  landmark, then the rest in page order, each with its parent lines; every left-out run is marked where it was.
- **Rule (format):** a list item or table cell with elements inside no longer repeats all of their text in its own
  line (Playwright's snapshot names neither); a plain text line inside a heading or label that only repeats its name
  is left out; an element named by its title keeps its own text too (it was lost before); three or more of the same
  unnamed leaf side by side (a rating's star images) are one line with a count and the first one's ref; the focused
  element is marked `focused`. This is `read_page`'s format too (and the desktop pane's), not for `include_hidden`
  (the key check's read keeps its shape) or `filter: interactive`.
- **Rule (profiles):** a call that names no profile goes to the open profile that keeps its site; several open ones
  that keep it: the AI asks. A site kept only in a profile that is closed does not block: the call goes to the one
  open linked profile that is not limited to its own sites (several: the AI asks). Only when there is none is it
  refused with that profile's name. A profile the call names is still never swapped.
- **Why not diff text:** refs identify elements, so a change list by ref needs no text diff and survives inserted
  lines; a new document gets new refs, so it always gets the whole outline.
- **Left out:** the desktop pane's action results (pane.ts) keep their one line.
