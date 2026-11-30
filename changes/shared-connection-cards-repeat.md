- In shared chats and projects, the notice "Other people in this chat can also see what the AI gets from <service>"
  now comes once per connection. After you press Continue it does not come again in any shared chat or project.
  Settings › Allowed for Trina lists it once per connection, and removing it brings the notice back.
- In a shared chat, a change at a team connection now offers "Always allow" and "Always allow all of <connector>"
  when it reaches nobody else, the service marks it as harmless (it removes nothing), and it does not open the account
  to others or send data out. Sends to other people, calls with team files, changes that may remove something, and
  webhooks, keys, users, roles, sharing or delivery addresses still ask every time.
- When a card waits for you after the AI's answer, the AI's one line about it is now in the language you write in. It
  could come in English in a Korean chat ("I still need your OK on the card…").
- Changing the key inside a connection's address (for example `?token=…`) now saves the new key. Before, the address
  looked unchanged and the old key was kept.
- A connection address with several keys keeps every key when you change only one of them (the others stay as ••••).
  An address with a •••• that has no saved key behind it is refused with a note to paste the whole address.
