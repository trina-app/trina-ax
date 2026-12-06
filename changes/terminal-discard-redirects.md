- Desktop terminal: a command that only throws output away (`2>/dev/null`, `>/dev/null 2>&1`, and on Windows `2>$null`,
  `*>$null` or `| Out-Null`) no longer loses **Always allow**. It is checked as if the redirect were not there. `find`
  now offers **Always allow** for every `find` in that folder; `find` with `-exec` or `-delete` still asks every time. A command that writes to or reads from a file
  (`> out.txt`, `>> log`, `< in.txt`) is now asked every time, also where an **Always allow** rule covers the command.
