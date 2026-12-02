# GitHub connector: say which repositories it can see, and lead to GitHub's install step

- Date (UTC): 2026-12-02 04:00
- Branch: `feat/github-install-step`
- Status: done
- Where: server/src/integrations (C), web/src/components/integrations, shared/src/api. Why: the GitHub connector's reach is its app's installations, and nothing tells people that (see docs/REPOSITORY-RULES.md)
- Version impact: minor, a new read-only endpoint and a new line on the GitHub connection's page

## Goal

People connect GitHub and then find the AI sees none of their private or organization repositories. The connector
signs in through the server's GitHub App, and a GitHub App user token reaches only repositories where the app is
installed (docs/INTEGRATIONS.md "GitHub"). Signing in never installs it. The only hint today is a "Choose on GitHub"
link under the page's details. After this change the connection's page says, right under the header, which accounts
and organizations GitHub lets it reach (all repositories or how many chosen), or that it reaches none yet, with one
button to GitHub's installation page. An organization's owner installs it there once, and a member asks them to.

## Scope

In: `GET /api/integrations/:id/github-reach` (someone who may use the connection; only a connection at GitHub's
official address signed in through the server's app). It reads GitHub's `GET /user/installations` (and, for
"selected" installations, `/user/installations/:id/repositories` for a count) with the connection's token. The token
goes only to api.github.com, the same service it was issued by. The page shows the line, a warning when nothing is
installed, and the install button. Docs (INTEGRATIONS.md, CONNECTIONS.md if it applies), a changes/ note, the five
languages, unit tests.

Out: a repository picker of our own, OAuth App scopes (`repo`, `read:org`), installing for people, webhooks.

## Steps

1. Shared endpoint and response type.
2. Service method `githubReach` with fixed GitHub URLs, a short cache per connection, and errors that say what happened.
3. Route.
4. ConnectionPage: the reach line and the install button (warning when none).
5. i18n in all five languages, docs, changes/ note.
6. Unit tests in tests/unit/c-integrations-github.test.ts.

## Decisions

none (follows docs/decisions/20261120-github-connector.md: "No picker of our own", repositories are chosen on GitHub)

## Risks

No migration. Who may read: only people who may use the connection. The answer holds account logins and counts,
never repository names or tokens. The token is sent only to api.github.com. Five languages. Phone width for the line.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, tests/unit/c-integrations-github.test.ts.

## Result

Built as planned. A review added: enterprise-level installations (no login) are left out instead of failing the whole
list; only a missing sign-in is a 409 (GitHub not answering is a 503); one read at a time per connection and at most one
every 10 s even with `fresh`; a refused token is refreshed once; only the person who signs the connection in gets the
install button and the "none yet" warning (a team connection's members use the admin's sign-in).
