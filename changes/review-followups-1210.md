- The desktop terminal now asks before it reads a Google OAuth client file (`client_secret_*.json`), a saved
  `token.json` or a Firebase admin key (`*-firebase-adminsdk-*.json`), like other secret files.
- Asking Trina to change folder access or project members skips the confirm card only for one plain change: one person
  or group, one folder or project, and one kind of request ("give Bob Lee view access to "Archive"", "Mina를 Spring
  프로젝트에 추가해줘"). A message that adds and removes, names two people or places, or leaves someone out ("Erin은 빼고
  …", "instead of Erin") shows the card. "write" alone no longer counts as asking for edit access.
- After a server restart, a cut-off answer that Trina continued shows one quiet line instead of two.
- The web address card shows the address once.
- In a chat only you wrote in that others can see, how many people see it is now written next to the Auto control,
  not only in its tooltip (touch screens never showed it).
- Turning Auto off from the small 자동 tag in the message box leaves a 묻기 tag there that turns it on again.
- A card asking to read places some people in a shared chat can't open lists three places and "외 N곳", with the full
  list under it.
- The desktop run card for a line that starts with `cd` names the folder the work happens in, and a search after `cd`
  into a subfolder no longer says it looks through your whole home folder.
