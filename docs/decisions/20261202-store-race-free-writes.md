# Team-file writes go through a held parent folder

- Date: 2026-12-02
- Status: accepted
- Supersedes: none
- Branch: fix/store-race-free-writes (security plan item 2, `docs/AGENTS/plan/20261202-0352-security-hardening.md`)

- **Ask:** a person's own `box_shell` writes in their folder and their project folders, so it can swap a folder for a
  link between the server's check and its write. Writes re-checked the path (`verifyChain`) and then renamed by path,
  so the window stayed open for creates, moves, copies, trash, recursive deletes and new folders.
- **Rule:** every change in the team folder goes through `server/src/files/dirfd.ts`. It walks from the team root one
  name at a time (`O_NOFOLLOW|O_DIRECTORY|O_CLOEXEC`), keeps the last folder open and changes names inside it only
  (`openat`, `mkdirat`, `renameat`, `unlinkat`). Before and after each change the held folder must still be at its
  authorized path (`openedPath`); an overwrite is an exchange (`RENAME_EXCHANGE` / `RENAME_SWAP`) so a failed after-check
  puts the old file back; a create never replaces (`RENAME_NOREPLACE` / `RENAME_EXCL`, else `linkat`). Copies read the
  source through its held folder and copy from the descriptor; recursive deletes walk held folders and never follow a
  link. Every refusal is "path changed while writing".
- **How, in Bun:** macOS: a small C shim built by `bun:ffi` `cc` (TinyCC in Bun, no system headers; returns `-errno`;
  calls the variadic `openat` as variadic: a plain `dlopen` call on Apple arm64 gave new files a random mode). Linux:
  glibc through `bun:ffi` `dlopen`, errno read right after a failed call from `__errno_location()`; `cc` cannot be used
  there because TinyCC links against `libc.so`, which only the C development package installs (Bun 1.3.12: "library
  'c' not found"). Each backend runs a self-test at first use. Fallbacks: Linux `/proc/self/fd/<fd>/<name>` with plain
  fs calls (no race); macOS path calls with a device/inode check of the folder around each (narrows, does not close).
  A fallback is logged once and shown in Admin › Diagnostics ("Team file saves").
- **Left out:** the office text cache and the dev environment's stage folders (in the server's data folder, which no run
  can write); the Windows branch of a move onto an empty folder (the server does not run on Windows); copies lose
  APFS clones (fd-to-fd copies on Bun's file threads, never holding the event loop).
- **Tests:** `tests/unit/files-dirfd.test.ts` (each primitive on every backend: links at every depth, modes, no-replace,
  tree removal, a moved held folder); `tests/unit/files-dirfd-race.test.ts` (a forced swap right before each of twelve
  Files actions, a moved folder, and a 3 s swap loop in a child process).
- **Version impact:** patch.
