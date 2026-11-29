# A shared chat's commands may clone a public repository over https

- Date: 2026-11-29
- Status: accepted
- Supersedes: none (narrows the "Credential cards: off" line of
  [20261118-devenv-shared-chats.md](20261118-devenv-shared-chats.md) for one command)
- Branch: fix/shared-deck-git-clone-mac-libs (the owner, self-limit audit items D, F, G)

- **Ask:** in a shared chat's dev environment `git clone https://github.com/<public repo>` was refused as a command
  that needs a login, so the AI told people it could not fetch a public repository there. Allow public clones; keep
  every other login rule.
- **Rule:** in a shared chat the login check (`devenv/tool.ts` `sharedUsesCredentials`) leaves out a command part that
  is exactly `git clone`, flags from a short list (`--depth`, `--branch`/`-b`, `--single-branch`, `--no-tags`,
  `--filter=blob:none|tree:0`, `-q`, `--progress`), one `https://host[:port]/path` address made of plain characters
  (no `@`, so no name, password or token; no `$`, quotes inside or other shell characters), and at most one folder name
  (or `$TRINA_WORK/<folder>`), followed by the end of that command. Everything else in the command is checked as before:
  `git clone … && git push` is refused, and so are ssh, http, `file://` and credential addresses, `--config`,
  `--recurse-submodules`, fetch, pull and ls-remote. The refusal and the shared tool text say what does clone.
- **Why it is safe:** a shared chat's run has no credentials to use: a fresh home, `GIT_CONFIG_GLOBAL=/dev/null`, an
  empty `credential.helper`, `GIT_ASKPASS=/bin/false`, `GIT_TERMINAL_PROMPT=0` (`srt/git-guard.ts` gitEnv). A private
  repository fails to clone as it did. The network is unchanged: the allowlist (GitHub is on it), request_sites and
  No network as before. Where the clone lands is the same as any download (`$TRINA_WORK`, the project folder's write
  rules).
- **Also in this branch (no new rule):** `intro_deck` is on the shared chats' list (it was missing from
  [20261126-shared-chat-everything.md](20261126-shared-chat-everything.md)'s "every tool of a private chat"), with its
  sources, logo and pictures in `namedPaths` for the read card; documents mode's tool text names the libraries its run
  has (an office Mac's kit, Linux's box Python) and that nothing can be installed there.
- **Left out:** fetch and pull of a public remote; an address with a query string.
- **Tests:** tests/unit/dev-env.test.ts (allowed and refused forms), tests/unit/dev-env-shared-chat.test.ts (a public
  clone reaches the run with no card; a token address and `&& git push` are refused).
- **Version impact:** patch.
