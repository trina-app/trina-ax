- Desktop terminal on Windows: when the AI runs a line of several commands (joined with `;` or a pipe `|`), **Always
  allow** now works as on the Mac. Each command is checked on its own: commands you already allowed run, read-only
  ones like `git log | Select-String fix` run without a question, and the card offers to allow the missing ones. Lines
  it cannot read for certain still ask every time.
