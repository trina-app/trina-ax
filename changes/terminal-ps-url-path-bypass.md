- Desktop terminal, security fix: a path written with `://` (`C://Users/…` on Windows, `HKCU://…`, `Env://…`) could be
  read with no question, because it was taken for a web address. Such a line now asks like any path outside the
  project folder, with no **Always allow**. Web addresses given to a program (`node fetch.js https://example.com`)
  work as before.
- Desktop terminal on Windows: a harmless PowerShell command with a wildcard in its path (`Get-FileHash ?`,
  `Get-Content a?.txt`) now asks every time with no **Always allow**, and `-Debug` or `-ErrorAction Inquire` on an
  offered command asks every time too.
