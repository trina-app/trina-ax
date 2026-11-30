# An Other app's card can carry a priority and short labels

- Date (UTC): 2026-11-30 03:14
- Branch: `feat/app-card-priority`
- Status: done
- Where: server/src/rooms/apps, shared/src/api/room-apps.ts, web/src/components/rooms. Why: the card format and its
  rendering are open-source room features (see docs/REPOSITORY-RULES.md)
- Version impact: minor. A new optional field in what a room app may send; older clients and payloads are unchanged.

## Goal

A team that sends its own recommendations into a conversation (an "Other app" posting JSON to its Webhook URL) wants
people to see at a glance which card matters most and where it came from. Today the only way is to write
"High priority" into the title, which reads like any other text. With this, the card shows a coloured priority badge and
up to three short labels as chips.

## Scope

In:
- The Other app's JSON accepts two optional fields: `priority` ("high", "medium" or "low", any case; anything else is
  ignored) and `labels` (an array of strings; at most 3, each one line of at most 40 characters).
- `RoomAppCard` gets optional `priority` and `labels`. The server cleans them like every other field.
- The card's kind line (what search, push, export, the AI, the phone apps and older web builds read) says it in the
  team's language: "High priority · Google #3 · ChatGPT".
- The web card shows the priority as a badge (high: accent colour, medium: soft, low: plain) and the labels as neutral
  chips, in place of that kind line.
- The room apps help page documents the two fields.

Out: priority for Sentry, GitHub and the service presets (they keep their own kind and status lines); sorting or
filtering a conversation by priority; the phone apps drawing badges (they show the kind line's text).

## Steps

1. Shared: `priority` and `labels` on `RoomAppCard` (optional, bounded).
2. Server: parse them in `other()`, clean them in `cleanCard`/`parseCard`, write the kind line with a new
   server text in six languages.
3. Web: badge and chips in `AppCardText`, words in the six web locales.
4. Docs: the help page's JSON example and field list; a decision file; a changes note.
5. Unit tests: parse, clean (bad values dropped, limits), the kind line, a stored card read back.

## Decisions

- docs/decisions/20261130-app-card-priority.md: the sender may say a priority and labels, never a colour, an
  icon or a link; the words on the badge are Trina's, in the team's language.

## Risks

No migration (the card is JSON in `room_messages.app_card`). No new permission. A label is outside text: it gets the
same cleaning as a detail line (no control or bidi characters, no Markdown, never a link). The five app languages plus
Chinese for the server text and the web words.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the room apps unit tests.

## Result

Built as planned. \`priority\` and \`labels\` are kept on the card and cleaned like a detail line; a bad value is dropped
and the message still posts. The kind line says "High priority · Google #3 · ChatGPT" in the team's language. On the
web, the priority is a badge (high: accent, medium: soft accent, low: outlined) and the labels are light chips; checked
in a local dev server with three cards. Tests: tests/unit/b-room-apps-card-priority.test.ts, plus the room apps
inbound, presets and push tests unchanged.
