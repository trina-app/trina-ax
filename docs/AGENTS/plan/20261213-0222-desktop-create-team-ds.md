# Desktop app's own screens follow the web app's design system

- Date (UTC): 2026-12-13 02:22
- Branch: `fix/desktop-create-team-ds`
- Status: done
- Where: `desktop/src/ui/` (the shared `ui.css`, `create.ts`, `welcome.ts`). Why: these screens are local HTML drawn by
  the desktop app, not the team web app, so they carry their own copy of the design tokens (see
  docs/REPOSITORY-RULES.md).
- Version impact: patch. A visual fix of existing screens; no new feature, no API or setting.

## Goal

The owner's screenshot of "Name your team" (dark) did not look like the main app: a big empty gap under the address
line (the empty `#slug-error` line kept its 1.45em height), a browser-blue checkbox instead of the accent, the
"Free plan terms ↗ · Privacy policy ↗" links sitting on the Create team / Back buttons with no space, and buttons
smaller and lighter than the web app's. People who make a team see this card first.

## Scope

In: every local HTML screen of the desktop app that is a card or a sheet: welcome.html (team list, Create / Join rows,
① the address box, ② no address, ④ link question, offline, the create flow: sign in, code, MFA, name, starting, the
state lines), consent.html and local-confirm.html (only the shared button and checkbox rules). They already share one
stylesheet, `desktop/src/ui/ui.css`, so the fix goes there:

- Buttons of these screens: the web `Button` (web/src/components/ui.tsx): 36px high, 14px inset, 8px radius, weight 500
  (primary 600 stays), 8px between buttons, 44px on touch screens; a dark disabled primary is neutral like the web's.
- Text fields: 36px, the accent edge on focus (as `inputCls`).
- Checkbox and radio: `accent-color: var(--accent)`; the focus ring stays the accent outline.
- Type: the card body 15px / 22px, h1 20px / 28px (web auth-title), field labels 13px medium.
- Card: 24px inset, 16px radius, the web's card shadow.
- Rhythm: the card is a column with one 16px gap between its parts; the name form is grouped (field, plan, consent,
  actions) with 20px between groups and tight spacing inside, so a new optional row (the coming "How did you hear about
  Trina AX?" chips) is one more group above the consent.
- Error lines that are empty take no space (`.error:empty { display: none }`); the line still exists for `role=alert`.

Out: the pane toolbar, find bar, host strip and the terminal run card (their own compact chrome, already 36px where it
matters); the settings and folder views (they are the team web app); the "How did you hear" question (cloud PR).

## Steps

1. Before screenshots of every card screen in dark and light (Playwright over the built `dist/ui` with a stub preload).
2. `ui.css`: tokens (shadow), card rhythm, buttons, fields, checkbox, error lines, legal → actions space.
3. `create.ts`: group the name form's parts (`.group`), no other markup change.
4. After screenshots; compare.
5. Unit guard in `tests/unit/`: the button rows keep an 8px gap, empty error lines are hidden, checkboxes use the accent,
   and the name form's consent group is followed by the actions with space between.
6. `changes/desktop-create-team-ds.md`; typecheck, check:prepush, desktop unit tests; PR into dev (not queued).

## Decisions

None new; applies docs/DESIGN-SYSTEM.md to the desktop's own screens.

## Risks

The welcome screen's team list and action rows have their own sizes (tests pin them); the card's new 15px body must not
change them (they set their own font sizes). e2e reads `slug-error` text, not its visibility. Korean, Japanese and
Chinese labels are longer or shorter: buttons wrap in the row (flex-wrap stays).

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/e-desktop-*`, the new guard test.

## Result

Built as planned in `desktop/src/ui/ui.css` (one stylesheet for every local page) and `desktop/src/ui/create.ts` (the
name form as a `.stack` of `.group`s). Also: the sign-in's "Continue with Google" is full width with a hairline "or"
under it (the web sign-in's look), the field labels are 13px medium, and a dark main button that is off is neutral
(also in the consent and local-confirm windows). Guard: `tests/unit/e-desktop-card-screens-ds.test.ts`.
Left as it is: the run card and folder panel (terminal.html, a compact 13px card with 30px buttons), the pane
toolbar, find bar and host strip; only the shared accent checkbox/radio rule reaches them.
