- Desktop terminal, in a synced or GitHub-mode folder: any git command that is not known to leave the folder's commits
  alone (your own git aliases, `git -c …`, Jujutsu's `jj`, or writing a commit's file out with `git show` into a file)
  now counts as code from someone else, so the next run asks once, with no Always allow.
