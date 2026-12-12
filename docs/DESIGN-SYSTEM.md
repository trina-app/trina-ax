# Trina AX design system

The look of Trina AX, written down from the code so that every Trina screen (the web app, the desktop app's own screens, and server-rendered admin pages outside this repository) uses one design.

The web app is the reference: `web/src/index.css`, `web/src/theme.edition.css`, `web/src/components/ui.tsx` and the components named below. When this page and the code disagree, the code wins; update this page in the same change.

## Quick start: a new screen

The web app is React with Tailwind CSS 4. There is no `tailwind.config` file: the theme is the `@theme` block in `web/src/index.css`, which maps every `--c-*` token to a Tailwind colour of the same name.

1. **Colour only through tokens.** Use the token utilities (`bg-canvas`, `bg-surface`, `bg-subtle`, `hover:bg-hover`, `border-line`, `border-field-border` (the edge of a text field or a bordered button), `text-ink`, `text-muted`, `text-faint`, `text-accent-text`, `bg-accent text-accent-ink`, `bg-warn-soft text-warn`, …) in markup and `var(--c-…)` in CSS. They switch with the theme by themselves, so a screen needs no `dark:` variants and no hex values. Pick text-on-background pairs from [Contrast](#contrast).
2. **Start from the shell and the shared blocks.** Add the page as a route inside `<Route element={<Layout />}>` in `web/src/App.tsx`; the layout brings the rail and its list panel, banners, side panel and the phone's tabs. Build the page from `web/src/components/ui.tsx` (`PageHeader`, `Button`, `IconButton`, `Field` with `inputCls`, `Badge`, `Tabs`, `Switch`, `Modal` and `confirmDialog`, `EmptyState`, `ErrorNote`, `Spinner`; `LoadError` from `web/src/components/LoadError.tsx` for a list or section that could not be read; `toast` from `web/src/store/ui.ts`) and `Card` from `web/src/pages/admin/common.tsx`. Do not recolour them with `className` (see Button under [Components](#components)).
3. **Write every string in six locales.** Add the key to `web/src/i18n/ko.ts` (the key type comes from it) and to `en.ts`, `id.ts`, `ja.ts`, `es.ts` and `zh.ts`, following [Copy and languages](#copy-and-languages), then run `bun run check:i18n`.
4. **Check it** in light and dark (Settings > 화면 > 테마), at the largest text size (Settings > 화면 > 글자 크기, see [Typography](#typography)), below 640px and 768px wide, with the keyboard only, and against [Accessibility](#accessibility).

A settings-style page (the `reports.*` keys are placeholders; add your own first):

```tsx
import { Plus } from 'lucide-react'
import { useT } from '../i18n'
import { Button, EmptyState, PageHeader } from '../components/ui'
import { Card } from './admin/common'

export default function Reports() {
  const t = useT()
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <PageHeader
        title={t('reports.title')}
        desc={t('reports.desc')}
        actions={<Button variant="primary"><Plus size={14} aria-hidden /> {t('reports.new')}</Button>}
      />
      <div className="p-4 sm:p-6">
        <Card title={t('reports.recent')} desc={t('reports.recentDesc')}>
          <EmptyState title={t('reports.empty')} />
        </Card>
      </div>
    </div>
  )
}
```

For a page that is not part of the React app, see [Using this outside the React app](#using-this-outside-the-react-app).

## Principles

- **One shell everywhere.** Start any screen from the app shell: the rail and one list panel on `--c-subtle` on the left, the page on `--c-canvas`, an optional panel on the right. Operator and admin screens use the same shell and the admin page pattern (PageHeader, section nav, Cards), not a separate look.
- **Claude parity by default.** Match how Claude and Claude Code behave and look (a list of recent chats on the left, centred composer, steps folded under the answer, artifacts in a side panel). The deliberate difference is per-person permissions and the team server's safety checks.
- **Content first, quiet chrome.** Separate things with 1px `--c-line` borders and `--c-subtle` fills, not shadows. Colour carries meaning: `--c-accent` for the one primary action and live state, status colours for status, nothing decorative.
- **Say it in words.** Every state that matters (paused, stopped, needs your answer, read-only) is written out, not shown by colour or icon alone.

## Colour tokens

CSS variables `--c-<name>`; Tailwind colours of the same name (`bg-surface`, `text-muted`, `border-line`; `web/src/index.css` `@theme`). Values are the Trina edition (`web/src/theme.edition.css`), which overrides the neutral core defaults in `web/src/index.css` (listed at the end). Dark applies when `<html>` has the `dark` class (`web/src/lib/theme.ts`: light, dark or follow the system; saved in the person's preferences and in `localStorage` key `mycel.theme`).

| Token | Light | Dark | Usage |
| --- | --- | --- | --- |
| `--c-canvas` | `#fcfbf8` | `#0e0c0b` | Page background: body, the main column, the sign-in page. Text on it: c-ink, c-muted, c-faint, c-accent-text and the status inks (all at least 4.5:1 in both themes). |
| `--c-surface` | `#ffffff` | `#171412` | Raised things: cards (admin Card, project cards), dialogs, menus, toasts, inputs, the side panel, the composer, secondary buttons. Same text tokens as c-canvas. |
| `--c-subtle` | `#f6f2ea` | `#1d1916` | Quiet fills: the rail and list panel background, the user message bubble, the neutral badge, skeleton bars, table and card sub-headers, the ask-card header, the calm notice (`LoadError`, the message box's "not sent") and the connection banner. c-faint on it is 5.4:1 (light) and 7.0:1 (dark). |
| `--c-hover` | `#eee8dd` | `#26211d` | Hover fill for rows, nav items, ghost, secondary and icon buttons; also the ACTIVE list row and section-nav item (with font-medium). c-faint on it 5.28:1 / 6.65:1. |
| `--c-line` | `#e9e3d8` | `#2c2723` | Every 1px hairline: dividers, card and dialog borders, table row rules, the edge of a choice box at rest. Decorative only: 1.28:1 on c-surface and 1.23:1 on c-canvas (light), 1.24:1 / 1.32:1 (dark). Not for the edge that marks a control (a text field, a bordered button, the switch track): use c-field-border. |
| `--c-line-strong` | `#8c8378` | `#6f665d` | Borders that must be seen: the dashed link chip in answers (Markdown.tsx) and the dashed queued message, the total row in Admin > Usage. 3.73:1 / 3.26:1 on c-surface, 3.60:1 / 3.47:1 on c-canvas. |
| `--c-field-border` | `#8c8378` | `#776e64` | The edge that marks a control at rest (`border-field-border`): text fields (`inputCls`: inputs, selects and text areas; the chat composer, the edit-message and queued-message forms, the file panel's text editor, the Files search box, the sign-in language select), the secondary Button and links drawn like one (the app downloads in Settings), and the switch's off track (`bg-field-border`). At least 3:1 on c-canvas, c-surface and c-subtle: 3.60 / 3.73 / 3.34 (light), 3.90 / 3.67 / 3.49 (dark); also on c-danger-soft (3.26 / 3.25) and c-warn-soft (3.39 / 3.08), where "Try again" and "Restore" buttons sit. Only for controls; cards and dividers keep c-line. In light it has the same value as c-line-strong. |
| `--c-ink` | `#14110f` | `#f6f2ea` | Primary text and headings on c-canvas, c-surface, c-subtle and c-hover (15.4–18.8:1 light, 14.3–17.5:1 dark), the list panels' titles (트리나, 대화, 파일, 활동) among them. As a FILL with c-canvas text: the selected tab and the stop button. |
| `--c-muted` | ink at 72 % | ink at 72 % | Secondary text: descriptions, inactive chat titles in the list panel, ghost-button and icon-button labels at rest, table meta. `color-mix(in oklab, var(--c-ink) 72%, transparent)`, defined once in `index.css` for every look, so it keeps the ink's warm tint on any surface ([greys from the ink](decisions/20261211-ui-polish-composer.md)). 6.9–7.5:1 (light) and 8.0–9.2:1 (dark) on canvas, surface, subtle and hover. |
| `--c-faint` | ink at 64 % | ink at 64 % | Tertiary text: hints, timestamps, counts, form placeholders, a list panel's meta (`text-meta`) and the date headings of a filtered history, shortcut hints (kbd), decorative icons. 64 % is the lowest level that keeps 4.5:1 on canvas, surface, subtle, hover, the bubble and the aside in all four looks (core light on hover: 4.68:1); here 5.3–5.6:1 (light) and 6.7–7.4:1 (dark). |
| `--c-decor` | ink at 55 % | ink at 55 % | Marks that carry no words: the typing dots (`bg-decor`). 4.0–4.2:1 in light, so never text (`text-decor` fails `design-contrast.test.ts`). |
| `--c-placeholder` | ink at 45 % | ink at 45 % | Only the message box's hint ("트리나에게 물어보세요", "답장하기"): the box has its own name (aria-label), so the hint is not the only place that says what it is for. 3.0:1 in light. Form fields keep c-faint. |
| `--c-accent` | `#e8521a` | `#ff6a33` | Signal Orange. Fills: the primary button, the account avatar, the skills-pending count, the switch track when on, the running dot, the selected answer option border, the focus ring (outline 2px, 3.33–3.71:1 light, 6.1–6.8:1 dark) and a focused field's 2px edge. Text and icons on it are c-accent-ink. Never text itself (3.33–3.71:1 in light): the accent as text is c-accent-text. |
| `--c-accent-hover` | `#ff5b1f` | `#ff8352` | Hover fill of the primary button and the round send button. Text on it: c-accent-ink (6.06:1 / 7.72:1). |
| `--c-accent-ink` | `#14110f` | `#14110f` | Text and icons on a c-accent or c-accent-hover fill (primary button label, avatar initial, send arrow), and the switch knob when on in dark (in light the knob stays white): 5.06:1 light, 6.59:1 dark. The same warm black in both themes. |
| `--c-accent-soft` | `#fdf0e8` | `#2b1a11` | Tint behind accent text: the accent badge, the assistant avatar, the artifact icon tile, a picked answer option, a team-file attachment chip, a selected file row (at 60 %), text selection (::selection), the office-update and info banners (with c-accent-text). |
| `--c-accent-text` | `#b8380a` | `#ff8a5c` | The accent as text: links (also in Admin > AI providers, System, Team settings), folder icons, the new-chat icon, "Ask AI", the accent badge, the office-update and info banners. 5.2–5.8:1 on c-canvas, c-surface, c-subtle and c-accent-soft (light), 7.2–8.4:1 (dark). |
| `--c-aside` | `#fdede4` | `#2b1a11` | The ✦ Trina side panel's fill (`bg-aside`, `rooms/SideChatPanel.tsx`), so the private side chat reads apart from the room and its thread: c-accent-soft with 2 % of c-accent (`color-mix`) in light, c-accent-soft in dark, so it follows each look. c-faint on it 5.39:1 (light) and 6.81:1 (dark); c-ink, c-muted and c-accent-text pass too. Only that panel. |
| `--c-danger` | `#b42318` | `#ff8b7e` | Errors and destructive actions: field errors (role=alert), ErrorNote, error toasts, the danger button label and border (at 70 %), ghost-danger buttons (Delete a project, turn off a skill-manager grant; never a plain "no" such as Deny), failed-step icons, "Delete" menu items. 5.75:1 on c-danger-soft and 6.57:1 on c-surface (light); 7.16:1 / 8.07:1 (dark). |
| `--c-danger-soft` | `#fdecea` | `#34190f` | Background of error notes, error toasts, the danger badge, critical notices, removed diff lines. |
| `--c-warn` | `#8a5300` | `#f0b45a` | Warnings and "needs you": the dev-mode banner, the needs-answer label and dot, the warn badge, the header of a server safety-check card, marked secrets in confirm details. 5.76:1 on c-warn-soft (light), 8.34:1 (dark). |
| `--c-warn-soft` | `#fdf3e2` | `#2e2312` | Background of warning banners, the warn badge, the server safety-check card header, the trash notice. |
| `--c-ok` | `#2f7a4f` | `#7fcf9a` | Success: the done-step check, the ok badge, success toasts, the copied check, added diff lines. 4.60:1 on c-ok-soft (light, the narrowest status pair), 8.42:1 (dark). Always paired with a word or a check icon, never colour alone. |
| `--c-ok-soft` | `#e8f3ec` | `#16271c` | Background of success toasts, the ok badge, added diff lines. |
| `--c-code-bg` | `#14110f` | `#0a0908` | Code blocks in answers: dark in both themes. Syntax colours are literals in web/src/index.css (no tokens). |
| `--c-code-ink` | `#f6f2ea` | `#f6f2ea` | Code text on c-code-bg (16.8:1 light, 17.8:1 dark). |

Elevation token:

| Token | Light | Dark | Usage |
| --- | --- | --- | --- |
| `--c-shadow-pop` | `0 16px 40px -18px rgb(0 0 0 / 22%), 0 0 0 1px rgb(0 0 0 / 6%)` | `0 18px 44px -18px rgb(0 0 0 / 80%), 0 0 0 1px rgb(255 255 255 / 8%)` | Every popup (`shadow-pop`): menus, the AI picker, tooltips, toasts, dialogs, settings and search, with a `border-line-soft` edge (`--c-line-soft`, the ink at 10%). They open with `animate-pop-in` (150ms, opacity and scale .98 → 1, `--ease-out-soft`), their scrim with `animate-scrim-in`, a toast with `animate-toast-in` (8px up, 200ms); reduced motion turns them off ([the calmer chrome](decisions/20261209-ui-polish-t3-chrome.md)). |
| `--c-bubble` | `#efe9df` | = `--c-subtle` | The person's message in an AI chat: a step darker than subtle in light (1.17:1 on the canvas; c-faint on it 5.25:1). |
| `--c-shadow` | `0 1px 2px rgb(20 17 15 / 0.04), 0 10px 30px -10px rgb(20 17 15 / 0.14)` | `0 1px 2px rgb(0 0 0 / 0.4), 0 10px 30px -10px rgb(0 0 0 / 0.6)` | The app's own elevation token (--c-shadow): the sign-in card, Word pages in the preview. |
| `--c-shadow-composer` | `0 1px 2px rgb(0 0 0 / 5%), 0 8px 24px -12px rgb(0 0 0 / 10%)` | `0 14px 32px -18px rgb(0 0 0 / 70%)` | The message box (`shadow-composer`), with its edge `--c-composer-edge` (the ink at 14 %; `--c-composer-edge-focus`, 28 %, while its text has focus) and, after the keyboard moved focus there, the 2px accent ring. |
| `--c-scrim` | `rgb(0 0 0 / 40%)` | `rgb(0 0 0 / 60%)` | Every scrim (`bg-scrim`): dialogs, sheets, search, the AI picker's phone sheet, the drawer, the viewer's sheet. Settings uses the same values (`bg-black/40 dark:bg-black/60`). |

Literal colours with no token: Admin › Brand's preview (`components/brand/BrandPreview.tsx`: the team's brand kit tokens, and a document page's fixed `#111111` / `#333333` text and `#e6e4df` rules, the same in both looks); the switch knob `white` (off, and on in light; c-accent-ink when on in dark); the code-block header text `#b9b3a8` with `white/10` rules and hovers; the team-logo preview frames in Admin > Team settings; Trina's star for @트리나 in rooms (`TrinaStar.tsx`: the trina.app gradient `#FFB060` → `#FF7A1A`, the same in both looks); syntax colours in `index.css` (`.hljs-*`: comment `#8b8579`, keyword `#e8a87c`, string `#a6d189`, number `#ef9f76`, title `#8caaee`, built-in `#e5c890`, variable `#eebebe`, tag `#81c8be`, deletion `#e78284`, meta `#99d1db`; each at least 5.1:1 on `--c-code-bg`).

### Contrast

Measured with the WCAG 2 formula on the values above.

| Pair | Where | Light | Dark |
| --- | --- | --- | --- |
| `ink` on `canvas` | Body text on the page | 18.17 | 17.48 |
| `ink` on `surface` | Text on cards, dialogs, panels | 18.80 | 16.42 |
| `ink` on `subtle` | List panel rows and titles, user bubble | 16.84 | 15.64 |
| `ink` on `hover` | Active nav item | 15.42 | 14.27 |
| `muted` on `canvas` | Secondary text | 7.41 | 9.23 |
| `muted` on `surface` | Secondary text on cards | 7.54 | 8.89 |
| `muted` on `subtle` | Inactive chat titles; the calm notice's second line and the connection banner | 7.18 | 8.56 |
| `muted` on `hover` | Hovered row | 6.87 | 8.00 |
| `faint` on `canvas` | Hints, timestamps | 5.59 | 7.40 |
| `faint` on `surface` | Hints, placeholders | 5.63 | 7.22 |
| `faint` on `subtle` | List panel group and date headings, kbd | 5.43 | 7.04 |
| `faint` on `hover` | Hovered row meta | 5.28 | 6.65 |
| `accent-text` on `canvas` | Links | 5.62 | 8.40 |
| `accent-text` on `surface` | Links, Ask AI | 5.82 | 7.90 |
| `accent-text` on `subtle` | New-chat icon | 5.21 | 7.52 |
| `accent-text` on `accent-soft` | Accent badge, assistant avatar, info and office-update banners | 5.21 | 7.18 |
| `accent-ink` on `accent` | Primary button, avatar; switch knob when on (dark) | 5.06 | 6.59 |
| `accent-ink` on `accent-hover` | Primary button hover | 6.06 | 7.72 |
| `danger` on `danger-soft` | Error note, toast, badge | 5.75 | 7.16 |
| `danger` on `surface` | Danger and ghost-danger buttons (destructive actions only), field error | 6.57 | 8.07 |
| `warn` on `warn-soft` | Warning banner, badge | 5.76 | 8.34 |
| `warn` on `subtle` | The "?" mark in the list panel | 5.67 | 9.46 |
| `ok` on `ok-soft` | Success toast, badge | 4.60 | 8.42 |
| `ok` on `surface` | Done check | 5.23 | 9.86 |
| `canvas` on `ink` | Selected tab, stop button | 18.17 | 17.48 |
| `code-ink` on `code-bg` | Code blocks | 16.84 | 17.82 |
| `accent` on `canvas` | Focus ring (3:1) | 3.59 | 6.84 |
| `accent` on `surface` | Focus ring; a focused field's 2px edge (3:1) | 3.71 | 6.43 |
| `accent` on `subtle` | Focus ring in the rail and list panel (3:1) | 3.33 | 6.12 |
| `field-border` on `canvas` | Text field edge at rest (3:1) | 3.60 | 3.90 |
| `field-border` on `surface` | Text field edge at rest, against its own fill (3:1) | 3.73 | 3.67 |
| `field-border` on `subtle` | Text field edge in the list panel or a sub-header; switch off track; "Try again" on the calm notice (3:1) | 3.34 | 3.49 |
| `field-border` on `danger-soft` | "Try again" on an error note (3:1) | 3.26 | 3.25 |
| `field-border` on `warn-soft` | "Restore" on the trash notice (3:1) | 3.39 | 3.08 |
| `white` on `field-border` | Switch knob when off (3:1) | 3.73 | 5.00 |
| `white` on `accent` | Switch knob when on, light (3:1; dark uses accent-ink, white would be 2.85) | 3.71 | — |
| `danger` at 70 % on `surface` | Danger button border (3:1; 3.55 / 4.41 on subtle) | 3.78 | 4.51 |
| `line-strong` on `surface` | Dashed link chip (3:1) | 3.73 | 3.26 |
| `line` on `surface` | Card edge, choice box at rest (decorative) | 1.28 | 1.24 |
| `line` on `canvas` | Hairline divider (decorative, no floor) | 1.23 | 1.32 |
| Trina's star `#FFB060` / `#FF7A1A` on `hover` | The AI's face in rooms and the ✦ side chat (decorative beside its name, no floor; 1.74 / 2.52 on `canvas` in light) | 1.48 / 2.14 | 8.83 / 6.11 |

No pair in use is below its floor. `web/test/unit/design-contrast.test.ts` (with `field-contrast.test.ts`) checks the text, control-edge, switch and danger pairs in all four looks (core and edition, light and dark) and that the components use them. `--c-line` (1.23–1.32:1) only decorates: it never is the one thing that marks a control. A choice box (theme, language, engine mode, an answer option, a radio card) keeps the hairline at rest because its text names it, and the selected one gets a `--c-accent` edge (at least 3:1) and the c-accent-soft fill.

## Typography

- Sans: `-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", Roboto, system-ui, sans-serif`: the system face, as in Claude's apps. No web font is shipped. macOS and iOS draw SF with Apple SD Gothic Neo for Korean; Windows draws Segoe UI and the browser's Korean face (Malgun Gothic) for Hangul; Linux uses Noto Sans KR or the CJK face fontconfig picks for `lang=ko`. Every face covers all 11,172 Hangul syllables and is hinted for small sizes. (Pretendard was named first but never shipped; shipping it would add about 800 KB of woff2 for three weights of the 2,350-syllable subset, or 3 MB for the full set split by range, to every install and first load.)
- Mono: `ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace`.
- Weights 400, 500 (`font-medium`), 600 (`font-semibold`). No 700.
- The app's own sizes are tokens in `web/src/index.css` `@theme` next to Tailwind's: `text-reading` (16px), `text-label` (13px), `text-micro` (13px), `text-nano` (12px), `text-code` (13px), `text-code-sm` (12px) and `text-code-file` (12.5px), and for the lists `text-row` (14px / 20px; 16px / 22px on phones), `text-meta` (13px / 18px) and `text-list-head` (13px / 18px, 500 muted; 13px / 18px at 600 faint on phones), the only ones with a line-height companion besides the headings. The others have none, so they keep the line height around them (1.5 from the page unless the element sets one); `leading-reading` is 26px.
- **Heading levels.** Four tokens with their own line height and weight 600 (`--text-<name>--font-weight`), at least 3px apart so the level shows: `text-title-sm` 17px / 24px (a dialog's, a card's and a settings section's title; a room's, a thread's and the side chat's header name; a side panel's name), `text-title` 20px / 28px (a page's title: PageHeader, an admin page's header, a Settings page's own title, the sign-in card), `text-display` 24px / 32px, 22px / 30px on phones (an empty screen's line (`EmptyState screen`), a setup step's heading, a project's and a schedule's name, a plugin's page), `text-hero` 30px / 38px, 26px / 34px on phones (the home greeting only). A heading takes one of them, never a size of its own (`text-[1.625rem]`, `text-lg` for a section, `sm:text-*` steps). The list panels' title is `text-sm font-semibold` (15px / 600), as `components/panels/PanelFrame.tsx` sets it (18px until 2026-12-09, [the calmer chrome](decisions/20261209-ui-polish-t3-chrome.md)). Smaller labels over a group of rows (a date, 고정, 최근 기록) are not headings by size: they keep `text-list-head`, `text-meta` or `text-xs`.
- **Computers read at the phone's sizes.** The same `@theme` raises Tailwind's `text-xs` to 13px / 18px and `text-sm` to 15px / 22px on every width, so body is 15px and meta 13px on a computer too (list rows are 14px, `text-row`) (Slack's sizes; Korean reads smaller than English at the same px). `text-base` stays 16px on computers.
- **Sizes are in rem.** Each person picks a text size in Settings > 화면 > 글자 크기 (작게 90%, 기본, 크게 112.5%, 더 크게 125%, 아주 크게 140%; `web/src/lib/textSize.ts`), which sets the root font size, so every rem size follows: text, and the rows, buttons and gaps around it. The tokens and Tailwind's sizes are rem; the px in this section are at 기본. A size in a class or a style is rem too (`text-[0.8125rem]`, not `text-[13px]`). Only a picture drawn at a fixed size keeps px (the install pictures in Settings > Get the apps, a chart's axis labels, an avatar's initial). Check a new screen at 아주 크게 at 390px and 1440px: nothing goes sideways or gets cut.
- **Phone sizes come from these tokens.** Below 768px (the phone top bar and tabs; the width, not the pointer) one `@media (max-width: 767.98px)` block raises `--text-base` (17px), `--text-reading` (17px), `--text-label` (14px) and the code tokens (13px), and keeps `--text-xs`, `--text-sm` and `--text-micro` at the computer's 13 / 15 / 13px (`--text-nano` is 11px there) and steps `--text-display` (22px) and `--text-hero` (26px) down, so a screen gets its phone sizes by using the tokens: no `max-md:text-*` per element, no new `text-[Npx]`. Every screen follows it, admin included; a dense admin table hides its secondary columns below 768px (`hidden md:table-cell`) instead of shrinking its text. Page and section titles (`text-title`, `text-title-sm`) and the brand keep one size.
- **The floor.** (A list row's name is held at 16px on phones and 14px on computers, `text-row`; the floor below is for everything else.) At 390px nothing reads smaller than: body and rows 15px (`text-sm`), labels 14px (`text-label`), meta, times, hints and captions 13px (`text-xs`, `text-micro`), code 13px, badges 11px (`text-nano`). At 1440px: body 15px, list rows 14px, labels, meta, times, hints and captions 13px, code and badges 12px (`text-code-sm`, `text-nano`). An avatar's initial (aria-hidden, the name is beside it) is a glyph, not text. Code sized relative to its text (`0.85em` inline code, `0.95em` commands) is `1em` where that text is 13px (inline code in a small answer on every width; commands on phones).
- **How to check:** run a test team server with some content, then `bun web/scripts/type-audit.ts --base <address> --user <owner> --password-file <file> [--member <user> --member-password-file <file>] [--out <dir>]` (or the passwords in `TYPE_AUDIT_PASSWORD` / `TYPE_AUDIT_MEMBER_PASSWORD`; `--out` defaults to a new folder under the OS temp directory). It opens every route and overlay a phone reaches at 390×844 and a computer at 1440×900 (owner, member, signed out; `--width 390` or `--width 1440` for one), records every visible text's computed size, line height and classes, and writes `audit.csv` and `summary.md` with what is under the floor of each width. It should report 0 flagged; besides the floor it flags a row's name off the row size (`row-not-15` / `row-not-17`) and meta off 13px (`meta-not-13`). In CI, `web/test/e2e/type-scale.spec.ts` checks the main screens at 390 and 1440px the same way, and `web/test/unit/type-scale-source.test.ts` fails a one-off `text-[…]` size under 1.25rem, a per-width text size (`max-md:text-sm`) or a setting drawn by hand in Settings, Admin or the connector pages (a `text-sm font-medium text-ink` name over a `text-sm text-muted` line). Only against a test server: it saves the visible text of every screen, makes one failed sign-in per width and marks the rooms it opens as read (so the 1440 pass sees fewer unread badges; `--width 1440` alone to measure them there). A badge is `[data-badge]` or a test id ending in `-unread` or `-badge`, never any 11px text.

| Style | Computer: size / line | Phone (below 768px) | Weight | Classes | Where |
| --- | --- | --- | --- | --- | --- |
| hero | 30px / 38px | 26px / 34px | 600 -0.025em | `text-hero font-semibold tracking-tight` | The home greeting, centred. Nothing else. |
| display | 24px / 32px | 22px / 30px | 600 | `text-display font-semibold` (`tracking-tight` on a name) | An empty screen's line (`EmptyState screen`; an empty state inside a card, a pane, a dialog or a search is `text-title-sm`), a setup step's heading (Welcome, onboarding steps, the member welcome), a project's and a schedule's name on its page, a plugin's page, "page not found" and "only admins", the demo intro. |
| page-title | 20px / 28px | 20px / 28px | 600 -0.025em | `text-title font-semibold tracking-tight` | PageHeader h1, an admin page's header (`AdminPageHeader`, the plugins and connectors headers, 활동 기록), 활동 and 스킬, a person's and a group's page in Admin, Trash and Recent files, the connector consent and Slack pages, and a Settings page's own title when sections sit under it as h3 (알림, 커넥터, 사용량, 다른 AI 앱에서 쓰기, 트리나에게 허용한 것), so those sections (`text-title-sm`) sit one level below. A Settings page made of sibling sections (프로필 · 언어 · 테마, 보안·기기, 앱) has no page title: each section is `text-title-sm`. |
| auth-title | 20px / 28px | 20px / 28px | 600 | `text-title font-semibold` | The sign-in card title. |
| panel-title | 18px / 28px | 18px / 28px | 600 -0.025em | `text-lg font-semibold tracking-tight` | A list panel's title beside the rail (트리나, 대화, 프로젝트, 파일, 활동) and Admin's side list (관리): one step above its section headers. |
| dialog-title | 17px / 24px | 17px / 24px | 600 | `text-title-sm font-semibold` | Modal title, Settings' window title. |
| header-name | 17px / 24px | 17px / 24px | 600 | `text-title-sm font-semibold` | The room header's name (a DM's header has the person's title under the name in `text-xs text-muted`, as the people list), the thread's and the side chat's header, the side panel's file or deck name. |
| section-title | 17px / 24px | 17px / 24px | 600 | `text-title-sm font-semibold` | Admin Card title (`Card`, framed or flat), `SettingsSection`, the sections of a Settings page (`Section`, `PrefSection`), Admin home's sections, the sections of Connectors, Plugins and folder access, the deck progress card. Ask-card headers and home cards stay `text-sm font-semibold` (15px): they head one card's rows, not a part of the page. |
| reading | 16px / 28px | 17px / 28px | 400 | `text-reading leading-7` | Answers (.answer prose text-reading leading-7) and the user message bubble (26px on phones: max-md:leading-reading). |
| reading-room | 16px / 26px | 17px / 26px | 400 | `text-reading leading-reading` | Room messages and the message boxes (the chat composer, the room composer). |
| body | 15px / 22px | 15px / 22px | 400 | `text-sm` | Default UI text (text-sm): previews, rows, menus, inputs, table cells, card text, dialog body (in c-muted). |
| body-strong | 15px / 22px | 15px / 22px | 500 | `text-sm font-medium` | Medium button labels, the active nav item, names in tables, field values that matter (font-medium). |
| label | 13px / 1.5 | 14px / 1.5 | 500 | `text-label font-medium` | Field labels and small button labels (text-label font-medium). |
| step | 13px / 1.5 | 14px / 1.5 | 400 | `text-label` | Step rows under an answer and the folded "작업 N단계" line (text-label). |
| caption | 13px / 18px | 13px / 18px | 400 | `text-xs` | Hints under fields, meta lines, timestamps, table headers (text-xs). |
| caption-strong | 13px / 18px | 13px / 18px | 500 | `text-xs font-medium` | Banners, tabs and selected tab labels (text-xs font-medium). |
| row | 14px / 20px | 16px / 22px | read: 400, unread: 600, open: 500 | `text-row` + `font-row-read text-row-read` (read), `font-semibold text-ink` (unread) or `font-medium text-ink` (open) | Every list's rows through `components/list/List.tsx` (`ListRow`; `rowName` for rows with their own markup): the panels' chats, rooms, projects, places, notices and the phone's 대화, 프로젝트, 파일, 나 and drawer, and the panels' fixed rows on top (트리나에게 묻기, 검색, 예약 작업, 팀 스킬). Read rows are `font-row-read text-row-read` (a computer: 400 muted; a phone: 400 ink); the icon is a `ListIcon` (a bare 16px icon on a computer, a 32px round tile with an 18px glyph on a phone; people's pictures 32px). 32px high on a computer (`h-row`, `min-h-row-min`), the Trina history's rows too, 2px apart in a list panel (their names 14px / 20px on a computer: `text-row-history`, `rowName({ history: true })`; docs/decisions/20261121-trina-history-like-rooms.md), at least 48px for a ListRow on a phone (44px on touch screens wider than a phone). Sized like iOS Settings (17pt, 29pt icons, 44pt rows) and Slack's phone app (about 16px), a step down for Korean. |
| setting | 14px / 20px, line 13px / 18px | 16px / 22px, line 13px / 18px | 500 | `SettingRow` (`settingName`: `text-row font-medium text-ink`; `settingDesc`: `text-meta text-muted`) | One setting in Settings, Notifications, Admin and the connector pages (`components/settings/SettingRow.tsx`; `PrefRow` is `SettingRow inline`): its name at a list row's size, its line at meta, so a settings page reads like the lists on the same screen size. In Settings the rows sit in a `SettingsGroup` card (see Components). |
| list-heading | 13px / 18px | 13px / 18px | 500 (600 on phones) | `text-list-head font-list-head text-list-head-ink` (`ListSection`, `ListHeading`) | A section's header in a list (고정, 최근 기록, 팀 대화방, 1:1 대화, 팀/내 프로젝트, 팀 폴더, 읽음; a project's group in a filtered history). On a computer a quiet label in c-muted above the 14px rows, set apart by its ▸; its tools (filter, "+", "⋯") show on hover or keyboard focus (always on touch: `sectionTools`), rows indented under its words (`pl-row-indent`); on a phone small and grey above unindented rows, as the 대화 tab. Never letter-spaced caps; it never wraps (a long name is cut with "…"). |
| meta | 13px / 18px | 13px / 18px | 400 | `text-meta text-faint` | A list row's second line and tags (a project's "나만 · 3시간 전", a chat's project, a notice's time), a folded section's count, "더 보기" and the dates of a filtered history (`text-meta font-medium text-faint`). |
| micro | 13px / 1.5 | 13px / 1.5 | 500 | `text-micro font-medium` | Phone tab labels, date-bucket headings, read counts, kbd hints, count pills, the folder line under a team-file attachment chip (text-micro font-medium). At 400 for the chat footer line and the side chat's note. The same size as caption. |
| nano | 12px / 1.25 | 11px / 1.25 | 400 | `text-nano leading-tight` | Badges only: the unread count on the phone 대화 tab, the hidden-sheet tag in a spreadsheet preview. The smallest size in the app. |
| code-block | 13px / 20px | 13px / 20px | 400 | `text-code leading-5 font-mono` | Code blocks in answers (pre text-code leading-5) on c-code-bg, and the file panel's text editor. Stays 13px on phones: long lines scroll inside the block. |
| code-file | 12.5px / 20px | 13px / 20px | 400 | `text-code-file leading-5 font-mono` | Plain-text file preview in the side panel (text-code-file leading-5). |
| code-detail | 12px / 20px | 13px / 20px | 400 | `text-code-sm leading-5 font-mono` | Skill diffs and confirm-card details (text-code-sm leading-5), secret boxes (text-sm). |
| code-inline | 0.85em / inherit | 0.85em / inherit | 400 | `prose-code:text-[0.85em]` | Inline code in answers: 0.85em on c-subtle, rounded, px-1 py-0.5. |

## Spacing, radius, shadow, layers

Spacing is Tailwind 4's single step (`--spacing: 0.25rem`) used in multiples. The steps the app uses:

| Step | Value | Typical use |
| --- | --- | --- |
| `spacing` | 0.25rem | Tailwind's one spacing step (4px). Every p-*, m-*, gap-* and space-* class is a multiple: p-2.5 = 2.5 × 0.25rem = 10px. The app's own are the lists' (`components/list/List.tsx`; a computer's value, a phone's in index.css): `h-row` (`--spacing-row`, 32px, a panel row's height), `pl-row-indent` (`--spacing-row-indent`, 30px under a header on a computer, none on a phone), `min-h-row-min` (`--spacing-row-min`, a ListRow's least height: 32px / 48px), `size-list-icon` (`--spacing-list-icon`, 16px / 32px tile), `size-list-glyph` (`--spacing-list-glyph`, the icon in it: 16px / 18px) and `size-list-face` (`--spacing-list-face`, people's pictures in a row: 28px / 32px); the rows below are the steps it actually uses. |
| `spacing-0.5` | 0.125rem | 2px. Badge vertical padding (py-0.5), list panel row stacks (space-y-0.5), tight icon gaps. |
| `spacing-1` | 0.25rem | 4px. Icon-to-label gap in badges and copy buttons, tab strips (gap-1), small offsets. |
| `spacing-1.5` | 0.375rem | 6px. Button icon-to-label gap (gap-1.5), Field label margin (mb-1.5), list panel chat rows (py-1.5), menu items. |
| `spacing-2` | 0.5rem | 8px. Default small gap (gap-2), nav item vertical padding (py-2), toast and error-note padding. |
| `spacing-2.5` | 0.625rem | 10px. Nav item horizontal padding (px-2.5), list row icon gap (gap-2.5), ask-card header (py-2.5), small button padding. |
| `spacing-3` | 0.75rem | 12px. Card header and table cell padding (px-3, py-3), section-nav item padding (px-3), common gap. |
| `spacing-3.5` | 0.875rem | 14px. Medium button horizontal padding (px-3.5), example prompt buttons. |
| `spacing-4` | 1rem | 16px. Card body padding (p-4), page gutter on phones (px-4), ask-card body. |
| `spacing-5` | 1.25rem | 20px. Modal body and footer padding (p-5, px-5), page header vertical padding (sm:py-5). |
| `spacing-6` | 1.5rem | 24px. Page gutter from 640px (sm:px-6, sm:p-6), space between messages (space-y-6), card stack (mb-6). |
| `spacing-8` | 2rem | 32px. Chat column top and bottom padding (py-8), owner checklist spacing (mb-8). |
| `spacing-10` | 2.5rem | 40px. Home page vertical padding (py-10), sign-in page (py-10). |
| `spacing-12` | 3rem | 48px. Empty-state vertical padding (py-12). |

| Radius | Value | Use |
| --- | --- | --- |
| `radius-sm` | 0.25rem | 4px. Tailwind rounded and rounded-sm: step rows, menu items inside a menu, the skip link, inline code, image thumbnails. |
| `radius-md` | 0.375rem | 6px. rounded-md: icon buttons, badges, tabs, copy buttons. |
| `radius-lg` | 0.5rem | 8px. rounded-lg (the most used): buttons, inputs, nav items, row menus, error notes, answer options, code blocks. |
| `radius-xl` | 0.75rem | 12px. rounded-xl: toasts, attachment chips, account and composer menus, the artifact card, answer error and paused notes. |
| `radius-2xl` | 1rem | 16px. rounded-2xl: admin cards, project cards, dialogs, the sign-in card, ask and confirm cards, the search dialog; rounded-t-2xl for the phone bottom sheet. |
| `radius-3xl` | 1.5rem | 24px. rounded-3xl: the dashed queued message. The composer is 20px (`rounded-[1.25rem]`, `chat/composerBox.ts` `composerRadius`) and the user bubble 18px. |
| `radius-full` | 2147483647px | rounded-full (compiled from calc(infinity * 1px)): avatars, the send, stop and mic buttons, the switch, status dots, count pills. |

| Shadow | Value | Use |
| --- | --- | --- |
| `shadow-sm` | `0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)` | Tailwind shadow-sm (and plain shadow): the artifact card, image previews, the skip link. |
| `shadow-lg` | `0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)` | Tailwind shadow-lg: menus (role=menu, listbox), toasts. |
| `shadow-xl` | `0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)` | Tailwind shadow-xl: dialogs (Modal), the phone 나 tab's settings and bottom sheets. |
| `shadow-2xl` | `0 25px 50px -12px rgb(0 0 0 / 0.25)` | Tailwind shadow-2xl: the search dialog (Cmd/Ctrl+K). |

| Layer | z-index | Use |
| --- | --- | --- |
| z-raised | 1 | z-1: the row being dragged in a sortable list, over its neighbours (Admin › AI providers accounts). |
| z-menu | 30 | z-30: dropdown menus and listboxes (chat item menu, account menu, file menu, composer menus, the AI connection menu). |
| z-overlay | 40 | z-40: the phone full-screen side panel. |
| z-dialog | 50 | z-50: Modal (and confirm/prompt dialogs) and the search dialog, each over a bg-black/40 scrim. |
| z-toast | 60 | z-[60]: the toast stack, bottom right (full width on phones, above the tab bar or the message box). |
| z-skip | 70 | z-[70]: the "Skip to content" link when focused. |

| Breakpoint | Value | What changes |
| --- | --- | --- |
| `sm` | 40rem | 640px. sm: page gutters grow to 24px, dialogs centre instead of a bottom sheet. |
| `md` | 48rem | 768px. md: the rail and its list panel show (the phone's tabs below), the side panel sits beside the page (a full-screen sheet below). |
| `lg` | 64rem | 1024px. lg: the admin section nav turns from a horizontal strip into a 12rem column; shortcut hints (kbd) show in the 트리나 list. |

Also `@media (hover: none) and (pointer: coarse)`: inputs, textareas and selects are 16px so iOS does not zoom.

| Size | Value | Use |
| --- | --- | --- |
| rail-width | clamp(72px, 4.5rem, 88px) | The rail from md: 72px, growing with the text size up to 88px. |
| panel-width | clamp(240px, min(16.75rem, 18.6vw), 300px) | The list panel beside the rail: 268px at 1440, 240px at 1290 and below, at most 300px. Below 1052px it folds away while a thread, the room's side chat or a side panel is open. |
| section-nav-width | 12rem | w-48: the Admin section nav from lg, the Settings nav from md. |
| chat-column | `--chat-col`: `--chat-max` + 2rem | `max-w-(--chat-col)`: the chat messages and the composer (an AI chat's and a room's, with their status and typing lines), centred. `--chat-max` is 46rem (768px with the padding at 기본), or 64rem while the person chose 넓게 in Settings > 화면 > 채팅 너비 (`<html data-chat-width="wide">`, `web/src/lib/chatWidth.ts`); rem, so it grows with the text size. No full width: Korean lines over about 100 characters are hard to read ([settings groups and 화면](decisions/20261211-settings-groups-appearance.md)). |
| home-column | 720px | max-w-[720px]: the home page (greeting, composer, first-run cards). |
| content-max | 56rem | max-w-4xl: Team skills page body. Settings content uses max-w-2xl (42rem). |
| side-panel-width | min(42%, 640px) | `md:w-[var(--panel-w,min(42%,640px))]` with `min-w-[320px]`: the artifact / file / browser panel on the right, floating ([the floating right panel](decisions/20261211-right-panel-floating.md)). Resizable; the chat keeps 360px. |
| topbar-height | 3rem | h-12: the phone top bar, the chat title bar, the search input. |
| control-height | 2.25rem | h-9 (36px): medium Button and inputs (inputCls); the round send/stop/mic buttons from sm. |
| control-height-sm | 2rem | h-8 (32px): small Button. |
| touch-target | 2.75rem / 44px | Below 768px (the phone layout) every control takes taps from at least 44 × 44px (Apple's minimum; Material's is 48dp): `Button`, `IconButton`, `MenuButton`, `CopyButton`, `Tabs`' tabs and `inputCls` fields are at least 44px (`max-md:min-h-11`, buttons also `max-md:min-w-11`; an `IconButton` or `MenuButton` inside a chip or a row whose height it must not change takes `compact`: its size, and taps from a 44px box with `touch-hit`); `Switch` takes taps from a 44px box (`touch-hit`); nav rows get py-2.5. A smaller one-off control takes taps from a 44px box around its middle with `touch-hit` (index.css; the look does not change; one already placed with absolute, a field's ✕, takes `touch-hit-placed`: the same box, its place kept), where nothing is drawn over that box (a sticky header, the next row: then give it the room, or make it 44px): the top bar's buttons, a room's bell and member count, the message boxes' attach and send, an answer's actions, a code block's buttons, the steps line. Back arrows are 44px (`p-3`); rows people tap (files, mentions) are at least 44px, a message's menu rows 48px. |
| modal-width | 480px | Modal default max width (the width prop). Search dialog: max-w-xl (36rem). Sign-in card: max-w-sm (24rem); below 640px no frame (no border, fill or shadow) and the form starts near the top. Toasts: sm:w-96 (24rem). |

Motion: colour and background changes use Tailwind `transition` (150ms, `cubic-bezier(0.4, 0, 0.2, 1)`); `animate-spin` (1s) for Loader2, `animate-pulse` (2s) for the running dot and skeletons, `.dot` blink (1.2s, staggered 0.2s) for the AI's thinking dots, `animate-ping` for recording. `prefers-reduced-motion: reduce` stops all of it (`index.css`).

## Layout patterns

- **App shell** (`web/src/components/Layout.tsx`): banners stacked on top (dev mode, connection, office update, managed notices, schedule review); then the rail and its list panel (`rail/RailColumns.tsx`, hidden below 768px), `main#main` (`flex min-w-0 flex-1 flex-col`), and the side panel (`components/SidePanelFrame.tsx`; a full-screen sheet below 768px). A skip link comes first.
- **A panel on the right** (`web/src/components/floatPanel.ts`, [the floating right panel](decisions/20261211-right-panel-floating.md)): the side panel (file, artifact, Browser) and a room's or chat's column side by side (thread, side chat, room files, a chat's comments) share one frame. From 768px it floats: 12px in from the top, right and bottom, an 8px gap to the page (the divider's grab sits in it), 20px corners, `shadow-pop` (its 1px ring is the edge), the content clipped to the corners (`FLOAT_PANEL_CLIP`), and it opens with `animate-panel-in` (12px from the right and a fade, 200ms, off under reduced motion). A side panel's header is `PANEL_HEAD`: 48px, 16px / 8px padding, a `border-line-soft` hairline. Opened from a control it takes the focus, which goes back on close; Esc closes it. Below 768px it is the full-screen sheet, with the same slide-in.
- **Rail** (`web/src/components/rail/Rail.tsx`): `bg-subtle border-r border-line`; the team's logo with its name small under it (owners and admins: the team menu with Invite people and Admin), then the places, each an icon with its name under it (`text-micro`; lit: `font-semibold text-ink` on a `bg-hover` pill 32×44px; others `text-muted`): 트리나 · 대화방 · 프로젝트 · 드라이브 · 알림 (no 대화방 while the team hides its rooms; docs/decisions/20261210-rail-order.md), the phone's tab order; a place's mark (warn "?", accent dot, accent count) sits on its icon's corner and is said after its name. My photo at the bottom opens the account menu (away, status, Settings, Sign out). Touch targets are 44px.
- **List panel** (`web/src/components/panels/PanelFrame.tsx`): one list at a time beside the rail, `bg-subtle border-r border-line`; a 48px header with the place's name (15px semibold) and its own buttons, the setup row on top of every list, then the list in its own scroll (a hairline shows once it scrolls). 트리나: 트리나에게 묻기, 검색, then 고정 · 폴더 · 프로젝트 · 모든 프로젝트 · 기타 기록 and the quiet rows 예약 작업 · 팀 스킬 · 삭제한 기록 (`TrinaList.tsx`); 대화: every conversation by kind (`RoomsByKind.tsx`); 파일: 최근 파일, the team's folders, project folders, 내 파일, 휴지통; 활동: the notices. Rows 36px with a mouse, 44px on touch screens.
- **Admin and settings pages** (`web/src/pages/admin/AdminLayout.tsx`, `web/src/pages/Settings.tsx`): `PageHeader`, then `flex flex-col gap-4 p-4 sm:p-6 lg:flex-row` with the section nav (`lg:w-48 lg:flex-col`, a sideways strip below; Settings switches at `md`) and the content as `Card`s (`web/src/pages/admin/common.tsx`).
- **Chat** (`web/src/pages/Chat.tsx`, `web/src/components/chat/`): 48px title bar, its hairline only once the conversation is scrolled under it (`data-scrolled`); on a computer with the desktop app, the chat's folder chip there (`chat/FolderChip.tsx`: a quiet 32px chip with an 8px corner, no edge at rest, `hover:bg-hover`, the name cut with "…" at 208px and in full in its tooltip; only the name, never a path); messages in `mx-auto max-w-[780px] space-y-6 px-4 py-8`; the composer in the same 780px column; the 13px footer line (computers only). Home (`web/src/pages/Home.tsx`) uses a 720px column under the greeting. On phones (below 768px) Home has no cards: the greeting and the box come first, a third of the way down the screen (a grid of `minmax(0,1fr) auto minmax(0,2fr)`, so the rows hang below the box: opening the goal's next step moves nothing above it, and a long list scrolls), and under the box come quiet 44px rows without borders: the one thing for owners and admins (the setup row, or the 7-day goal with its counts as a second line, which opens its next step in place), "팀에 준비된 것" (`components/onboarding/TeamPrepared.tsx`: a skill row's tap is 써 보기 with 예시 as its own 44px target, the files row is one row, else one filled ready question) or, in the same place once that block has nothing, what people of my group often ask (`components/OftenAsked.tsx`: a small muted heading, 3 one-line rows, "Show more" opens up to 10 in place). From 768px "팀에 준비된 것" is one framed section with one row per skill (title, its one line, 예시, 써 보기) and one filled button at most; what my group often asks has no frame there either (36px rows).
- **Side panel** (`FilePanel.tsx`, `ArtifactPanel.tsx`, `BrowserPanel.tsx`): header `border-b border-line px-3 py-2` with a 16px type icon, the name (15px semibold), and 16px IconButtons; body on `bg-subtle/50` around a `bg-surface` page.
- **Phones** (below 768px): four tabs at the bottom replace the rail: 트리나 · 대화 · 파일 · 나 (`BottomTabs.tsx`). 트리나 is the same Trina list as the computer's, with "트리나에게 묻기" floating at the bottom right (it opens the new chat at `/new`); 대화 the conversations; 파일 the team folder's places; 나 the team, my photo, 활동 with its count, status and away, Settings and sign-out. Each tab label stays on one line (cut with "…" if a language's word does not fit), and 트리나's icon is Trina's star (`TrinaStar` `mono`, in the tab colours) where the product is named after its AI. Inside a room or an AI chat that page's own 48px bar (‹ back to 대화, the name without the room's mark, its actions) is the only bar and the tabs hide; the 대화 list's rows have no hairlines, and a room shows a message time only where it differs from the one above. The side panel is a full-screen sheet; a message's long-press menu is a bottom sheet with 48px rows. Below 640px dialogs are bottom sheets (`rounded-t-2xl`), controls take taps from at least 44px (the touch-target row above), hover-only actions are always visible (but a chat message's actions wait for a tap on the message, the newest answer's excepted; until then they are out of sight only, `max-md:pointer-coarse:not-focus-within:sr-only` (`UNTIL_TAP` in `chat/Messages.tsx`), so screen readers and a keyboard still reach them, and the branch switch "‹ 1 / 2 ›" always shows), and bottom padding uses `max(0.75rem, env(safe-area-inset-bottom))`.

## Components

Shared building blocks are in `web/src/components/ui.tsx`; use them rather than re-styling. Class strings below are copied from the code; long ones are cut down to the classes that carry the look (helpers such as `transition`, `whitespace-nowrap` or `min-w-0` are left out).

| Component | Implementation | Guideline |
| --- | --- | --- |
| Button | `ui.tsx` `Button` | Variants `primary` (`bg-accent text-accent-ink hover:bg-accent-hover`), `secondary` default (`border border-field-border bg-surface text-ink hover:bg-hover`), `ghost` (`text-muted hover:bg-hover hover:text-ink`), `danger` (`border border-danger/70 bg-surface text-danger hover:bg-danger-soft`), `ghost-danger` (`text-danger hover:bg-danger-soft`: a quiet destructive action beside others that deletes, removes or discards something: Delete on a project, turning off a skill-manager grant); base `inline-flex items-center justify-center gap-1.5 rounded-lg font-medium`; `md` `h-9 px-3.5 text-sm`, `sm` `h-8 px-2.5 text-label`, both at least 44 × 44px below 768px (`max-md:min-h-11 max-md:min-w-11`); `busy` shows Loader2 and sets `disabled` + `aria-busy`; disabled 50 %. One primary per view; dialog footers: ghost Cancel, then primary or danger. A row of buttons ends with its primary, on the right (dialogs, cards); stacked full width on a phone, the primary is on top. When the stack and the row differ, the page holds the phone's order (the primary first) and the row is reversed from `sm` (`flex-col sm:flex-row-reverse`): keyboard and screen-reader order then follow the stack (WCAG 2.4.3), and on a computer Tab starts at the primary on the right. Do not recolour a variant with `className`: classes are not merged, and `.text-muted` is emitted after `.text-danger`, so `variant="ghost" className="text-danger"` renders grey; use `ghost-danger`. Red is for destructive actions only. A plain "no" (Deny on a permission or confirmation card, Skip, Reject of a teammate's skill suggestion, which keeps their file) is neutral, like Claude Code's "No": `ghost` beside a primary, or `secondary` when it stands alone. Focus is the global ring. |
| IconButton | `ui.tsx` | `inline-flex items-center justify-center rounded-md p-1.5 text-muted hover:bg-hover hover:text-ink disabled:opacity-40 max-sm:p-2 max-md:min-h-11 max-md:min-w-11` (the icon keeps its size; `compact` in a chip or a row: its size, and taps from a 44px box with `touch-hit`); `label` is required: its name (aria-label) and its tooltip (below), never the browser's `title`; `tip="…"` other words for the tooltip when the icon needs more than its name (they describe the button); `tip={false}` only inside a `Tooltip` of its own; `danger` makes the hover red (`hover:bg-danger-soft hover:text-danger`) for Delete. CopyButton: 12px `text-faint`, Check in `text-ok` + "Copied" for 1.5s, the tooltip when it shows no words; with `html` (an answer) it puts formatted text beside the plain text (`lib/richCopy.tsx`, `lib/clipboard.ts`). |
| Tooltip | `Tooltip.tsx` | `<Tooltip label="…"><button aria-label="…" /></Tooltip>` around one element (it keeps its ref and handlers); `description` when the tip adds words the element's name lacks (it is then `aria-describedby`). A small `bg-ink text-surface text-xs` label (light in dark mode) in a portal, above the element (below near the top edge, kept in the window); after 300 ms of a resting mouse, at once on keyboard focus (`:focus-visible`: not after a click, nor when a dialog opened by a click focuses its close button); gone on leave, click, blur, Esc and scroll; never on touch or without a fine pointer; not while the element's menu is open, nor while the element shows the same words (a button whose words `@max-2xl:hidden` hides gets it only then). Every icon-only control has one (`IconButton` and `CopyButton` by themselves, `MenuButton`; a `<button>`, `<a>`, `Link` or `Button` with only icons is wrapped), and an icon that means something says it there instead of in `title` (Lock: "읽기 전용: 볼 수만 있어요"). `title` stays for the full text of a cut-off name; a control inside an element with a `title` says `title=""`, or the browser shows that one beside the tooltip. `bun run check:tooltips` (part of `check:docs`, `web/scripts/check-icon-tooltips.ts`) fails on an icon-only control without one; `{/* no-tooltip: <reason> */}` on the line above opts one out. |
| Input, select, textarea | `ui.tsx` `inputCls` | `h-9 w-full rounded-lg border border-field-border bg-surface px-3 text-sm text-ink outline-none placeholder:text-faint focus:border-accent focus:ring-1 focus:ring-accent disabled:opacity-60 max-md:min-h-11`; text 16px below 768px and on touch screens (index.css), so iOS Safari does not zoom in on focus; textarea adds `h-auto min-h-16 resize-y py-2`. A field framed by its form (edit-message and queued-message forms) puts the edge and focus on the form (`border-field-border`, `has-[textarea:focus]:border-accent has-[textarea:focus]:ring-1 has-[textarea:focus]:ring-accent`) and the text area inside takes `border-0 focus:ring-0!` (`!`: the input's own ring is emitted later and would win). |
| Field | `ui.tsx` | Label `text-label` medium above (`mb-1.5`); hint 13px `text-faint`; error 13px `text-danger` with `role="alert"`, `aria-invalid`, `aria-describedby`. |
| Switch | `ui.tsx` | A real checkbox (`peer sr-only`) and a 36×20 track: off `bg-field-border` with a white 16px knob; on `bg-accent` with the white knob in light (as in Claude's apps; 3.71:1) and a `bg-accent-ink` knob in dark (`dark:peer-checked:after:bg-accent-ink`; white would be 2.85:1 on the dark accent); focus outlines the track 2px outside it (`outline-offset-2`), so it shows on the accent too. For settings that apply at once. `hideLabel` keeps the label for screen readers only where the row already names the thing (the tool switches of an external service). |
| Checkbox, answer options | `pages/Files.tsx` `CheckBox`, `chat/AskCard.tsx` | Native inputs with `accent-[var(--c-accent)]`; options are rows `rounded-lg border px-3 py-2 text-sm`, picked `border-accent bg-accent-soft`. |
| Tabs | `ui.tsx` `Tabs` | `role="tablist"`; tab `rounded-md px-2.5 py-1 text-xs font-medium`, at least 44px tall below 768px; selected `bg-ink text-canvas`, others `text-muted hover:bg-hover`. |
| Badge | `ui.tsx` | `inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-micro font-medium`; tones neutral (`bg-subtle text-muted`), accent, warn, danger, ok (ink on its soft fill). Mappings: integration connected/needs_auth/error = ok/warn/danger (`lib/integrations.ts`), owner and admin = accent, member = neutral. The word is the status. |
| PageHeader | `ui.tsx` | `border-b border-line px-4 py-4 sm:px-6 sm:py-5`; title `text-title font-semibold tracking-tight`; description 15px `text-muted`; actions right. |
| Settings group | `components/settings/SettingsGroup.tsx` `SettingsGroup` | The card of a group of settings (Settings › 프로필, 화면, 알림 through `PrefSection`): `@container rounded-xl border border-ink/8 bg-ink/2 divide-y divide-ink/6`, every direct child `px-4`. A `SettingRow` inside it has no hairline of its own, `py-3`, and is a grid: the name and line on the left, the control on the right from 512px of the card's width (`@lg:grid-cols-[minmax(0,1fr)_auto]`), under the name below that; a switch (`inline`) stays on the right; a text field or select (`divided`) is 288px (`@lg:w-72`). A block that is not a row (a radio list, a list of rooms) goes in as a child and lines up by the same padding. Section titles stay above the card (`text-title-sm`, line `text-meta text-muted`). [Decision](decisions/20261211-settings-groups-appearance.md). |
| Theme cards | `components/settings/ThemeCards.tsx` | Settings › 화면's theme: three `role="radio"` cards in one `radiogroup` (one tab stop; arrows, Home and End move and pick), `grid grid-cols-3 gap-3` (`gap-2` on phones), each `rounded-xl border border-ink/8 bg-ink/2 p-2` with a 16:10 picture (`rounded-lg`, a sidebar, a bubble, two lines and the message box with the `bg-accent` send dot, drawn with spans in fixed neutral colours so a dark card stays dark on a light page; 시스템 is light with its right part dark) and a 14px label that wraps (`break-keep`); chosen: `ring-2 ring-accent bg-accent-soft`, label `font-medium text-ink`. |
| Segmented choice | `components/settings/Appearance.tsx` (채팅 너비) | Two or three short choices of one setting on the right of its row: a `radiogroup` track `rounded-lg border border-ink/8 bg-ink/4 p-0.5`, each `role="radio"` `h-8 min-w-16 rounded-md px-3 text-sm`, chosen `bg-surface font-medium text-ink shadow-sm`, others `text-muted hover:text-ink`; one tab stop, the arrows move and pick. |
| Card, SecretBox | `pages/admin/common.tsx` | `mb-6 rounded-2xl border border-line bg-surface`; header `border-b border-line px-4 py-3` (15px semibold title, 13px `text-muted` description, actions); body `p-4`. No shadow. `flat`: below 768px no frame, a section that ends in a hairline (header and body without padding; Admin › Members' sections, like its team invite link), where cards would stack frame on frame on a phone. SecretBox: `rounded-lg border border-line bg-subtle px-3 py-2`, mono, a `text-warn` note. |
| Table | `pages/admin/Members.tsx`, `Usage.tsx`, `Folders.tsx` | `w-full text-sm`; header row `text-left text-xs text-faint` with cells `py-2 pr-3 font-medium`; body cells `py-2 pr-3`, body `divide-y divide-line`; secondary columns `hidden md:table-cell` in 13px `text-muted`; empty values "—"; ghost sm buttons for row actions. |
| File row | `pages/Files.tsx` `FileRow` | Checkbox (on phones none until a long press selects a row; then the boxes and select all come back), 17px type icon (folders `text-accent-text`, files `text-muted`), name truncating in the free width, 13px date and size from 640px, a menu button shown on hover; selected `bg-accent-soft/60`; read-only Lock 12px; badges Conflict copy (warn), Download only (neutral). |
| Modal, confirm and prompt dialogs | `ui.tsx` `Modal`, `DialogHost`, `confirmDialog`, `promptDialog`, `useFocusTrap` | Scrim `bg-scrim` (black 40 %, 60 % in dark), `z-50`; panel `bg-surface rounded-2xl shadow-pop`, 480px by default, a bottom sheet below 640px; header with no rule under it, the title 20px in from the top and side (`pt-4 pl-5`, the close X's box centred on it; 17px semibold, close X 18px), body `p-5`, footer `border-t px-5 py-3`. Focus is trapped and returned; Esc closes the top dialog. |
| Menu | `nav/AccountMenu.tsx`, `pages/Files.tsx`, `chat/Composer.tsx`, `rooms/MenuButton.tsx` | `role="menu"`, `rounded-lg` or `rounded-xl border border-line bg-surface p-1 shadow-lg z-30`; items `flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-hover`, destructive last in `text-danger hover:bg-danger-soft`; unavailable items disabled at 40 % with the reason. Arrow keys move through the items (Home / End to the ends), Esc closes and gives the keyboard back to the button. A "…" with a few actions reuses `rooms/MenuButton.tsx` (a room message's menu; the file panel's ⋯ on phones), which is a bottom sheet on phones (`rounded-t-2xl`, 48px rows, scrim `bg-scrim`). |
| Toast | `ui.tsx` `Toaster`, `store/ui.ts` | Bottom right (`sm:w-96`); on phones full width and 8px above the highest bottom bar (the tab bar, a message box: marked `data-bottom-bar`), `rounded-xl border px-3 py-2.5 text-sm shadow-lg`; info on `bg-surface`, success/warn/error as ink on soft fill with a 30 % border; optional underlined action (Undo); errors `role="alert"`. A toast that announces finished work may carry a small picture on the left (`image`: the intro deck's cover), a quiet second line (`detail`) and one primary button (`action.primary`: [열기]); still one action at most. |
| Banners | `Layout.tsx`, `OfficeUpdateBanner.tsx`, `ManagedNoticesBanner.tsx`, `ScheduleReviewBanner.tsx` | Full width, centred, `px-3 py-1`/`py-1.5`, 13px medium, 14px icon; warn for dev mode, schedule review and warning notices; danger for critical notices; the connection banner (reconnecting, then offline after 30 s) is neutral, `border-b border-line bg-subtle text-muted` with a spinner or WifiOff, because a dropped connection usually passes by itself and there is nothing to fix on the screen; `bg-accent-soft text-accent-text` for the office update and info notices. A note inside a page is not a banner: `SkillIssues.tsx` uses `rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn`. |
| Loading | `ui.tsx` `Spinner`, `Skeleton`; `chat/Messages.tsx` | Spinner: 16px Loader2 + words in `text-faint`, `role="status"`. Skeleton: `h-4 rounded bg-subtle animate-pulse`. Thinking: three 6px `.dot`s and "Thinking…". |
| Empty state | `ui.tsx` `EmptyState` | Centred, `px-6 py-12`; a 26–28px icon in `text-faint` (22px in the Team skills lists); the line `text-title-sm font-semibold` (17px), or `text-display` (24px, 22px on phones) with `screen` when the empty state is the whole page (an empty folder, no projects yet, not found); 14px `text-muted` body or a small button. |
| Error note | `ui.tsx` `ErrorNote` | `role="alert"`, `rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger` with a secondary sm "Try again". For a real problem: the server answered with an error, an action failed. Not for the connection. |
| Load error, calm notice | `LoadError.tsx` `LoadError`, `CalmNotice` | A list or section that could not be read for the connection (`isConnectionError`: no answer, or the relay's 502–504): `role="status"`, `rounded-lg border border-line bg-subtle px-3 py-2.5 text-sm text-ink`, a 16px WifiOff in `text-muted`, "Can't connect right now.", a `text-xs text-muted` line with a 12px spinner "Reconnecting…", and a secondary sm "Try again". It reads again by itself (2, 4, 8, 15, then every 30 s while the page is visible; at once when the page shows, the browser is online or the live connection is back) and goes when a read works; "Try again" shows a 14px spinner in the button while its read runs, and stays enabled. One place says it: while the connection banner or the message box's "not sent" line says it, or another place on screen does (the page's before a list panel's, `minor`), a quiet 16px `text-faint` spinner named "Reconnecting…" only. Any other failure: the red ErrorNote (`soft`, a part that is extra on its page: the calm notice with "Couldn't load this."). The message box's "not sent" is the same notice with its own sentence; the text stays in the box and is never sent by itself. |
| Avatar | `nav/AccountMenu.tsx`, `chat/Messages.tsx` | Account: my 32px photo at the bottom of the rail in a 44px round button (`Avatar.tsx`: without a photo, `bg-hover` with the initial in semibold `text-muted`). Assistant: 28px `bg-accent-soft text-accent-text` with Sparkles 15px. The AI as someone in a room (`rooms/AiFace.tsx`: beside its answers, on its status line, in the "@" menu, on an Inbox row, on the AI chat's pinned row of the rooms list): where the product is named after its AI (`PRODUCT_NAMED_AFTER_AI`), Trina's star (`TrinaStar.tsx`, the trina.app mark: orange gradient `#FFB060` → `#FF7A1A`, the same in both looks) on the neutral circle of a person without a photo, `bg-hover` (32px circle with a 22px star, 22/16 in the menu, 36/26 on the Inbox row, 40/28 on the rooms list), and the 14px star alone in the "트리나 답변" head of a shared answer; elsewhere Sparkles on `bg-accent-soft text-accent-text`. The other AI sparkles (the phone's AI tab, Files' "AI에게 묻기", skills) are actions and stay. Artifact tile: 36px `rounded-lg bg-accent-soft`. |
| User message | `chat/Messages.tsx` `UserMessage` | Right-aligned `max-w-[85%] rounded-3xl bg-subtle px-4 py-2.5 text-reading leading-7`; attachment chips above (`rounded-xl border`; team files `border-accent/30 bg-accent-soft`); actions on hover (on phones after a tap on the message). |
| Assistant message | `chat/Messages.tsx`, `Markdown.tsx` | 28px avatar; `.answer prose` 15/28; code blocks dark (`bg-code-bg text-code-ink`, 13/20 mono); artifact cards `rounded-xl border bg-surface px-3 py-2.5 shadow-sm`; a team file the answer names is a link in the sentence (`text-accent-text` underlined, a FileText icon at the text's height) that opens the preview panel, with no frame or button of its own; paused, stopped, error and memory notes; actions on hover with the model name (the newest answer's always; on phones an older one's after a tap). |
| Steps (tool steps, sub-tasks) | `chat/Steps.tsx`, `shared/src/step-labels.ts` | Rows `text-label text-muted`: status icon (Loader2, Check `text-ok`, CircleAlert `text-danger`, CirclePause, CircleStop, Info), kind icon `text-faint`, label, counts in 13px `text-faint`; paused and stopped are also written out. Live: last four steps; done: folded to "N steps". A sub-task is one row with "N tool uses · time" that opens its own steps under `ml-6 border-l border-line pl-3`; while running, its latest step shows beneath it. |
| Ask card | `chat/AskCard.tsx` | The AI's own question: `rounded-2xl border border-line`; header `bg-subtle px-4 py-2.5 text-sm font-semibold` with MessageCircleQuestion in `text-accent-text`; options as radios or checkboxes, own-answer textarea (no line about secrets); footer Skip (ghost) and Answer (primary). Radios are for real choices only: a server yes/no is two buttons (Confirmation cards). |
| Confirmation cards | `chat/AskCard.tsx` (`origin: 'server'`, `browser_site`, `SkillPreview`, `Details`); `server/src/chat/turn.ts`, `server/src/integrations/connections/tools.ts`, `server/src/skills/text.ts`, `server/src/chat/schedule-review.ts` | One warn frame (`rounded-2xl border border-warn/40 px-4 py-3`), no header band: a small `text-xs font-medium text-warn` line with ShieldAlert ("확인해 주세요"), or Globe for an address, then the question. A yes/no (two options, the first is the yes): what it lets happen as plain lines (the fields as name and value, the text under its label with a 2px `border-line` rule beside it and "전체 보기" when long) and two buttons, the no `ghost` and the yes `primary` ([허용 안 함] [이번만 허용]), no radios and no Skip. Three choices as buttons (`buttons`: a room's change card; the address and dev-environment cards; `ChoiceRow`) are shown in the yes/no card's order, the quiet "no" first and the main one last, on the right: `ghost` / `secondary` / `primary` ([허용 안 함] [이 방에서는 항상 허용] [이번만 허용]); in the page the main one comes first, so below `sm` they stack full width in reading order with the main one on top, and from `sm` the row is reversed (`flex-col sm:flex-row-reverse`). A failed answer's reason comes after them (under the row), then the card's `note` (`text-xs text-muted`, right-aligned from `sm`). Any other question with three or more options keeps radios and Answer. Address and dev-environment site: Deny (ghost: a neutral "no", not red) / Always allow (secondary) / Allow once (primary). Connection: what the AI wants to do at which service, "Check everything it sends, and where it goes, below", a Details box with every character (fields, full text, long random-looking parts marked `bg-warn-soft text-warn`), Send / Don't send. Wider audience: what was read, where it goes, how many can see it, Save / Don't save. Team skill: the diff (added `bg-ok-soft text-ok`, removed `bg-danger-soft text-danger`). Schedule review: a task made without its card stays paused until checked. Only the card's own options count. |
| Composer | `chat/Composer.tsx`, `composer/ComposerShell.tsx` | `rounded-[1.25rem]` (20px) `border border-composer-edge bg-surface shadow-composer` (the ink at 14 %), focus-within `border-composer-edge-focus` (28 %): a frame, not a form field, so a quiet edge; after the keyboard moved focus there (`<html data-input="keyboard">`) also the 2px accent ring (>= 3:1). Its hint is `placeholder:text-placeholder` (the ink at 45 %). The row's controls are one size (`composerControl`, `composerIconControl`): 32px high with an 8px corner (attach, the AI picker's button, the mic, the who-sees chip, the Auto pill; the AI picker's panel is 480px wide) ([the composer, round 2](decisions/20261211-ui-polish-composer.md)), a file dragged over it `border-accent ring-2 ring-accent/30`; 15px text (17px on phones); chips. Every message box is one frame (QA TC-1400): the text on top and one row under it inside the frame (`chat/ComposerToolbar.tsx`, `px-2 pt-1 pb-2`, shared by the AI chat's box, a room's box on a computer and the ✦ side chat): attach (Plus 19px; a room's clip) and the box's quiet choices (a team project's who-sees chip) on the left, the engine picker, the mic (Mic 18px) and send on the right. Nothing sits under the frame but a computer's 13px note. From 768px send is a quiet key (ArrowUp 18px in a 32px `rounded-lg` button; a return-key icon was not read as send). Below 768px the send key is the round `bg-accent text-accent-ink` ArrowUp (`bg-subtle text-faint` while there is nothing to send), since Enter makes a new line there; a box with nothing but attach and send (no engine picker, no chip) is one line like a room's box: attach left of the text, the mic and send right of it. Stop: `bg-ink text-canvas`. |
| Search dialog | `SearchDialog.tsx` | Top-aligned at 12vh, `max-w-xl rounded-2xl bg-surface shadow-2xl`, 48px borderless field, results as a listbox with the selected row `bg-hover`. |

## Iconography and logo

- Icons: Lucide (`lucide-react` 1.54.0), 2px stroke on a 24px grid, colour from the element's text token (`text-muted` default, `text-faint` decorative, `text-accent-text` for folders, team files and New chat, status inks for status). Sizes: 13px step rows and answer actions, 14px buttons and menus, 15px admin nav, 16px panel headers and list panel rows, 18px dialogs and composer, 20px phone top bar, 26–28px empty states. Icons next to text are `aria-hidden`; icon-only controls need a translated label, shown as their tooltip. No emoji, no other icon set.
- Mark: the logo files and the brand guide are in `editions/trina/branding/logo/` (since 2026-11-16 the light mark is primary: ink facets `#14110f` under a Signal Orange top `#ff5b1f`; the dark mark only on dark backgrounds). App icon and `web/public/favicon.svg`: that light mark on a light paper tile (`#fbf9f4` → `#efe9de`, hairline edge), written by `editions/trina/branding/logo/make.py`. In the app: at the top of the rail, the team's name small under it, while the team has no logo of its own; 28px `rounded-lg` beside the 20px name on the sign-in page. Wordmark files (mark + "Trina AX" as outlines) are in the logo folder; in the app the name is set in type. In rooms @트리나 wears the trina.app star instead (`TrinaStar.tsx`, see Avatar), not this tile mark. PNGs in `web/public/icons/` are rendered from the SVG by `web/scripts/make-icons.ts` (maskable and Apple touch icons full-bleed on the logo's own tile, its gradient read from the SVG); the desktop icon is `desktop/build-resources/icon.png`. A team's own logo shows only at the top of the computer's rail (since 2026-11-07; the old sidebar's header before); the tab, `/favicon.ico`, home-screen and installed-app icons stay the product's.

## Copy and languages

- Korean in 해요체: polite, plain, from the person's side ("채팅을 삭제했어요.", "첫 대화를 시작해 보세요."). Not 합니다체, in the app and in what the server sends (errors, notices, cards, the relay's pages, the office Mac's helper and command line). The older 합니다체 wording of chat errors, default error texts and engine steps stays in `shared/src/api/errors.ts` and `shared/src/step-labels.ts` (`LEGACY_KO…`) only so that answers saved before still match and change language.
- The person's words, not the system's: team folder, my folder, team skills, owner / admin / member, AI (or the AI's name: Claude, ChatGPT), connected app (ko 연결한 서비스). No internal names (mycel, turn, tool ids) in UI copy, and no developer words on the screens members see: not "engine", "MCP", "connector", "provider" (say "AI company"), "token" or a raw model id or folder path. Say the outcome: who can open it, who can edit, only you. Admin keeps the precise words where an expert needs them (the address form of a connection, an AI account's details), and so do steps that name another app's own command or menu (Claude Code's `/mcp`, Claude's Settings › Connectors). Chat errors, the AI's cards and step labels still use some of these words; the second plain-words change replaces them. The Settings and Admin pages for these have one name each (AI accounts, Connected apps, Use from other AI apps); the container says whose (docs/DECISIONS.md "Plain words for members").
- Errors of an action (a save, a delete) say what happened and how to fix it: "Couldn't reach the team server. Check your connection and try again." / "팀 서버에 연결하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요." Show server errors through `errorText(e, locale, t('error.network'))` (`web/src/lib/api.ts`; the third argument is the text for when the server can't be reached).
- A read that fails for the connection is not an error to fix: `LoadError` says "Can't connect right now." / "지금 연결이 안 돼요." and what is being done ("Reconnecting…" / "다시 연결하는 중…"), calmly, and tries again by itself; a place keeps its error until a read works, so the notice does not flicker. Red is for real problems the person must act on and for destructive confirmations (docs/DECISIONS.md "How we show errors").
- Confirmations ask a question and state the consequence ("Delete this chat?" + what happens).
- English in sentence case; an ellipsis character "…" for in-progress text; " · " between meta parts; no emoji, no exclamation marks.
- Never ask for secrets in chat; free-text answers to the AI always carry "Don't give the AI passwords or verification codes."
- The product name comes from `PRODUCT` (`{product}` in strings).
- Six locales for every app-owned string (en, ko, id, ja, es, zh): `web/src/i18n/*.ts` and the server's `t(ko, en, id, ja, es, zh)` tables; `bun run check:i18n` must report 0 issues. Plurals: ICU in en, ja, es and zh; a plain `{n}` in ko and id. Korean wraps between words (`:lang(ko) body { word-break: keep-all }`).

## Accessibility

- Focus: `:focus-visible { outline: 2px solid var(--c-accent); outline-offset: 2px }` everywhere (base layer). An item inside a box that cuts what is drawn outside it (a tab list that scrolls sideways, a menu) draws it inside: `focus-visible:-outline-offset-2`. A page whose length changes with a tab (Activity) keeps the scroll bar's room (`[scrollbar-gutter:stable]`), so a short tab does not move the centered column. Framed fields show focus on the frame instead: a 2px accent edge (`focus:border-accent focus:ring-1 focus:ring-accent`, the 1px border plus a 1px ring; at least 3:1, see Contrast). Files search uses `focus-within`, the edit forms `has-[textarea:focus]`. The composer is the exception: focused, its edge turns `--c-faint` (1px, 5.55–5.82:1 on c-surface, 1.5:1 against its resting edge) with no accent, like Claude's message box; the caret shows where typing goes. Do not use a translucent glow (`ring-accent/25` was about 1.4:1).
- Fields: the edge of every text field, select and text area at rest is `--c-field-border` (at least 3:1), never `--c-line`; it is thinner and a different colour from the focused edge. In the Trina light theme `--c-field-border` and `--c-accent` have the same luminance, so focus there is told by the colour and the 2px width, not by lightness.
- Keyboard: Cmd/Ctrl+K search, Cmd/Ctrl+Shift+O new chat, Esc closes the top dialog, else the side panel. Dialogs trap Tab and return focus to their opener (`useFocusTrap`). A skip link is the first focusable element.
- Screen readers: labels on icon-only controls; `role="alert"` for errors, `role="status"` for live status; toasts and the answer status line are polite live regions (`AnnounceProvider`); step states are written out.
- Touch: below 768px every control takes taps from at least 44 × 44px (the shared parts are that big, one-offs use `touch-hit`; `web/test/e2e/phone-targets.spec.ts` measures the main phone screens); 16px fields below 768px and on touch screens (the message boxes 17px); row actions visible without hover.
- Reduced motion is honoured globally.
- Contrast: see the table above; do not introduce text lighter than `--c-faint` or text in `--c-accent` (use `--c-accent-text`).

## Using this outside the React app

Server-rendered pages without React (for example the hosting operators' console, which is server-rendered HTML outside this repository) port the look with plain CSS:

1. Declare the variables. Use the `.dark` class when the page has a theme switch, or the media query to follow the system:

```css
:root {
  --c-canvas: #fcfbf8;
  --c-surface: #ffffff;
  --c-subtle: #f6f2ea;
  --c-hover: #eee8dd;
  --c-line: #e9e3d8;
  --c-line-strong: #8c8378;
  --c-field-border: #8c8378;
  --c-ink: #14110f;
  --c-muted: #514b45;
  --c-faint: #6b645d;
  --c-accent: #e8521a;
  --c-accent-hover: #ff5b1f;
  --c-accent-ink: #14110f;
  --c-accent-soft: #fdf0e8;
  --c-accent-text: #b8380a;
  --c-danger: #b42318;
  --c-danger-soft: #fdecea;
  --c-warn: #8a5300;
  --c-warn-soft: #fdf3e2;
  --c-ok: #2f7a4f;
  --c-ok-soft: #e8f3ec;
  --c-code-bg: #14110f;
  --c-code-ink: #f6f2ea;
  --c-shadow: 0 1px 2px rgb(20 17 15 / 0.04), 0 10px 30px -10px rgb(20 17 15 / 0.14);
}

/* dark: on <html class="dark">, or put the same block in @media (prefers-color-scheme: dark) { :root { … } } */
.dark {
  --c-canvas: #0e0c0b;
  --c-surface: #171412;
  --c-subtle: #1d1916;
  --c-hover: #26211d;
  --c-line: #2c2723;
  --c-line-strong: #6f665d;
  --c-field-border: #776e64;
  --c-ink: #f6f2ea;
  --c-muted: #b3aaa0;
  --c-faint: #958c82;
  --c-accent: #ff6a33;
  --c-accent-hover: #ff8352;
  --c-accent-ink: #14110f;
  --c-accent-soft: #2b1a11;
  --c-accent-text: #ff8a5c;
  --c-danger: #ff8b7e;
  --c-danger-soft: #34190f;
  --c-warn: #f0b45a;
  --c-warn-soft: #2e2312;
  --c-ok: #7fcf9a;
  --c-ok-soft: #16271c;
  --c-code-bg: #0a0908;
  --c-code-ink: #f6f2ea;
  --c-shadow: 0 1px 2px rgb(0 0 0 / 0.4), 0 10px 30px -10px rgb(0 0 0 / 0.6);
}
```

2. Set the type: `body { font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", Roboto, system-ui, sans-serif; background: var(--c-canvas); color: var(--c-ink); -webkit-font-smoothing: antialiased }`, 15px/22px UI text, weights 400/500/600, and the focus rule from Accessibility.

3. Build the shell. A minimal side navigation for a small operator tool (the app itself uses the rail and a list panel, see Layout patterns):

```html
<div class="shell">
  <nav class="side" aria-label="Main">
    <a class="brand" href="/"><img src="/favicon.svg" alt="" width="24" height="24"> Trina AX</a>
    <a class="nav active" href="/customers" aria-current="page">Customers</a>
    <a class="nav" href="/servers">Servers</a>
  </nav>
  <main class="page">
    <header class="page-header"><h1>Customers</h1><p>One line on what this page is for.</p></header>
    <section class="card"><header><h2>Active</h2></header><div class="card-body">…</div></section>
  </main>
</div>
```

```css
.shell { display: flex; min-height: 100vh }
.side { width: 16rem; flex-shrink: 0; background: var(--c-subtle); border-right: 1px solid var(--c-line); padding: 1rem 0.5rem; display: flex; flex-direction: column; gap: 0.125rem }
.brand { display: flex; align-items: center; gap: 0.5rem; padding: 0 0.5rem 0.5rem; font-size: 17px; font-weight: 600; letter-spacing: -0.025em; color: var(--c-ink); text-decoration: none }
.brand img { border-radius: 0.375rem }
.nav { display: flex; align-items: center; gap: 0.625rem; border-radius: 0.5rem; padding: 0.5rem 0.625rem; font-size: 15px; line-height: 22px; color: var(--c-ink); text-decoration: none }
.nav:hover, .nav.active { background: var(--c-hover) }
.nav.active { font-weight: 500 }
.page { flex: 1; min-width: 0 }
.page-header { border-bottom: 1px solid var(--c-line); padding: 1.25rem 1.5rem }
.page-header h1 { margin: 0; font-size: 20px; line-height: 28px; font-weight: 600; letter-spacing: -0.025em }
.page-header p { margin: 0.25rem 0 0; font-size: 15px; color: var(--c-muted) }
.card { margin: 1.5rem; border: 1px solid var(--c-line); border-radius: 1rem; background: var(--c-surface) }
.card > header { border-bottom: 1px solid var(--c-line); padding: 0.75rem 1rem }
.card > header h2 { margin: 0; font-size: 17px; line-height: 24px; font-weight: 600 }
.card-body { padding: 1rem }
.btn { display: inline-flex; align-items: center; gap: 0.375rem; height: 2.25rem; padding: 0 0.875rem; border-radius: 0.5rem; font-size: 15px; font-weight: 500; border: 1px solid var(--c-field-border); background: var(--c-surface); color: var(--c-ink) }
.btn:hover { background: var(--c-hover) }
.btn-primary { background: var(--c-accent); border-color: transparent; color: var(--c-accent-ink) }
.btn-primary:hover { background: var(--c-accent-hover) }
.input { height: 2.25rem; width: 100%; border-radius: 0.5rem; border: 1px solid var(--c-field-border); background: var(--c-surface); padding: 0 0.75rem; font-size: 15px; color: var(--c-ink) }
.input:focus { outline: none; border-color: var(--c-accent); box-shadow: 0 0 0 1px var(--c-accent) }
@media (max-width: 767px) { .side { display: none } }
```

Below 768px add a 48px top bar with a menu button that opens the side navigation over the page (the app itself has tabs at the bottom, see Layout patterns). Use Lucide icons (any Lucide distribution; 2px stroke) and the six-locale copy rules above. The desktop app's welcome screens and browser toolbar (`desktop/src/ui/ui.css`) are an existing plain-CSS port with the same values under their own names: `--bg` = c-canvas, `--panel` = c-surface, `--chrome` = c-subtle, `--hover` = c-hover, `--text` = c-ink, `--field-border`, `--accent`, `--accent-ink` (text on the accent), `--accent-text` (the accent as text), `--danger`, `--warn` and `--warn-bg` = c-warn-soft; the focus ring is the accent (warm black on the accent frame while the AI drives). It follows the system theme and keeps its own font stack, which names Malgun Gothic. The office Mac's helper page (`server/src/office/helper.ts`, the certificate install steps) is a smaller port of the same values.

## Core neutral theme (overridden)

`web/src/index.css` holds the core product's neutral green theme; `web/src/theme.edition.css` is imported after it and replaces every `--c-*` value for Trina. Do not edit the core values to change Trina's look; edit the edition file.

| Token | Core light | Core dark |
| --- | --- | --- |
| `--c-canvas` | `#faf9f6` | `#1b1a18` |
| `--c-surface` | `#ffffff` | `#232220` |
| `--c-subtle` | `#f3f1ec` | `#2b2a27` |
| `--c-hover` | `#ebe8e1` | `#34322e` |
| `--c-line` | `#e2ded5` | `#3b3934` |
| `--c-line-strong` | `#8f887c` | `#8a8478` |
| `--c-field-border` | `#8b8478` | `#857f74` |
| `--c-ink` | `#1f1d1a` | `#ece9e3` |
| `--c-muted` | `#57524a` | `#c2bcb1` |
| `--c-faint` | `#6e685e` | `#a39d92` |
| `--c-accent` | `#2c6a59` | `#6fc3a7` |
| `--c-accent-hover` | `#23574a` | `#8dd3bb` |
| `--c-accent-ink` | `#ffffff` | `#0f201a` |
| `--c-accent-soft` | `#e3efe9` | `#213a31` |
| `--c-accent-text` | `#245a4b` | `#8dd3bb` |
| `--c-danger` | `#b42318` | `#ff8a7a` |
| `--c-danger-soft` | `#fdecea` | `#3d1f1b` |
| `--c-warn` | `#8a5a00` | `#f2c66d` |
| `--c-warn-soft` | `#fdf3dc` | `#3a2f17` |
| `--c-ok` | `#1d6b3a` | `#7fd69c` |
| `--c-ok-soft` | `#e5f3e9` | `#1d3324` |
| `--c-code-bg` | `#1e1d1b` | `#141311` |
| `--c-code-ink` | `#ece9e3` | `#ece9e3` |

In the core theme `--c-field-border` is 3.52 / 3.70 / 3.28:1 on canvas / surface / subtle (light) and 4.38 / 4.00 / 3.61:1 (dark; lightened from `#7b766b`, which was 2.91:1 on c-warn-soft under a secondary button); the focused edge (`--c-accent`) is 6.02 / 6.34 / 5.62:1 and 8.31 / 7.60 / 6.86:1. `web/test/unit/field-contrast.test.ts` checks both tokens at 3:1 or more in all four looks.

## Known gaps

- Korean register: none left. The office Mac's menu bar app (`menubar/Sources/StatusModel.swift`), its installer's terminal output and README (`scripts/office/office-install.sh`, `scripts/office/README.txt`) are 해요체 too since 0.2.18, like the image, video and voice input notes (`server/src/files/vision-text.ts`, `server/src/jobs/openrouter-stt.ts`, `server/src/jobs/transcribe.ts`; nothing saved is matched by their older wording, so they keep none); `tests/unit/korean-register.test.ts` keeps it so. Only quotes of other programs' own words stay as they are: macOS's "열 수 없습니다" (`apps.macGatekeeper`) and "차단되었습니다", and the browsers' certificate warnings in `docs/install/guide.html`.
- The desktop app's main process paints its windows `#F7F6F3` / `#ECEAE4` / `#FFFFFF` before a page loads (`desktop/src/main/app-window.ts`), older light values that do not follow dark mode.
- The mobile shell's team-address screen has light colours only (it does not follow the phone's dark mode).
