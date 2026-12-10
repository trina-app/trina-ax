# Find work files is on in the Linux desktop app

- Date: 2026-12-03
- Status: accepted
- Supersedes: "Off on Linux, as in the Mac App Store build: Find work files" in
  [20261119-linux-desktop-app](20261119-linux-desktop-app.md)
- Branch: feat/linux-parity (parity plan 20261203-0700-windows-parity, G10)

- **Ask:** the owner (2026-12-03): Windows, Mac and Linux people get the same; Mac-only (or Mac-and-Windows-only) is a bug.
- **Rule:** the Linux app offers Find work files with the same consent window and limits. Linux has no file index every
  desktop shares, so the three folders and the places are walked (the fallback every system has), and the files opened
  lately come from the desktop's recently used list (GTK's `recently-used.xbel`), within 180 days, under the home folder,
  never hidden folders or apps' data. Like Windows, there is no per-folder system question, so the wide look needs no
  extra step. The web says "the desktop app (Mac, Windows, Linux)" and offers "Open the app" on Linux browsers too.
