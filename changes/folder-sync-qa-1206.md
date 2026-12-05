- Files: a chat's synced folder now says the same thing everywhere. The note at the top and the count next to the
  folder name both say that the people in the chat and admins can open it, as the chat's own line does.
- Version history of a synced folder: each row is now one plain sentence, such as "Dion changed 3 files on their
  computer", "Dion combined two versions" or "Dion sent the folder for the first time (5 files)". A row never says
  "0 files".
- Desktop app: when someone is taken out of a chat, or was never in it, and syncs that chat's folder, the folder pane
  now says why in plain words ("You're no longer in this chat, so this folder stopped syncing. Your copy stays on your
  computer.") instead of "Didn't sync" or nothing. The message is in the person's own language.
- Files on a phone: "Open the chat" on a chat's synced folder is easier to tap.
- Desktop app, folder sync: renaming a file only in capital letters (Readme.md to README.md) now syncs. It stopped the
  whole folder before. Other computers get the new name too; a file someone changed on their own computer keeps its
  old name there, so nothing is lost.
- Desktop app, folder sync: when the team refuses a change, the folder pane now says why in plain words (the team's own
  sentence when it sends one) instead of a general "didn't sync" line.
- Desktop app, GitHub mode: when the repository list or "Use this repository" fails, the bar now says what went wrong
  and offers Try again. Each refusal has its own sentence (connect GitHub first, another repository is set, and so on).
- Desktop app, GitHub mode: if the person who set it up has a lapsed GitHub sign-in, the pane says so instead of
  "the repository was moved or no longer exists". Owners and admins get "Switch back to normal sync" on the GitHub
  line, asked first. A gone repository no longer shows its copy line.
- Desktop app: GitHub mode's words are plainer (no git terms), the ask-once line before a run no longer repeats itself,
  "synced just now" is not shown while files wait to be combined, and the "use a GitHub repository" link goes away when
  the team server no longer offers it.
