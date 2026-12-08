- **Local Claude Code: see and undo what an answer changed.** Before and after each Local Claude Code answer the desktop
  app saves the linked folder as a hidden git checkpoint (your index, branch and stash stay as they are). The answer
  ends with "Changes · N files +X −Y": **View diff** shows the full diff, read from your computer, and **Undo** puts the
  folder back to how it was before that answer (later answers too), after asking, and again with the files when you
  changed something yourself since. Claude Code then continues from before that answer. The team server keeps only the
  file names and line counts. A folder that is not a git repository runs without checkpoints, and the answer says so.
