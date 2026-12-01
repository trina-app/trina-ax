# Room message attachments: attach order, pictures first, files as even cards

- Date: 2026-12-01
- Status: accepted
- Supersedes: part of [20261117-room-file-save-btn.md](20261117-room-file-save-btn.md) ("Already saved": the quiet
  folder link with the folder's name on the chip)
- Branch: feat/room-attachments-layout (the owner: "첨부파일들이 너무 더럽게 오는데… 슬랙이랑 똑같이 정리해서 보여줘")

- **Ask:** a room message with 3 PDFs and a picture looked messy: chips as wide as their names, the picture floating
  between them, the PDFs in the order 1, 3, 2, and every chip with a folder link and a download icon. Lay them out the
  way Slack does (its idea, not its code or words).
- **Rule (order):** a message's files keep the order they were attached in. The server wrote each file's row when its
  upload finished and read a message's files by that time, so parallel uploads came back in finish order. Migration
  474 adds `room_files.position` (server-internal, never in the API), set when the message is sent: each file's index
  in `fileIds` (a repeated id at its first index). Every read of one message's files orders by `position` first, then
  the old `created_at, id` / rowid (files sent before 474 keep their old order): the timeline (`rooms/store.ts`), link
  previews, the AI's thread quote, the Inbox line, the phone notice (`push-service.ts`) and the team export.
- **Rule (layout):** one column on the message text's left edge, 6px apart. Pictures, and videos with a frame, first as
  one group: one picture is one bounded preview (as before), two or more the even gallery
  (lib/imageGallery.ts). Then every other file as a card of one fixed width (300px, narrower only when the column is):
  its type's icon in a small tile, its name on one line (cut with … at the same width on every card; the whole name in
  the tooltip, which now also shows for any cut label: `Tooltip` saysIt), and a muted line with its type and size
  ("PDF · 1.2 MB", "Only in this conversation" too when it applies). A deleted or unavailable file takes the same card,
  dashed. The thread panel, DMs, group chats and channels all use this one component.
- **Pictures first is our choice.** In the Slack test workspace no message had two or more attachments (checked read
  only), so Slack's placement of a picture group in a mixed message is unconfirmed. Pictures first, as one block, keeps a
  picture from ever sitting between cards; each group keeps attach order.
- **Rule (actions):** removed from the card: the always-visible folder link ("leads › Chat attachments") and the
  always-visible download icon. Download, Save to team folder and, once saved, Open in team folder (a folder icon; the
  whole place in its tooltip and accessible name) sit in a small group at the card's right end, faded in on hover and on
  keyboard focus (`opacity`, never `display: none`: always in the Tab order, heard by a screen reader, and the card never
  changes width). While they show, the card's words give way (more padding on the right under the same hover and focus),
  so the name is cut before the group, never covered by it. The menu (right-click, menu key, long press) has every one of them, as before.
- **Phones, a deliberate trade:** on a touch screen the card shows no buttons at all (the group is screen-reader only,
  1px; a hardware keyboard that reaches them, such as an iPad's, shows them in the card's row with the focus ring: WCAG
  2.4.7), because an invisible button there would take a tap meant for the card, and the long-press menu has Download,
  Save to team folder and Open in team folder. The card stays lean; the cost is one long press to download without
  opening.
- **Not changed:** the ✦ side chat and the AI chat (their own fixed-size tiles in `components/chat/Messages.tsx`), the
  mobile app's own list (it gets the server order), the shared-message card above the files.
- **Tests:** `tests/unit/b-room-file-order.test.ts` (uploads finishing in reverse order come back in attach order; the
  phone notice's files too; `position` not in the API; an old message keeps its order), `web/test/e2e/
  room-attachments-layout.spec.ts` (1440 and 390, light and dark: one picture, several, files only, mixed, long names),
  the room file e2e specs updated to hover before they use a card's actions.
- **Version impact:** patch (a layout and order fix; one additive column).
