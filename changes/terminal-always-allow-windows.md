- Desktop terminal on Windows: when the AI runs a line of several commands (joined with `;` or a pipe `|`), **Always
  allow** now works as on the Mac. Each command is checked on its own: commands you already allowed run, read-only
  ones like `git log | Select-String fix` run without a question, and the card offers to allow the missing ones. Lines
  it cannot read for certain still ask every time.
- Desktop terminal, on every computer: a line that pipes into a program that runs code (`… | python -m …`, `… | node …`)
  or into a database or debugger shell (`… | sqlite3`, `… | psql`) now asks every time, and a file read right after a
  build or install step in the same line (`npm run build && cat out/log.txt`) needs its own Always allow.
- Desktop terminal on Windows: harmless PowerShell commands that only read or print, such as `Get-Date`, `Test-Path` or
  `Get-Process`, now offer **Always allow** for that exact line. They asked every time before. Commands that change or
  start things still ask every time.
