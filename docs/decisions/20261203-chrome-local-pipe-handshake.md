# A Windows AI session and the Chrome helper prove to each other that they know the token before anything is sent

- Date: 2026-12-03
- Status: accepted
- Supersedes: the named-pipe sentences of **Rule, Windows** and **Residual risk** in
  [20261202-chrome-local-installer](20261202-chrome-local-installer.md) (everything else there stands)
- Branch: fix/reaudit-1203-local (security re-audit 2026-12-03, P2-2; plan
  [20261203-0345-reaudit-1203-local](../AGENTS/plan/20261203-0345-reaudit-1203-local.md))

- **Ask:** an AI session sent its token as its first line and then trusted the `hello` it got back. A pipe's name can
  be seen by every user of the computer, and when a helper ends without cleaning up (Chrome killed, a crash, a log-off)
  its entry stays in `run\`. Another user who then serves that pipe name got the session's browser calls (the text the
  AI types, page data) and could answer them; with SeImpersonatePrivilege it could also act as the person.
- **Rule, the handshake (auth 2):** the session sends a fresh 32-byte nonce; the helper answers with its own nonce and
  HMAC-SHA256(token, "server", both nonces); the session checks it and only then sends HMAC(token, "client", both
  nonces); the helper checks that and only then says hello. The token itself never goes over the pipe. Each line is
  at most 128 bytes, all within 2 s. A server that answers wrongly is dropped and its entry removed.
- **Rule, the entry:** `run\<8 hex>.json` is `{pipe, token, auth: 2, pid}`. A session skips an entry whose pid no
  longer runs (and removes it), and never connects to an entry without `auth: 2`. A helper starting removes the entries
  whose pid no longer runs.
- **Rule, who serves the pipe (Windows):** before connecting, the session opens the pipe once through kernel32
  (`bun:ffi`) at SECURITY_IDENTIFICATION, asks for the serving process and compares its user with its own, as the
  desktop app's Go helper does (`desktop/native/term/pair_windows.go`). Another user, or a server that cannot be looked
  at (no server pid, a process or token this user may not open, which is what another user's process is): not
  connected. Only when the check cannot be made at all (no `bun:ffi`) or the pipe cannot be opened (busy, gone) does
  the session go on to the handshake, which still sends nothing before the helper's proof.
- **Mixed versions:** a helper of this version still takes an older session's token line (that session leaks only a
  token of a helper that is gone: useless). A session of this version does not use a helper from before (it cannot
  prove itself): that profile shows as not connected until the browser starts its helper again (closing and opening
  the browser, or the extension's next update). The installer already asks people to restart their AI app; a stale old
  helper is the short case.
- **Why not only the SQOS check:** Bun's pipe client cannot be opened at identification level, and the check could
  not be run on a real Windows here; the handshake carries the protection, is the same on every system and is tested
  on Unix sockets.
- **Residual risk:** where the owner check cannot run (no `bun:ffi`, or the pipe was busy at that moment), a squatter
  of a dead helper's name sees that a session tried (the nonce line), and one with SeImpersonatePrivilege could
  impersonate the session on that one write. It gets no token, no call and no answer accepted. A relay needs the live
  helper's name, which nobody else can serve while it runs (the pipe's default DACL does not let other users add
  instances). The kernel32 calls were not run on a real Windows before this was merged; a fault in them refuses the
  connection (the profile shows as not connected), it does not let a squatter in.
- **Left out:** a random suffix for the desktop app's fixed pairing pipe name (#997, P3-4, DoS only).
- **Tests:** `tests/unit/chrome-local-windows.test.ts` (a squatter that says hello at once, one with a made-up proof,
  an older entry, an older session's token line, a session's wrong proof, the sweep).
- **Version impact:** patch (a fix; nothing to set up).
