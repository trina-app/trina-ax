# Settings in group cards with the control on the right, a 화면 page, theme picture cards and a chat width

- Date: 2026-12-11
- Status: accepted
- Supersedes: where the theme and the text size live (Settings › 프로필, after account deletion: "Text size" in
  [docs/DECISIONS.md](../DECISIONS.md)), the theme's three text buttons, the phone's theme checkmark list, and the plain
  hairline sections of Settings › 알림 ([docs/DECISIONS.md](../DECISIONS.md) "대화방 알림 설정"); the chat column's
  fixed 780px
- Branch: t3/polish-settings-appearance (plan: [docs/AGENTS/plan/20261211-0223-ui-polish-settings.md](../AGENTS/plan/20261211-0223-ui-polish-settings.md);
  the owner's UI/UX focus, round 2 of [20261209-ui-polish-t3-chrome](20261209-ui-polish-t3-chrome.md))

- **Ask:** settings should be as comfortable to scan as the calmest developer settings screens, without their brand or
  their developer-only options. The visual audit's settings items: rows in group cards with the control on the right,
  a 화면 page, picture cards for the theme, a chat width.
- **Rule, groups:** a settings group is one card (`SettingsGroup`, components/settings/SettingsGroup.tsx): `rounded-xl`,
  an edge of the ink at 8% (`border-ink/8`), a background of the ink at 2% (`bg-ink/2`), rows divided by the ink at 6%,
  16px side padding for every row. A `SettingRow` inside it reads the group: no hairline of its own, 12px above and
  below, its name 14px/500 (`settingName`) with its line 13px muted (`settingDesc`), and the control on the right in a
  two-column grid once the card is 512px wide (a container query, `@lg`), under the name when narrower. A switch stays
  on the right at any width; a text field or select is 288px wide on the right. Used on 프로필 (the profile fields; the
  username, role and account deletion; the language with the AI for new chats), 화면 and 알림 (`PrefSection`). Admin and
  the connector pages keep their rows for now (the same component, so they can follow by wrapping their rows).
- **Rule, 화면:** a section of its own, `/settings/appearance`, second in the list after 프로필 (Palette icon), holding the
  theme, 글자 크기 and 채팅 너비. The profile's search words for theme and text size moved to it. On a phone it is a row
  of the 나 list like the others.
- **Rule, theme cards:** three cards (시스템 설정 따르기, 밝게, 어둡게), each a small picture of the app: a sidebar with its
  rows, a question bubble, two answer lines and the message box with the accent as its send dot. The pictures use fixed
  neutral colours (not a brand's; a dark card stays dark on a light page), 시스템 is the light picture with its right part
  dark. `rounded-xl`, 8px padding, 12px apart (8px on a phone); the chosen one has a 2px accent ring and the accent-soft
  background. One radio group: one tab stop, the arrows move and pick, Home and End; a pick saves at once. The labels
  wrap (`break-keep`) instead of being cut, so the Korean "시스템 설정 따르기" reads whole at 390px. Phones show the same
  cards (no separate checkmark list).
- **Rule, chat width:** `--chat-max` is 46rem (기본), or 64rem (넓게) while `<html data-chat-width="wide">`; the column with
  its 1rem padding on each side is `--chat-col` (`max-w-(--chat-col)`), used by the AI chat, rooms, their message boxes,
  the status and typing lines. There is no full width: a Korean line of 100+ characters is hard to read. Being rem, the
  column grows with the text size (it was a fixed 780px; the default is now 768px at 기본). Saved in the account's prefs
  as `chatWidth: 'default' | 'wide'` (optional; an unknown value reads as absent, as `textSize`), applied from the
  account as it is shown (a pick at once, a refused save puts it back), gone when signed out. Not offered on a phone,
  whose chat is narrower than either width. The work card's room check takes the column at the person's width and
  text size.
- **Not copied:** the other app's name, theme library and theme names, contrast and glass sliders, per-surface fonts, a
  full-width chat, the breadcrumb header. Muted text keeps its token (the text greys are another PR).
- **Contract:** `UserPrefs.chatWidth` and `UpdateMeBody.prefs.chatWidth` in shared/src/api. The server stores prefs as
  JSON and merges what it is sent, so no server code or migration changes; an older web app ignores the field.
- **Tests:** unit chat-width (steps, the css values, the column px, the work card, the schema, the store), the settings
  tab lists and search; e2e settings-appearance (keyboard, ring, group card, the chat column at 768 and 1056px, after a
  reload, the phone), and the theme and text-size specs that now open 화면; a11y audits 화면 and 알림.
- **Version impact:** minor (a visible UI change and one new optional account preference).
