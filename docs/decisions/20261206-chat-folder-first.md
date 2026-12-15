# A chat's runs start in a folder the person chose: asked once, then the default; never the home folder by itself

- Date: 2026-12-06
- Status: superseded by [20261215-chat-any-folder](20261215-chat-any-folder.md)
- Supersedes: none (narrows [20261130-desktop-terminal](20261130-desktop-terminal.md): "else the home folder")
- Branch: fix/terminal-pane-run-ui (plan `docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md`, PR 3 of 4; the owner
  Dion, 2026-12-06)

- **Ask:** "내 맥북에는 이미 해당 폴더가 있는데, 우리는 클로드 코드랑은 다르게 폴더를 안정하고 하잖아. 그래도 괜찮을까?"
  Claude Code always starts in a chosen folder. A Trina chat had none, so the AI ran `find ~ -maxdepth 5 -type d -name
  ".git" -path "*trina*"` over the whole home folder to look for a repository.
- **Rule, the folder question:** the first `terminal_run` or `terminal_files` of a chat with no folder on this computer,
  or whose linked folder is gone (moved, deleted, a drive unplugged: plan review B4), asks first on the run card: "Which
  folder should Trina work in?". It offers up to four folders: those linked before on this computer (the latest first),
  then folders named like the chat's project or title that the app finds itself (`main/folder-suggest.ts`: names only,
  never inside a file, never sent anywhere; ~/Projects, ~/dev, ~/code, ~/work, ~/src, ~/GitHub, ~/source/repos, and
  Desktop and Documents on Windows and Linux only (a Mac asks for permission there; Linux's names come from
  user-dirs.dirs); two levels deep, no links or junctions, same device, hidden folders, node_modules, Library and AppData
  skipped, about 300 ms, cached a minute); never the home folder, a folder above it, the app's data or a cloud app's
  folder. Then Choose another folder (the system picker), New folder (`~/Trina/<the project's or chat's name>`) and
  Cancel. There is no "run in the home folder" button (plan review B7).
- **Rule, what the answer does:** the folder is linked to the chat's project (or the chat's own folder) on this computer,
  as the folder panel's Choose does, and the run goes straight on to its own question. The home folder or a folder above
  it is only reachable through the picker and is used for that one run, never saved; so is any folder of a chat with
  nothing to link to (a room's side chat).
- **Rule, the asking chat's own folder (plan review B3):** a run for a chat that is not the one on screen starts in that
  chat's linked folder (its project from the team server through the page's session), or asks the folder question for it;
  never the home folder in its place.
- **Rule, once linked:** every run of the chat starts in its folder. A line that leaves it (`~`, `..`, an absolute path
  outside) is never run with no click and its card says where in plain words; a walk through the whole home folder is
  always asked, with no Always, and titled "Look through your whole home folder". The AI is told to work in the chat's
  folder, never to search the home folder, and to ask the person when it needs another place (`chat/prompt.ts`, PR 2).
- **Rule, a folder that already holds files:** the folder sync's first-link question waits in the folder panel (a dot on
  the chip) and the folder's sync stays paused until it is answered; the run goes on in the folder as it is. Both sides
  hold files: Combine (nothing is deleted; where the same file differs this computer's becomes the new version and the
  team's stays in Version history) or Use the team's files (this computer's files move to "<name> (before linking)" next
  to it; nothing is thrown away). A folder with `.git` (a folder or a file) offers GitHub mode first ("Use a GitHub
  repository": Trina then never sends or receives the folder), with Trina's sync as the other choice.
- **Rule, change or unlink:** the folder panel's Change (the picker) and Unlink ("This chat then has no folder. The files
  on this computer stay as they are."); the next run asks again.
- **Why:** a chat that works on files needs a place, as in Claude Code; the AI looking through the whole home folder for
  one is slow, reads far more than it needs and is not what a person expects.
- **Left out:** remembering a folder per person across computers; Auto mode's touchpoints (PR #1159 reuses the folder
  question as it is).
- **Tests:** `tests/unit/e-run-card.test.ts` (suggestions, names), `tests/unit/e-terminal-tabs.test.ts`,
  `tests/unit/e-folder-sync-flag.test.ts`, `desktop/e2e/terminal-ai.spec.ts`.
- **Version impact:** minor (part of the pane's removal, 20261206-terminal-pane-removed.md).
