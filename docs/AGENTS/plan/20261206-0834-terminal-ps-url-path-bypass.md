# Desktop terminal: `C://…` and provider `X://` words are checked as paths (security fix)

- Date (UTC): 2026-12-06 08:34
- Branch: `fix/terminal-ps-url-path-bypass`
- Status: done
- Where: desktop/src/common (terminal-rules-ps.ts, terminal-rules.ts). Why: the AI terminal's Always allow reader
  (see docs/REPOSITORY-RULES.md)
- Version impact: patch, a security fix to an existing check with no new feature

## Goal

On Windows the reader treated any word with `://` as a web address and never checked it as a path. PowerShell 5.1
reads `C://Users/me/.ssh/id_rsa` as `C:\Users\me\.ssh\id_rsa` and `HKCU://Software` as the registry key, so
`Get-Content C://…`, `Get-Item C://Windows`, `Get-ChildItem C://Users/me` and `Select-String x C://…` ran with no
click, and since #1141 Always was offered for `Get-FileHash C://…`, `Test-Path C://…` and `Get-ItemProperty HKLM://…`.
After the fix each of these asks.

## Scope

In:
- `winPathKind`: only a web address (`http`, `https`, `ftp` followed by a host) given to a program is not a path. Any
  other word with `://` (a drive `X://`, a provider name such as `Env://`, `HKCU://`, `Function://`) goes through the
  normal path check; a cmdlet's word with `://` is always outside (Get-Content does not fetch addresses).
- Program words and star rules (`git *`, `findstr *`): they go through the same check, so `git diff C://…` is no longer
  covered.
- POSIX: `pathLike` and `embedded` skipped any word with `://`; a symlink named `https:` in the folder made
  `cat https://etc/passwd` a no-click read of `/etc/passwd`. Such words are now checked by their real path (a missing
  `https:` folder keeps `curl https://…` as before).
- A wildcard (`*`, `?`) in a path word of a path cmdlet (`Get-FileHash ?`, `Test-Path -Path ?`, `Get-Content ?`): asked,
  no Always (it may match a junction that points outside).
- `-ErrorAction`, `-WarningAction`, `-InformationAction` other than SilentlyContinue, Stop, Continue or Ignore (Inquire
  opens a prompt with a nested shell), and `-Debug`/`-db`: refused in an offered cmdlet.

Out: wildcards a program expands itself (PowerShell passes them as written; unchanged).

## Steps

1. Confirm on the Windows QA PC what PowerShell 5.1 resolves (harmless reads in a TrinaQA temp folder, cleaned up).
2. Fix `winPathKind`, the wildcard branch, `psOfferParamRefused`; fix POSIX `pathLike`/`embedded`.
3. Unit tests in `tests/unit/e-terminal-rules-ps.test.ts` and `tests/unit/e-terminal-rules.test.ts`.
4. `changes/terminal-ps-url-path-bypass.md`, a decision note.

## Decisions

`docs/decisions/20261206-terminal-url-words-are-paths.md`: a `://` word is a path unless it is a web address given to
a program. Refines [20261203-terminal-rules-powershell](../decisions/20261203-terminal-rules-powershell.md).

## Risks

Security. `Write-Output https://…` and other cmdlet words with an address now ask with no Always (a cmdlet word with
`:` already did). Programs keep `curl https://example.com`.

## Tests

`bun run typecheck`, `bun run check:prepush`, every `tests/unit/*terminal*` test on Bun 1.3.12.

## Result

Built as planned. Windows QA PC (5.1.26100): `Get-Content C://Windows/win.ini` printed the file, `Get-Item HKCU://Software` was HKEY_CURRENT_USER\Software, `Test-Path HKCU://Software` True; `Env://Path`, `Function://prompt` and `Variable://x` did not resolve (flat providers) but are closed anyway. Extra: the read-only cmdlets (`gc ?`, `gci ?`) also ask on a wildcard path, not only the offered ones.
