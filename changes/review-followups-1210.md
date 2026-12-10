- The desktop terminal now asks before it reads a Google OAuth client file (`client_secret_*.json`), a saved
  `token.json` or a Firebase admin key (`*-firebase-adminsdk-*.json`), like other secret files.
- Asking Trina to change folder access or project members skips the confirm card only when your message asks for
  exactly that change for each person: "write" alone no longer counts as asking for edit access, and in "remove Mina
  and add Joon" each name counts only for the action next to it.
