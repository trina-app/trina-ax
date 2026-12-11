# Chrome extension: "Allow all sites in this profile" as a real, full-size button

- Date (UTC): 2026-12-11 05:23
- Branch: `fix/chrome-allow-all-size`
- Status: done
- Where: chrome-extension/src (ask window, popup / side panel site choice). Why: the owner, 2026-12-11: "이 프로필의 모든
  사이트 허용 버튼이 너무너무너무 작아"
- Version impact: patch (the extension's look only; no new setting, answer or message)

## Goal

The extension's ask window shows "Allow all sites in this profile" as a small grey underlined 13 px text link under
the three buttons, so it is hard to see and to hit. It becomes a real button as tall and as readable as No / Allow once
/ Always allow. The popup's site choice (three radio rows, 13 px text with a small radio) gets rows that are easy to hit.

## Scope

In: ask window (`ask-page.ts`, `ask.html`): the "all" answer is a normal button (not primary) on its own full-width row
under the three, ≥ 44 px tall, 14 px text; the three buttons get the same min height. Popup / side panel standalone
site choice (`popup.ts`, `popup.css`): each radio row is a ≥ 44 px bordered row, 14 px text, the chosen one marked.
Side panel chat card (`panel.ts`): already a `.btn` like its neighbours; checked at 360 px, changed only if it is small.
Out: no new buttons, cards or words; the order stays (Deny/No, Once, Always, then all sites); the banking / payment /
crypto rule stays (those sites never get the "all" answer, decision 20261129-chrome-profile-allow-all); "Apply to all
profiles" stays a link (decision 20261130-browser-all-profiles).

## Steps

1. Ask window: the "all" button without the `link` class, in its own `.actions` row; `.actions button` min-height 44 px.
2. Popup: site-choice labels get class `mode` with a 44 px bordered row, chosen row in the accent soft colour.
3. Build, before/after screenshots (ko + en, light + dark, 360 px panel width) in a throwaway Chrome for Testing profile.
4. `bun run chrome:bump patch`, `changes/chrome-allow-all-size.md`.

## Decisions

none (looks only; decisions 20261129-chrome-profile-allow-all and 20261130-browser-all-profiles unchanged).

## Risks

Five app languages: long labels wrap inside the full-width button (checked in Korean and English). Light and dark.

## Tests

`bun run typecheck`, `bun test tests/unit/chrome-ext-*.test.ts`, `bun run check:prepush`.

## Result

Ask window: the "all" answer is a 44 px full-width button (14 px text) under the three 44 px buttons; before a 27 px
grey 13 px underlined link. Popup / side panel site choice: 44 px bordered rows (14 px), the chosen one in the accent
colour; before 19 px rows of 13 px text. The side panel's chat card already shows it as a 34 px, 15 px `.btn` like
its neighbours: unchanged. Extension 0.16.16 -> 0.16.17.
