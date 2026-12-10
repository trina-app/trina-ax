- **Reading on your computer no longer asks.** As in Claude Code, the AI can look at, list and search files anywhere in
  your home folder from the desktop app without a card and without first asking which folder to use (for example
  `ls`, `cat`, `grep`, `find`, `git log` across several projects, and lines that combine them with `&&`, `;`, pipes or
  a `for` loop). Secret places still ask: SSH and cloud keys, password stores, browser profiles and cookies, `.env` and
  key files, and the app's own data. Anything that writes, deletes, installs or uses the network asks as before, and
  a read no longer shows the "team files came into this folder" warning.
- Team files that arrived in a project folder now ask only before a command that runs the folder's code (a script, a
  build or test tool, an editor), not before reads or plain file commands, and that card offers **Always allow**.
- **Always allow** is offered for more commands: ones with a file pattern such as `cp *.csv out/`, ones with a
  variable such as `$HOME` (that exact line), and runs in the home folder. Copying files between the team and the
  chat's folder asks once per chat and direction (sending out of a shared chat still asks every time).
- A search through folders (`grep -r`, `rg`) that would read `.env` or key files asks unless it leaves them out. Shell
  histories, command-line sign-ins and chat apps' data count as secret places too.
- A search of a whole repository with `rg` now leaves out what git ignores (such as `node_modules`), as rg itself does,
  so `rg -g '!.env*' word` runs at once in a large project.
