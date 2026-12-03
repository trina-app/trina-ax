- The terminal's no-click reads stay in the project folder: `grep`, `ls`, `du` and `diff` run without a question only
  with their common flags. Flags that follow links out of the folder (`grep -R`, `ls -L`, `du -L`, `diff -r`) are asked.
  A project folder that is your home folder or above it gets no no-click reads, as the home folder already did.
- No-click `git status`, `git log` and other git reads no longer run the repository's hooks or signature program. They
  ask when the repository's own settings start a program (a filter, a diff program, a signature or sign-in helper),
  when it has submodules, or when the project folder is only part of the repository. Runs you click or allow for good
  still run your hooks.
- Trina AX for Claude Code and Codex on Windows: the installer no longer runs a program that happens to sit in your
  Downloads folder, and your AI app talks only to the Chrome helper that proves it is yours. After updating, a browser
  profile shows again once that browser has been restarted.
- The installer no longer keeps a copy of the Claude app's settings after a good install, and a normal install turns
  the developer mode of `install --dev` off.
