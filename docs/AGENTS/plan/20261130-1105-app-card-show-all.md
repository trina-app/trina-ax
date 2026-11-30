# An app's card can open to its whole text ("Show more")

- Date (UTC): 2026-11-30 11:05
- Branch: `fix/app-card-show-all`
- Status: done
- Where: server/src/rooms/apps (card, parsers, presets), shared/src/api/room-apps.ts, web/src/components/rooms/AppCard.tsx.
  Why: the card is one component on the web; the desktop and phone apps show the same web app (docs/REPOSITORY-RULES.md)
- Version impact: patch. A fix: text an app sent and that only the plain text held is now shown on its card; the
  card gains one optional read-only field, nothing new an app may send.

## Goal

An app may post up to 4,000 characters, but its card shows the title and at most 3 detail lines of 300 characters. The
rest lived only in the message's plain text (search, push, export, AI), so people never saw it (owner report: a
"directions" line that was the 4th line of a post). Nothing said there was more. Now the card says "Show more" when it
holds more than it shows, and opens to the whole text in place.

## Scope

In:
- `RoomAppCard.more`: the card's lines in full (plain text, line breaks kept, the same cleaning as a detail line), set
  by the server only when it holds more than `details` show (more lines, a cut line, a cut first line used as title).
  Made in one place from the details and the event's `extra` (the full text every parser already passes), so every
  app and preset gets it: Other (also JANDI, Slack-style), Notion, forms (Google Forms, Typeform, Tally ...), Shopify
  orders with more than 2 items, email, Jira and Zendesk replies, Channel Talk.
- Other app: `extra` also when a line is longer than a card line or the first line (the title) is cut, not only past 3
  lines (a long single line was cut and lost everywhere).
- Shopify: `extra` with every item when an order has more than 2.
- A root card's status change keeps its full text in the stored body (it was rebuilt without `extra`).
- Web card and reply: "Show more" / "Show less" under the lines (six languages); the open card shows `more` with its
  line breaks, still plain text (no Markdown, no links, no mentions). Copy and "Ask Trina about this" use the full text.
- Kept: the card compact by default, the 4,000 limit, the one checked link.

Out: images or formatting in app text; a fold for a person's long message.

## Steps

1. shared: `more` on RoomAppCard (optional, bounded, `.catch(undefined)`), `ROOM_APP_MORE_MAX`.
2. server card.ts: `moreOf(card, extra)`; cleanCard/parseCard keep `more`; plain text uses `more` when no `extra`.
3. service.ts: set `more` on new cards and replies; parsers: Other, Shopify; forms give their own list.
4. web: AppCard "Show more"; appPlainText; i18n in en, ko, ja, zh, es, id.
5. Tests: server unit (every preset that cuts), web unit, e2e at 1440 and 390.
6. changes/app-card-show-all.md, decision file.

## Decisions

docs/decisions/20261130-app-card-show-all.md: an app's card opens to the whole text it was sent. Changes
docs/DECISIONS.md "Apps posting in rooms" (3 detail lines, the rest only in the plain text).

## Risks

No migration (app_card is JSON). Older stored cards have no `more`: they show as before. A reader that does not know
`more` ignores it (zod strips unknown keys); the stored body still holds the full text. Card JSON grows by at most
about 4,600 characters for a long message.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:prepush`, tests/unit/b-room-apps-*.test.ts,
web/test/unit/room-apps.test.ts, web e2e room-apps at 1440 and 390.

## Result

Built as planned. `RoomAppCard.more` (shared), `moreOf` in server/src/rooms/apps/card.ts, set in service.ts for new
cards and replies; Other sends `extra` also for a long line or a cut first line; forms and Shopify pass their own
`card.more`; the plain text uses `more` when a root card is rewritten for its status. Web: `CardLines` in AppCard.tsx
(card and reply), Copy / Ask Trina use `more`; `roomApps.card.showMore` / `showLess` in six languages (the thread's
own words). Tests: tests/unit/b-room-apps-show-all.test.ts (8), web unit, e2e at 1440 and 390. PR: see the branch.
