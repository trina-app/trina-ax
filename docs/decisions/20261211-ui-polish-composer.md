# Greys from the ink's opacity, a softer message box, a quiet folder chip, one scrim

- Date: 2026-12-11
- Status: accepted
- Supersedes: the composer's 3:1 edge at rest and its 24px corner ([20261126-composer-shell](20261126-composer-shell.md),
  DESIGN-SYSTEM.md "Composer"), the hex values of `--c-muted` and `--c-faint`, and the folder chip's look of
  [20261209-folder-chip-icon](20261209-folder-chip-icon.md) (its words and behaviour stay)
- Branch: feat/ui-polish-composer (plan: [docs/AGENTS/plan/20261211-0225-ui-polish-composer.md](../AGENTS/plan/20261211-0225-ui-polish-composer.md); the owner's UI/UX focus, round 2 of [20261209-ui-polish-t3-chrome](20261209-ui-polish-t3-chrome.md))

- **Ask:** the message box and the text around it should feel as calm as the best developer chat apps, without making
  Korean smaller or harder to read. The visual audit's items 3 (greys by opacity) and 8 (composer softening) and the
  cheap extras round 1 left.
- **Rule, greys:** `--c-muted` is the ink at 72 % and `--c-faint` the ink at 64 %, as `color-mix(in oklab,
  var(--c-ink) N%, transparent)`, defined once in `index.css` for every look (the edition sets only its ink). They keep
  the ink's warm tint on any surface, and a later "선명하게" switch is one variable. The audit proposed 55 % for faint;
  that is 3.7–4.1:1 in light, under the 4.5:1 that dates, counts and errors need, so faint is the lowest level that
  keeps 4.5:1 on canvas, surface, subtle, hover, the bubble and the aside in all four looks (64 %; 4.68:1 on hover in
  the core light look). 55 % is `--c-decor`, for marks with no words (the typing dots); 45 % is `--c-placeholder`, for
  the message box's hint only (the box has its own name). Form fields' placeholders stay c-faint.
- **Rule, the message box:** a 20px corner (was 24px); the edge is the ink at 14 % at rest and 28 % while its text has
  focus (was `--c-field-border`, 3:1). The box is a large frame that says what it is for, not a small form field, so
  the 3:1 field edge does not apply; after the keyboard moved focus there (`<html data-input="keyboard">`) it also draws
  the 2px accent ring (>= 3:1, `field-contrast.test.ts`). Not on a focus the page gave it (opening a chat): the ring
  would show on every chat before any key was pressed. Shadow `--c-shadow-composer`: light `0 1px 2px /5%, 0 8px 24px
  -12px /10%`, dark `0 14px 32px -18px /70%`. Every control in its row is 32px high with an 8px corner (attach, the AI
  picker's button, the mic, the who-sees chip, the Auto pill; `composerControl`, `composerIconControl` in
  `chat/composerBox.ts`). The AI picker's panel is 480px wide (was 576px); its three columns stay. Send stays a 36px
  circle. Phones keep their pill picker and round buttons (44px touch targets).
- **Rule, the folder chip** (desktop app, the chat header): a quiet context chip, no edge or fill at rest, `hover:bg-hover`
  and the ink on hover, 32px with an 8px corner like the composer's controls and the header's buttons; a long name is cut
  with "…" at 208px and the tooltip says it in full. The tooltip shows the folder's name, not its path: the desktop app
  never gives the page a local path ([20261206-chat-folder-first](20261206-chat-folder-first.md)), and that stays.
- **Rule, extras:** a dialog's header has no rule under it, its title 20px in from the top and side; the chat header's
  hairline shows only once the conversation is scrolled under it; one scrim, `--c-scrim` (`bg-scrim`): black 40 %, 60 %
  in dark, for dialogs, sheets, search, the AI picker's phone sheet, the phone drawer and the viewer's sheet (Settings
  already used the same values). No blur: it costs GPU on office laptops.
- **Left out:** glass, a tinted dialog footer, T3's 28px controls and 14px answer text, settings pages and the 화면 page
  (another branch).
- **Tests:** `design-contrast.test.ts` computes muted and faint over each ground in every look and fails `text-decor`
  anywhere and `text-placeholder` outside the message box; `field-contrast.test.ts` unchanged.
- **Version impact:** minor (a visible UI change; no API, settings or data change).
