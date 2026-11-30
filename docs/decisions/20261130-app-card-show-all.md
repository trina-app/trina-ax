# An app's card opens to the whole text it was sent

- Date: 2026-11-30
- Status: accepted
- Supersedes: none
- Branch: fix/app-card-show-all (the owner: a post's 4th line, "찾아가는 길", was invisible on the card)

- **Ask:** (adds to "Apps posting in rooms" in [the archive](../DECISIONS.md): a card's title and at most 3 detail
  lines, the rest only in the plain text.) An app may send up to 4,000 characters, but its card showed only the title and 3 detail lines of at most 300
  characters. The rest lived only in the message's plain text (search, push, export, the AI), and nothing told the
  reader there was more.
- **Rule:** when a card holds more than it shows (more lines, a cut line, a first line cut to be the title, an order with
  more items than it lists, a form's answers past "+n more", an email's text, a comment's whole text), the server keeps
  the card's lines in full as `RoomAppCard.more`, and the web card (timeline, thread, the apps dialog, so the desktop
  and phone apps that show the web app too) says "Show more" under its lines. It opens in place to the whole text,
  line breaks kept, and "Show less" folds it. The card is compact until then. `more` is made in one place
  (`server/src/rooms/apps/card.ts` `moreOf`) from the card's lines and the event's full text (`extra`): a line that only
  repeats the kind or the title is left out; a card line the text does not hold (a requester, an order's customer, a
  reply's status) keeps its place. A parser that knows the full list better passes `card.more` (forms, Shopify).
- **Why:** the same as Slack's "Show more": nothing an app sends is hidden from people while the room stays easy to
  scan. `more` is plain text with the same cleaning as a detail line (no control, bidi or zero-width characters), shown
  as text: no Markdown, no links, no mentions; the card's one checked link stays the only link. The 4,000-character
  limit stays; `more` is at most 4,600 (the text and the few lines that come with it, the plain text's own limit).
- **Readers:** a reader that does not know `more` ignores it and shows the card as before; the stored body still holds
  the full text. Cards stored before this have no `more` and show as before (no migration: `app_card` is JSON). A root
  card rewritten for its status keeps its full text in the body (it was rebuilt from the card's 3 lines).
- **Left out:** a fold for a person's own long message; images or formatting in an app's text.
- **Tests:** tests/unit/b-room-apps-show-all.test.ts, web/test/unit/room-apps.test.ts, web/test/e2e/room-apps.spec.ts
  (1440 and 390).
- **Version impact:** patch (a fix: text that was sent is now shown; one optional read-only field on the card).
