# UI polish round 2: settings in grouped cards, a 화면 page, theme preview cards, a chat width setting

- Date (UTC): 2026-12-11 02:23
- Branch: `t3/polish-settings-appearance`
- Status: done
- Where: web/ (settings, chat column) and shared/src/api (one new pref). Why: the settings half of the visual audit's
  left-over items (decision [20261209-ui-polish-t3-chrome](../../decisions/20261209-ui-polish-t3-chrome.md), "Left for later").
- Version impact: minor (a visible UI change and one new optional account preference, `chatWidth`; older servers and
  apps ignore it).

## Goal

Settings should scan as quickly as the calmest settings screens: each simple setting a row with its name and line on
the left and its control on the right, rows grouped in quiet cards. Theme and text size get their own page ("화면")
instead of sitting under the profile after account deletion. The theme is picked from three small pictures, and a
person can make the chat column wider.

## Scope

In:
1. `SettingsGroup` (components/settings/SettingsGroup.tsx): a card `rounded-xl`, border ink/8, background ink/2, rows
   divided by ink/6. `SettingRow` inside it: title 14px/500, line 13px muted, control on the right in a two-column grid
   from 512px of the card's own width (a container query), stacked under that. Used on Profile (profile fields; account;
   language and AI), the new 화면 page and Notifications (`PrefSection`).
2. A "화면" page (`/settings/appearance`, `settingsTabs.ts`, right after 프로필) with Theme, 글자 크기 and 채팅 너비. i18n in
   all 6 locales. Old links to the profile still work; the profile's search words for theme and text size move.
3. Theme preview cards (components/settings/ThemeCards.tsx): system, light, dark, each a mini sidebar, lines and a
   bubble drawn in CSS with fixed neutral colours (shape only, the accent from the token). `rounded-xl`, 2px accent
   ring when chosen, a radio group with arrow keys and one tab stop. Phones show the same cards.
4. Chat width: `--chat-max` 46rem (기본) or 64rem (넓게), on `<html data-chat-width>`, saved in the account's prefs as
   `chatWidth` like the text size. The AI chat, rooms and their composers use `max-w-(--chat-col)` (the width plus the
   column's 1rem padding on each side) instead of `max-w-[780px]`; the work card's room check takes the column width.

Out: Admin pages' rows (they keep SettingRow as is; the group card can follow), a breadcrumb header, the nav's sizes,
a "선명하게" switch, the composer and text greys (another PR).

## Steps

1. Plan (this commit).
2. Shared: `ChatWidth` enum and `UserPrefs.chatWidth` (`.catch(undefined)` so an unknown value reads as absent).
3. Web: lib/chatWidth.ts, session store applies it, index.css `--chat-max`, the chat and room columns.
4. SettingsGroup + SettingRow grouped look; ThemeCards; Appearance page; Profile and Notifications in groups.
5. i18n ×6, DESIGN-SYSTEM.md, decision file, changes file, docs for the pref.
6. Tests: unit (chat width lib, work card with a column, settings tabs), e2e specs that move from /settings/profile
   to /settings/appearance. Screenshots before/after.

## Decisions

New: `docs/decisions/20261211-settings-groups-appearance.md`. It builds on 20261209-ui-polish-t3-chrome.

## Risks

- Prefs schema: the server stores the prefs as JSON and merges what is sent; the new field is optional and old clients
  drop it. No migration. The Chrome extension is bumped only if `chrome:check` asks.
- e2e specs that open /settings/profile for the theme or text size move to /settings/appearance.
- Contrast of muted text on the card's ink/2 background must stay ≥ 4.5:1 (field-contrast unit test).
- Default chat column becomes 46rem + 2rem (768px at 100%, was 780px), and it now scales with the text size.

## Tests

`bun run typecheck`, `check:prepush`, `check:docs`, `check:i18n`, the full web unit tests under bun 1.3.12, the
settings, appearance, text-size, phone-settings and a11y e2e specs (compared with origin/dev).

## Result

Built as planned: `SettingsGroup` and the grouped `SettingRow` layout, the 화면 page (`components/settings/Appearance.tsx`)
with `ThemeCards` and the text size moved out of the profile, and `chatWidth` (`lib/chatWidth.ts`, `--chat-max` /
`--chat-col`). Differences from the plan:

- The chat width row is not shown on a phone (its chat is narrower than either width).
- The language and the AI for new chats share one group on the profile (rows, the select on the right); the old
  stacked "AI / 생각하는 깊이" fields became one row each.
- The shared API change asked for a Chrome extension bump (`chrome:check`): 0.16.17, patch.
- The user guide (docs/guide/guide.html) now sends theme and text size to 화면.
- Tests that wait for an animation before axe (the account menu's open, the theme's colour change on a phone) were
  flaky under load, not wrong: they now wait for `getAnimations()` to finish.

PR: see the pull request that links this plan.
