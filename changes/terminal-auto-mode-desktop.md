- Desktop terminal: in a folder kept in step with the team, a command that brings commits in through git (pull, merge,
  rebase, switching to a fetched branch, putting a stash back, applying patches, submodules) now counts as code from
  someone else: the next run asks once, with no Always allow, as it already did in GitHub-mode folders.
- Desktop app, Auto mode groundwork (not switched on yet): the app can answer the team server's Auto mode questions,
  keeps its own floors (it never runs a command that leaves the chat's folder, walks the whole home folder or removes the
  folder itself without asking, even when Auto mode says yes) and can write one file in the chat's folder for the AI.
  The switch comes with the next desktop update.
