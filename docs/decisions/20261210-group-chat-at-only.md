# In a group chat, "@트리나" is the one way to ask Trina

- Date: 2026-12-10
- Status: accepted
- Supersedes: the "Rule, the box" of [20261210-shared-chat-group-chat](20261210-shared-chat-group-chat.md) (the
  "✦ 트리나에게 / 사람들에게" switch, Tab, the remembered side, "트리나에게 묻기"); the phone switch's short word and the
  mark-only engine picker of [20261210-group-chat-polish](20261210-group-chat-polish.md)
- Branch: fix/group-chat-at-only (the owner Dion, 2026-12-10)

- **Ask:** the owner: in a shared group chat "@" is the only way to call Trina, as a bot in Slack, Teams or KakaoTalk.
- **Rule:** in a shared chat every message goes to the people unless its text calls "@트리나" (anywhere in it, as a
  word of its own). Then it goes to Trina as the sender's request, and any other @person in it still gets a mention
  notice. The message keeps the call as typed, wherever it stands, shown in orange as a mention; what Trina reads as the
  request has every call taken out, a Korean particle with it (shared `withoutCalls`, at the server in chat/turn.ts
  composeMessage, and a chat's first title; QA 12-10, the owner: "@트리나 견적 정리해 줘" and "견적 정리해 줘 @트리나" are one
  request). A text with no call reaches her byte for byte (a command such as "cd .." stays as typed).
  - What counts as a call (shared/src/chat-send-route.ts `callsAi`): her name in any of the app's languages (트리나,
    Trina, トリナ: `AI_CALL_NAMES`, whatever the sender's language); in Korean a particle or an honorific may follow it
    ("@트리나야", "@트리나에게", "@트리나님께"). Not a call: a longer word ("@트리나봇"), an address ("@Trina.com",
    "x@trina.com", "@Trina-bot"), or a call inside inline code, a code block or a "> " quote (as Slack).
  - The box shows where it goes by the call itself: "@트리나" stands out as an orange token (no cue line, no "트리나에게
    답장" chip: cut to the owner-reviewed mockup, review of #1356). A reply's chip says "답장 · <who>" and the quote.
  - A reply to one of her answers follows the same one rule: nothing is put in the box (the owner, QA 12-10; it was a
    visible "@트리나 " before, which could stay behind and send to her by mistake). The quote's preview has no Markdown
    marks.
  - In the box, "@" people, "@트리나" and "#" rooms stand out as a room's box draws them (components/TokenTextarea.tsx,
    one token field for all three; QA 12-10).
  - Typing "@" lists 트리나 first, then the people who see the chat. One small ✦ button in the box puts "@트리나" at the
    caret, for people who do not know "@" ("✦ 트리나" on a computer; the ✦ alone on a phone, named "@트리나 부르기").
  - The box's placeholder: "메시지 보내기 · @트리나로 트리나 부르기". My messages to Trina keep their "✦ 트리나에게" tag.
  - A private chat (only me) is unchanged: everything goes to Trina, no "@" needed, no ✦ button.
  - A guest whose AI is off: no "@트리나" in the list, no ✦, no +; the placeholder is "메시지 보내기". "@트리나" typed
    anyway says "이 채팅에서는 트리나를 부를 수 없어요" above the text before the send (it goes to the people): the one
    line above the text. The "no usable
    AI" band is not shown in a group chat for them: they can still talk to the people.
  - The + for files stays in the box (a file goes with "@트리나"; a message to people carries words only and says so).
- **"트리나에게 묻기" under my people message: removed.** It was a way to ask Trina after the switch had sent a message to
  people. With "@" there is no side to forget, and the same thing is still one step: 답장 on my own message with
  "@트리나" sends her my words with the quote. The server's way to quote a people message to Trina stays.
- **Server:** unchanged. The web decides the way (shared/src/chat-send-route.ts `sendRoute`, `callsAi`) and calls the
  same two endpoints as before (POST .../messages for Trina, POST .../people-messages for people); the server rules
  and their tests stay as they are. The AI's map of the app says "@<AI>" instead of the switch (engine prompt pins
  re-recorded).
- **Why:** one rule people already know from other chat apps; no hidden state (a switch left on "사람들에게" made a
  question silently go to people, or the other way round).
- **Version impact:** patch: it changes a feature of this cycle (3b) before its release; no API change.
