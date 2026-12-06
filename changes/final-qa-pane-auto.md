- A run's step in the chat shows its output again in the desktop app. Before, after a folder sync the step showed
  "0개 올림 · <command>" and no output.
- `2>$null`, `| Out-Null`, `2>/dev/null` and other redirects that only throw output away no longer mark the folder as
  having received team code, so the next run keeps its Always allow.
- A chat's folder panel shows Change and Unlink as soon as a folder is linked, also in a new chat.
- A chat no longer forgets its folder. A folder that is already linked to another project is not offered, and picking
  one says so and asks again.
- The run card says "shared chat" only when someone else sees the chat.
- In the desktop app the Auto mode button in the message box shows this computer's real mode.
- "New folder" names the folder after the chat or project (short, without "…"), or "New work folder 1" when there is no
  title.
- The run card waits hidden while you are away from the chats and comes back when you open a chat. It no longer stays
  in the wrong place after you open a chat from Home.
- A run nobody answered in time now says "No answer" beside its step.
