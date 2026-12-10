# A setup recipe is not a connector: install on the server, sign in through MCP, never save a program that is not MCP

- Date (UTC): 2026-12-10 17:07
- Branch: `fix/setup-recipe-not-connector`
- Status: done
- Where: server/src/chat, server/src/integrations/connections, server/src/devenv, shared/src. Why: the AI's connector
  and command paths (see docs/REPOSITORY-RULES.md)
- Version impact: patch: fixes how the AI handles a pasted setup recipe and what the paste card saves; no new feature,
  setting or API field

## Goal

The owner asked Trina on potenlab.trina.app: "Set up Higgsfield: 1) npm i -g @higgsfield/cli 2) higgsfield auth login
3) npx skills add higgsfield-ai/skills". The AI passed the whole recipe to connect_service `pasted`. The CLI lines were
refused ("A line is not a command Trina reads"), `npx skills add …` was saved as a team MCP connector "skills" that
exited at once, and the AI then said the server "isn't accepting commands" and moved to the owner's MacBook. Owner:
"이게 서버에선 안되나?" (can't this be done on the server?). It can: Higgsfield has a remote MCP server with OAuth in the
catalog, CLIs install in the person's dev environment, and skills come from a public repo.

## Scope

In:
1. connect_service's tool text: `pasted` is only for an MCP server's command or config. A setup recipe (install a CLI,
   log in, add skills) is not a connector: the catalog's MCP sign-in first (reconnect when a connection exists), CLIs with
   box_shell in the person's server workspace, skills from a public repo as the person's own skills.
2. A pasted stdio program on the team server is saved only after it answers MCP's initialize: one that exits or never
   answers is removed again, and the AI hears it is a setup command, not a connector. General (no package names).
3. The install-line refusal names its real cause (confidential chat / commands off for this person / off for the team /
   a shared chat), and the paste card shows it too, so it never reads as "the server is broken".
4. box_shell's text and the heavy-jobs rule: a service that needs a login signs in through its MCP connector on the
   server (catalog); the person's computer only when there is no server path.
5. `release-assets.githubusercontent.com` (GitHub's release download host now) next to `objects.githubusercontent.com`
   on the dev-environment allowlist.

Out: the computer path (a program the desktop app runs is confirmed there; it cannot be checked before saving), CLI
logins on the server (localhost callbacks), a skill-import tool.

## Steps

1. Programs: remember a run that ended by itself before any run answered initialize (stdio-srt.ts quitBeforeMcp);
   createProgram removes such a new program and fails with reason `not_a_connector`. The server's own setup, the
   program cap, a busy queue, a deadline, or a stderr that names a key keep the row with its reason.
2. connect-paste.ts: such an item is not made; the card closes with the result naming it, and the AI is told what to do.
3. installsHere: one wording per cause; a new optional field `ConnectProgram.notes` carries the line the card shows the
   person.
4. Tool texts and the prompt rule; record the engine prompt pins (PIN_RECORD=1).
5. Allowlist host.
6. Tests: a fake program that exits is not saved, one that answers is; each install cause's wording; prompt pins.

## Decisions

[docs/decisions/20261210-setup-recipe-not-connector.md](../../decisions/20261210-setup-recipe-not-connector.md): a setup recipe is not a connector; a pasted program is kept
only when it speaks MCP. Changes [Paste connect](../../decisions/20261206-paste-connect.md) D8's wording only.

## Risks

A real MCP server must never be removed for a failure that is not its own: only an exit of the program itself before
`initialize` removes it; the server's setup, the cap, a busy queue, a deadline and a key-like stderr keep it. No
migration. Six app languages for the card note and the not-a-connector message.

## Tests

`bun run typecheck`, `bun run check:prepush`, tests/unit connector-srt, connect-paste, engine-prompt-pin, tests/security
connector-srt, the full tests/unit once.

## Result

Built as planned. The not-a-connector check reads whether the program itself exited before any run answered
`initialize` (stdio-srt.ts quitBeforeMcp; review of #1372: a server-side failure, the cap or a cold npx download that
ran past the deadline must keep the row), so a program that answered and failed later still stays, and so does one
whose stderr names a key or sign-in. The card closes as skipped when a
program was not kept and nothing else was added; the AI's result names it with what to do instead. Install-line causes:
confidential, shared, out of scope, off for the team, no working dev environment, a chat kind with no commands.  A
stuck program is kept with its timeout reason, as before.
