# A question never asks about something the person cannot see

- Date: 2026-12-16
- Status: accepted
- Supersedes: none (adds to [20261201-card-never-alone.md](20261201-card-never-alone.md))
- Branch: fix/ask-shows-content (the owner: "이거 이상하잖아 초안도 없고")

- **Ask:** the AI read a mail, thought, and asked "send the reply with this draft?" with no draft in the chat.
- **Root cause:** the question card was the AI's own `ask_user`, and nothing in that call said what the question was
  about, so a draft that was only in its thinking was missing without anyone noticing.
- **Rule:**
  1. `ask_user` has a required argument `content`: `""` when the question and its options say everything, else the whole
     text the question is about. The description says so in its second sentence: Codex does not hold its model to the
     schema and left it out on most first calls. A call without it goes back to the AI once in an answer, with a note that
     is not for the person; the next one opens its card without it. The person always gets the card.
  2. The server writes `content` into the answer before the card opens, in place of its own line for a card without words.
     Not when it is already the last thing in view, compared by lines without spacing and Markdown marks. An earlier
     version further up does not count: a shorter draft, or one with a comma moved in a price, shows again. When what is in
     view came from an earlier question, only the same whole text counts (a draft without its To and Cc lines shows).
  3. Each line of the text stays a line (To, Cc, Subject, a signature), and a code block left open is closed.
  4. Text in Latin letters in a Korean, Japanese or Chinese chat folds as a working note before a question only when every
     paragraph is a short sentence. An English mail is not a note, nor is a list. Whether it folds is decided when the call
     reaches the server or when the engine reports it, whichever is first.
  5. When the person says to check with them first, the AI asks with `ask_user` and everything that would go out in
     `content`, before the call, also when a card may follow (CHECK_FIRST_RULE, the tool's description, and the room post,
     share, folder access and project people tools). It is never told to rely on the call's own card: a later mail to
     recipients already allowed in the chat, an explicit request, Always allow, Auto mode, an add-only tool or a team rule
     can send with no card, and the AI cannot know when. Being asked twice now and then is accepted; a send nobody saw is
     not. The approval rules themselves are unchanged, and a yes to the AI's question is never a yes to a send.
  6. A scheduled run opens no card; its result holds the text, and the call comes back as skipped.
  7. The API engine: text the model wrote beside a question is in view before the card, and links in `content` are checked
     like the answer's own.
- **Why the answer, not the card:** the text stays after the press, reads like any answer on a phone, and every client
  shows it, old ones too. Nothing new on the wire, no new string or button.
- **Shared chats:** it is answer text, so the answer's rules hold: the people of the chat see it, secrets are hidden, and
  someone who joins later does not see an answer made from a connected service. The question stays the asker's alone.
- **Not covered:** an AI that passes `""` for a question that does refer to something unseen (the server does not guess
  from words). "Ask me first" is an instruction to the AI, not a check of the server: an AI that ignores it can still send
  with no card where the approval rules let the call through.
- **Tests:** tests/unit/ask-shows-content.test.ts (Claude Code, Codex, the API engine, a scheduled run).
- **Version impact:** patch.
