- **Office previews draw only the file's own content.** A spreadsheet preview no longer puts a cell's formatting
  markup from the file into the page, and Word, PowerPoint and Excel previews drop forms, frames, buttons and anything
  that loads from outside the file. Rich-text colors inside a single spreadsheet cell show as plain text.
- **An answered question card stays answered.** A card you answered could come back with live buttons after a
  reconnect; it no longer does.
- **Desktop terminal: Run cannot be double-clicked into the next command.** When the AI asks to run several lines,
  the Run and Don't run buttons pause for a moment each time a new line appears, and the app takes an answer only
  for the line you saw. A line with shell history shortcuts (`!!`, `!scp`) is refused, history expansion is off in
  the AI's tabs, and the AI is told "started" only when the shell really took the line.
- **Chrome extension 0.10.6.** A site list entry such as `co.uk` or `com.au` no longer covers every site under it,
  and a banking or payment site needs its own Allow. A team asks once before it searches your browsing history,
  even when you already allowed history search for the AI apps on this computer.
