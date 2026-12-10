# The AI reads a terminal tab as the person sees it: a headless screen per tab

- Date: 2026-12-04
- Status: accepted
- Supersedes: none (the read-back of [20261130-desktop-terminal-ai](20261130-desktop-terminal-ai.md), "escape
  sequences out")
- Branch: fix/terminal-screen-model (found in the signed-in Windows run of 2026-12-03; the coordinator asked for the
  root fix on 2026-12-04)

- **Ask:** the text the AI reads from a terminal tab (terminal_run's result, terminal_read, terminal_stop) was garbled
  wherever a program draws with cursor moves rather than plain lines. On Windows every command read wrongly:
  - PSReadLine's redraw doubled the command ("git statugit status");
  - ConPTY's cursor moves joined lines ("notes.txtPS C:\…>", "(use "git add <file>…)long.txtnew.txtsub/").

  The reader dropped escape sequences and followed only carriage return and backspace (`plainLines`).
- **Rule, the screen:**
  - Each tab has a headless terminal in the main process: `@xterm/headless` 6.0.0, the same xterm 6.0.0 the dock
    draws with, with the same defaults (`desktop/src/main/term-screen.ts`).
  - It gets the tab's bytes as they come and is resized with the tab. It ends with the tab.
  - The raw tail stays, only for a dock that (re)loads.
- **Rule, a read:**
  - The last `n` lines of that screen and its scrollback, starting from the last row with something on it (the cursor's
    row at least).
  - Wrapped rows are joined into their line, trailing spaces are dropped, and empty rows below the cursor are left out.
    Only the rows the read needs are visited.
  - At most 100 000 characters (the end is kept).
  - Scrollback: 2000 rows, the most terminal_read asks for.
- **Rule, what the AI gets:**
  - A line editor's redraw (PSReadLine, zsh, bash): the line once, as shown.
  - A carriage-return progress bar: its last state.
  - A clear screen: what is shown after it (and the scrollback, where the shell kept it).
  - Colours: none.
- **Rule, full-screen programs:**
  - While a program has the alternate screen (less, vim, top, a pager), the AI gets that screen as the person sees it,
    under one line: "[A full-screen program is open in this tab (for example less, vim or top). This is its screen as
    the user sees it now.]" It does not get the lines behind it.
  - After the program ends, the AI gets the normal screen and scrollback, as the person does.
  - A program's screen holds what the person sees: a file open in an editor is readable to the AI as it is to them.
- **Rule, the guards (each gets equal or stronger input):**
  - The echo check ("did the shell show the typed line") reads the raw bytes since the line was typed, as before, *or*
    the screen. A line the editor redrew in pieces is now found. Stronger.
  - The closing-marker guard of `asTerminalData` runs on the screen text. A marker drawn in pieces (cursor moves,
    colours between letters) is caught on the screen as the reader shows it. Equal or stronger.
  - The server's secret redaction of what it records (step records, audit) gets text with no escape sequences between
    characters. A sequence can no longer split a secret so the pattern misses it. Stronger.
  - The history-off line (zsh `setopt no_bang_hist`, bash `set +H`) is typed as before. It shows on the screen like
    any typed line.
  - Unchanged limit: text drawn invisible (concealed, or in the background colour) reaches the AI as before.
- **Cost (Apple M-series, bun; 50 000 lines, 3.1 MB):**

  | | ingest | one read of 200 lines | memory |
  |---|---|---|---|
  | before | 0 ms (kept 256 KB of raw text) | 5.9 ms | 256 KB per tab |
  | after | 54 ms | 1.5 ms (2000 lines: 3 ms) | about 4 MB for a tab with a full 2000-row scrollback at 120 columns, about 0.2 MB for a short one |

  Rows are allocated as they fill.
- **Licence:** `@xterm/headless` is MIT, from the xterm.js project like `@xterm/xterm`. It is added to the desktop's
  release-notices roots (`desktop/build.ts`).
- **Why:** the AI acts on what it reads; it should read what the person reads.
- **Tests:**
  - `tests/unit/e-term-screen.test.ts`, on recorded byte streams in `tests/fixtures/term-screen/`: Windows PowerShell 5.1
    in ConPTY with PSReadLine (recorded on the Windows QA PC), zsh and bash on macOS, and bash in a Debian container.
    Chunk by chunk and byte by byte.
  - `desktop/e2e/terminal-ai.spec.ts` ("the AI reads the tab as the person sees it"), with zsh and a right prompt.
  - A real run on the Windows QA PC through the fake team server (the plan's Result).
- **Version impact:** patch.
