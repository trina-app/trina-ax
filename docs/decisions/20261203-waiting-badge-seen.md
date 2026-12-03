# The "?" badge counts only questions the person has not seen yet

- Date: 2026-12-03
- Status: accepted
- Supersedes: none
- Branch: fix/qa-settings-admin-1203b (audit 12-02 #76)

- **Ask:** the amber "?" on the Trina rail tab had no visible meaning and stayed on for old chats.
- **Rule:** the "?" (rail, tab title, Dock, push badge) counts a chat while it holds an open question for its own person
  that the person has not had on screen yet, or that came while an answer was running. Once they opened the chat after
  the question (`Chat.askSeen`), it leaves those counts; the chat's own row in the list keeps its "?" until it is
  answered. The badge says what it means: "Trina is waiting for your answer".
- **Why:** a badge that never goes away is noise; the row still marks the unanswered question.
- **Left out:** nothing is answered or closed for the person.
- **Version impact:** minor (a new optional field in Chat).
