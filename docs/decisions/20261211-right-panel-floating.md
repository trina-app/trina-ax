# The panel on the right floats beside the page, as T3 Code's thread details card

- Date: 2026-12-11
- Status: accepted (waiting for the owner's visual review)
- Supersedes: the side panel's full-height column with a left rule and its 46 % default (docs/DESIGN-SYSTEM.md
  "side-panel-width" before this), and the room's right column's `border-l` edge in
  [20261117-thread-plus-trina](20261117-thread-plus-trina.md) on computers; phones are unchanged in shape
- Branch: t3/floating-right-panel-v2 (plan: [docs/AGENTS/plan/20261211-1745-right-panel-floating.md](../AGENTS/plan/20261211-1745-right-panel-floating.md))

- **Ask:** the owner: the right sidebar does not look like T3 Code's; there it floats and is minimal, not a
  full-height sidebar; it differs in size and style.
- **What T3 does** (its source, `apps/web/src/components/chat/ThreadDetailsCard.tsx`, `threadDetailsCardLayout.ts`,
  `RightPanelSheet.tsx`): the thread details card floats 12px in from the chat canvas's edges, 17.5rem wide, 16px
  corners, a 1px hairline and a long soft shadow; its diff and preview panel is docked and resizable (default 540px,
  360px to 70 %), and at 980px and below a sheet from the right that slides 32px and fades over 200ms; Esc closes.
- **Rule:** every panel on the right on a computer is one floating frame (`components/floatPanel.ts`): the side panel
  (file, artifact, Browser) and a room's or chat's column side by side (thread, side chat, room files, a chat's
  comments). 12px in from the top, right and bottom, an 8px gap to the page (the resize grab lives in it), 20px corners
  (the composer's family rather than T3's 16px), `--c-shadow-pop` whose 1px ring is the edge, the content clipped to the
  corners. A side panel's header is 48px with 16px / 8px padding, the title at 14px and a hairline at ink 10 %, like the
  room panels' headers.
- **Rule, size:** files and artifacts open at 42 % of the row, at most 640px (was 46 %, at most 880px), nearer T3's
  540px; the divider still resizes and remembers it. Room columns keep their 400/440px.
- **Rule, motion:** the panel slides in 12px from the right and fades over 200ms on `--ease-out-soft`
  (`animate-panel-in`); closing is instant, as popups are ([the calmer chrome](20261209-ui-polish-t3-chrome.md)).
  Nothing moves under reduced motion.
- **Rule, keyboard:** opened from a control, focus goes into the panel and back on close; opened by itself while the
  person types (an artifact the AI writes) it leaves the focus alone. Esc closes (as before).
- **Phones:** the full-screen sheet stays: a file or artifact needs the whole 390px, and it is the app's phone pattern
  (T3's 88vw sheet would leave a useless strip). It gets the same slide-in.
- **Not copied:** T3's glass and blur (cost on office laptops; solid surface plus shadow), its blue, its font, its
  inline-docked diff panel (the owner asked for the floating look).
- **Desktop app:** its in-app browser is a native view beside the page (`desktop/src/main/app-window.ts` `layout()`,
  `pane/pane.ts`), drawn by Electron, not by this frame. It stays docked, as T3's own browser panel is; rounding and
  insetting native views (and the find bar and resize grab that follow them) is a desktop change of its own.
