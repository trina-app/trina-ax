# Recorded terminal byte streams

What a shell sent through mycel-term (desktop/native/term) while a short script of lines was typed into it, chunk by
chunk as the desktop app received it, with a mark after each step. `tests/unit/e-term-screen.test.ts` feeds them to the
tab's screen (`desktop/src/main/term-screen.ts`) and checks what the AI reads at each mark.

| file | shell |
|---|---|
| `windows-powershell.json` | Windows PowerShell 5.1 with `-NoProfile`, ConPTY, PSReadLine (Windows 11 26100, Korean) |
| `mac-zsh.json` | zsh on macOS, a prompt with colours and a right prompt |
| `mac-bash.json` | bash 3.2 on macOS, a coloured prompt |
| `linux-bash.json` | bash in a Debian container, a coloured prompt |

Recorded on 2026-12-04 with `capture.mjs` and the scenarios in `scenarios/` (the same steps: a listing, `git status`, a
carriage-return progress loop, a 150-character line, `git log` with colours, `less` and quit, clear the screen). The
fixture folder is a throw-away git repository (`/tmp/termscreen-fx/repo` on macOS and Linux); on Windows the user name
in the path was replaced by `usr` (same length, so the cursor moves still fit). No other names or paths are in them.
