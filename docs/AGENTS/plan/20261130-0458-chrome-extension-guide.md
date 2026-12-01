# Gentle guidance to set up Trina AX in Chrome (install, every profile, an admin's ask)

- Date (UTC): 2026-11-30 04:58
- Branch: `feat/chrome-extension-guide`
- Status: done
- Where: web (Home "My setup" card, the AI chat, Settings › Browser, Admin › Members, the desktop link notice), shared
  (two person preferences), docs. Why: the owner, 2026-11-30: "사람들한테 트리나 인 크롬을 쓰게 요청하거나, 설치 방법을
  알려주고, 이미 설치된 사람은 다른 프로필도 다 하도록 가이드를 줘야 할 듯".
- Version impact: minor (new screen guidance and two new person preferences; no endpoint, no migration)

## Goal

People find out that the AI can work in their own Chrome (the sites they are signed in to), get a 3-step way to set it
up, and people who linked one profile link the others too. An admin can ask the whole team with one prepared message.
Gentle: one suggestion where it matters, each one closable, nothing on every answer, nothing sent by itself.

## Scope

In:
1. Not installed (no linked browser profile, on a computer, not a guest, not a free-roam demo):
   - Home "My setup" card: one optional row "Let Trina use your Chrome" (not counted in "n of m required"). Its button
     opens a short sheet: 1. Add to Chrome (the Web Store page), 2. open the team in that Chrome (in the desktop app:
     Settings › Browser), 3. press the icon, then Connect. The row is done once a profile is linked. Hiding the card
     hides it.
   - The AI chat: one line under the newest answer, with the same sheet, when that answer used a browser (in the
     desktop app: its own browser, which has no sign-ins of the person) or the question named a website. Only in the
     person's own chat of one (not shared, not a project, not confidential, not a side chat), at most once per person in
     14 days (`prefs.chromeTip`: when and under which answer), ✕ closes it.
2. One profile linked, more on this computer (desktop app with the profile list):
   - Settings › Browser: the list of profiles still to connect is titled "{n} more on this computer" once one is linked
     (before: "Not connected yet"); Connect all as today.
   - The first link made through the app: one notice after "Connected …", once per person (`prefs.chromeProfilesNudge`):
     "{n} more profiles on this computer can use Trina AX too" with Connect all (every one has the extension) or Show
     (Settings › Browser).
   - The web: Settings › Browser already says how to connect another profile (kept as is).
3. Admin › Members' "⋯" (owner and admins): "Ask everyone to set up Trina AX in Chrome" puts a short how-to message in
   the Everyone room's message box (a draft the admin reads, edits and sends; never sent by itself). No announcement
   system exists; the Everyone room is the team's place for that, and the draft reuses the room's own composer.
4. Copy: en.ts first, then ko, ja, es, zh, id.

Out (not added, on purpose):
- No banner or card on Home outside "My setup", no row on Admin › Home, no badge, no e-mail, no push.
- No hint under every answer, no hint in shared, project, confidential or side chats, none on a phone.
- No detection of sign-in pages inside the in-app browser (a browser step or a named site is the signal).
- No automatic message to the team, no team switch, no reminder schedule.
- No new endpoint, no migration, no server change.

## Steps

1. `prefs.chromeTip` and `prefs.chromeProfilesNudge` in `shared/src/api/entities.ts` UserPrefs.
2. `web/src/store/chromeLinks.ts`: the person's link count, read once and on focus (an older server: unknown, nothing shows).
3. `web/src/components/chrome/ChromeSetupSheet.tsx`, `ChromeTip.tsx`; `web/src/lib/chromeTip.ts` (pure rules).
4. Home row in `MemberWelcome.tsx`; the tip in `pages/Chat.tsx`; Settings › Browser title; the notice in
   `lib/chromeAppLink.ts`; the Admin › Members item and `prefillRoomDraft` in `store/rooms.ts`.
5. i18n, CONNECTIONS.md row, changes file, decision file.
6. Unit tests (rules, row, sheet, tip, message), web e2e for the Home row, the chat tip and the admin item.

## Decisions

`docs/decisions/20261130-chrome-extension-guide.md` (where the guidance shows, the 14-day rule, the admin draft).

## Risks

- Too many prompts: one row in a card that already exists, one line at most every 14 days, one notice once.
- A wrong "not installed": the count is read from the server's link list; an older server (404) shows nothing.
- Five app languages + id; phone: none of it shows on a phone except the admin item (it only fills a draft).

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, web unit tests for the new
parts, web e2e (Home, chat, admin members) at 1440 and 390.

## Result

Built as planned. Changes from the plan: the Admin › Members ask is one quiet line under the list on a computer (a
fourth header button was too loud) and an item in the bar's ⋯ on a phone; the how-to uses the team's own address; the
chat line is a plain quiet line like the memory note (UI review); the Windows app (no profile list) gets the browser
steps. The shared prefs schema reaches the extension's bundle, so the extension version went 0.9.0 → 0.9.1 (none
shipped yet). Decision: docs/decisions/20261130-chrome-extension-guide.md.
