# A question never asks about something the person cannot see

- Date: 2026-12-16
- Status: accepted
- Supersedes: none (adds to [20261201-card-never-alone.md](20261201-card-never-alone.md))
- Branch: fix/ask-shows-content (the owner: "이거 이상하잖아 초안도 없고")

- **Ask:** the AI read a mail, thought, and asked "send the reply with this draft?" with no draft in the chat.
- **Root cause:** the question card was the AI's own `ask_user`, and nothing in that call said what the question was
  about, so a draft that was only in its thinking was missing without anyone noticing.
- **Rule:**
  1. `ask_user` has a required argument `content`: the whole text the question is about, or `""` when the question and
     its options say everything. A call without it opens no card and goes back to the AI.
  2. The server writes `content` into the answer before the card opens, in place of its own line for a card without words.
     Not when the answer shows that text already (compared by letters and digits). No later call folds it away.
  3. Text in Latin letters in a Korean, Japanese or Chinese chat folds as a working note before a question only when every
     paragraph is a short sentence. An English mail is not a note.
  4. Sending is asked once: the tool's own card shows what goes out, so the AI calls the tool and does not ask first.
     When the person said they want to check it before, it asks, with the text as `content`: their Always allow may mean
     that no card comes.
- **Why the answer, not the card:** the text stays after the press, reads like any answer on a phone, and every client
  shows it, old ones too. Nothing new on the wire, no new string or button.
- **Shared chats:** it is answer text, so the answer's rules hold: the people of the chat see it, secrets are hidden, and
  someone who joins later does not see an answer made from a connected service. The question stays the asker's alone.
- **Not covered:** an AI that passes `""` for a question that does refer to something unseen. The server does not guess
  from words. A send that raises no card (Always allow, a team rule, the same recipients allowed earlier in the chat) goes
  out as before, and in real runs Codex sometimes still sent at once though the person said to ask first (before this
  change too, less often now).
- **Tests:** tests/unit/ask-shows-content.test.ts (Claude Code and Codex).
- **Version impact:** patch.
