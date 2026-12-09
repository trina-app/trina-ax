- Admin notes: **Local Claude Code** (new in 0.47.0, off by default) is removed. The update turns its chats into
  Claude Code chats on the team's server (their model goes back to the default), and deletes its "Always allow" rules,
  per-chat permission modes and turn tokens (migration 483; data only, so going back to 0.47.x needs no restore). Its
  switch leaves Admin › AI providers. A desktop app of 0.47.x keeps working with this server; it is simply never asked
  to run Claude Code on the computer.
- Local Claude Code is gone from the AI picker, Home and Settings › Allowed for Trina. Earlier answers it gave stay in
  their chats and read as Claude's answers; the next message in such a chat is answered by Claude on the team's server.
