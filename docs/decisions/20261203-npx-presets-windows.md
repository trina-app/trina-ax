# Playwright and Chrome DevTools are listed on Windows too

- Date: 2026-12-03
- Status: accepted
- Supersedes: `notOn: ['win32']` for the two npx presets in
  [20261124-windows-local-apps](20261124-windows-local-apps.md) / the 2026-11-24 presets plan
- Branch: feat/npx-presets-windows (parity plan 20261203-0700-windows-parity, G5)

- **Ask:** the owner (2026-12-03): what works on a Mac works on Windows. The two presets were held back on Windows
  because `npx` is `npx.cmd` there, and Node refuses a .cmd with `shell: false`.
- **Rule:** they are listed on every system. On Windows the desktop app reads npm's `npx.cmd` shim and starts
  `node.exe` with npx's own script (`readNpmShim`), never through cmd.exe, so the pinned package arguments reach npx
  unchanged. The card asks for Node.js from nodejs.org and Google Chrome on every system.
- **Checked:** a real Windows 11 PC: both servers start, list their tools (33 and 25), and Playwright opens a page
  in the installed Chrome.
