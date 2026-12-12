# The right-hand panel floats, as T3 Code's

- Date (UTC): 2026-12-11 17:45
- Branch: `t3/floating-right-panel-v2`
- Status: done
- Where: `web/` (the panel frame and the panels' headers). Why: the owner asked for the right sidebar to look like
  T3 Code's: floating, minimal, a size like T3's (see docs/REPOSITORY-RULES.md: web UI lives in `web/`).
- Version impact: minor, a visible change to how every right-hand panel looks and opens (no API or data change).

## Goal

The owner: "the right sidebar doesn't look like T3's. In T3 it floats, it isn't a full-height sidebar." Today the file
preview, the artifact panel, a room's thread, side chat and files and a chat's comments are full-height columns glued to
the window's right edge with a 1px rule, a 46 % default width for files and artifacts, and a header that differs per
panel. They should read as one calm floating card beside the chat.

## What T3 Code does (read from its source, apps/web/src)

- Thread details (`chat/ThreadDetailsCard.tsx`, `threadDetailsCardLayout.ts`): a card that floats inside the chat
  canvas, 12px from the top, right and bottom (`THREAD_DETAILS_CARD_GAP`), 17.5rem wide, `rounded-2xl` (16px), a 1px
  hairline of the foreground at 10 %, a soft long shadow. Rows 32px, 13px/500 at 80 %, px 10px, `rounded-lg`, hover
  ink 3.5 % (light) / 8 % (dark). When the chat would get narrower than its minimum, the card becomes a popover.
- The workspace panel (diff, preview, files: `RightPanelTabs.tsx`, `ChatRightPanel.tsx`): inline beside the chat,
  resizable 360 to 70 % of the window (default 540px), a 40px header with a hairline under it. At 980px and below it is
  a sheet from the right (`RightPanelSheet.tsx`): `min(42vw, 28rem)`, `min(88vw, 24rem)` under 760px, a scrim at 60 %
  with a small blur, and it slides 32px and fades over 200ms. Esc closes it.

## Scope

In:
- One floating frame (`components/floatPanel.ts`) for every panel on the right on computers: the side panel
  (`SidePanelFrame`: file, artifact, Browser) and a room's or chat's right column (`RoomSideColumn` side by side:
  thread, side chat, room files, a chat's comments). Inset 12px from the top, right and bottom, an 8px gap to the
  page (the divider lives in it), 20px corners (the composer's family), the popup shadow `--c-shadow-pop` (its
  1px ring is the hairline), the content clipped to the corners.
- A calmer default width for files and artifacts: `min(42 %, 640px)` instead of `min(46 %, 880px)`. Resizing and the
  remembered width stay.
- One header for the side panels (file, artifact, Browser): 48px, 16px left / 8px right padding, 14px/600 title, a
  hairline at ink 10 %, like the room panels' headers already are.
- Motion: the panel slides 12px from the right and fades in over 200ms on the soft ease-out; closing is instant.
  None under reduced motion.
- Focus: opened by a click or a key, focus moves into the panel (its first control); on close it returns to what had
  it. Opened by itself (an artifact the AI writes while the person types) it never takes focus. Esc closes it (already).
- Phones (< 768px): the full-screen sheet stays (the app's phone pattern; a file needs the whole width) and gets the
  same slide-in.

Out:
- The desktop app's in-app browser: a native view of its own (`desktop/src/main/app-window.ts` layout,
  `pane/pane.ts`), docked as T3's own browser/preview panel is. Rounding and insetting it means moving native views,
  the find bar and the resize grab; left for a desktop PR.
- The room page's narrow-window placements (`pair`, sheet over the room): placed by the page, unchanged.
- The work card (already a floating card in the chat margin).

## Steps

1. `components/floatPanel.ts`: the frame's classes; `index.css`: the `panel-in` motion and its reduced-motion rule.
2. `SidePanelFrame`: the frame, the inner clip, the width, focus in and back.
3. `RoomSideColumn`: the frame for its side-by-side variants (`divider`, `shared`).
4. `PanelDivider`: in a floating frame the grab sits in the gap.
5. File, artifact and Browser headers: the one header class.
6. Docs: decision, `changes/`, DESIGN-SYSTEM.md. Tests: unit for the frame, e2e expected values.

## Decisions

`docs/decisions/20261211-right-panel-floating.md`.

## Risks

- Width maths: the panel's margins are outside the divider's sums; the chat still keeps at least its minimum minus
  the 20px of gaps.
- e2e that measure the panel's box or the chat beside it may move by the inset.
- Korean: header text stays 14px; nothing under 12px.

## Tests

`bun run typecheck`, `check:prepush`, `check:docs`, `check:i18n`, the web unit tests, the panel, sidebar, chat, phone
and a11y e2e specs (failures compared with origin/dev), the desktop pane e2e is not touched.

## Result

Built as planned. One frame (`web/src/components/floatPanel.ts`) for the side panel and a room's or chat's column side
by side; the divider's grab sits in the 8px gap (`PanelDivider floating`); one 48px header for file, artifact and
Browser; the slide-in (`animate-panel-in`); focus in and back. Two e2e specs take new expected values: the big panel
fills the area less its 20px of margins (`side-panel-expand`), and `preview-resize` runs with reduced motion, since it
grabs the divider right after the panel slides in. The desktop app's native browser pane is unchanged (see the
decision). Screenshots before and after with T3's reference: `/tmp/right-panel/index.html` on the build Mac.
