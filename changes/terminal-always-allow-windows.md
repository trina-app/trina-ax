- **Windows: "Always allow" for the AI's commands in the desktop terminal**, as on the Mac. Commands that only read in the
  project's folder (`ls`, `Get-Content`, `Select-String`, `git status`, ...) run without a question, and the question
  offers Always allow for commands such as `npm test` or `git commit`. A line the app cannot read for certain (a pipe,
  `;`, a variable, a script block, a path outside the folder) is still asked each time. The AI's own terminal tabs on
  Windows start PowerShell without the profile; your own tabs keep it.
