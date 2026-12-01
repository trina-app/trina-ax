# README: shared sessions clip with a visible change, and "learn from teammates" wording

- Date (UTC): 2026-12-01 16:11
- Branch: `docs/readme-v5-sessions`
- Status: done
- Where: trina-ax root READMEs and `docs/images/readme/v5/shared-sessions-*.webp`. Why: the repository front page
  (docs only, no product code).
- Version impact: none, README and images only.

## Goal

Owner feedback on README v5 (#916):
1. In the shared-sessions clip, Mina's turn changes the card news too little (a shorter headline and a small tag), so
   before and after look the same in a small clip. Her request should make a big, obvious change.
2. The feature is not only "pick up where a teammate left off": seeing what teammates asked the AI, and how it did it,
   teaches everyone how to use it.

## Scope

In:
- Re-record `shared-sessions-{light,dark}.webp` with the same scripts, demo data copy, framing and 2x scale as #916;
  only Mina's request changes, to one that redesigns the cover visibly. The card before her turn stays on screen long
  enough to compare, and the new card holds for about 2 seconds at the end. Under 5 MB each.
- New `###` heading, 2–3 sentence intro and alt text for the feature in README.md and the five translated READMEs.

- Later owner asks in the same PR: "Set up once" names in their own first column; the folder-access clip shows the
  whole window centred (no crop); the folder feature says folders are shared like Google Drive and each person's AI
  gets the same access; the room side chat moves to the grid as a still, and a new main feature shows the AI on the
  person's own computer (desktop app browser pane, recorded on the local dev server with a fictional office page).

Out:
- Every other section; the architecture diagram (still accurate: files and chats live on the server).

## Steps

1. Plan (this file).
2. Record, frame, encode.
3. Six READMEs.
4. `bun run check:docs`, `bun run check:prepush`, PR to dev (docs only).

## Decisions

## Result

- shared-sessions: Mina's request is now "Redesign the first card as a countdown: light cream background, a giant
  centered "2 days to go", and the booth number under it." Before: Leo's dark teal cover; after: a cream card with a giant
  "2", "days to go" and a B14 badge, held about 4 s. 2352×1992, 4.6 MB per theme.
- folder-access: re-recorded in a 1200×900 window at scale 2 and shown whole: 2592×1992, 1.7 MB per theme, equal
  96 px padding on every side (as the other clips).
- your-computer: the desktop app (built from this branch, `bun build.ts`) on the local dev server, frames taken from
  each view with `capturePage` at 2× and composited; the office page is a static fictional page on 127.0.0.1 named
  `events.dawnroute.lan` through the app's test-only private-host mapping. Real AI; one "Allow once" for the office
  address. 2592×1992, 1.3 MB per theme.
- Claims for the new feature, checked on origin/dev: browser tools run in the desktop app (`server/src/realtime/browser-relay.ts`,
  `shared/src/browser-tools.ts`), linked Chrome profiles (`chrome-extension/README.md`), the terminal is the desktop app's
  own shell (`desktop/src/main/terminal.ts`, `docs/decisions/20261130-desktop-terminal.md`), every AI run waits for Run
  and the AI terminal is private-chat only with an `ai.terminal` audit row and no stored output
  (`server/src/chat/terminal-tools.ts`, `docs/decisions/20261130-desktop-terminal-ai.md`), apps on the computer
  (`IntegrationKind` `local`, `desktop/src/main/local-apps.ts`), the web pauses before buying, paying, deleting for good
  or posting (`docs/security-and-permissions.md`, `server/src/chat/web-action-rule.ts`).
- The room side chat is a grid cell with a still (`room-side-chat.webp`); the room-share clips are removed.
- `bun run check:docs` and `bun run check:prepush` OK.
- UX review fixes: feature headings "See how teammates use AI, and pick up where they left off" and "One team brain on the
  server, hands on your computer"; simpler wording (hero, skills, the computer only does what the server asks,
  "on websites", one-line Chrome bullet); the duplicate side-chat sentence left the team-chat cell; shorter Google and
  Apps cells; Korean wording. Clips: shared-sessions in a 1600×900 window (cursor starts on Expo card news, 2672×1992,
  4.3 MB), the demo's "Booth shift plan" session renamed "Shift swaps", your-computer re-recorded from the typed request
  with wider form fields and the plan read directly (1.2 MB). The garbled glob label (`Find files "Bb ooth"` for a
  `[Bb]ooth` pattern) is an app label issue, avoided here, not fixed.
