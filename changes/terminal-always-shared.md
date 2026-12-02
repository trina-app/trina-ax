- The desktop terminal's question now has **Always allow**: "Won't ask again for commands that start with **ffmpeg**
  in the folder **Site**." Rules work like Claude Code's (`npm run *`, `ffmpeg *`, an exact command), per person, per
  computer and per folder. Every part of a command line must match; anything the app cannot read for certain, installs
  and commands that reach outside the folder are asked every time. Windows asks every time for now.
- Read-only commands inside the folder (`ls`, `cat`, `git status`, ...) run without a question, as in Claude Code.
- Your rules are listed in the terminal pane (Allowed commands) and in Settings › Allowed for Trina on that computer,
  where you can remove them. Admin › Audit shows the rule that ran a command and every rule added or removed.
