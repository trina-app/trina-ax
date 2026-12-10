# A slow first frame no longer unlinks a browser profile

- Date (UTC): 2026-12-08 18:10
- Branch: `fix/chrome-auth-wait-keeps-link`
- Status: done
- Where: server/src/chrome/links.ts, tests/unit/chrome-link.test.ts. Why: a linked profile on a busy Mac lost its link (docs/REPOSITORY-RULES.md)
- Version impact: patch (a bug fix in the server; no new behaviour)

## Goal

The server waits 5 s for an extension's first frame (its token). When none came, it closed the socket with 4401
("revoked"), and the extension forgets its link for good on 4401. So a profile whose first frame was only late (a
busy computer, a server that is starting) lost its link and needed Connect again. Seen on the owner's MacBook (load
about 50): the treesoop profile showed Connect while the team still listed its link.

## Scope

In:
1. The wait running out closes with 4400 (bad request): the extension tries again with its backoff and keeps its link.
2. An unknown token, a page origin and a first frame that is not `auth` still close with 4401.
3. A test: a socket that sends nothing is closed with 4400, not 4401.

Out: the extension (it already retries on every code but 4401).
