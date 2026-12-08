- New engine **Local Claude Code** in Admin › AI providers, off by default. When an admin turns it on, a private chat
  sent from the desktop app runs the person's own Claude Code on their computer, in the chat's folder, on the team's
  Claude account (the account's key stays on the server).
- In the desktop app, your own private chat offers **Local Claude Code** in the AI picker. Picked, a small control
  beside the message box sets what runs without asking in that chat: **Ask** (every command and edit asks first),
  **Auto-edit** (edits inside the chat's folder run, commands ask) or **Full access** (nothing asks; it asks you to
  confirm first).
- When Claude Code wants to run a command or change a file, a card shows on that step in the chat: the command, or the
  file with the lines it changes, and **Allow**, **Always allow** or **Deny**. Once answered, a short line
  says what you chose. Always allow is yours in all your Local Claude Code chats; remove it in Settings › Allowed for
  Trina.
- Its steps read plainly ("Read · src/app.ts", "Run · bun test"), and its to-do list shows as the answer's checklist.
- If the chat has no folder linked on this computer, or Claude Code is not installed, the answer says so and what to
  do (link a folder, install or update Claude Code).
