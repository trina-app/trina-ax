# The desktop terminal reads a word with `://` as a path, except a web address given to a program

- Date: 2026-12-06
- Status: accepted
- Supersedes: none (refines the path rules of [20261203-terminal-rules-powershell](20261203-terminal-rules-powershell.md)
  and [20261201-terminal-always-allow](20261201-terminal-always-allow.md))
- Branch: fix/terminal-ps-url-path-bypass (security fix; plan
  [20261206-0834-terminal-ps-url-path-bypass](../AGENTS/plan/20261206-0834-terminal-ps-url-path-bypass.md))

- **Problem:** the Always allow reader skipped the path check for any word with `://`, taking it for a web address.
  Windows PowerShell 5.1 reads `C://Windows/win.ini` as `C:\Windows\win.ini` and `HKCU://Software` as the registry
  key (checked on the Windows QA PC, 5.1.26100, 2026-12-06: `Get-Content C://Windows/win.ini` printed the file,
  `Test-Path HKCU://Software` was True). So `Get-Content C://Users/me/.ssh/id_rsa` ran with no click, and Always was
  offered for `Get-FileHash C://…`. On the Mac, a symlink named `https:` in the folder made `cat https://etc/passwd`
  a no-click read of `/etc/passwd`.
- **Rule, Windows (`winPathKind`):** only a web address (`http`, `https` or `ftp`, then a host name, no `\`) given to
  a program is not a path, also as `key=https://…`. Any other word with `://` goes through the normal path check: a
  drive `X://` is a drive path, a provider name (`Env://`, `HKLM://`, `Function://`, `FileSystem://`, any word) is
  outside. A cmdlet's word with `://` is never an address (Get-Content, Test-Path do not fetch): outside. Program words
  and star rules (`git diff *`, `findstr *`) use the same check.
- **Rule, POSIX (`pathLike`, `embedded`):** a word with `://`, and an address after `=` (`OUT=https://…`), is checked
  by its real path as the relative path it is to a program that opens it as a file. With no `https:` entry in the
  folder it stays inside, so `curl https://…` under `curl *` is unchanged.
- **Rule, wildcards:** a `*` or `?` in a path word of a path cmdlet (`Get-FileHash ?`, `Test-Path -Path ?`) or in a
  path-bound word of a read-only cmdlet (`gc ?`, `gci -Path ?`): asked with no Always (it may match a junction that
  points outside). A `-Filter` name pattern and a Select-String pattern stay.
- **Rule, prompts:** an offered cmdlet with `-Debug`/`-db`, or an `-ErrorAction`, `-WarningAction` or
  `-InformationAction` other than SilentlyContinue, Stop, Continue or Ignore (Inquire opens a prompt whose Suspend
  answer is a nested shell): asked with no Always.
- **Cost:** a cmdlet word with an address (`Write-Output https://…`) now asks with no Always, as a cmdlet word with
  any `:` already did.
- **Version impact:** patch (a security fix to an existing check).
